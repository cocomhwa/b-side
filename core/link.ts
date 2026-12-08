// The connection between a B-Side front end and the Chrome extension.
//
// One front end (a VS Code window, or the terminal app) is the "hub": it
// listens on 127.0.0.1 and the Chrome extension connects to it. The others
// find the port taken and connect to the hub as "controllers", so they all
// show the same player. When the hub goes away, a controller takes over.
//
// This file must not import `vscode`: the terminal app uses it too.

import { EventEmitter } from 'events';
import * as crypto from 'crypto';
import * as http from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer, RawData } from 'ws';
import { EMPTY_SESSION, LikeStatus, PlayerState, Progress, QueueItem, RepeatMode, Session, Track } from './protocol';

export interface LinkOptions {
  port: number;
  /** The shared secret. Read fresh each time so all windows converge on one value. */
  getToken(): Promise<string>;
  log?(message: string): void;
  commandTimeoutMs?: number;
  pairingTimeoutMs?: number;
}

type Role = 'new' | 'checking' | 'pairing' | 'bridge' | 'controller';

interface Peer {
  role: Role;
  lastSeen: number;
  /** What the Chrome extension said its version is, if it looks like one. */
  version: string | null;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface Relay {
  controller: WebSocket;
  id: number;
  timer: NodeJS.Timeout;
}

const MAX_PAYLOAD = 8 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// Errors below the UI are short codes; the extension and the sidebar turn them
// into text in the user's language.
const NOT_CONNECTED = 'not_connected';
const TIMEOUT = 'timeout';

export class Link extends EventEmitter {
  private current: Session = { ...EMPTY_SESSION };
  private mode: 'none' | 'hub' | 'controller' = 'none';
  private disposed = false;

  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private readonly peers = new Map<WebSocket, Peer>();
  private bridge: WebSocket | null = null;
  private pairing: { ws: WebSocket; code: string; timer: NodeJS.Timeout } | null = null;
  private upstream: WebSocket | null = null;

  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly relays = new Map<number, Relay>();
  private restartTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private failures = 0;

  constructor(private readonly options: LinkOptions) {
    super();
  }

  get session(): Session {
    return this.current;
  }

  get role(): 'none' | 'hub' | 'controller' {
    return this.mode;
  }

  start(): void {
    if (this.disposed) return;
    this.tryHub();
  }

  dispose(): void {
    this.disposed = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    if (this.pairing) clearTimeout(this.pairing.timer);
    this.failAll(new Error(NOT_CONNECTED));
    for (const ws of this.peers.keys()) ws.close(1001, 'closing');
    this.peers.clear();
    this.upstream?.close(1001, 'closing');
    this.wss?.close();
    this.server?.close();
    this.removeAllListeners();
  }

  /** Runs a player command and resolves with its result. */
  send(name: string, args?: unknown): Promise<unknown> {
    const target = this.mode === 'hub' ? this.bridge : this.mode === 'controller' ? this.upstream : null;
    if (!target || target.readyState !== WebSocket.OPEN) return Promise.reject(new Error(NOT_CONNECTED));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(TIMEOUT));
      }, this.options.commandTimeoutMs ?? 15000);
      this.pending.set(id, { resolve, reject, timer });
      target.send(JSON.stringify({ type: 'cmd', id, name, args: args ?? null }));
    });
  }

  /** Answers the Chrome extension's request to connect. */
  respondPairing(allow: boolean): void {
    if (this.mode === 'controller') {
      this.upstream?.send(JSON.stringify({ type: 'pair', allow }));
      return;
    }
    const request = this.pairing;
    if (!request) return;
    this.pairing = null;
    clearTimeout(request.timer);
    if (!allow) {
      this.deny(request.ws);
      this.update({ link: this.bridge ? 'connected' : 'waiting', pairingCode: null });
      return;
    }
    void this.options.getToken().then((token) => {
      if (request.ws.readyState !== WebSocket.OPEN) return;
      request.ws.send(JSON.stringify({ type: 'paired', token }));
      this.acceptBridge(request.ws);
    });
  }

  /**
   * Asks the Chrome extension to load its own files again, after they were
   * updated on disk. It can only re-read its own folder; nothing is sent to it.
   * Returns false when there is no Chrome extension to ask.
   */
  reloadBridge(): boolean {
    if (this.mode === 'controller') {
      if (!this.upstream || this.upstream.readyState !== WebSocket.OPEN) return false;
      this.upstream.send(JSON.stringify({ type: 'reloadBridge' }));
      return this.current.link === 'connected';
    }
    if (!this.bridge || this.bridge.readyState !== WebSocket.OPEN) return false;
    this.bridge.send(JSON.stringify({ type: 'reload' }));
    return true;
  }

  /**
   * Tells the other front ends that a new version was installed, so they can
   * offer to restart. They receive it as an `updated` event with the version.
   */
  announceUpdate(version: string): void {
    if (!VERSION.test(version)) return;
    if (this.mode === 'controller') this.upstream?.send(JSON.stringify({ type: 'announce', version }));
    else if (this.mode === 'hub') this.broadcast({ type: 'updated', version });
  }

  // ------------------------------------------------------------------ hub

  private tryHub(): void {
    const { port } = this.options;
    const server = http.createServer((_req, res) => {
      res.writeHead(426, { 'Content-Type': 'text/plain' });
      res.end('WebSocket only');
    });

    server.once('error', (error: NodeJS.ErrnoException) => {
      server.close();
      if (this.disposed) return;
      if (error.code === 'EADDRINUSE') {
        void this.tryController();
      } else {
        this.log(`cannot listen on 127.0.0.1:${port}: ${error.message}`);
        this.update({ link: 'error', error: 'port_unavailable', player: null, pairingCode: null, bridgeVersion: null });
        this.restartLater(5000);
      }
    });

    server.listen(port, '127.0.0.1', () => {
      if (this.disposed) {
        server.close();
        return;
      }
      this.server = server;
      this.mode = 'hub';
      this.failures = 0;
      this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
      server.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket, head));
      this.sweepTimer = setInterval(() => this.sweep(), 30000);
      this.log(`listening on 127.0.0.1:${port}`);
      this.update({ link: 'waiting', pairingCode: null, player: null, error: null, bridgeVersion: null });
    });
  }

  private onUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const origin = req.headers.origin;
    const host = String(req.headers.host ?? '');
    const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
    // Web pages always send an Origin. Only the Chrome extension (or another
    // VS Code window, which sends none) may connect.
    const originOk = origin === undefined || origin.startsWith('chrome-extension://');
    if (!hostOk || !originOk || !this.wss) {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, origin));
  }

  private onConnection(ws: WebSocket, origin: string | undefined): void {
    const peer: Peer = { role: 'new', lastSeen: Date.now(), version: null };
    this.peers.set(ws, peer);
    const helloTimer = setTimeout(() => {
      if (peer.role === 'new') ws.close(4000, 'no hello');
    }, 5000);

    ws.on('error', () => undefined);
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.peers.delete(ws);
      if (this.pairing?.ws === ws) {
        clearTimeout(this.pairing.timer);
        this.pairing = null;
        this.update({ link: this.bridge ? 'connected' : 'waiting', pairingCode: null });
      }
      if (this.bridge === ws) this.bridgeGone();
      for (const [id, relay] of this.relays) {
        if (relay.controller === ws) {
          clearTimeout(relay.timer);
          this.relays.delete(id);
        }
      }
    });
    ws.on('message', (raw) => {
      peer.lastSeen = Date.now();
      const message = parse(raw);
      if (!message) return;
      switch (peer.role) {
        case 'new':
          void this.onHello(ws, peer, origin, message);
          break;
        case 'bridge':
          if (this.bridge === ws) this.onBridgeMessage(message);
          break;
        case 'controller':
          this.onControllerMessage(ws, message);
          break;
        default:
          break; // still checking the token, or waiting for approval
      }
    });
  }

  private async onHello(ws: WebSocket, peer: Peer, origin: string | undefined, message: Record<string, unknown>): Promise<void> {
    if (message.type !== 'hello') {
      ws.close(4000, 'expected hello');
      return;
    }
    peer.role = 'checking';
    if (typeof message.version === 'string' && VERSION.test(message.version)) peer.version = message.version;
    const valid = typeof message.token === 'string' && sameSecret(message.token, await this.options.getToken());
    if (ws.readyState !== WebSocket.OPEN) return;

    if (message.role === 'controller') {
      if (origin !== undefined || !valid) {
        ws.close(4001, 'unauthorized');
        return;
      }
      peer.role = 'controller';
      ws.send(JSON.stringify({ type: 'welcome' }));
      ws.send(JSON.stringify({ type: 'session', session: this.current }));
      return;
    }

    if (message.role === 'bridge') {
      if (origin === undefined) {
        ws.close(4001, 'unauthorized');
        return;
      }
      if (valid) {
        this.acceptBridge(ws);
      } else if (this.bridge) {
        ws.close(4002, 'busy');
      } else {
        this.startPairing(ws, peer);
      }
      return;
    }

    ws.close(4000, 'unknown role');
  }

  private startPairing(ws: WebSocket, peer: Peer): void {
    if (this.pairing) {
      clearTimeout(this.pairing.timer);
      this.deny(this.pairing.ws);
    }
    peer.role = 'pairing';
    const code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const timer = setTimeout(() => {
      if (this.pairing?.ws !== ws) return;
      this.pairing = null;
      this.deny(ws);
      this.update({ link: this.bridge ? 'connected' : 'waiting', pairingCode: null });
    }, this.options.pairingTimeoutMs ?? 120000);
    this.pairing = { ws, code, timer };
    ws.send(JSON.stringify({ type: 'pair', code }));
    this.log('Chrome extension asked to connect');
    this.update({ link: 'pairing', pairingCode: code });
  }

  private deny(ws: WebSocket): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'denied' }));
      ws.close(4004, 'denied');
    }
  }

  private acceptBridge(ws: WebSocket): void {
    const peer = this.peers.get(ws);
    if (!peer) return;
    if (this.bridge && this.bridge !== ws) {
      const old = this.bridge;
      this.bridge = null;
      old.close(4003, 'replaced');
    }
    peer.role = 'bridge';
    this.bridge = ws;
    ws.send(JSON.stringify({ type: 'welcome' }));
    this.log('Chrome extension connected');
    this.update({ link: 'connected', pairingCode: null, player: null, error: null, bridgeVersion: peer.version });
  }

  private bridgeGone(): void {
    this.bridge = null;
    this.log('Chrome extension disconnected');
    this.failAll(new Error(NOT_CONNECTED));
    for (const [id, relay] of this.relays) {
      clearTimeout(relay.timer);
      sendTo(relay.controller, { type: 'result', id: relay.id, ok: false, error: NOT_CONNECTED });
      this.relays.delete(id);
    }
    this.update({ link: this.pairing ? 'pairing' : 'waiting', player: null, bridgeVersion: null });
  }

  private onBridgeMessage(message: Record<string, unknown>): void {
    switch (message.type) {
      case 'state':
        this.update({ player: normalizePlayer(message.state) });
        break;
      case 'progress': {
        const progress = normalizeProgress(message);
        this.applyProgress(progress);
        this.broadcast({ type: 'progress', ...progress });
        break;
      }
      case 'result': {
        const id = Number(message.id);
        const relay = this.relays.get(id);
        if (relay) {
          clearTimeout(relay.timer);
          this.relays.delete(id);
          sendTo(relay.controller, { type: 'result', id: relay.id, ok: !!message.ok, data: message.data, error: message.error });
        } else {
          this.settle(id, message);
        }
        break;
      }
      default:
        break; // ping
    }
  }

  private onControllerMessage(ws: WebSocket, message: Record<string, unknown>): void {
    if (message.type === 'pair') {
      this.respondPairing(!!message.allow);
      return;
    }
    if (message.type === 'reloadBridge') {
      this.reloadBridge();
      return;
    }
    if (message.type === 'announce') {
      // Passed on to this window and to every other controller.
      if (typeof message.version === 'string' && VERSION.test(message.version)) {
        this.emit('updated', message.version);
        this.broadcast({ type: 'updated', version: message.version }, ws);
      }
      return;
    }
    if (message.type !== 'cmd') return;
    const id = Number(message.id);
    if (!this.bridge || this.bridge.readyState !== WebSocket.OPEN) {
      sendTo(ws, { type: 'result', id, ok: false, error: NOT_CONNECTED });
      return;
    }
    const relayId = ++this.seq;
    const timer = setTimeout(() => {
      this.relays.delete(relayId);
      sendTo(ws, { type: 'result', id, ok: false, error: TIMEOUT });
    }, this.options.commandTimeoutMs ?? 15000);
    this.relays.set(relayId, { controller: ws, id, timer });
    this.bridge.send(JSON.stringify({ type: 'cmd', id: relayId, name: String(message.name), args: message.args ?? null }));
  }

  private broadcast(message: unknown, except?: WebSocket): void {
    const json = JSON.stringify(message);
    for (const [ws, peer] of this.peers) {
      if (ws !== except && peer.role === 'controller' && ws.readyState === WebSocket.OPEN) ws.send(json);
    }
  }

  /** Drops connections that have been silent for too long (a hung browser, a sleeping laptop). */
  private sweep(): void {
    const now = Date.now();
    for (const [ws, peer] of this.peers) {
      if (peer.role === 'bridge' && now - peer.lastSeen > 75000) ws.terminate();
    }
  }

  // ----------------------------------------------------------- controller

  private async tryController(): Promise<void> {
    const { port } = this.options;
    const token = await this.options.getToken();
    if (this.disposed) return;

    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { handshakeTimeout: 3000, maxPayload: MAX_PAYLOAD });
    let welcomed = false;

    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'controller', token })));
    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      const message = parse(raw);
      if (!message) return;
      if (message.type === 'welcome') {
        welcomed = true;
        this.mode = 'controller';
        this.upstream = ws;
        this.failures = 0;
        this.log(`joined the hub on 127.0.0.1:${port}`);
        return;
      }
      if (!welcomed) return;
      if (message.type === 'session') {
        this.current = normalizeSession(message.session);
        this.emit('session', this.current);
      } else if (message.type === 'progress') {
        this.applyProgress(normalizeProgress(message));
      } else if (message.type === 'result') {
        this.settle(Number(message.id), message);
      } else if (message.type === 'updated') {
        if (typeof message.version === 'string' && VERSION.test(message.version)) this.emit('updated', message.version);
      }
    });
    ws.on('close', () => {
      if (this.upstream === ws) this.upstream = null;
      this.mode = 'none';
      this.failAll(new Error(NOT_CONNECTED));
      if (this.disposed) return;
      if (welcomed) {
        // The hub window closed. Race the other windows for the port.
        this.update({ link: 'starting', pairingCode: null, player: null, error: null, bridgeVersion: null });
        this.restartLater(100 + Math.random() * 600);
        return;
      }
      this.failures++;
      if (this.failures >= 3) {
        this.update({
          link: 'error',
          pairingCode: null,
          player: null,
          bridgeVersion: null,
          error: 'port_in_use',
        });
      }
      this.restartLater(this.failures >= 3 ? 5000 : 300 + Math.random() * 500);
    });
  }

  // --------------------------------------------------------------- shared

  private restartLater(delay: number): void {
    if (this.disposed) return;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, delay);
  }

  private update(patch: Partial<Session>): void {
    this.current = { ...this.current, ...patch };
    this.emit('session', this.current);
    if (this.mode === 'hub') this.broadcast({ type: 'session', session: this.current });
  }

  private applyProgress(progress: Progress): void {
    if (this.current.player) {
      this.current = { ...this.current, player: { ...this.current.player, ...progress } };
    }
    this.emit('progress', progress);
  }

  private settle(id: number, message: Record<string, unknown>): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.data ?? null);
    else entry.reject(new Error(errorCode(message.error)));
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private log(message: string): void {
    this.options.log?.(message);
  }
}

// ------------------------------------------------------------------ helpers

function parse(raw: RawData): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw.toString());
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Only short lowercase codes are let through; anything else becomes a generic failure. */
function errorCode(value: unknown): string {
  return typeof value === 'string' && /^[a-z][a-z_]{0,40}$/.test(value) ? value : 'command_failed';
}

function sendTo(ws: WebSocket, message: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function sameSecret(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Everything that arrives over the socket is rebuilt field by field, so the
// rest of the extension can rely on the types.

// Control characters (which a terminal would obey, e.g. escape sequences) and
// invisible direction overrides (which can make text read differently from
// what it is) are removed from every piece of text that comes from outside.
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function safeText(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.replace(UNSAFE_CHARACTERS, ' ').slice(0, max) : '';
}

/** YouTube ids are letters, digits, "-" and "_"; anything else is dropped. */
export function safeId(value: unknown, max = 128): string {
  return typeof value === 'string' && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value) ? value : '';
}

function str(value: unknown, max = 300): string {
  return safeText(value, max);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') && value.length < 2000 ? value : null;
}

function normalizeProgress(input: unknown): Progress {
  const p = (input ?? {}) as Record<string, unknown>;
  return { positionSec: Math.max(0, num(p.positionSec)), playing: !!p.playing, buffering: !!p.buffering };
}

function normalizeTrack(input: unknown): Track | null {
  if (!input || typeof input !== 'object') return null;
  const t = input as Record<string, unknown>;
  const videoId = safeId(t.videoId, 64);
  if (!videoId) return null;
  const like = str(t.likeStatus, 16);
  return {
    videoId,
    title: str(t.title),
    artist: str(t.artist),
    album: str(t.album) || null,
    thumbnail: httpsUrl(t.thumbnail),
    durationSec: Math.max(0, num(t.durationSec)),
    likeStatus: (['LIKE', 'DISLIKE', 'INDIFFERENT'].includes(like) ? like : 'UNKNOWN') as LikeStatus,
  };
}

function normalizeQueue(input: unknown): QueueItem[] {
  if (!Array.isArray(input)) return [];
  const out: QueueItem[] = [];
  for (const raw of input.slice(0, 500)) {
    if (!raw || typeof raw !== 'object') continue;
    const q = raw as Record<string, unknown>;
    out.push({
      index: Math.max(0, Math.trunc(num(q.index, out.length))),
      videoId: safeId(q.videoId, 64),
      title: str(q.title),
      artist: str(q.artist),
      duration: str(q.duration, 16),
      thumbnail: httpsUrl(q.thumbnail),
      selected: !!q.selected,
      automix: !!q.automix,
    });
  }
  return out;
}

export function normalizePlayer(input: unknown): PlayerState | null {
  if (!input || typeof input !== 'object') return null;
  const p = input as Record<string, unknown>;
  const repeat = str(p.repeat, 8);
  const source = (p.source ?? {}) as Record<string, unknown>;
  return {
    track: normalizeTrack(p.track),
    ...normalizeProgress(p),
    adPlaying: !!p.adPlaying,
    volume: Math.min(100, Math.max(0, Math.round(num(p.volume)))),
    muted: !!p.muted,
    repeat: (['ALL', 'ONE'].includes(repeat) ? repeat : 'NONE') as RepeatMode,
    queue: normalizeQueue(p.queue),
    playlistId: safeId(p.playlistId, 128) || null,
    autoplay: typeof p.autoplay === 'boolean' ? p.autoplay : null,
    source: { hook: !!source.hook, store: !!source.store },
  };
}

function normalizeSession(input: unknown): Session {
  const s = (input ?? {}) as Record<string, unknown>;
  const link = str(s.link, 16);
  return {
    link: (['starting', 'waiting', 'pairing', 'connected', 'error'].includes(link) ? link : 'starting') as Session['link'],
    pairingCode: /^\d{4}$/.test(str(s.pairingCode, 8)) ? str(s.pairingCode, 8) : null,
    player: normalizePlayer(s.player),
    error: s.error ? errorCode(s.error) : null,
    bridgeVersion: typeof s.bridgeVersion === 'string' && VERSION.test(s.bridgeVersion) ? s.bridgeVersion : null,
  };
}

// End-to-end test of the connection layer with a fake Chrome extension.
// Run with: npm run build && npm test

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import net from 'node:net';

const require = createRequire(import.meta.url);
const { Link } = require('../dist/link.js');
const { WebSocket } = require('ws');

const TOKEN = 'test-token-' + Math.random().toString(36).slice(2);
const EXTENSION_ORIGIN = 'chrome-extension://abcdefghijklmnop';

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(check, label, timeout = 4000) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

function makeLink(port) {
  return new Link({ port, getToken: async () => TOKEN, commandTimeoutMs: 1500 });
}

/** A stand-in for the Chrome extension's service worker. */
function fakeBridge(port, token, origin = EXTENSION_ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
  const bridge = { ws, messages: [], closed: null, opened: false };
  ws.on('open', () => {
    bridge.opened = true;
    ws.send(JSON.stringify({ type: 'hello', role: 'bridge', token, version: 'test' }));
  });
  ws.on('message', (raw) => bridge.messages.push(JSON.parse(raw.toString())));
  ws.on('close', (code) => (bridge.closed = code));
  ws.on('error', () => (bridge.closed = bridge.closed ?? -1));
  bridge.find = (type) => bridge.messages.find((m) => m.type === type);
  bridge.send = (message) => ws.send(JSON.stringify(message));
  return bridge;
}

const sampleState = {
  track: {
    videoId: 'abc123',
    title: '<img src=x onerror=alert(1)>',
    artist: 'Artist',
    album: 'Album',
    thumbnail: 'javascript:alert(1)',
    durationSec: 200,
    likeStatus: 'LIKE',
  },
  playing: true,
  buffering: false,
  adPlaying: false,
  positionSec: 12.5,
  volume: 250,
  muted: false,
  repeat: 'ALL',
  queue: [
    { index: 0, videoId: 'abc123', title: 'One', artist: 'A', duration: '3:20', thumbnail: 'https://lh3.googleusercontent.com/x', selected: true, automix: false },
    { index: 1, videoId: 'def456', title: 'Two', artist: 'B', duration: '4:00', thumbnail: 'http://insecure.example/x', selected: false, automix: true },
  ],
  playlistId: 'PL1',
  source: { hook: true, store: true },
};

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(`ok    ${name}`);
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${error.message}`);
    process.exitCode = 1;
  }
}

const port = await freePort();
const hub = makeLink(port);
hub.start();
let bridge;
let token;
let second;

await step('first window becomes the hub and waits', async () => {
  await waitFor(() => hub.session.link === 'waiting', 'waiting');
  assert.equal(hub.role, 'hub');
});

await step('a web page origin is refused', async () => {
  const page = fakeBridge(port, null, 'https://evil.example');
  await waitFor(() => page.closed !== null, 'page closed');
  assert.equal(page.opened, false);
});

await step('a client without an Origin cannot act as the Chrome extension', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let closed = null;
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'bridge', token: TOKEN })));
  ws.on('close', (code) => (closed = code));
  await waitFor(() => closed !== null, 'closed');
  assert.equal(closed, 4001);
});

await step('a controller with a wrong token is refused', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let closed = null;
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'controller', token: 'wrong' })));
  ws.on('close', (code) => (closed = code));
  await waitFor(() => closed !== null, 'closed');
  assert.equal(closed, 4001);
});

await step('an unknown Chrome extension must be approved; denial closes it', async () => {
  const denied = fakeBridge(port, null);
  const pair = await waitFor(() => denied.find('pair'), 'pair code');
  assert.match(pair.code, /^\d{4}$/);
  await waitFor(() => hub.session.link === 'pairing', 'pairing');
  assert.equal(hub.session.pairingCode, pair.code);
  assert.equal(denied.find('welcome'), undefined);
  hub.respondPairing(false);
  await waitFor(() => denied.closed !== null, 'denied closed');
  assert.ok(denied.find('denied'));
  assert.equal(hub.session.link, 'waiting');
});

await step('approval hands out the token and connects', async () => {
  bridge = fakeBridge(port, 'stale-token');
  await waitFor(() => bridge.find('pair'), 'pair code');
  hub.respondPairing(true);
  const paired = await waitFor(() => bridge.find('paired'), 'paired');
  token = paired.token;
  assert.equal(token, TOKEN);
  await waitFor(() => bridge.find('welcome'), 'welcome');
  await waitFor(() => hub.session.link === 'connected', 'connected');
});

await step('player state arrives cleaned up', async () => {
  bridge.send({ type: 'state', state: sampleState });
  const player = await waitFor(() => hub.session.player, 'player');
  assert.equal(player.track.title, '<img src=x onerror=alert(1)>'); // kept as plain text
  assert.equal(player.track.thumbnail, null); // non-https dropped
  assert.equal(player.volume, 100); // clamped
  assert.equal(player.queue.length, 2);
  assert.equal(player.queue[1].thumbnail, null);
  assert.equal(player.repeat, 'ALL');
});

await step('progress updates the position', async () => {
  let seen = null;
  hub.on('progress', (p) => (seen = p));
  bridge.send({ type: 'progress', positionSec: 42, playing: false, buffering: false });
  await waitFor(() => seen, 'progress event');
  assert.equal(hub.session.player.positionSec, 42);
  assert.equal(hub.session.player.playing, false);
});

await step('a command reaches the Chrome extension and its result comes back', async () => {
  const promise = hub.send('search', { query: 'hello' });
  const cmd = await waitFor(() => bridge.messages.find((m) => m.type === 'cmd' && m.name === 'search'), 'cmd');
  assert.deepEqual(cmd.args, { query: 'hello' });
  bridge.send({ type: 'result', id: cmd.id, ok: true, data: [{ videoId: 'x' }] });
  assert.deepEqual(await promise, [{ videoId: 'x' }]);
});

await step('a failed command rejects with its error code', async () => {
  const promise = hub.send('queueRemove', { index: 99 });
  const cmd = await waitFor(() => bridge.messages.find((m) => m.type === 'cmd' && m.name === 'queueRemove'), 'cmd');
  bridge.send({ type: 'result', id: cmd.id, ok: false, error: 'invalid_queue_index' });
  await assert.rejects(promise, /^Error: invalid_queue_index$/);
});

await step('anything that is not a short code becomes a generic failure', async () => {
  const promise = hub.send('toggleLike');
  const cmd = await waitFor(() => bridge.messages.find((m) => m.type === 'cmd' && m.name === 'toggleLike'), 'cmd');
  bridge.send({ type: 'result', id: cmd.id, ok: false, error: '<b>Some long text from elsewhere</b>' });
  await assert.rejects(promise, /^Error: command_failed$/);
});

await step('an unanswered command times out', async () => {
  await assert.rejects(hub.send('next'), /^Error: timeout$/);
});

await step('a second window joins as a controller and sees the same player', async () => {
  second = makeLink(port);
  second.start();
  await waitFor(() => second.role === 'controller', 'controller role');
  await waitFor(() => second.session.player, 'mirrored player');
  assert.equal(second.session.link, 'connected');
  assert.equal(second.session.player.track.videoId, 'abc123');
});

await step('the second window can run commands through the hub', async () => {
  const promise = second.send('playPause');
  const cmd = await waitFor(() => bridge.messages.find((m) => m.type === 'cmd' && m.name === 'playPause'), 'cmd');
  bridge.send({ type: 'result', id: cmd.id, ok: true, data: null });
  assert.equal(await promise, null);
});

await step('state changes reach the second window', async () => {
  bridge.send({ type: 'state', state: { ...sampleState, track: { ...sampleState.track, videoId: 'zzz999' } } });
  await waitFor(() => second.session.player?.track?.videoId === 'zzz999', 'mirrored change');
});

await step('the Chrome extension version is known to every window', async () => {
  assert.equal(hub.session.bridgeVersion, null, 'a version that does not look like one is not passed on');
  const versioned = new WebSocket(`ws://127.0.0.1:${port}`, { origin: EXTENSION_ORIGIN });
  const received = [];
  versioned.on('open', () => versioned.send(JSON.stringify({ type: 'hello', role: 'bridge', token, version: '1.4.2' })));
  versioned.on('message', (raw) => received.push(JSON.parse(raw.toString())));
  await waitFor(() => hub.session.bridgeVersion === '1.4.2', 'version on the hub');
  await waitFor(() => second.session.bridgeVersion === '1.4.2', 'version on the second window');
  // The newer connection replaced the old stand-in; keep using the new one below.
  bridge = { ws: versioned, messages: received, send: (message) => versioned.send(JSON.stringify(message)), find: (type) => received.find((m) => m.type === type), get closed() { return versioned.readyState === 3 ? 1 : null; } };
  bridge.send({ type: 'state', state: sampleState });
});

await step('either window can ask the Chrome extension to reload itself', async () => {
  assert.equal(hub.reloadBridge(), true);
  await waitFor(() => bridge.messages.filter((m) => m.type === 'reload').length === 1, 'reload from the hub');
  assert.equal(second.reloadBridge(), true);
  await waitFor(() => bridge.messages.filter((m) => m.type === 'reload').length === 2, 'reload through the hub');
  assert.deepEqual(bridge.messages.filter((m) => m.type === 'reload'), [{ type: 'reload' }, { type: 'reload' }], 'the request carries nothing but its name');
});

await step('an update announced by one window reaches the others', async () => {
  const seen = { hub: [], second: [] };
  hub.on('updated', (version) => seen.hub.push(version));
  second.on('updated', (version) => seen.second.push(version));
  second.announceUpdate('2.0.0');
  await waitFor(() => seen.hub.length === 1, 'announcement on the hub');
  assert.deepEqual(seen, { hub: ['2.0.0'], second: [] }, 'the one who announced is not told back');
  hub.announceUpdate('2.1.0');
  await waitFor(() => seen.second.length === 1, 'announcement on the second window');
  assert.deepEqual(seen.second, ['2.1.0']);
  hub.announceUpdate('not a version; rm -rf');
  second.announceUpdate('<b>9</b>');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(seen, { hub: ['2.0.0'], second: ['2.1.0'] }, 'only something that looks like a version is passed on');
});

await step('when the hub window closes, the other window takes over', async () => {
  hub.dispose();
  await waitFor(() => bridge.closed !== null, 'bridge dropped');
  await waitFor(() => second.role === 'hub', 'takeover');
  await waitFor(() => second.session.link === 'waiting', 'waiting again');
});

await step('the Chrome extension reconnects with its saved token, no approval needed', async () => {
  const again = fakeBridge(port, token);
  await waitFor(() => again.find('welcome'), 'welcome');
  assert.equal(again.find('pair'), undefined);
  await waitFor(() => second.session.link === 'connected', 'connected');
  again.ws.close();
  await waitFor(() => second.session.link === 'waiting', 'waiting after bridge left');
  assert.equal(second.session.player, null);
});

await step('commands fail cleanly when nothing is connected', async () => {
  await assert.rejects(second.send('playPause'), /^Error: not_connected$/);
});

second?.dispose();
console.log(results.join('\n'));
setTimeout(() => process.exit(process.exitCode ?? 0), 100);

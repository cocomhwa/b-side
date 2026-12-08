// The sidebar webview and the messages it exchanges with the extension.

import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { uiLanguage } from './i18n';
import { safeId, safeText } from '../../core/link';
import { Lyrics, Page, Playlist, PlaylistTracks, Progress, SearchResponse, Session } from '../../core/protocol';

export interface PlaylistsState {
  items: Playlist[];
  loading: boolean;
  error: string | null;
}

/** Whether the lyrics are open in the sidebar, and how tall their box is (in pixels). */
export interface LyricsPrefs {
  open: boolean;
  height: number;
}

export const LYRICS_HEIGHT = { min: 63, max: 2000, initial: 210 };

/** Anything else than a sensible pair falls back to "closed, at the first height". */
export function toLyricsPrefs(value: unknown): LyricsPrefs {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const height = typeof v.height === 'number' && Number.isFinite(v.height) ? v.height : LYRICS_HEIGHT.initial;
  return { open: v.open === true, height: Math.round(Math.min(LYRICS_HEIGHT.max, Math.max(LYRICS_HEIGHT.min, height))) };
}

export interface ViewHost {
  session(): Session;
  playlists(): PlaylistsState;
  queuePreviewCount(): number;
  port(): number;
  command(name: string, args: unknown): void;
  search(query: string, params: string | null): Promise<SearchResponse>;
  playlistTracks(playlistId: string): Promise<PlaylistTracks>;
  page(pageId: string): Promise<Page>;
  /** Asks which playlist, then adds the song to it. */
  addToPlaylist(videoId: string, title: string): void;
  lyrics(videoId: string): Promise<Lyrics>;
  copyLyrics(videoId: string): void;
  lyricsPrefs(): LyricsPrefs;
  saveLyricsPrefs(prefs: LyricsPrefs): void;
  respondPairing(allow: boolean): void;
  refreshPlaylists(): void;
  openApp(): void;
  openGuide(): void;
}

/** Player commands the sidebar is allowed to send. */
const SIDEBAR_COMMANDS = new Set([
  'playPause',
  'next',
  'previous',
  'seek',
  'setVolume',
  'toggleMute',
  'toggleLike',
  'cycleRepeat',
  'shuffle',
  'playQueueIndex',
  'playVideo',
  'queueAdd',
  'queueClear',
  'setAutoplay',
]);

export class PlayerView implements vscode.WebviewViewProvider {
  static readonly viewType = 'bside.player';

  private view: vscode.WebviewView | undefined;
  private wantsSearchFocus = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly host: ViewHost,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((message) => this.onMessage(message));
    view.onDidDispose(() => {
      if (this.view === view) this.view = undefined;
    });
  }

  get visible(): boolean {
    return !!this.view?.visible;
  }

  postSession(session: Session): void {
    this.post({ type: 'session', session });
  }

  postProgress(progress: Progress): void {
    if (this.view?.visible) this.post({ type: 'progress', ...progress });
  }

  postPlaylists(playlists: PlaylistsState): void {
    this.post({ type: 'playlists', playlists });
  }

  postConfig(): void {
    this.post({ type: 'config', config: { queuePreviewCount: this.host.queuePreviewCount(), port: this.host.port(), lyrics: this.host.lyricsPrefs() } });
  }

  /** Says what an action led to, in the sidebar itself. False when the sidebar is not on screen to say it. */
  toast(text: string, tone: 'ok' | 'warn' | 'error'): boolean {
    if (!this.view?.visible) return false;
    this.post({ type: 'toast', text, tone });
    return true;
  }

  /** Opens a page (an album, an artist) in the sidebar: "Go to album" from the right-click menu. */
  openPage(pageId: string): void {
    this.post({ type: 'openPage', pageId });
  }

  /** Rebuilds the page so it comes up in the newly chosen language. */
  reload(): void {
    if (!this.view) return;
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    this.view.webview.html = this.html(this.view.webview, media);
  }

  async focusSearch(): Promise<void> {
    this.wantsSearchFocus = true;
    await vscode.commands.executeCommand(`${PlayerView.viewType}.focus`);
    if (this.view) {
      this.wantsSearchFocus = false;
      this.post({ type: 'focusSearch' });
    }
  }

  private post(message: unknown): void {
    void this.view?.webview.postMessage(message);
  }

  private onMessage(message: unknown): void {
    if (!message || typeof message !== 'object') return;
    const m = message as Record<string, unknown>;
    switch (m.type) {
      case 'ready':
        this.postConfig();
        this.postSession(this.host.session());
        this.postPlaylists(this.host.playlists());
        if (this.wantsSearchFocus) {
          this.wantsSearchFocus = false;
          this.post({ type: 'focusSearch' });
        }
        break;
      case 'cmd':
        if (typeof m.name === 'string' && SIDEBAR_COMMANDS.has(m.name)) this.host.command(m.name, m.args ?? null);
        break;
      case 'search': {
        const requestId = m.requestId;
        if (typeof m.query !== 'string') break;
        this.host.search(m.query.slice(0, 200), typeof m.params === 'string' ? m.params : null).then(
          ({ items, filters }) => this.post({ type: 'searchResults', requestId, items, filters }),
          (error: Error) => this.post({ type: 'searchResults', requestId, error: error.message }),
        );
        break;
      }
      case 'playlistTracks': {
        const requestId = m.requestId;
        const playlistId = m.playlistId;
        if (typeof playlistId !== 'string') break;
        this.host.playlistTracks(playlistId).then(
          ({ tracks, hasMore }) => this.post({ type: 'playlistTracks', requestId, playlistId, tracks, hasMore }),
          (error: Error) => this.post({ type: 'playlistTracks', requestId, playlistId, error: error.message }),
        );
        break;
      }
      case 'page': {
        const requestId = m.requestId;
        const pageId = m.pageId;
        if (typeof pageId !== 'string') break;
        this.host.page(pageId).then(
          (page) => this.post({ type: 'page', requestId, pageId, page }),
          (error: Error) => this.post({ type: 'page', requestId, pageId, error: error.message }),
        );
        break;
      }
      case 'addToPlaylist': {
        const videoId = safeId(m.videoId, 64);
        if (videoId) this.host.addToPlaylist(videoId, safeText(m.title, 120));
        break;
      }
      case 'lyrics': {
        const requestId = m.requestId;
        if (typeof m.videoId !== 'string') break;
        this.host.lyrics(m.videoId).then(
          ({ lyrics, source }) => this.post({ type: 'lyrics', requestId, lyrics, source }),
          (error: Error) => this.post({ type: 'lyrics', requestId, error: error.message }),
        );
        break;
      }
      case 'copyLyrics':
        if (typeof m.videoId === 'string') this.host.copyLyrics(m.videoId);
        break;
      case 'lyricsPrefs':
        this.host.saveLyricsPrefs(toLyricsPrefs(m));
        break;
      case 'pair':
        this.host.respondPairing(m.allow === true);
        break;
      case 'refreshPlaylists':
        this.host.refreshPlaylists();
        break;
      case 'openApp':
        this.host.openApp();
        break;
      case 'guide':
        this.host.openGuide();
        break;
      default:
        break;
    }
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.js'));
    const strings = webview.asWebviewUri(vscode.Uri.joinPath(media, 'strings.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.css'));
    // Scripts: only ours. Images: only Google's artwork hosts. Nothing else loads.
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      'img-src https://*.googleusercontent.com https://*.ytimg.com https://*.ggpht.com',
    ].join('; ');
    return `<!doctype html>
<html lang="${uiLanguage()}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${style}">
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${strings}"></script>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}

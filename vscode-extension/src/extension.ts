import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { httpsUrl, Link } from './link';
import { openMusicApp } from './launcher';
import { Playlist, SearchResult, Session } from './protocol';
import { StatusBar } from './statusBar';
import { PlayerView, PlaylistsState } from './view';

const TOKEN_KEY = 'bside.token';
const PLAYLISTS_KEY = 'bside.playlists';
const LIKED_PLAYLIST: Playlist = { id: 'LM', title: '좋아요 표시한 음악', subtitle: '', thumbnail: null };

/** What VS Code passes to a command run from the sidebar's right-click menu. */
interface MenuContext {
  webviewSection?: string;
  index?: number;
  videoId?: string;
  playlistId?: string;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('B-Side');
  const settings = () => vscode.workspace.getConfiguration('bside');
  const log = (message: string) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);

  // The secret the Chrome extension must present. Kept in the OS keychain.
  // `knownToken` is the value this window last saw, so that our own first
  // write is not mistaken for a reset (see secrets.onDidChange below).
  let knownToken: string | undefined;

  async function getToken(): Promise<string> {
    const existing = await context.secrets.get(TOKEN_KEY);
    if (existing) {
      knownToken = existing;
      return existing;
    }
    const created = crypto.randomBytes(32).toString('hex');
    knownToken = created;
    await context.secrets.store(TOKEN_KEY, created);
    // Another window may have stored one at the same moment; use whichever won.
    knownToken = (await context.secrets.get(TOKEN_KEY)) ?? created;
    return knownToken;
  }

  let link: Link | undefined;
  let playlists: PlaylistsState = {
    items: withLiked(toPlaylists(context.globalState.get(PLAYLISTS_KEY))),
    loading: false,
    error: null,
  };
  let playlistsLoaded = false;
  let promptedCode: string | null = null;

  const statusBar = new StatusBar();
  statusBar.setEnabled(settings().get('statusBar', true));

  function run(name: string, args?: unknown): void {
    if (!link) return;
    link.send(name, args).catch((error: Error) => {
      vscode.window.setStatusBarMessage(`B-Side: ${error.message}`, 4000);
    });
  }

  async function refreshPlaylists(): Promise<void> {
    if (!link) return;
    playlists = { ...playlists, loading: true, error: null };
    view.postPlaylists(playlists);
    try {
      const items = withLiked(toPlaylists(await link.send('getPlaylists')));
      playlists = { items, loading: false, error: null };
      await context.globalState.update(PLAYLISTS_KEY, items);
    } catch (error) {
      log(`playlists: ${(error as Error).message}`);
      playlists = {
        ...playlists,
        loading: false,
        error: playlists.items.length > 1 ? null : `재생목록을 불러오지 못했습니다. ${(error as Error).message}`,
      };
    }
    view.postPlaylists(playlists);
  }

  const view = new PlayerView(context.extensionUri, {
    session: () => link?.session ?? { link: 'starting', pairingCode: null, player: null, error: null },
    playlists: () => playlists,
    queuePreviewCount: () => settings().get('queuePreviewCount', 5),
    command: run,
    search: async (query) => {
      if (!link) return [];
      return toSearchResults(await link.send('search', { query }));
    },
    respondPairing: (allow) => link?.respondPairing(allow),
    refreshPlaylists: () => void refreshPlaylists(),
    openApp: () => void openMusicApp(),
    openGuide: () => {
      const guide = vscode.Uri.joinPath(context.extensionUri, 'media', 'guide.md');
      void vscode.commands.executeCommand('markdown.showPreview', guide);
    },
  });

  async function promptPairing(code: string): Promise<void> {
    const choice = await vscode.window.showInformationMessage(
      `Chrome 확장 프로그램이 YouTube Music 연결을 요청했습니다. Chrome의 확장 프로그램 아이콘에 표시된 코드가 ${code}와 같으면 허용하세요.`,
      '허용',
      '거부',
    );
    if (choice && link?.session.pairingCode === code) link.respondPairing(choice === '허용');
  }

  function onSession(session: Session): void {
    view.postSession(session);
    statusBar.update(session);

    if (session.link === 'connected' && session.player) {
      if (!playlistsLoaded) {
        playlistsLoaded = true;
        void refreshPlaylists();
      }
    } else if (session.link !== 'connected') {
      playlistsLoaded = false;
    }

    if (session.link === 'pairing' && session.pairingCode) {
      if (session.pairingCode !== promptedCode && vscode.window.state.focused) {
        promptedCode = session.pairingCode;
        void promptPairing(session.pairingCode);
      }
    } else {
      promptedCode = null;
    }
  }

  function startLink(): void {
    link?.dispose();
    const created = new Link({ port: settings().get('port', 47821), getToken, log });
    link = created;
    created.on('session', onSession);
    created.on('progress', (progress) => {
      view.postProgress(progress);
      statusBar.setPlaying(progress.playing);
    });
    created.start();
    onSession(created.session);
  }

  function currentVideoId(): string | null {
    return link?.session.player?.track?.videoId ?? null;
  }

  async function copy(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage('링크를 복사했습니다', 2500);
  }

  const commands: Record<string, (arg?: MenuContext) => unknown> = {
    'bside.playPause': () => run('playPause'),
    'bside.next': () => run('next'),
    'bside.previous': () => run('previous'),
    'bside.toggleLike': () => run('toggleLike'),
    'bside.volumeUp': () => run('volumeBy', { delta: 10 }),
    'bside.volumeDown': () => run('volumeBy', { delta: -10 }),
    'bside.toggleMute': () => run('toggleMute'),
    'bside.shuffle': () => run('shuffle'),
    'bside.cycleRepeat': () => run('cycleRepeat'),
    'bside.search': () => view.focusSearch(),
    'bside.refresh': () => refreshPlaylists(),
    'bside.openApp': () => openMusicApp(),
    'bside.showLog': () => output.show(),
    'bside.copyLink': () => {
      const videoId = currentVideoId();
      if (videoId) return copy(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
      vscode.window.setStatusBarMessage('재생 중인 곡이 없습니다', 2500);
      return undefined;
    },
    'bside.resetPairing': async () => {
      const choice = await vscode.window.showWarningMessage(
        'Chrome 확장 프로그램과의 연결을 초기화할까요? 다음 연결 때 다시 승인해야 합니다.',
        { modal: true },
        '초기화',
      );
      // Deleting the secret restarts the connection in every window (see onDidChange below).
      if (choice === '초기화') await context.secrets.delete(TOKEN_KEY);
    },
    'bside.ctx.play': (arg) => {
      if (!arg) return;
      if (arg.webviewSection === 'playlist' && arg.playlistId) run('playVideo', { playlistId: arg.playlistId });
      else if (arg.webviewSection === 'searchItem' && arg.videoId) run('playVideo', { videoId: arg.videoId });
      else if (typeof arg.index === 'number') run('playQueueIndex', { index: arg.index });
    },
    'bside.ctx.playNext': (arg) => {
      if (arg?.videoId) run('queueAdd', { videoId: arg.videoId, where: 'next' });
    },
    'bside.ctx.addToQueue': (arg) => {
      if (arg?.videoId) run('queueAdd', { videoId: arg.videoId, where: 'end' });
    },
    'bside.ctx.removeFromQueue': (arg) => {
      if (typeof arg?.index === 'number') run('queueRemove', { index: arg.index });
    },
    'bside.ctx.copyLink': (arg) => {
      if (arg?.playlistId) return copy(`https://music.youtube.com/playlist?list=${encodeURIComponent(arg.playlistId)}`);
      const videoId = arg?.videoId || currentVideoId();
      if (videoId) return copy(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
      return undefined;
    },
  };

  for (const [id, handler] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  }

  context.subscriptions.push(
    output,
    statusBar,
    vscode.window.registerWebviewViewProvider(PlayerView.viewType, view, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('bside.port')) startLink();
      if (event.affectsConfiguration('bside.statusBar')) statusBar.setEnabled(settings().get('statusBar', true));
      if (event.affectsConfiguration('bside.queuePreviewCount')) view.postConfig();
    }),
    context.secrets.onDidChange(async (event) => {
      if (event.key !== TOKEN_KEY) return;
      // Restart only when the secret really changed under us (a reset, here or
      // in another window), which drops the Chrome extension until re-approved.
      const now = await context.secrets.get(TOKEN_KEY);
      if (now === knownToken) return;
      knownToken = now;
      startLink();
    }),
    { dispose: () => link?.dispose() },
  );

  startLink();
}

export function deactivate(): void {
  /* everything is released through context.subscriptions */
}

function text(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function toPlaylists(data: unknown): Playlist[] {
  if (!Array.isArray(data)) return [];
  const out: Playlist[] = [];
  for (const raw of data.slice(0, 300)) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const id = text(p.id, 128);
    if (!id) continue;
    out.push({ id, title: text(p.title) || '제목 없는 재생목록', subtitle: text(p.subtitle), thumbnail: httpsUrl(p.thumbnail) });
  }
  return out;
}

function withLiked(items: Playlist[]): Playlist[] {
  return items.some((item) => item.id === LIKED_PLAYLIST.id) ? items : [LIKED_PLAYLIST, ...items];
}

function toSearchResults(data: unknown): SearchResult[] {
  if (!Array.isArray(data)) return [];
  const out: SearchResult[] = [];
  for (const raw of data.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const videoId = text(r.videoId, 64);
    if (!videoId) continue;
    out.push({ videoId, title: text(r.title), subtitle: text(r.subtitle), thumbnail: httpsUrl(r.thumbnail) });
  }
  return out;
}

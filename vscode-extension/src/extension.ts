import * as vscode from 'vscode';
import { editorLanguage, errorText, languageChoice, LanguageChoice, t, uiLanguage } from './i18n';
import { Link, safeId, safeText } from '../../core/link';
import { addTargets, addToPlaylist, findMusic, musicPage, playlistTracks, songLinks, songLyrics } from '../../core/library';
import { toPlaylists } from '../../core/parse';
import { openMusicApp } from './launcher';
import { EMPTY_SESSION, Lyrics, Playlist, Session } from '../../core/protocol';
import { ensureToken, readToken, resetToken, watchToken } from '../../core/token';
import { StatusBar } from './statusBar';
import { PlayerView, PlaylistsState, toLyricsPrefs } from './view';

/** Where versions before 0.3 kept the token (VS Code's own secret storage). */
const LEGACY_TOKEN_KEY = 'bside.token';
const PLAYLISTS_KEY = 'bside.playlists';
const LYRICS_PREFS_KEY = 'bside.lyrics';
const LIKED_PLAYLIST_ID = 'LM';

/** What VS Code passes to a command run from the sidebar's right-click menu. */
interface MenuContext {
  webviewSection?: string;
  index?: number;
  videoId?: string;
  playlistId?: string;
  /** The song's title, for the question "add … to which playlist?". */
  title?: string;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('B-Side');
  const settings = () => vscode.workspace.getConfiguration('bside');
  const log = (message: string) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);

  // The secret the Chrome extension must present. It lives in a file only this
  // user can read (core/token.ts) so the terminal app shares the same approval.
  // `knownToken` is the value this window last saw, so a change made elsewhere
  // (a reset in another window or in the terminal) can be told apart.
  let knownToken: string | null = null;

  async function getToken(): Promise<string> {
    let token = await readToken();
    if (!token) {
      // First run of this version: carry over the token older versions kept in
      // VS Code's secret storage, so the Chrome extension stays approved.
      const legacy = await context.secrets.get(LEGACY_TOKEN_KEY);
      token = await ensureToken(legacy);
      if (legacy) await context.secrets.delete(LEGACY_TOKEN_KEY);
    }
    knownToken = token;
    return token;
  }

  let link: Link | undefined;
  let playlists: PlaylistsState = {
    // Older versions cached their own "Liked Music" entry; it is added fresh below.
    items: toPlaylists(context.globalState.get(PLAYLISTS_KEY), t('Untitled playlist')).filter(
      (item) => !(item.id === LIKED_PLAYLIST_ID && !item.thumbnail && !item.subtitle),
    ),
    loading: false,
    error: null,
  };
  // What the sidebar shows: the library plus "Liked Music", named in the current language.
  const shownPlaylists = (): PlaylistsState => ({ ...playlists, items: withLiked(playlists.items) });
  let playlistsLoaded = false;
  let promptedCode: string | null = null;

  const statusBar = new StatusBar();
  statusBar.setEnabled(settings().get('statusBar', true));

  function run(name: string, args?: unknown): void {
    if (!link) return;
    link.send(name, args).catch((error: Error) => {
      announce(errorText(error.message), 'error');
    });
  }

  async function refreshPlaylists(): Promise<void> {
    if (!link) return;
    playlists = { ...playlists, loading: true, error: null };
    view.postPlaylists(shownPlaylists());
    try {
      const items = toPlaylists(await link.send('getPlaylists'), t('Untitled playlist'));
      playlists = { items, loading: false, error: null };
      await context.globalState.update(PLAYLISTS_KEY, items);
    } catch (error) {
      log(`playlists: ${(error as Error).message}`);
      playlists = {
        ...playlists,
        loading: false,
        error: playlists.items.length > 0 ? null : t('Could not load playlists. {0}', errorText((error as Error).message)),
      };
    }
    view.postPlaylists(shownPlaylists());
  }

  /** Lyrics already fetched in this window, by song. */
  const lyricsSeen = new Map<string, Lyrics>();

  const view = new PlayerView(context.extensionUri, {
    session: () => link?.session ?? EMPTY_SESSION,
    playlists: shownPlaylists,
    queuePreviewCount: () => settings().get('queuePreviewCount', 5),
    port: () => settings().get('port', 47821),
    command: run,
    search: async (query, params) => {
      if (!link) return { items: [], filters: [] };
      try {
        return await findMusic(link, query, params);
      } catch (error) {
        throw new Error(errorText((error as Error).message));
      }
    },
    playlistTracks: async (playlistId) => {
      if (!link) return { tracks: [], hasMore: false };
      try {
        return await playlistTracks(link, playlistId);
      } catch (error) {
        throw new Error(errorText((error as Error).message));
      }
    },
    page: async (pageId) => {
      if (!link) throw new Error(errorText('not_connected'));
      try {
        return await musicPage(link, pageId);
      } catch (error) {
        throw new Error(errorText((error as Error).message));
      }
    },
    addToPlaylist: (videoId, title) => void saveToPlaylist(videoId, title),
    lyrics: async (videoId) => {
      const known = lyricsSeen.get(videoId);
      if (known) return known;
      if (!link) throw new Error(errorText('not_connected'));
      try {
        const found = await songLyrics(link, videoId);
        // Kept for the copy button, and so that going back to a song does not ask again.
        lyricsSeen.set(found.videoId, found);
        if (lyricsSeen.size > 30) lyricsSeen.delete(lyricsSeen.keys().next().value as string);
        return found;
      } catch (error) {
        throw new Error(errorText((error as Error).message));
      }
    },
    copyLyrics: (videoId) => {
      const text = lyricsSeen.get(videoId)?.lyrics;
      if (!text) return;
      void vscode.env.clipboard.writeText(text).then(() => announce(t('Lyrics copied')));
    },
    lyricsPrefs: () => toLyricsPrefs(context.globalState.get(LYRICS_PREFS_KEY)),
    saveLyricsPrefs: (prefs) => void context.globalState.update(LYRICS_PREFS_KEY, prefs),
    respondPairing: (allow) => link?.respondPairing(allow),
    refreshPlaylists: () => void refreshPlaylists(),
    openApp: () => void openMusicApp(),
    openGuide: () => {
      const file = uiLanguage() === 'ko' ? 'guide.ko.md' : 'guide.md';
      const guide = vscode.Uri.joinPath(context.extensionUri, 'media', file);
      void vscode.commands.executeCommand('markdown.showPreview', guide);
    },
  });

  /**
   * Says what an action led to ("Added to …", "Link copied", an error): in the
   * sidebar when it is on screen, where the action was taken and the person is
   * looking; in the status bar when the sidebar is closed.
   */
  function announce(text: string, tone: 'ok' | 'warn' | 'error' = 'ok'): void {
    if (!view.toast(text, tone)) vscode.window.setStatusBarMessage(`B-Side: ${text}`, 4000);
  }

  /**
   * Adds a song to a playlist: asks which one (the playlists YouTube Music
   * itself offers for the song), then adds it. Besides a like, this is the
   * only thing B-Side changes in the library, and it only ever adds.
   */
  async function saveToPlaylist(videoId: string, title: string): Promise<void> {
    if (!link) return;
    try {
      const targets = await addTargets(link, videoId);
      if (targets.length === 0) {
        announce(t('There is no playlist to add to yet. Create one in YouTube Music first.'), 'warn');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        targets.map((target) => ({ label: target.title, description: target.subtitle, id: target.id })),
        { title: t('Add to playlist'), placeHolder: title ? t('Add "{0}" to which playlist?', title) : t('Add the song to which playlist?') },
      );
      if (!picked || !link) return;
      const result = await addToPlaylist(link, videoId, picked.id);
      if (result.added) {
        announce(t('Added to {0}', picked.label));
      } else if (result.duplicate) {
        announce(t('Already in {0}; nothing was added', picked.label), 'warn');
      } else {
        // YouTube Music answered with something B-Side does not know. What it was made of goes in the log (B-Side: Show Log).
        log(`add to playlist: not added; the answer had: ${result.keys.join(', ') || 'nothing'}`);
        announce(errorText('playlist_add_failed'), 'error');
      }
      if (result.added) void refreshPlaylists();
    } catch (error) {
      announce(errorText((error as Error).message), 'error');
    }
  }

  /** "Go to album" and "Go to artist": finds the song's album or artist and opens that page in the sidebar. */
  async function goTo(kind: 'album' | 'artist', videoId: string | undefined | null): Promise<void> {
    if (!link || !videoId) return;
    try {
      const links = await songLinks(link, videoId);
      const pageId = kind === 'album' ? links.albumId : links.artistId;
      if (pageId) view.openPage(pageId);
      else announce(kind === 'album' ? t('This song is not on an album YouTube Music knows.') : t('YouTube Music has no artist page for this song.'), 'warn');
    } catch (error) {
      announce(errorText((error as Error).message), 'error');
    }
  }

  async function promptPairing(code: string): Promise<void> {
    const allow = t('Allow');
    const choice = await vscode.window.showInformationMessage(
      t('A Chrome extension wants to connect to B-Side. Allow it only if the Chrome extension icon shows the code {0}.', code),
      allow,
      t('Deny'),
    );
    if (choice && link?.session.pairingCode === code) link.respondPairing(choice === allow);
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

  // `bside update` installed a newer B-Side; it takes effect when the window reloads.
  let reloadOffered: string | null = null;
  async function offerReload(version: string): Promise<void> {
    const running = String(context.extension.packageJSON.version ?? '');
    if (version === running || version === reloadOffered) return;
    reloadOffered = version;
    const reload = t('Reload window');
    const choice = await vscode.window.showInformationMessage(t('B-Side {0} was installed. Reload this window to start using it.', version), reload);
    if (choice === reload) await vscode.commands.executeCommand('workbench.action.reloadWindow');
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
    created.on('updated', (version: string) => void offerReload(version));
    created.start();
    onSession(created.session);
  }

  function currentVideoId(): string | null {
    return link?.session.player?.track?.videoId ?? null;
  }

  async function copy(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
    announce(t('Link copied'));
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
    'bside.changeLanguage': async () => {
      const current = languageChoice();
      const editorName = editorLanguage() === 'ko' ? '한국어' : 'English';
      const items: Array<vscode.QuickPickItem & { value: LanguageChoice }> = [
        { value: 'auto', label: t('Auto'), description: t('Follow VS Code ({0})', editorName) },
        { value: 'en', label: 'English' },
        { value: 'ko', label: '한국어' },
      ];
      for (const item of items) {
        if (item.value === current) item.description = [item.description, t('current')].filter(Boolean).join(' · ');
      }
      const picked = await vscode.window.showQuickPick(items, { title: t('B-Side language'), placeHolder: t('Choose the language for the sidebar and notifications') });
      if (picked && picked.value !== current) {
        await vscode.workspace.getConfiguration('bside').update('language', picked.value, vscode.ConfigurationTarget.Global);
      }
    },
    'bside.copyLink': () => {
      const videoId = currentVideoId();
      if (videoId) return copy(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
      announce(t('Nothing is playing'), 'warn');
      return undefined;
    },
    'bside.resetPairing': async () => {
      const reset = t('Reset');
      const choice = await vscode.window.showWarningMessage(
        t('Reset the connection to the Chrome extension? You will have to approve it again the next time it connects.'),
        { modal: true },
        reset,
      );
      if (choice !== reset) return;
      // Other windows and the terminal app notice the new file and reconnect too.
      knownToken = await resetToken();
      startLink();
    },
    'bside.addToPlaylist': () => {
      const track = link?.session.player?.track;
      if (track) return saveToPlaylist(track.videoId, track.title);
      announce(t('Nothing is playing'), 'warn');
      return undefined;
    },
    'bside.clearQueue': () => run('queueClear'),
    'bside.toggleAutoplay': () => {
      const autoplay = link?.session.player?.autoplay;
      if (typeof autoplay === 'boolean') run('setAutoplay', { enabled: !autoplay });
    },
    'bside.ctx.addToPlaylist': (arg) => {
      const videoId = safeId(arg?.videoId, 64);
      return videoId ? saveToPlaylist(videoId, safeText(arg?.title, 120)) : undefined;
    },
    'bside.ctx.goToAlbum': (arg) => goTo('album', arg?.videoId ?? currentVideoId()),
    'bside.ctx.goToArtist': (arg) => goTo('artist', arg?.videoId ?? currentVideoId()),
    'bside.ctx.play': (arg) => {
      if (!arg) return;
      const inQueue = arg.webviewSection === 'queueItem' || arg.webviewSection === 'automixItem';
      if (inQueue) {
        if (typeof arg.index === 'number') run('playQueueIndex', { index: arg.index });
      } else if (arg.videoId) {
        // A song inside a playlist keeps the playlist as what plays next.
        run('playVideo', arg.playlistId ? { videoId: arg.videoId, playlistId: arg.playlistId } : { videoId: arg.videoId });
      } else if (arg.playlistId) {
        run('playVideo', { playlistId: arg.playlistId });
      }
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
      const inQueue = arg?.webviewSection === 'queueItem' || arg?.webviewSection === 'automixItem';
      const videoId = arg?.videoId || (arg?.playlistId ? null : currentVideoId());
      if (videoId) {
        const list = arg?.playlistId && !inQueue ? `&list=${encodeURIComponent(arg.playlistId)}` : '';
        return copy(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}${list}`);
      }
      if (arg?.playlistId) return copy(`https://music.youtube.com/playlist?list=${encodeURIComponent(arg.playlistId)}`);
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
      if (event.affectsConfiguration('bside.port')) {
        startLink();
        view.postConfig();
      }
      if (event.affectsConfiguration('bside.statusBar')) statusBar.setEnabled(settings().get('statusBar', true));
      if (event.affectsConfiguration('bside.queuePreviewCount')) view.postConfig();
      if (event.affectsConfiguration('bside.language')) {
        // The page reloads in the new language and asks for its data again.
        view.reload();
        statusBar.relocalize();
      }
    }),
    {
      // Restart when the token was replaced somewhere else (another window, the
      // terminal app), which drops the Chrome extension until it is approved again.
      dispose: watchToken(async () => {
        const now = await readToken();
        if (now === knownToken) return;
        knownToken = now;
        startLink();
      }),
    },
    { dispose: () => link?.dispose() },
  );

  startLink();
}

export function deactivate(): void {
  /* everything is released through context.subscriptions */
}

/** "Liked Music" always exists in YouTube Music, so it is listed even before the library loads. */
function withLiked(items: Playlist[]): Playlist[] {
  if (items.some((item) => item.id === LIKED_PLAYLIST_ID)) return items;
  return [{ id: LIKED_PLAYLIST_ID, title: t('Liked Music'), subtitle: '', thumbnail: null }, ...items];
}

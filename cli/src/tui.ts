// The full-screen terminal player: keeps a model up to date from the
// connection, draws it with render.ts, and turns key presses into commands.

import { errorText, Translate } from '../../core/i18n';
import { addTargets, addToPlaylist, findMusic, musicPage, playlistTracks, songLinks, songLyrics } from '../../core/library';
import { Link } from '../../core/link';
import { toPlaylists } from '../../core/parse';
import { AddTarget, Page, Playlist, Progress, SearchResult, Session } from '../../core/protocol';
import { watchToken } from '../../core/token';
import { ArtMode, fetchArt, KITTY_CLEAR, paintScreen, Picture } from './art';
import { createLink } from './client';
import { loadConfig, saveConfig } from './config';
import { Action, actionAt, browseEntries, entriesFor, Entry, Focus, Hit, layout, listHeights, LyricsView, lyricsPlacement, Model, pageEntries, ROW_ART_COLS, Songs, upcoming } from './render';
import { Paint } from './text';

export interface TuiOptions {
  port: number;
  /** Take mouse clicks and the wheel. (Selecting text then needs the terminal's modifier key.) */
  mouse: boolean;
  /** How this terminal can show the cover picture. */
  art: ArtMode;
  t: Translate;
  paint: Paint;
}

/** A key press, named. Printable characters come through as `{ char }`. */
export type Key =
  | { name: string }
  | { char: string }
  /** `drag` is the pointer moving with the left button held; `release` is that button coming up. */
  | { mouse: 'press' | 'drag' | 'release' | 'wheelUp' | 'wheelDown'; row: number; col: number };

/** Splits what the terminal sent into key presses. */
export function parseKeys(data: string): Key[] {
  const named: Record<string, string> = {
    '\x1b[A': 'up',
    '\x1b[B': 'down',
    '\x1b[C': 'right',
    '\x1b[D': 'left',
    '\x1bOA': 'up',
    '\x1bOB': 'down',
    '\x1bOC': 'right',
    '\x1bOD': 'left',
    '\x1b[5~': 'pageup',
    '\x1b[6~': 'pagedown',
    '\x1b[H': 'home',
    '\x1b[F': 'end',
    '\x1b[Z': 'backtab',
  };
  const keys: Key[] = [];
  let rest = data;
  while (rest.length > 0) {
    const sequence = Object.keys(named).find((candidate) => rest.startsWith(candidate));
    if (sequence) {
      keys.push({ name: named[sequence] });
      rest = rest.slice(sequence.length);
      continue;
    }
    // A mouse report (SGR form): ESC [ < button ; column ; row, then M for press or m for release.
    const mouse = /^\x1b\[<(\d{1,4});(\d{1,4});(\d{1,4})([Mm])/.exec(rest);
    if (mouse) {
      rest = rest.slice(mouse[0].length);
      const button = Number(mouse[1]) & ~(4 | 8 | 16); // without the Shift/Alt/Ctrl bits
      const at = { row: Number(mouse[3]) - 1, col: Number(mouse[2]) - 1 };
      if (mouse[4] === 'M' && button === 0) keys.push({ mouse: 'press', ...at });
      else if (mouse[4] === 'M' && button === 32) keys.push({ mouse: 'drag', ...at });
      else if (mouse[4] === 'm' && button === 0) keys.push({ mouse: 'release', ...at });
      else if (button === 64) keys.push({ mouse: 'wheelUp', ...at });
      else if (button === 65) keys.push({ mouse: 'wheelDown', ...at });
      continue; // the other buttons are ignored
    }
    // The older mouse report: ESC [ M and then three characters (button, column, row, each plus 32).
    // A terminal that does not know the newer form sends this; left alone, those
    // three characters would be read as key presses.
    if (rest.startsWith('\x1b[M')) {
      if (rest.length < 6) break; // cut off: drop it rather than guess
      const [button, col, row] = [3, 4, 5].map((index) => rest.charCodeAt(index) - 32);
      rest = rest.slice(6);
      const at = { row: row - 1, col: col - 1 };
      if (at.row < 0 || at.col < 0) continue;
      if (button & 64) keys.push({ mouse: button & 1 ? 'wheelDown' : 'wheelUp', ...at });
      else if ((button & 3) === 0) keys.push({ mouse: button & 32 ? 'drag' : 'press', ...at });
      // This form does not say which button came up; taken as the left one (a release with nothing held does nothing).
      else if ((button & 3) === 3 && !(button & 32)) keys.push({ mouse: 'release', ...at });
      continue; // the other buttons are ignored
    }
    if (rest[0] === '\x1b') {
      // An escape sequence we do not know is dropped whole; a lone Esc is a key.
      const unknown = /^\x1b(\[[0-9;?<=>]*[ -/]*[@-~]|O.|.)?/.exec(rest);
      const length = unknown ? unknown[0].length : 1;
      if (length === 1) keys.push({ name: 'escape' });
      rest = rest.slice(length);
      continue;
    }
    const char = String.fromCodePoint(rest.codePointAt(0) ?? 0);
    rest = rest.slice(char.length);
    if (char === '\r' || char === '\n') keys.push({ name: 'enter' });
    else if (char === '\t') keys.push({ name: 'tab' });
    else if (char === '\x7f' || char === '\b') keys.push({ name: 'backspace' });
    else if (char === '\x03') keys.push({ name: 'ctrl-c' });
    else if (char === '\x15') keys.push({ name: 'ctrl-u' });
    // Printable characters only: no C0 or C1 control characters, even from a paste.
    else if (char >= ' ' && !(char >= '\x7f' && char <= '\x9f')) keys.push({ char });
  }
  return keys;
}

export async function runTui({ port, t, paint, mouse, art }: TuiOptions): Promise<number> {
  const stdin = process.stdin;
  const stdout = process.stdout;
  let link: Link = createLink(port);

  const model: Model = {
    session: link.session,
    positionSec: 0,
    playlists: [],
    playlistsLoading: false,
    focus: 'queue',
    cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0, page: 0 },
    page: null,
    chooser: null,
    menu: null,
    // Whether the lyrics are on is remembered from the last time.
    lyrics: loadConfig().lyrics ? { status: 'loading' } : null,
    typing: null,
    results: null,
    filters: [],
    filterParams: null,
    searching: false,
    notice: null,
    help: false,
    port,
    art: art !== 'none',
    // Small covers on every line, where the terminal draws pictures. Remembered when switched off.
    rowArt: art !== 'none' && loadConfig().covers !== false,
  };

  // Position is extrapolated between updates so the bar moves smoothly.
  const clock = { position: 0, at: Date.now(), playing: false };
  /** While the progress bar or the volume bar is being dragged: which, where it is on screen, and the value under the pointer. */
  let scrub: { kind: 'seek' | 'volume'; from: number; to: number; value: number } | null = null;
  let noticeTimer: NodeJS.Timeout | null = null;
  let playlistsLoaded = false;
  let searchRequest = 0;

  // What the lists are built from. An open playlist shows its songs under it,
  // both in the playlists list and in the search results.
  let playlists: Playlist[] = [];
  let found: SearchResult[] | null = null;
  let searchedFor = '';
  const openLists = new Set<string>();
  const songs = new Map<string, Songs>();
  let finished: ((code: number) => void) | null = null;

  // Pages opened from Browse, one inside another; the last one is on screen.
  interface OpenPage {
    id: string;
    name: string;
    status: 'loading' | 'ready' | 'error';
    page: Page | null;
    error: string;
    /** Where the cursor was, for coming back. */
    cursor: number;
  }
  const pageStack: OpenPage[] = [];
  /** The song being added to a playlist, and the playlists it can go to, while the question is open. */
  let choosing: { videoId: string; targets: AddTarget[] } | null = null;
  /** The song a menu opened with ⋯ is about; '' for the menu at the top. */
  let menuSong = '';

  // What the last drawing made clickable, and the cover picture that is on screen.
  let hits: Hit[] = [];
  // Which picture is drawn on which row (see paintScreen), and whether the screen has to be drawn afresh.
  let shownArt = new Map<number, string>();
  let repaint = false;
  let coverUrl = '';
  let cover: Buffer | null = null;
  // The small covers of the lines, by address: the picture, null when there is none, or still on its way.
  const thumbs = new Map<string, Buffer | null | 'loading'>();
  let thumbTimer: NodeJS.Timeout | null = null;

  /** The small cover at that address if it is here already; otherwise it is asked for, and drawn once it arrives. */
  function thumb(url: string): Buffer | null {
    const known = thumbs.get(url);
    if (known !== undefined) return known === 'loading' ? null : known;
    thumbs.set(url, 'loading');
    if (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value as string);
    void fetchArt(url, art === 'kitty').then((data) => {
      thumbs.set(url, data);
      // Several arrive close together: one drawing for all of them.
      if (data && !thumbTimer) {
        thumbTimer = setTimeout(() => {
          thumbTimer = null;
          draw();
        }, 80);
      }
    });
    return null;
  }

  // Lyrics: which song they are for, how many of their lines fit on screen, and the ones already fetched.
  let lyricsFor = '';
  let lyricsRoom = 1;
  const lyricsSeen = new Map<string, LyricsView>();

  /** Fetches the current song's lyrics while they are switched on; draws again once they are here. */
  function loadLyrics(): void {
    if (!model.lyrics) {
      lyricsFor = '';
      return;
    }
    const videoId = model.session.player?.track?.videoId ?? '';
    if (videoId === lyricsFor) return;
    lyricsFor = videoId;
    model.cursor.lyrics = 0;
    const known = lyricsSeen.get(videoId);
    if (!videoId || known) {
      model.lyrics = known ?? { status: 'none' };
      return;
    }
    model.lyrics = { status: 'loading' };
    void songLyrics(link, videoId)
      .then(
        (found): LyricsView => (found.lyrics ? { status: 'ready', text: found.lyrics, source: found.source } : { status: 'none' }),
        (error: Error): LyricsView => ({ status: 'error', error: errorText(error.message, t) }),
      )
      .then((view) => {
        // A failure is not kept, so switching the lyrics off and on (or g) asks again.
        if (view.status !== 'error') {
          lyricsSeen.set(videoId, view);
          if (lyricsSeen.size > 30) lyricsSeen.delete(lyricsSeen.keys().next().value as string);
        }
        if (lyricsFor !== videoId || !model.lyrics) return;
        model.lyrics = view;
        draw();
      });
  }

  /** Keeps the keyboard on something that is on screen: on a narrow terminal the lyrics take the lists' place. */
  function settleFocus(cols: number): void {
    const order = focusOrder(cols);
    if (!order.includes(model.focus)) model.focus = order[0];
  }

  /** What the keyboard can be on, in the order tab goes through it: only what is on screen. */
  function focusOrder(cols: number): Focus[] {
    // Search results, or an open page, take the place of the two lists.
    const lists: Focus[] = model.results !== null || model.searching ? ['results'] : model.page ? ['page'] : ['queue', 'playlists'];
    const placement = lyricsPlacement(model, cols, stdout.rows || 24);
    return placement === 'only' ? ['lyrics'] : placement ? [...lists, 'lyrics'] : lists;
  }

  /** Fetches the current song's cover when the song changes; draws again once it is here. */
  function loadCover(): void {
    const url = (model.art && model.session.player?.track?.thumbnail) || '';
    if (url === coverUrl) return;
    coverUrl = url;
    cover = null;
    if (!url) return;
    void fetchArt(url, art === 'kitty').then((data) => {
      if (coverUrl !== url) return; // the song changed meanwhile
      cover = data;
      draw();
    });
  }

  function draw(): void {
    const player = model.session.player;
    const elapsed = clock.playing ? (Date.now() - clock.at) / 1000 : 0;
    model.positionSec = clock.position + elapsed;
    if (player?.track?.durationSec) model.positionSec = Math.min(model.positionSec, player.track.durationSec);
    // While the bar is dragged it shows where the pointer is, not where the song is.
    if (scrub?.kind === 'seek') model.positionSec = scrub.value;
    model.dragVolume = scrub?.kind === 'volume' ? scrub.value : null;
    const cols = stdout.columns || 80;
    const rows = stdout.rows || 24;
    loadCover();
    loadLyrics();
    settleFocus(cols);
    const screen = layout(model, { cols, rows, t, paint });
    hits = screen.hits;
    if (screen.lyrics) {
      // The layout knows how far the lyrics can scroll; remember where that left them.
      model.cursor.lyrics = screen.lyrics.start;
      lyricsRoom = screen.lyrics.height;
    }

    // Every picture on screen: the cover of the song, and the small covers of the lines.
    const box = screen.art;
    const pictures: Picture[] = [];
    if (box && cover) pictures.push({ url: coverUrl, row: box.row, col: box.col, rows: box.rows, cols: box.cols, data: cover });
    for (const item of screen.rowArt) {
      const data = thumb(item.url);
      if (data) pictures.push({ url: item.url, row: item.row, col: item.col, rows: 2, cols: ROW_ART_COLS, data });
    }
    const painted = paintScreen(art, screen.lines, pictures, shownArt, repaint);
    shownArt = painted.shown;
    repaint = false;
    const output = painted.output;
    stdout.write(output);
  }

  function notify(text: string): void {
    model.notice = text;
    if (noticeTimer) clearTimeout(noticeTimer);
  if (thumbTimer) clearTimeout(thumbTimer);
    noticeTimer = setTimeout(() => {
      model.notice = null;
      draw();
    }, 4000);
    draw();
  }

  function run(name: string, args?: unknown): void {
    link.send(name, args).catch((error: Error) => notify(errorText(error.message, t)));
  }

  function setClock(progress: Progress): void {
    clock.position = progress.positionSec;
    clock.at = Date.now();
    clock.playing = progress.playing && !progress.buffering;
  }

  function clampCursors(): void {
    const sizes = {
      queue: upcoming(model.session.player).length,
      playlists: model.playlists.length,
      results: model.results?.length ?? 0,
      page: model.page?.entries.length ?? 0,
    };
    for (const key of ['queue', 'playlists', 'results', 'page'] as const) {
      model.cursor[key] = Math.max(0, Math.min(sizes[key] - 1, model.cursor[key]));
    }
    // How far the lyrics scroll depends on the screen; the layout holds that end.
    model.cursor.lyrics = Math.max(0, model.cursor.lyrics);
  }

  /** Lays the lists out again after playlists, results, or an open playlist changed. */
  function rebuild(): void {
    model.playlists = entriesFor(playlists, openLists, songs, t);
    model.results = found ? entriesFor(found, openLists, songs, t) : null;
    const top = pageStack[pageStack.length - 1];
    model.page = top
      ? {
          // The way here: Browse › Home › an album.
          title: pageStack.map((page) => page.name).join(' › '),
          entries: top.id === 'browse' ? browseEntries(t) : top.page ? pageEntries(top.page, openLists, songs, t) : [],
          status: top.status,
          error: top.error,
        }
      : null;
    clampCursors();
    skipShelf(1);
  }

  // ---------------------------------------------------------------- pages

  /** The selected line of a page is never the title of a shelf: go on to the next line that is not. */
  function skipShelf(direction: 1 | -1): void {
    const entries = model.page?.entries ?? [];
    let at = model.cursor.page;
    while (entries[at]?.kind === 'shelf' && entries[at + direction]) at += direction;
    while (entries[at]?.kind === 'shelf' && entries[at - direction]) at -= direction;
    model.cursor.page = at;
  }

  async function loadPage(entry: OpenPage): Promise<void> {
    entry.status = 'loading';
    rebuild();
    draw();
    try {
      entry.page = await musicPage(link, entry.id);
      entry.status = 'ready';
      if (entry.page.title) entry.name = entry.page.title;
    } catch (error) {
      entry.status = 'error';
      entry.error = errorText((error as Error).message, t);
    }
    rebuild();
    draw();
  }

  /** Opens a page inside the one that is open (or Browse itself, with nothing to fetch). */
  function openPage(id: string, name: string): void {
    const top = pageStack[pageStack.length - 1];
    if (top) top.cursor = model.cursor.page;
    const entry: OpenPage = { id, name, status: id === 'browse' ? 'ready' : 'loading', page: null, error: '', cursor: 0 };
    pageStack.push(entry);
    model.cursor.page = 0;
    model.focus = 'page';
    rebuild();
    if (id !== 'browse') void loadPage(entry);
  }

  /** Back one page; from the first one, back to the lists. */
  function closePage(): void {
    pageStack.pop();
    model.cursor.page = pageStack[pageStack.length - 1]?.cursor ?? 0;
    rebuild();
  }

  /** The song a key such as A or o is about: the selected one, or else the one that is playing. */
  function selectedSong(): { videoId: string; title: string } | null {
    const player = model.session.player;
    if (model.focus === 'queue') {
      const item = upcoming(player)[model.cursor.queue];
      if (item) return { videoId: item.videoId, title: item.title };
    }
    const entry = currentEntry();
    if (entry?.videoId) return { videoId: entry.videoId, title: entry.title };
    return player?.track ? { videoId: player.track.videoId, title: player.track.title } : null;
  }

  /** o and O: the album or the artist of that song, opened as a page. */
  async function goTo(kind: 'album' | 'artist'): Promise<void> {
    const song = selectedSong();
    if (!song) return;
    try {
      const links = await songLinks(link, song.videoId);
      const pageId = kind === 'album' ? links.albumId : links.artistId;
      if (!pageId) return notify(kind === 'album' ? t('This song is not on an album YouTube Music knows.') : t('YouTube Music has no artist page for this song.'));
      if (pageStack.length === 0) openPage('browse', t('Browse'));
      openPage(pageId, kind === 'album' ? t('Album') : t('Artist'));
      draw();
    } catch (error) {
      notify(errorText((error as Error).message, t));
    }
  }

  // ------------------------------------------------- adding to a playlist

  /** A: asks which playlist (the ones YouTube Music offers for the song). */
  async function askPlaylist(): Promise<void> {
    const song = selectedSong();
    if (!song) return;
    model.chooser = { title: t('Add "{0}" to a playlist', song.title), choices: [], cursor: 0, loading: true };
    choosing = { videoId: song.videoId, targets: [] };
    const asked = choosing;
    draw();
    try {
      const targets = await addTargets(link, song.videoId);
      if (choosing !== asked || !model.chooser) return; // cancelled meanwhile
      asked.targets = targets;
      model.chooser = { ...model.chooser, loading: false, choices: targets.map((target) => ({ title: target.title, detail: target.subtitle })) };
    } catch (error) {
      if (choosing !== asked) return;
      closeChooser();
      notify(errorText((error as Error).message, t));
    }
    draw();
  }

  function closeChooser(): void {
    choosing = null;
    model.chooser = null;
  }

  /** Enter in the chooser: adds the song to that playlist. Only ever adds. */
  async function choose(index: number): Promise<void> {
    const asked = choosing;
    const target = asked?.targets[index];
    if (!asked || !target) return;
    closeChooser();
    draw();
    try {
      const result = await addToPlaylist(link, asked.videoId, target.id);
      notify(result.added ? t('Added to {0}', target.title) : result.duplicate ? t('Already in {0}; nothing was added', target.title) : errorText('playlist_add_failed', t));
      if (result.added) void loadPlaylists();
    } catch (error) {
      notify(errorText((error as Error).message, t));
    }
  }

  async function loadPlaylists(): Promise<void> {
    model.playlistsLoading = true;
    draw();
    try {
      const library = toPlaylists(await link.send('getPlaylists'), t('Untitled playlist'));
      const liked: Playlist = { id: 'LM', title: t('Liked Music'), subtitle: '', thumbnail: null };
      playlists = library.some((item) => item.id === liked.id) ? library : [liked, ...library];
    } catch (error) {
      notify(t('Could not load playlists. {0}', errorText((error as Error).message, t)));
    }
    model.playlistsLoading = false;
    rebuild();
    draw();
  }

  async function loadSongs(playlistId: string): Promise<void> {
    songs.set(playlistId, { status: 'loading' });
    rebuild();
    draw();
    try {
      const { tracks, hasMore } = await playlistTracks(link, playlistId);
      songs.set(playlistId, { status: 'ready', tracks, hasMore });
    } catch (error) {
      songs.set(playlistId, { status: 'error', error: errorText((error as Error).message, t) });
    }
    rebuild();
    draw();
  }

  function toggleList(playlistId: string): void {
    if (openLists.has(playlistId)) {
      openLists.delete(playlistId);
    } else {
      openLists.add(playlistId);
      const known = songs.get(playlistId);
      if (!known || known.status === 'error') void loadSongs(playlistId);
    }
    rebuild();
  }

  function onSession(session: Session): void {
    model.session = session;
    // A song's menu acts on the selected line: when that line is no longer that song, the menu goes.
    if (model.menu && menuSong && songAtCursor() !== menuSong) model.menu = null;
    if (session.player) setClock(session.player);
    if (session.link === 'connected' && session.player) {
      if (!playlistsLoaded) {
        playlistsLoaded = true;
        void loadPlaylists();
      }
    } else if (session.link !== 'connected') {
      playlistsLoaded = false;
    }
    clampCursors();
    draw();
  }

  function attach(created: Link): void {
    link = created;
    created.on('session', onSession);
    created.on('progress', (progress: Progress) => {
      setClock(progress);
      draw();
    });
    created.start();
    onSession(created.session);
  }

  /** Searches for `query`, with one of the offered filters (`params`) or none. */
  async function search(query: string, params: string | null): Promise<void> {
    const request = ++searchRequest;
    // New words start without filters; the same words keep the ones already offered.
    if (query !== searchedFor) model.filters = [];
    searchedFor = query;
    model.filterParams = params;
    model.searching = true;
    found = null;
    model.results = null;
    model.focus = 'results';
    draw();
    try {
      const response = await findMusic(link, query, params);
      if (request !== searchRequest) return;
      found = response.items;
      // The filters are the ones offered for the unfiltered search of these words.
      if (params === null) model.filters = response.filters;
      model.cursor.results = 0;
    } catch (error) {
      if (request !== searchRequest) return;
      found = null;
      model.focus = 'queue';
      notify(errorText((error as Error).message, t));
    }
    model.searching = false;
    rebuild();
    draw();
  }

  /** Moves to the next (or previous) search filter; before the first and after the last is "all". */
  function cycleFilter(step: number): void {
    if (model.filters.length === 0 || !searchedFor) return;
    const choices: Array<string | null> = [null, ...model.filters.map((filter) => filter.params)];
    const at = Math.max(0, choices.indexOf(model.filterParams));
    void search(searchedFor, choices[(at + step + choices.length) % choices.length]);
  }

  function closeSearch(): void {
    searchRequest++;
    found = null;
    model.results = null;
    model.filters = [];
    model.filterParams = null;
    searchedFor = '';
    model.searching = false;
    model.typing = null;
    if (model.focus === 'results') model.focus = 'queue';
  }

  function move(delta: number): void {
    model.cursor[model.focus] += delta;
    clampCursors();
    if (model.focus === 'page') skipShelf(delta < 0 ? -1 : 1);
  }

  /** How many lines of the list in use are on screen: what Page Up and Page Down move by. */
  function pageSize(): number {
    if (model.focus === 'lyrics') return Math.max(1, lyricsRoom - 1);
    // With small covers a line is two rows tall.
    const per = model.rowArt ? 2 : 1;
    const heights = listHeights(stdout.rows || 24, model.results !== null || !!model.page, model.filters.length > 0, upcoming(model.session.player).length * per, model.playlists.length * per);
    return Math.max(1, Math.floor((model.focus === 'page' ? heights.results : heights[model.focus]) / per));
  }

  /** The playlist or result line the cursor is on (not for the queue). */
  function currentEntry(): Entry | undefined {
    if (model.focus === 'results') return model.results?.[model.cursor.results];
    if (model.focus === 'playlists') return model.playlists[model.cursor.playlists];
    if (model.focus === 'page') return model.page?.entries[model.cursor.page];
    return undefined;
  }

  /** Enter: open or close a playlist; play a song (inside its playlist, if it is in one). */
  function activate(): void {
    const player = model.session.player;
    if (!player) return;
    if (model.focus === 'queue') {
      const item = upcoming(player)[model.cursor.queue];
      if (item) run('playQueueIndex', { index: item.index });
      return;
    }
    const entry = currentEntry();
    if (!entry) return;
    if (entry.kind === 'list' && entry.playlistId) toggleList(entry.playlistId);
    else if (entry.pageId && (entry.kind === 'album' || entry.kind === 'artist' || entry.kind === 'place')) openPage(entry.pageId, entry.title);
    else if (entry.kind === 'album' && entry.playlistId) run('playVideo', { playlistId: entry.playlistId });
    // A song of an album is played inside the album; any other song by itself.
    else if (entry.kind === 'song' && entry.videoId) run('playVideo', entry.playlistId ? { videoId: entry.videoId, playlistId: entry.playlistId } : { videoId: entry.videoId });
    else if (entry.kind === 'track' && entry.videoId) run('playVideo', { videoId: entry.videoId, playlistId: entry.playlistId });
  }

  function onTypingKey(key: { name: string } | { char: string }): void {
    const text = model.typing ?? '';
    if ('char' in key) {
      if (text.length < 200) model.typing = text + key.char;
    } else if (key.name === 'backspace') {
      model.typing = Array.from(text).slice(0, -1).join('');
    } else if (key.name === 'ctrl-u') {
      model.typing = '';
    } else if (key.name === 'escape') {
      model.typing = null;
    } else if (key.name === 'enter') {
      model.typing = null;
      if (text.trim()) void search(text.trim(), null);
    }
  }

  // ------------------------------------------------------------ the mouse

  /** As if that key had been pressed: what a click on a key hint or on a line of a menu does. */
  function press(key: string): void {
    onKey(key === 'enter' || key === 'escape' || key === 'tab' ? { name: key } : { char: key });
  }

  /** The song on the selected line, by its id; '' when the line is not a song. */
  function songAtCursor(): string {
    if (model.focus === 'queue') return upcoming(model.session.player)[model.cursor.queue]?.videoId ?? '';
    return currentEntry()?.videoId ?? '';
  }

  /** "menu" at the top: everything that otherwise only has a key, and the way back out of what is open. */
  function openMenu(): void {
    menuSong = '';
    const items: Array<{ label: string; key: string }> = [];
    if (model.results !== null || model.searching) items.push({ label: t('Close the search'), key: 'escape' });
    else if (model.page && pageStack.length > 1) items.push({ label: t('Back'), key: 'escape' });
    items.push(
      { label: t('Search'), key: '/' },
      { label: pageStack.length > 0 ? t('Close Browse') : t('Browse'), key: 'b' },
      { label: model.lyrics ? t('Hide the lyrics') : t('Show the lyrics'), key: 'L' },
      ...(art !== 'none' ? [{ label: model.rowArt ? t('Plain lines, without covers') : t('A small cover on every line'), key: 'c' }] : []),
      // Both are also at the right of the "Up next" title, where a narrow screen has no room for them.
      ...(typeof model.session.player?.autoplay === 'boolean' ? [{ label: model.session.player.autoplay ? t('Turn autoplay off') : t('Turn autoplay on'), key: 't' }] : []),
      ...(upcoming(model.session.player).some((item) => !item.automix) ? [{ label: t('Clear the queue'), key: 'C' }] : []),
      { label: t('Reload'), key: 'g' },
      { label: t('Keys'), key: '?' },
      { label: t('Quit'), key: 'q' },
      { label: t('Close'), key: '' },
    );
    model.menu = { title: t('menu'), cursor: 0, items };
  }

  /** ⋯ on a song's line: selects that line and lists what can be done with the song. */
  function openSongMenu(list: Focus, index: number): void {
    model.focus = list;
    model.cursor[list] = index;
    const queued = list === 'queue' ? upcoming(model.session.player)[index] : undefined;
    const entry = list === 'queue' ? undefined : currentEntry();
    const title = queued?.title ?? entry?.title;
    if (!title || !songAtCursor()) return;
    const items = [{ label: t('Play'), key: 'enter' }];
    if (entry) items.push({ label: t('Play next'), key: 'a' });
    items.push({ label: t('Add to a playlist…'), key: 'A' }, { label: t('Go to the album'), key: 'o' }, { label: t('Go to the artist'), key: 'O' });
    if (entry?.kind === 'track' && entry.playlistId) items.push({ label: t('Play the whole playlist'), key: 'P' });
    if (queued && !queued.automix) items.push({ label: t('Remove from the queue'), key: 'd' });
    items.push({ label: t('Close'), key: '' });
    menuSong = songAtCursor();
    model.menu = { title, items, cursor: 0 };
  }

  /** Chooses a line of the open menu: the menu closes and the line's key, if it has one, is pressed. */
  function pickMenu(index: number): void {
    const item = model.menu?.items[index];
    model.menu = null;
    if (item?.key) press(item.key);
  }

  /** Keys while a menu is open: only choosing and closing. */
  function onMenuKey(name: string): void {
    const menu = model.menu;
    if (!menu) return;
    const last = Math.max(0, menu.items.length - 1);
    if (name === 'escape') model.menu = null;
    else if (name === 'up' || name === 'k') menu.cursor = Math.max(0, menu.cursor - 1);
    else if (name === 'down' || name === 'j') menu.cursor = Math.min(last, menu.cursor + 1);
    else if (name === 'home') menu.cursor = 0;
    else if (name === 'end') menu.cursor = last;
    else if (name === 'enter') pickMenu(menu.cursor);
  }

  /** Does what a click on the screen asked for. */
  function perform(action: Action): void {
    if (action.type === 'key') {
      // Approving the Chrome extension takes the y key itself: a click never does it.
      if (model.session.link === 'pairing' && /^[yYnN]$/.test(action.key)) return;
      press(action.key);
      return;
    }
    if (action.type === 'pick') {
      pickMenu(action.index);
      return;
    }
    const player = model.session.player;
    if (!player) return;
    switch (action.type) {
      case 'menu':
        if (model.menu) model.menu = null;
        else openMenu();
        break;
      case 'more':
        openSongMenu(action.list, action.index);
        break;
      case 'toggle':
        run('playPause');
        break;
      case 'previous':
      case 'next':
        run(action.type);
        break;
      case 'like':
        run('toggleLike');
        break;
      case 'shuffle':
        run('shuffle');
        break;
      case 'repeat':
        run('cycleRepeat');
        break;
      case 'mute':
        run('toggleMute');
        break;
      case 'volumeUp':
        run('volumeBy', { delta: 5 });
        break;
      case 'volumeDown':
        run('volumeBy', { delta: -5 });
        break;
      case 'volume':
        run('setVolume', { volume: Math.round(action.ratio * 100) });
        break;
      case 'seek': {
        const duration = player.track?.durationSec ?? 0;
        if (duration <= 0) break;
        const target = Math.max(0, Math.min(duration, action.ratio * duration));
        clock.position = target;
        clock.at = Date.now();
        run('seek', { positionSec: Math.round(target * 10) / 10 });
        break;
      }
      case 'focus':
        model.focus = action.list;
        break;
      case 'filter': {
        const params = action.index < 0 ? null : (model.filters[action.index]?.params ?? null);
        if (searchedFor) void search(searchedFor, params === model.filterParams ? null : params);
        break;
      }
      case 'row':
        // Like the sidebar: a click on a line does what Enter does there.
        model.focus = action.list;
        model.cursor[action.list] = action.index;
        activate();
        break;
      case 'playAll': {
        model.focus = action.list;
        model.cursor[action.list] = action.index;
        const entry = currentEntry();
        if (entry?.playlistId) run('playVideo', { playlistId: entry.playlistId });
        break;
      }
      case 'autoplay':
        if (typeof player.autoplay === 'boolean') run('setAutoplay', { enabled: !player.autoplay });
        break;
      case 'clearQueue':
        run('queueClear');
        break;
      case 'back':
        closePage();
        break;
      case 'choose':
        void choose(action.index);
        break;
    }
  }

  /** Keys while "add to which playlist?" is open: only choosing and cancelling. */
  function onChooserKey(name: string): void {
    const chooser = model.chooser;
    if (!chooser) return;
    const last = Math.max(0, chooser.choices.length - 1);
    if (name === 'escape') closeChooser();
    else if (name === 'up' || name === 'k') chooser.cursor = Math.max(0, chooser.cursor - 1);
    else if (name === 'down' || name === 'j') chooser.cursor = Math.min(last, chooser.cursor + 1);
    else if (name === 'home') chooser.cursor = 0;
    else if (name === 'end') chooser.cursor = last;
    else if (name === 'enter') void choose(chooser.cursor);
  }

  /** The value under the pointer while a bar is dragged: the bar's columns stand for the whole song, or for the volume from 0 to 100. */
  function scrubTo(col: number): void {
    if (!scrub) return;
    const size = Math.max(1, scrub.to - scrub.from);
    if (scrub.kind === 'seek') {
      const duration = model.session.player?.track?.durationSec ?? 0;
      scrub.value = Math.max(0, Math.min(1, (col - scrub.from + 0.5) / size)) * duration;
    } else {
      // A column stands for its right edge: the last is full volume, anything left of the bar is silence.
      scrub.value = Math.round(Math.max(0, Math.min(1, (col - scrub.from + 1) / size)) * 100);
    }
  }

  function onMouse(key: { mouse: 'press' | 'drag' | 'release' | 'wheelUp' | 'wheelDown'; row: number; col: number }): void {
    if (key.mouse === 'drag' || key.mouse === 'release') {
      // Only the two bars are dragged: the bar follows the pointer, and the player follows when the button comes up.
      if (!scrub) return;
      scrubTo(key.col);
      if (key.mouse === 'release') {
        const { kind, value } = scrub;
        scrub = null;
        if (kind === 'volume') {
          run('setVolume', { volume: value });
        } else if (model.session.player?.track?.durationSec) {
          clock.position = value;
          clock.at = Date.now();
          run('seek', { positionSec: Math.round(value * 10) / 10 });
        }
      }
      draw();
      return;
    }
    scrub = null; // a new press: whatever was being dragged is over
    if (key.mouse === 'press') {
      // A click anywhere closes the help; otherwise it does what is under it.
      // (While the search box is open, or before the player is there, only the key hints are.)
      if (model.help) {
        model.help = false;
      } else {
        let action = actionAt(hits, key.row, key.col);
        if (model.typing !== null && !(action?.type === 'key' && (action.key === 'enter' || action.key === 'escape'))) {
          // A click anywhere else closes the search box; what was clicked still happens ("search" itself only closes it).
          model.typing = null;
          if (action?.type === 'key' && action.key === '/') action = null;
        }
        if (action?.type === 'seek' || action?.type === 'volume') {
          // Pressing on a bar takes hold of it; the player follows when the button comes up.
          const kind = action.type;
          const bar = hits.filter((entry) => entry.row === key.row && entry.action.type === kind);
          scrub = { kind, from: Math.min(...bar.map((entry) => entry.from)), to: Math.max(...bar.map((entry) => entry.to)), value: kind === 'seek' ? model.positionSec : (model.session.player?.volume ?? 0) };
          scrubTo(key.col);
        } else if (action) {
          perform(action);
        }
      }
    } else if (model.typing !== null || model.help || !model.session.player) {
      return;
    } else if (model.menu) {
      model.menu.cursor = Math.max(0, Math.min(model.menu.items.length - 1, model.menu.cursor + (key.mouse === 'wheelUp' ? -1 : 1)));
    } else if (model.chooser) {
      model.chooser.cursor = Math.max(0, Math.min(model.chooser.choices.length - 1, model.chooser.cursor + (key.mouse === 'wheelUp' ? -3 : 3)));
    } else {
      // The wheel moves through the list (or the lyrics) under the pointer, or the one in use.
      const under = hits.find((entry) => entry.row === key.row && key.col >= entry.from && key.col < entry.to && (entry.action.type === 'row' || entry.action.type === 'focus'));
      if (under && 'list' in under.action) model.focus = under.action.list;
      move(key.mouse === 'wheelUp' ? -3 : 3);
    }
    draw();
  }

  function onKey(key: Key): void {
    if ('mouse' in key) {
      onMouse(key);
      return;
    }
    if ('name' in key && key.name === 'ctrl-c') {
      finished?.(0);
      return;
    }
    if (model.typing !== null) {
      onTypingKey(key);
      draw();
      return;
    }
    const name = 'name' in key ? key.name : key.char;
    const player = model.session.player;

    if (name === 'q') {
      finished?.(0);
      return;
    }
    if (model.help) {
      if (name === 'escape' || name === '?' || name === 'enter') model.help = false;
      draw();
      return;
    }
    if (model.menu) {
      onMenuKey(name);
      draw();
      return;
    }
    if (model.chooser) {
      onChooserKey(name);
      draw();
      return;
    }
    if (name === '?') {
      model.help = true;
      draw();
      return;
    }
    if (model.session.link === 'pairing') {
      // Only an explicit y approves; anything else leaves the request waiting, n denies.
      if (name === 'y' || name === 'Y') link.respondPairing(true);
      else if (name === 'n' || name === 'N') link.respondPairing(false);
      return;
    }
    if (!player) return;

    switch (name) {
      case ' ':
        run('playPause');
        break;
      case 'n':
        run('next');
        break;
      case 'p':
        run('previous');
        break;
      case 'left':
      case 'right': {
        const duration = player.track?.durationSec ?? 0;
        const target = Math.max(0, Math.min(duration || Infinity, model.positionSec + (name === 'left' ? -10 : 10)));
        clock.position = target;
        clock.at = Date.now();
        run('seek', { positionSec: Math.round(target * 10) / 10 });
        break;
      }
      case '+':
      case '=':
        run('volumeBy', { delta: 5 });
        break;
      case '-':
      case '_':
        run('volumeBy', { delta: -5 });
        break;
      case 'm':
        run('toggleMute');
        break;
      case 'l':
        run('toggleLike');
        break;
      case 's':
        run('shuffle');
        break;
      case 'r':
        run('cycleRepeat');
        break;
      case '/':
        model.typing = '';
        break;
      case 'L':
        // Lyrics on or off; remembered for the next time.
        model.lyrics = model.lyrics ? null : { status: 'loading' };
        lyricsFor = '';
        try {
          saveConfig({ lyrics: !!model.lyrics });
        } catch {
          // Not being able to remember it is no reason to stop.
        }
        break;
      case 'c':
        // Small covers on every line, or plain lines; remembered for the next time.
        if (art === 'none') break;
        model.rowArt = !model.rowArt;
        try {
          saveConfig({ covers: model.rowArt });
        } catch {
          // Not being able to remember it is no reason to stop.
        }
        break;
      case 'g': {
        const top = pageStack[pageStack.length - 1];
        if (top && top.id !== 'browse') void loadPage(top);
        lyricsFor = '';
        songs.clear();
        for (const id of openLists) void loadSongs(id);
        void loadPlaylists();
        break;
      }
      case 'tab':
      case 'backtab': {
        // Through what is on screen: the lists, and the lyrics when they have a column of their own.
        const order = focusOrder(stdout.columns || 80);
        const at = Math.max(0, order.indexOf(model.focus));
        model.focus = order[(at + (name === 'tab' ? 1 : order.length - 1)) % order.length];
        break;
      }
      case 'up':
      case 'k':
        move(-1);
        break;
      case 'down':
      case 'j':
        move(1);
        break;
      case 'pageup':
        move(-pageSize());
        break;
      case 'pagedown':
        move(pageSize());
        break;
      case 'home':
        model.cursor[model.focus] = 0;
        break;
      case 'end':
        model.cursor[model.focus] = Number.MAX_SAFE_INTEGER;
        clampCursors();
        break;
      case 'enter':
        activate();
        break;
      case 'a': {
        const entry = currentEntry();
        if (entry?.videoId) {
          link.send('queueAdd', { videoId: entry.videoId, where: 'next' }).then(
            () => notify(t('Playing next: {0}', entry.title)),
            (error: Error) => notify(errorText(error.message, t)),
          );
        }
        break;
      }
      case 'P': {
        // The whole playlist, whether the cursor is on it or on one of its songs.
        const entry = currentEntry();
        if (entry?.playlistId) run('playVideo', { playlistId: entry.playlistId });
        break;
      }
      case 'f':
        if (model.results !== null) cycleFilter(1);
        break;
      case 'F':
        if (model.results !== null) cycleFilter(-1);
        break;
      case 'd': {
        const item = model.focus === 'queue' ? upcoming(player)[model.cursor.queue] : undefined;
        if (item && !item.automix) run('queueRemove', { index: item.index });
        break;
      }
      case 'escape':
        // First out of the search; with none open, back one page.
        if (model.results !== null || model.searching) closeSearch();
        else if (model.page) closePage();
        break;
      case 'backspace':
        if (model.focus === 'page') closePage();
        break;
      case 'b':
        // Browse: opens it, or closes whatever page is open.
        if (pageStack.length > 0) {
          pageStack.length = 0;
          rebuild();
        } else {
          openPage('browse', t('Browse'));
        }
        break;
      case 'A':
        void askPlaylist();
        break;
      case 'o':
        void goTo('album');
        break;
      case 'O':
        void goTo('artist');
        break;
      case 't':
        if (typeof player.autoplay === 'boolean') run('setAutoplay', { enabled: !player.autoplay });
        break;
      case 'C':
        run('queueClear');
        break;
      default:
        return;
    }
    draw();
  }

  // ------------------------------------------------------------- terminal

  let restored = false;
  function restore(): void {
    if (restored) return;
    restored = true;
    // Stop mouse reports, show the cursor, leave the alternate screen (which also drops the picture).
    stdout.write((art === 'kitty' ? KITTY_CLEAR : '') + '\x1b[?1002l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
  }

  stdout.write('\x1b[?1049h\x1b[?25l'); // alternate screen, hide the cursor
  // Report clicks, the wheel, and the pointer moving with a button held (for dragging), with coordinates as numbers.
  if (mouse) stdout.write('\x1b[?1000h\x1b[?1002h\x1b[?1006h');
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  stdin.on('data', (data: string) => {
    for (const key of parseKeys(data)) onKey(key);
  });
  stdout.on('resize', () => {
    // The terminal reflows on a resize: nothing on screen is where it was, so everything is drawn afresh.
    repaint = true;
    draw();
  });
  process.on('exit', restore);

  const tick = setInterval(draw, 500);
  // A reset of the token somewhere else (VS Code) means reconnecting with the new one.
  const stopWatching = watchToken(() => {
    link.dispose();
    attach(createLink(port));
  });
  attach(link);

  const code = await new Promise<number>((resolve) => {
    finished = resolve;
    process.once('SIGTERM', () => resolve(0));
    process.once('SIGHUP', () => resolve(0));
  });

  clearInterval(tick);
  if (noticeTimer) clearTimeout(noticeTimer);
  if (thumbTimer) clearTimeout(thumbTimer);
  stopWatching();
  link.dispose();
  restore();
  return code;
}

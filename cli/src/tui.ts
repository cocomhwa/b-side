// The full-screen terminal player: keeps a model up to date from the
// connection, draws it with render.ts, and turns key presses into commands.

import { errorText, Translate } from '../../core/i18n';
import { findMusic, playlistTracks, songLyrics } from '../../core/library';
import { Link } from '../../core/link';
import { toPlaylists } from '../../core/parse';
import { Playlist, Progress, SearchResult, Session } from '../../core/protocol';
import { watchToken } from '../../core/token';
import { ArtMode, fetchArt, itermImage } from './art';
import { createLink } from './client';
import { loadConfig, saveConfig } from './config';
import { Action, actionAt, entriesFor, Entry, Focus, Hit, layout, listHeights, LyricsView, lyricsPlacement, Model, Songs, upcoming } from './render';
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
export type Key = { name: string } | { char: string } | { mouse: 'press' | 'wheelUp' | 'wheelDown'; row: number; col: number };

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
      else if (button === 64) keys.push({ mouse: 'wheelUp', ...at });
      else if (button === 65) keys.push({ mouse: 'wheelDown', ...at });
      continue; // releases, other buttons and drags are ignored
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
      else if ((button & 3) === 0 && !(button & 32)) keys.push({ mouse: 'press', ...at });
      continue; // releases, other buttons and drags are ignored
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
    cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0 },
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
  };

  // Position is extrapolated between updates so the bar moves smoothly.
  const clock = { position: 0, at: Date.now(), playing: false };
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

  // What the last drawing made clickable, and the cover picture that is on screen.
  let hits: Hit[] = [];
  let shownArt = ''; // which picture is drawn where; '' when none is
  let coverUrl = '';
  let cover: Buffer | null = null;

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
    const placement = lyricsPlacement(model, cols);
    if (placement === 'stacked') model.focus = 'lyrics';
    else if (!placement && model.focus === 'lyrics') model.focus = model.results !== null || model.searching ? 'results' : 'queue';
  }

  /** Fetches the current song's cover when the song changes; draws again once it is here. */
  function loadCover(): void {
    const url = (model.art && model.session.player?.track?.thumbnail) || '';
    if (url === coverUrl) return;
    coverUrl = url;
    cover = null;
    if (!url) return;
    void fetchArt(url).then((data) => {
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

    // Each line is written at its own position. Where the cover sits, writing
    // starts to its right, because overwriting a picture's cells erases it.
    const box = screen.art;
    const wantArt = box && cover ? `${coverUrl}@${box.row},${box.col},${cols}x${rows}` : '';
    let output = '';
    if (wantArt !== shownArt) output += '\x1b[2J'; // the picture changes or goes away: start from a clean screen
    screen.lines.forEach((line, row) => {
      if (box && row >= box.row && row < box.row + box.rows) {
        const skip = box.col + box.cols;
        output += `\x1b[${row + 1};${skip + 1}H${line.slice(skip)}\x1b[K`;
        if (wantArt !== shownArt || !wantArt) output += `\x1b[${row + 1};1H${' '.repeat(skip)}`;
      } else {
        output += `\x1b[${row + 1};1H${line}\x1b[K`;
      }
    });
    if (box && cover && wantArt !== shownArt) output += `\x1b[${box.row + 1};${box.col + 1}H${itermImage(cover, box.cols, box.rows)}`;
    shownArt = wantArt;
    stdout.write(output);
  }

  function notify(text: string): void {
    model.notice = text;
    if (noticeTimer) clearTimeout(noticeTimer);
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
    };
    for (const key of ['queue', 'playlists', 'results'] as const) {
      model.cursor[key] = Math.max(0, Math.min(sizes[key] - 1, model.cursor[key]));
    }
    // How far the lyrics scroll depends on the screen; the layout holds that end.
    model.cursor.lyrics = Math.max(0, model.cursor.lyrics);
  }

  /** Lays the lists out again after playlists, results, or an open playlist changed. */
  function rebuild(): void {
    model.playlists = entriesFor(playlists, openLists, songs, t);
    model.results = found ? entriesFor(found, openLists, songs, t) : null;
    clampCursors();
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
  }

  /** How many lines of the list in use are on screen: what Page Up and Page Down move by. */
  function pageSize(): number {
    if (model.focus === 'lyrics') return Math.max(1, lyricsRoom - 1);
    const heights = listHeights(stdout.rows || 24, model.results !== null, model.filters.length > 0, upcoming(model.session.player).length, model.playlists.length);
    return Math.max(1, heights[model.focus]);
  }

  /** The playlist or result line the cursor is on (not for the queue). */
  function currentEntry(): Entry | undefined {
    if (model.focus === 'results') return model.results?.[model.cursor.results];
    if (model.focus === 'playlists') return model.playlists[model.cursor.playlists];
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
    else if (entry.kind === 'album' && entry.playlistId) run('playVideo', { playlistId: entry.playlistId });
    else if (entry.kind === 'song' && entry.videoId) run('playVideo', { videoId: entry.videoId });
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

  /** Does what a click on the screen asked for. */
  function perform(action: Action): void {
    const player = model.session.player;
    if (!player) return;
    switch (action.type) {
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
    }
  }

  function onMouse(key: { mouse: 'press' | 'wheelUp' | 'wheelDown'; row: number; col: number }): void {
    if (model.typing !== null || model.help || !model.session.player) return;
    if (key.mouse === 'press') {
      const action = actionAt(hits, key.row, key.col);
      if (action) perform(action);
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
      case 'g':
        lyricsFor = '';
        songs.clear();
        for (const id of openLists) void loadSongs(id);
        void loadPlaylists();
        break;
      case 'tab':
      case 'backtab': {
        // Through what is on screen: the lists, and the lyrics when they have a column of their own.
        const lists: Focus[] = model.results !== null || model.searching ? ['results'] : ['queue', 'playlists'];
        const placement = lyricsPlacement(model, stdout.columns || 80);
        const order: Focus[] = placement === 'stacked' ? ['lyrics'] : placement === 'side' ? [...lists, 'lyrics'] : lists;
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
        closeSearch();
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
    stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
  }

  stdout.write('\x1b[?1049h\x1b[?25l'); // alternate screen, hide the cursor
  if (mouse) stdout.write('\x1b[?1000h\x1b[?1006h'); // report clicks and the wheel, with coordinates as numbers
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  stdin.on('data', (data: string) => {
    for (const key of parseKeys(data)) onKey(key);
  });
  stdout.on('resize', () => {
    shownArt = ''; // the terminal reflows on a resize; draw the picture again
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
  stopWatching();
  link.dispose();
  restore();
  return code;
}

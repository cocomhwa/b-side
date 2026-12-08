// The full-screen terminal player: keeps a model up to date from the
// connection, draws it with render.ts, and turns key presses into commands.

import { errorText, Translate } from '../../core/i18n';
import { findMusic, playlistTracks } from '../../core/library';
import { Link } from '../../core/link';
import { toPlaylists } from '../../core/parse';
import { Playlist, Progress, SearchResult, Session } from '../../core/protocol';
import { watchToken } from '../../core/token';
import { createLink } from './client';
import { entriesFor, Entry, Focus, listHeights, Model, render, Songs, upcoming } from './render';
import { Paint } from './text';

export interface TuiOptions {
  port: number;
  t: Translate;
  paint: Paint;
}

/** A key press, named. Printable characters come through as `{ char }`. */
export type Key = { name: string } | { char: string };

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
    if (rest[0] === '\x1b') {
      // An escape sequence we do not know is dropped whole; a lone Esc is a key.
      const unknown = /^\x1b(\[[0-9;?]*[ -/]*[@-~]|O.|.)?/.exec(rest);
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

export async function runTui({ port, t, paint }: TuiOptions): Promise<number> {
  const stdin = process.stdin;
  const stdout = process.stdout;
  let link: Link = createLink(port);

  const model: Model = {
    session: link.session,
    positionSec: 0,
    playlists: [],
    playlistsLoading: false,
    focus: 'queue',
    cursor: { queue: 0, playlists: 0, results: 0 },
    typing: null,
    results: null,
    filters: [],
    filterParams: null,
    searching: false,
    notice: null,
    help: false,
    port,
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

  function draw(): void {
    const player = model.session.player;
    const elapsed = clock.playing ? (Date.now() - clock.at) / 1000 : 0;
    model.positionSec = clock.position + elapsed;
    if (player?.track?.durationSec) model.positionSec = Math.min(model.positionSec, player.track.durationSec);
    const cols = stdout.columns || 80;
    const rows = stdout.rows || 24;
    const lines = render(model, { cols, rows, t, paint });
    stdout.write('\x1b[H' + lines.map((line) => line + '\x1b[K').join('\r\n') + '\x1b[J');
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
    const sizes: Record<Focus, number> = {
      queue: upcoming(model.session.player).length,
      playlists: model.playlists.length,
      results: model.results?.length ?? 0,
    };
    for (const key of Object.keys(sizes) as Focus[]) {
      model.cursor[key] = Math.max(0, Math.min(sizes[key] - 1, model.cursor[key]));
    }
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

  function onTypingKey(key: Key): void {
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

  function onKey(key: Key): void {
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
      case 'g':
        songs.clear();
        for (const id of openLists) void loadSongs(id);
        void loadPlaylists();
        break;
      case 'tab':
      case 'backtab':
        if (model.results === null && !model.searching) model.focus = model.focus === 'queue' ? 'playlists' : 'queue';
        break;
      case 'up':
      case 'k':
        move(-1);
        break;
      case 'down':
      case 'j':
        move(1);
        break;
      case 'pageup':
        move(-listHeights(stdout.rows || 24, model.results !== null, model.filters.length > 0)[model.focus]);
        break;
      case 'pagedown':
        move(listHeights(stdout.rows || 24, model.results !== null, model.filters.length > 0)[model.focus]);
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
    stdout.write('\x1b[?25h\x1b[?1049l'); // show the cursor, leave the alternate screen
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
  }

  stdout.write('\x1b[?1049h\x1b[?25l'); // alternate screen, hide the cursor
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  stdin.on('data', (data: string) => {
    for (const key of parseKeys(data)) onKey(key);
  });
  stdout.on('resize', draw);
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

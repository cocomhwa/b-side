// Draws the full-screen terminal player as lines of text.
//
// This file only turns a model into lines; it does not touch the terminal, so
// it can be tested directly. Every line it returns fits in `cols` columns.

import { Translate } from '../../core/i18n';
import { Page, PlayerState, Playlist, PlaylistTrack, QueueItem, SearchFilter, SearchResult, Session } from '../../core/protocol';
import { clip, fit, fitRight, formatTime, padTo, Paint, stripAnsi, truncate, width, wrapText } from './text';

export type Focus = 'queue' | 'playlists' | 'results' | 'lyrics' | 'page';

/** The lyrics of the current song, as far as they are known. */
export type LyricsView = { status: 'loading' } | { status: 'none' } | { status: 'error'; error: string } | { status: 'ready'; text: string; source: string };

/**
 * One line of the playlists list or of the search results. An open playlist is
 * followed by its songs, so the list is flat by the time it is drawn.
 */
export interface Entry {
  /**
   * list: a playlist that opens in place; album: plays as a whole, and opens as a page when it has a `pageId`;
   * song: a search result or a song on a page; track: a song inside an open playlist; note: a message;
   * shelf: the title of a group on a page; artist and place (Home, Charts…): open as a page.
   */
  kind: 'list' | 'album' | 'song' | 'track' | 'note' | 'shelf' | 'artist' | 'place';
  title: string;
  detail: string;
  trailing: string;
  open?: boolean;
  videoId?: string;
  playlistId?: string;
  /** The page this line opens. */
  pageId?: string;
  /** A song's place in its album, shown before the title. */
  number?: number;
  /** The address of its small cover, where it has one. */
  thumbnail?: string | null;
}

/** The songs of a playlist that has been opened. */
export type Songs = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; tracks: PlaylistTrack[]; hasMore: boolean };

/** The small cover of a line, when it has one. */
const cover = (thumbnail: string | null | undefined): { thumbnail?: string } => (thumbnail ? { thumbnail } : {});

/** A playlist line and, when it is open, its songs (or a message in their place). */
function pushList(out: Entry[], id: string, title: string, detail: string, open: ReadonlySet<string>, songs: ReadonlyMap<string, Songs>, t: Translate, thumbnail: string | null = null): void {
  const isOpen = open.has(id);
  out.push({ kind: 'list', title, detail, trailing: '', open: isOpen, playlistId: id, ...cover(thumbnail) });
  if (!isOpen) return;
  const loaded = songs.get(id) ?? { status: 'loading' };
  const note = (text: string): Entry => ({ kind: 'note', title: text, detail: '', trailing: '', playlistId: id });
  if (loaded.status === 'loading') out.push(note(t('Loading songs…')));
  else if (loaded.status === 'error') out.push(note(loaded.error));
  else if (loaded.tracks.length === 0) out.push(note(t('This playlist has no songs.')));
  else {
    for (const track of loaded.tracks) {
      out.push({ kind: 'track', title: track.title, detail: track.artist, trailing: track.duration, videoId: track.videoId, playlistId: id, ...cover(track.thumbnail) });
    }
    if (loaded.hasMore) out.push(note(t('Only the first {0} songs are shown. The rest are in YouTube Music.', loaded.tracks.length)));
  }
}

/** The four places Browse starts from. */
export function browseEntries(t: Translate): Entry[] {
  const place = (pageId: string, title: string): Entry => ({ kind: 'place', title, detail: '', trailing: '', pageId });
  return [place('home', t('Home')), place('charts', t('Charts')), place('new', t('New albums')), place('history', t('Recently played'))];
}

/** Lays a page out as lines: each shelf's title, then what is on it. Playlists open in place, as everywhere else. */
export function pageEntries(page: Page, open: ReadonlySet<string>, songs: ReadonlyMap<string, Songs>, t: Translate): Entry[] {
  const out: Entry[] = [];
  for (const shelf of page.shelves) {
    if (shelf.title) out.push({ kind: 'shelf', title: shelf.title, detail: '', trailing: '' });
    for (const item of shelf.items) {
      if (item.kind === 'song' && item.videoId) {
        // One of an album's own songs is played inside the album, so the rest of it follows.
        const inside = item.inList && page.playlistId ? page.playlistId : undefined;
        out.push({ kind: 'song', title: item.title, detail: item.subtitle, trailing: item.trailing, videoId: item.videoId, playlistId: inside, number: item.number ?? undefined, ...cover(item.thumbnail) });
      } else if (item.kind === 'playlist' && item.playlistId) {
        pushList(out, item.playlistId, item.title, item.subtitle, open, songs, t, item.thumbnail);
      } else if (item.kind === 'album' && item.pageId) {
        out.push({ kind: 'album', title: item.title, detail: item.subtitle, trailing: '', pageId: item.pageId, playlistId: item.playlistId ?? undefined, ...cover(item.thumbnail) });
      } else if (item.kind === 'artist' && item.pageId) {
        out.push({ kind: 'artist', title: item.title, detail: item.subtitle, trailing: '', pageId: item.pageId, ...cover(item.thumbnail) });
      }
    }
  }
  return out;
}

/** Lays out playlists (or playlist-like search results) with the songs of the open ones under them. */
export function entriesFor(
  items: Array<Playlist | SearchResult>,
  open: ReadonlySet<string>,
  songs: ReadonlyMap<string, Songs>,
  t: Translate,
): Entry[] {
  const out: Entry[] = [];
  for (const item of items) {
    if ('videoId' in item && item.videoId) {
      out.push({ kind: 'song', title: item.title, detail: item.subtitle, trailing: '', videoId: item.videoId, ...cover(item.thumbnail) });
      continue;
    }
    const id = 'id' in item ? item.id : item.playlistId;
    if (!id) continue;
    if ('browsable' in item && !item.browsable) {
      out.push({ kind: 'album', title: item.title, detail: item.subtitle, trailing: '', playlistId: id, ...cover(item.thumbnail) });
      continue;
    }
    pushList(out, id, item.title, item.subtitle ?? '', open, songs, t, item.thumbnail);
  }
  return out;
}

export interface Model {
  session: Session;
  /** Position extrapolated to "now", in seconds. */
  positionSec: number;
  playlists: Entry[];
  playlistsLoading: boolean;
  focus: Focus;
  /** The selected line of each list; for the lyrics, the first line on screen. */
  cursor: Record<Focus, number>;
  /** Set while the lyrics are switched on (L). */
  lyrics?: LyricsView | null;
  /** The page that is open (Browse, Home, an album…); it takes the place of the lists. `title` is the path to it. */
  page?: { title: string; entries: Entry[]; status: 'loading' | 'ready' | 'error'; error?: string } | null;
  /** The volume under the pointer while the volume bar is being dragged; the player's own otherwise. */
  dragVolume?: number | null;
  /**
   * A list of things to do, opened with a click ("menu" at the top, or ⋯ on a
   * song): choosing a line presses its key. A line without a key only closes the list.
   */
  menu?: { title: string; items: Array<{ label: string; key: string }>; cursor: number } | null;
  /** The question "add this song to which playlist?", while it is being asked. */
  chooser?: { title: string; choices: Array<{ title: string; detail: string }>; cursor: number; loading: boolean } | null;
  /** The search line while it is being typed; null when not searching. */
  typing: string | null;
  results: Entry[] | null;
  /** The filters YouTube Music offered for the search, and the one applied (null: none). */
  filters: SearchFilter[];
  filterParams: string | null;
  searching: boolean;
  /** A one-line notice (an error, "Link copied", …). */
  notice: string | null;
  help: boolean;
  port: number;
  /** Leave room beside the song for its cover picture (drawn by the terminal, not as text). */
  art?: boolean;
  /**
   * Songs and playlists as in the editor's sidebar: two lines each (the name,
   * and under it the artist), with a small cover before them.
   */
  rowArt?: boolean;
}

/** What a click at some place on the screen means. */
export type Action =
  | { type: 'toggle' | 'previous' | 'next' | 'like' | 'shuffle' | 'repeat' | 'mute' | 'volumeUp' | 'volumeDown' | 'autoplay' | 'clearQueue' | 'back' }
  | { type: 'choose'; index: number }
  | { type: 'seek'; ratio: number }
  /** A place on the volume bar: 0 is silent, 1 is full. */
  | { type: 'volume'; ratio: number }
  | { type: 'focus'; list: Focus }
  | { type: 'row'; list: Focus; index: number }
  | { type: 'playAll'; list: Focus; index: number }
  | { type: 'filter'; index: number }
  /** A key named on screen (at the bottom, or a line of a menu): a click presses it. */
  | { type: 'key'; key: string }
  /** "menu" at the top: what otherwise only has a key. */
  | { type: 'menu' }
  /** A line of the open menu. */
  | { type: 'pick'; index: number }
  /** ⋯ at the end of a song's line: what can be done with that song. */
  | { type: 'more'; list: Focus; index: number };

/** A clickable stretch of one line: columns `from` (included) to `to` (excluded), counted from 0. */
export interface Hit {
  row: number;
  from: number;
  to: number;
  action: Action;
}

/** Where the cover picture goes, in rows and columns counted from 0. */
export interface ArtBox {
  row: number;
  col: number;
  rows: number;
  cols: number;
}

export interface Layout {
  lines: string[];
  hits: Hit[];
  art: ArtBox | null;
  /** The small covers of the lines on screen: where each goes (two rows tall, ROW_ART_COLS wide) and its address. */
  rowArt: Array<{ row: number; col: number; url: string }>;
  /** The lyrics on screen: the first line shown, how many fit, and how many there are. */
  lyrics: { start: number; height: number; total: number } | null;
}

/** From this width on, the lyrics get a column of their own beside the lists. */
const LYRICS_SIDE_COLS = 100;
/** From this height on, a narrower terminal shows the lyrics as a section of their own above the lists. */
const LYRICS_STACKED_ROWS = 23;

/**
 * Where the lyrics go when they are switched on. As in the editor's sidebar,
 * they are shown together with the lists: `side`, in a column beside them on a
 * wide terminal; `stacked`, as a section above them on a narrower one. Only a
 * terminal too short for both gives the lyrics the lists' place (`only`), and
 * there a search, a page or a menu takes the room back until it is closed.
 */
export function lyricsPlacement(model: Pick<Model, 'lyrics' | 'results' | 'searching' | 'page' | 'chooser' | 'menu'>, cols: number, rows = 24): 'side' | 'stacked' | 'only' | null {
  if (!model.lyrics) return null;
  if (cols >= LYRICS_SIDE_COLS) return 'side';
  if (rows >= LYRICS_STACKED_ROWS) return 'stacked';
  return model.results !== null || model.searching || model.page || model.chooser || model.menu ? null : 'only';
}

/** How many columns the volume bar is wide. */
const VOLUME_CELLS = 10;

const ART_COLS = 12;
/** How wide a line's small cover is; it is two rows tall. */
export const ROW_ART_COLS = 4;
const ART_ROWS = 6;

/** The action under a click, if any. The last matching region wins (a button on a row beats the row). */
export function actionAt(hits: Hit[], row: number, col: number): Action | null {
  let found: Action | null = null;
  for (const hit of hits) {
    if (hit.row === row && col >= hit.from && col < hit.to) found = hit.action;
  }
  return found;
}

export interface RenderOptions {
  cols: number;
  rows: number;
  t: Translate;
  paint: Paint;
}

/** Songs still to come, the current one excluded. */
export function upcoming(player: PlayerState | null): QueueItem[] {
  if (!player) return [];
  const selected = player.queue.findIndex((item) => item.selected);
  return selected >= 0 ? player.queue.slice(selected + 1) : player.queue;
}

/** How many rows of each list are visible, given the screen height. */
export function listHeights(
  rows: number,
  showingResults: boolean,
  hasFilters = false,
  queueCount = 1000,
  playlistCount = 1000,
): { queue: number; playlists: number; results: number } {
  // 9 lines of header and player above, 3 of notice and keys below, 2 list titles.
  const free = Math.max(4, rows - 9 - 3);
  if (showingResults) return { queue: 0, playlists: 0, results: Math.max(2, free - 1 - (hasFilters ? 1 : 0)) };
  const body = Math.max(4, free - 3); // two titles and the gap between the lists
  // A list is given what it has to show. When both fit, the playlists take
  // whatever is left, so opening one shows its songs. When they do not, neither
  // gets less than half unless it needs less.
  const wantQueue = Math.max(1, queueCount);
  const wantLists = Math.max(1, playlistCount);
  const half = Math.floor(body / 2);
  let queue: number;
  if (wantQueue + wantLists <= body || wantQueue <= half) queue = wantQueue;
  else if (wantLists <= body - half) queue = body - wantLists;
  else queue = half;
  queue = Math.max(1, Math.min(queue, body - 2));
  return { queue, playlists: body - queue, results: 0 };
}

/** The first visible row, so that `cursor` stays on screen. */
export function scrollStart(cursor: number, height: number, total: number): number {
  if (total <= height) return 0;
  return Math.max(0, Math.min(total - height, cursor - Math.floor(height / 2)));
}

function center(text: string, cols: number): string {
  const cut = truncate(text, cols);
  return ' '.repeat(Math.max(0, Math.floor((cols - width(cut)) / 2))) + cut;
}

/** Wraps a sentence into lines no wider than `columns`. */
function wrap(text: string, columns: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && width(line) + 1 + width(word) > columns) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.map((part) => truncate(part, columns));
}

function gate(model: Model, { cols, t, paint }: RenderOptions): string[] | null {
  const { session } = model;
  if (session.link === 'connected' && session.player) return null;
  const inner = Math.max(10, cols - 4);
  let title: string;
  let body: string[] = [];
  let extra: string[] = [];

  if (session.link === 'pairing') {
    title = t('Waiting for approval…');
    body = wrap(t('If the Chrome extension icon shows the same code, press y to allow it.'), inner);
    extra = ['', paint.bold(center((session.pairingCode ?? '').split('').join(' '), cols)), '', center(t('y allow   n deny'), cols)];
  } else if (session.link === 'error') {
    title = t('Cannot connect');
    body = wrap(
      session.error === 'port_in_use'
        ? t('Port {0} is being used by another program. Choose another with --port, and set the same one in the Chrome extension\'s popup.', model.port)
        : t('Port {0} could not be opened. Choose another with --port, and set the same one in the Chrome extension\'s popup.', model.port),
      inner,
    );
  } else if (session.link === 'connected') {
    title = t('Looking for the YouTube Music window…');
    body = wrap(t('If the app is already open, reload its window once.'), inner);
  } else if (session.link === 'starting') {
    title = t('Getting ready…');
  } else {
    title = t('Open YouTube Music');
    body = wrap(t('B-Side connects on its own once YouTube Music is running in Chrome.'), inner);
  }
  return ['', '', paint.bold(center(title, cols)), '', ...body.map((line) => paint.dim(center(line, cols))), ...extra];
}

function row(selected: boolean, focused: boolean, columns: Array<[string, number, ('left' | 'right')?]>, { paint }: RenderOptions, dim = false): string {
  const marker = selected && focused ? '>' : ' ';
  const cells = columns.map(([text, size, align]) => (align === 'right' ? fitRight(text, size) : fit(text, size)));
  const line = ` ${marker} ${cells.join('  ')} `;
  if (selected && focused) return paint.inverse(line);
  return dim ? paint.dim(line) : line;
}

/**
 * A line as the sidebar shows it, two rows tall: the name with what belongs at
 * its right, and under it the detail (the artist), both to the right of the
 * room left for the small cover. `indent` moves cover and text in together.
 */
function tallRow(selected: boolean, focused: boolean, indent: number, title: string, detail: string, trailing: string, { cols, paint }: RenderOptions, dim = false): [string, string] {
  const marker = selected && focused ? '>' : ' ';
  const lead = ` ${marker} ` + ' '.repeat(indent + ROW_ART_COLS + 1);
  const room = Math.max(8, cols - 2 - width(lead));
  const first = fit(title, Math.max(2, room - 9)) + '  ' + fitRight(trailing, 6) + ' ';
  const second = fit(detail, room - 1) + ' ';
  const blank = ' '.repeat(width(lead));
  if (selected && focused) return [lead + paint.inverse(first), blank + paint.inverse(second)];
  // What stands before the text is left plain: a picture is drawn there, and the iTerm2 way writes around it.
  return [lead + (dim ? paint.dim(first) : first), blank + paint.dim(second)];
}

/** A playlist or result line, two rows tall (see tallRow): what stands for it in the room of one line is spread over two. */
function tallEntry(entry: Entry, selected: boolean, focused: boolean, options: RenderOptions): [string, string] {
  const { cols } = options;
  if (entry.kind === 'shelf') return ['', ' ' + options.paint.dim(truncate(entry.title, Math.max(1, cols - 2)))];
  const inside = entry.kind === 'track' || entry.kind === 'note';
  if (entry.kind === 'note') return [row(selected, focused, [[(inside ? '    ' : '') + '  ' + entry.title, Math.max(8, cols - 6)]], options, true), ''];
  const trailing = entry.kind === 'list' || (entry.kind === 'album' && entry.playlistId) ? '▶' : entry.kind === 'artist' || entry.kind === 'place' || entry.kind === 'album' ? '›' : entry.trailing;
  const name = (entry.kind === 'list' ? (entry.open ? '▾ ' : '▸ ') : '') + (entry.number ? `${entry.number}. ` : '') + entry.title;
  return tallRow(selected, focused, inside ? 2 : 0, name, entry.detail, trailing, options);
}

/** A playlist or result line: an arrow for playlists that open, songs inside them one step in. */
function entryRow(entry: Entry, selected: boolean, focused: boolean, options: RenderOptions): string {
  const { cols } = options;
  const inside = entry.kind === 'track' || entry.kind === 'note';
  const lead = (inside ? '    ' : '') + (entry.kind === 'list' ? (entry.open ? '▾ ' : '▸ ') : '  ');
  const room = Math.max(8, cols - 6); // what `row` leaves for the cells
  // The title of a shelf stands a step out from what is on it, and is never the selected line.
  if (entry.kind === 'shelf') return ' ' + options.paint.dim(truncate(entry.title, Math.max(1, cols - 2)));
  if (entry.kind === 'note') return row(selected, focused, [[lead + entry.title, room]], options, true);
  // A playlist or an album can be played as a whole: the mark at the right edge does that when clicked.
  // What only opens as a page (an artist, Home…) shows where it leads instead.
  const trailing = entry.kind === 'list' || (entry.kind === 'album' && entry.playlistId) ? '▶' : entry.kind === 'artist' || entry.kind === 'place' || entry.kind === 'album' ? '›' : entry.trailing;
  const name = lead + (entry.number ? `${entry.number}. ` : '') + entry.title;
  if (cols < 60) return row(selected, focused, [[name, room - 8], [trailing, 6, 'right']], options);
  const detail = Math.min(30, Math.floor(room * 0.4));
  return row(selected, focused, [[name, room - detail - 2 - 8], [entry.detail, detail], [trailing, 6, 'right']], options);
}

/** The visible part of a list of entries, with the index of each visible entry. */
function entryList(entries: Entry[], cursor: number, height: number, focused: boolean, options: RenderOptions): Array<{ line: string; index: number; entry: Entry }> {
  const start = scrollStart(cursor, height, entries.length);
  return entries.slice(start, start + height).map((entry, offset) => ({ line: entryRow(entry, start + offset === cursor, focused, options), index: start + offset, entry }));
}

/** The search filters on one line; the applied one (or "All") is highlighted. Each is clickable. */
function filterLine(model: Model, { cols, t, paint }: RenderOptions): { line: string; chips: Array<{ from: number; to: number; index: number }> } {
  const all = [{ label: t('All'), on: model.filterParams === null }, ...model.filters.map((filter) => ({ label: filter.label, on: filter.params === model.filterParams }))];
  let line = '   ';
  let used = 3;
  const chips: Array<{ from: number; to: number; index: number }> = [];
  for (const [position, chip] of all.entries()) {
    const text = ` ${chip.label} `;
    if (used + width(text) + 1 > cols - 1) break;
    line += (chip.on ? paint.inverse(text) : paint.dim(text)) + ' ';
    chips.push({ from: used, to: used + width(text), index: position - 1 }); // -1 is "All"
    used += width(text) + 1;
  }
  return { line, chips };
}

function listTitle(label: string, focused: boolean, { paint }: RenderOptions): string {
  return ' ' + (focused ? paint.bold(paint.blue(label)) : paint.dim(label));
}

/** The lyrics as a block `columns` wide and at most `height` lines tall: a title, then the part that is scrolled to. */
function lyricsBlock(model: Model, columns: number, height: number, options: RenderOptions): { lines: string[]; start: number; height: number; total: number } {
  const { t, paint } = options;
  const view = model.lyrics ?? { status: 'none' };
  const inner = Math.max(4, columns - 4);
  let content: string[];
  let dimFrom = 0;
  if (view.status === 'ready') {
    content = view.text.split('\n').flatMap((line) => wrapText(line, inner));
    dimFrom = content.length;
    if (view.source) content.push('', ...wrapText(view.source, inner));
  } else {
    content = wrapText(view.status === 'loading' ? t('Loading lyrics…') : view.status === 'error' ? view.error : t('No lyrics for this song.'), inner);
  }
  const room = Math.max(1, height - 1);
  const start = Math.max(0, Math.min(content.length - room, model.cursor.lyrics || 0));
  const shown = content.slice(start, start + room);
  const range = content.length > room ? t('{0}–{1} of {2}', start + 1, start + shown.length, content.length) : '';
  const title = t('Lyrics');
  const gap = ' '.repeat(Math.max(1, columns - 2 - width(title) - width(range)));
  const lines = [listTitle(title, model.focus === 'lyrics', options) + (range ? gap + paint.dim(range) : '')];
  for (const [offset, line] of shown.entries()) lines.push(start + offset >= dimFrom ? paint.dim('   ' + line) : '   ' + line);
  return { lines: lines.map((line) => clip(line, columns)), start, height: room, total: content.length };
}

function help({ t, cols, paint }: RenderOptions): string[] {
  const keys: Array<[string, string]> = [
    ['space', t('play / pause')],
    ['n  p', t('next / previous song')],
    ['←  →', t('back / forward 10 seconds')],
    ['+  -', t('volume up / down')],
    ['m', t('mute')],
    ['l', t('like')],
    ['L', t('show or hide the lyrics')],
    ['c', t('small covers on every line, or plain lines (where the terminal draws pictures)')],
    ['b', t('browse: Home, Charts, New albums, Recently played')],
    ['A', t('add the selected song to a playlist')],
    ['o  O', t('go to the selected song\'s album / artist')],
    ['t', t('autoplay on / off')],
    ['C', t('clear the queue')],
    ['s', t('shuffle the queue')],
    ['r', t('repeat mode')],
    ['tab', t('switch between the queue, playlists and lyrics')],
    ['↑ ↓  j k', t('move in the list')],
    ['enter', t('open the selected playlist, or play the selected song')],
    ['P', t('play the whole playlist')],
    ['a', t('play the selected song next')],
    ['f  F', t('next / previous search filter')],
    ['d', t('remove the selected song from the queue')],
    ['/', t('search')],
    ['g', t('reload playlists')],
    ['esc', t('close search or this help; go back one page')],
    ['q', t('quit')],
    [t('mouse'), t('click anything on screen; drag the progress bar and the volume bar; "menu" and ⋯ list the rest; the wheel scrolls')],
  ];
  return ['', ' ' + paint.bold(t('Keys')), '', ...keys.map(([key, text]) => truncate(`   ${fit(key, 10)} ${text}`, cols))];
}

/** What a key is called in the hints at the bottom, when it is not the character itself. */
const HINT_KEYS: Record<string, string> = { space: ' ', enter: 'enter', esc: 'escape', tab: 'tab' };

/**
 * The key hints at the bottom ("n next   / search") are buttons too: a click
 * on one presses its key. `text` is the whole line of hints, drawn from
 * column 1 and cut to `cols - 2` columns; a hint whose key is cut off, or that
 * stands for several keys (↑↓), is not clickable.
 */
export function hintHits(text: string, cols: number, row: number): Hit[] {
  const end = 1 + width(truncate(text, cols - 2));
  const out: Hit[] = [];
  let at = 1;
  for (const hint of text.split('   ')) {
    const name = hint.split(' ')[0];
    const key = HINT_KEYS[name] ?? (Array.from(name).length === 1 && name >= '!' && name <= '~' ? name : null);
    if (key && at + width(name) <= end) out.push({ row, from: Math.max(0, at - 1), to: Math.min(end, at + width(hint) + 1), action: { type: 'key', key } });
    at += width(hint) + 3;
  }
  return out;
}

/**
 * Lays the screen out: exactly `rows` lines, each at most `cols` columns wide,
 * what a click on each place means, and where the cover picture goes.
 */
export function layout(model: Model, options: RenderOptions): Layout {
  const { cols, rows, t, paint } = options;
  const lines: string[] = [];
  const hits: Hit[] = [];
  const rowArt: Layout['rowArt'] = [];
  let art: ArtBox | null = null;
  let lyrics: Layout['lyrics'] = null;
  const { session } = model;
  const player = session.player;
  /** Marks columns [from, to) of the line about to be pushed as clickable. */
  const hit = (from: number, to: number, action: Action) => hits.push({ row: lines.length, from, to, action });

  const status =
    session.link === 'connected' ? paint.green('● ' + t('Connected')) : session.link === 'error' ? paint.red('● ' + t('Error')) : paint.yellow('● ' + t('Waiting'));
  const statusWidth = width(stripAnsi(status));
  // Beside the name, always in sight for the mouse: search, browse, lyrics, and
  // "menu" for the rest. On a narrow screen "menu" stays and the others go, last first.
  const tools: Array<{ label: string; action: Action; on: boolean }> = [
    { label: t('search'), action: { type: 'key', key: '/' }, on: model.typing !== null || model.results !== null || model.searching },
    { label: t('browse'), action: { type: 'key', key: 'b' }, on: !!model.page },
    { label: t('lyrics'), action: { type: 'key', key: 'L' }, on: !!model.lyrics },
    { label: t('menu'), action: { type: 'menu' }, on: !!model.menu },
  ];
  const toolsRoom = !model.help && session.link === 'connected' && player ? cols - 7 - 2 - statusWidth - 1 : 0;
  const toolsWidth = (shown: typeof tools) => shown.reduce((sum, tool) => sum + 2 + width(tool.label), 0);
  let shown = tools.slice(-1);
  if (toolsWidth(shown) > toolsRoom) shown = [];
  else for (let count = 1; count < tools.length && toolsWidth([...tools.slice(0, count), ...shown.slice(-1)]) <= toolsRoom; count++) shown = [...tools.slice(0, count), tools[tools.length - 1]];
  let head = '';
  let headAt = 7;
  for (const tool of shown) {
    hit(headAt + 1, headAt + 2 + width(tool.label) + 1, tool.action);
    head += '  ' + (tool.on ? paint.inverse(tool.label) : tool.label);
    headAt += 2 + width(tool.label);
  }
  lines.push(' ' + paint.bold(paint.blue('B-Side')) + head + ' '.repeat(Math.max(1, cols - 8 - toolsWidth(shown) - statusWidth - 1)) + status);

  const blocked = gate(model, options);
  if (model.help) {
    lines.push(...help(options));
  } else if (blocked) {
    lines.push(...blocked);
  } else if (player) {
    const track = player.track;
    // The cover sits to the left of the song, when asked for and when there is room.
    const withArt = !!model.art && !!track && !!track.thumbnail && cols >= 72 && rows >= 18;
    const ox = withArt ? ART_COLS + 2 : 0;
    const pad = ' '.repeat(ox);
    const inner = Math.max(10, cols - 6 - ox);
    if (withArt) art = { row: 1, col: 1, rows: ART_ROWS, cols: ART_COLS };
    if (model.typing !== null) {
      // The search box opens right under "search" at the top, where the click or the key just went.
      // × at its right end closes it, as Esc does (so does a click anywhere else).
      const label = ` ${t('Search')} `;
      const typed = truncate(model.typing, Math.max(1, cols - ox - 8 - width(label)));
      const used = ox + 1 + width(label) + 1 + width(typed) + 1;
      hit(cols - 5, cols, { type: 'key', key: 'escape' });
      lines.push(pad + ' ' + paint.inverse(label) + ' ' + typed + paint.inverse(' ') + ' '.repeat(Math.max(1, cols - 3 - used)) + '×');
    } else {
      lines.push(pad);
    }
    if (track) {
      const icon = player.playing ? paint.green('▶') : paint.dim('‖');
      const liked = track.likeStatus === 'LIKE';
      hit(ox, ox + 3, { type: 'toggle' });
      hit(ox + inner + 1, ox + inner + 4, { type: 'like' });
      lines.push(`${pad} ${icon} ${paint.bold(fit(track.title || t('Untitled'), inner - 2))} ${liked ? paint.red('♥') : paint.dim('♡')}`);
      const album = player.adPlaying ? t('Ad playing') : track.album;
      lines.push(pad + '   ' + paint.dim(truncate([track.artist, album].filter(Boolean).join(' · '), inner)));
      const ratio = track.durationSec > 0 ? Math.max(0, Math.min(1, model.positionSec / track.durationSec)) : 0;
      const filled = Math.round(ratio * inner);
      // A click on the bar jumps there: each column stands for its middle.
      for (let column = 0; column < inner && track.durationSec > 0; column++) hit(ox + 3 + column, ox + 4 + column, { type: 'seek', ratio: (column + 0.5) / inner });
      lines.push(pad + '   ' + paint.blue('━'.repeat(filled)) + paint.dim('─'.repeat(inner - filled)));
      const now = formatTime(Math.min(model.positionSec, track.durationSec || model.positionSec));
      const total = formatTime(track.durationSec);
      lines.push(pad + '   ' + now + ' '.repeat(Math.max(1, inner - now.length - total.length)) + total);
    } else {
      lines.push('   ' + paint.dim(truncate(t('Nothing is playing. Pick a playlist below to start.'), inner)), '', '', '');
    }

    // One line of controls, each clickable.
    const repeat = { NONE: t('Repeat off'), ALL: t('Repeat all'), ONE: t('Repeat one') }[player.repeat];
    const controls: Array<[string, Action]> = [
      ['<<', { type: 'previous' }],
      [player.playing ? '||' : '> ', { type: 'toggle' }],
      ['>>', { type: 'next' }],
      [t('shuffle'), { type: 'shuffle' }],
      [repeat, { type: 'repeat' }],
    ];
    let controlLine = pad + '   ';
    let at = ox + 3;
    for (const [label, action] of controls) {
      const size = width(label);
      if (at + size > ox + 3 + inner) break;
      hit(at - 1, at + size + 1, action);
      controlLine += paint.dim(label) + '   ';
      at += size + 3;
    }
    // The volume: its name switches the sound off and on, and the bar after it is clicked or dragged, as in the sidebar.
    const volume = Math.max(0, Math.min(100, Math.round(model.dragVolume ?? player.volume)));
    const silent = player.muted && model.dragVolume == null;
    const volumeLabel = silent ? t('muted') : t('volume {0}', volume);
    if (at + width(volumeLabel) + 1 + VOLUME_CELLS <= ox + 3 + inner) {
      hit(at - 1, at + width(volumeLabel), { type: 'mute' });
      controlLine += paint.dim(volumeLabel) + ' ';
      at += width(volumeLabel) + 1;
      const filled = Math.round((volume / 100) * VOLUME_CELLS);
      // Each column of the bar stands for its right edge, so the last one is full volume.
      for (let cell = 0; cell < VOLUME_CELLS; cell++) hit(at + cell, at + cell + 1, { type: 'volume', ratio: (cell + 1) / VOLUME_CELLS });
      controlLine += (silent ? paint.dim('━'.repeat(filled)) : paint.blue('━'.repeat(filled))) + paint.dim('─'.repeat(VOLUME_CELLS - filled));
    } else if (at + width(volumeLabel) <= ox + 3 + inner) {
      hit(at - 1, at + width(volumeLabel) + 1, { type: 'mute' });
      controlLine += paint.dim(volumeLabel);
    }
    lines.push(controlLine);
    lines.push('');

    // In place of the lists, first that applies: the playlist question, search results, an open page.
    const showingResults = model.results !== null || model.searching;
    const showingPage = !showingResults && !!model.page;
    const hasFilters = showingResults && model.filters.length > 0;
    const placement = lyricsPlacement(model, cols, rows);
    // On a narrower terminal the lyrics are a section of their own, above the lists, about a third of the room.
    let lyricsUsed = 0;
    if (placement === 'stacked') {
      const room = Math.max(2, rows - 3 - lines.length);
      const block = lyricsBlock(model, cols, Math.max(4, Math.min(12, Math.floor(room * 0.35))), options);
      lyrics = { start: block.start, height: block.height, total: block.total };
      for (const line of block.lines) {
        hit(0, cols, { type: 'focus', list: 'lyrics' });
        lines.push(line);
      }
      lines.push('');
      lyricsUsed = block.lines.length + 1;
    }
    // With small covers a line is two rows tall, so a list holds half as many.
    const per = model.rowArt ? 2 : 1;
    const inRows = listHeights(rows - lyricsUsed, showingResults || showingPage || !!model.chooser || !!model.menu, hasFilters, upcoming(player).length * per, model.playlists.length * per);
    const holds = (rowsOfList: number) => Math.max(1, Math.floor(rowsOfList / per));
    // The playlist question and the menus keep their one-row lines; the lists count in lines of their own height.
    const heights = { queue: holds(inRows.queue), playlists: holds(inRows.playlists), results: holds(inRows.results), plain: inRows.results };
    // With the lyrics beside them, the lists keep the left part of the screen.
    const lyricsCols = placement === 'side' ? Math.max(40, Math.min(60, Math.floor(cols * 0.45))) : cols;
    const listCols = placement === 'side' ? cols - lyricsCols - 3 : cols;
    const listOptions = placement === 'side' ? { ...options, cols: listCols } : options;
    const listsTop = lines.length;
    const listsRoom = Math.max(2, rows - 3 - listsTop); // down to the notice and the keys
    // Narrow terminals show the title and length only.
    const wide = listCols >= 60;
    const titleWidth = Math.max(8, wide ? listCols - 38 : listCols - 14);
    const pushEntries = (list: Focus, entries: Entry[], height: number, focused: boolean) => {
      for (const { line, index, entry } of entryList(entries, model.cursor[list], height, focused, listOptions)) {
        const isSong = (entry.kind === 'song' || entry.kind === 'track') && !!entry.videoId;
        const drawn = model.rowArt ? tallEntry(entry, index === model.cursor[list], focused, listOptions) : [line];
        if (model.rowArt && entry.thumbnail && entry.kind !== 'note' && entry.kind !== 'shelf') {
          rowArt.push({ row: lines.length, col: 3 + (entry.kind === 'track' ? 2 : 0), url: entry.thumbnail });
        }
        for (const [part, text] of drawn.entries()) {
          if (entry.kind !== 'note' && entry.kind !== 'shelf') hit(0, listCols, { type: 'row', list, index });
          if (part === 0 && (entry.kind === 'list' || (entry.kind === 'album' && entry.playlistId))) hit(listCols - 9, listCols, { type: 'playAll', list, index });
          // A song has ⋯ in the two columns a list line leaves free: what can be done with it.
          if (part === 0 && isSong) hit(listCols - 3, listCols, { type: 'more', list, index });
          lines.push(part === 0 && isSong ? text + paint.dim('⋯') : text);
        }
      }
    };

    if (model.menu) {
      // A menu takes the place of the lists: each line is a click away, and presses the key it stands for.
      const menu = model.menu;
      lines.push(listTitle(truncate(menu.title, Math.max(4, listCols - 2)), true, listOptions));
      const start = scrollStart(menu.cursor, heights.plain, menu.items.length);
      for (const [offset, item] of menu.items.slice(start, start + heights.plain).entries()) {
        hit(0, listCols, { type: 'pick', index: start + offset });
        lines.push(row(start + offset === menu.cursor, true, [[item.label, Math.max(8, listCols - 6)]], listOptions));
      }
    } else if (placement === 'only') {
      const block = lyricsBlock(model, cols, listsRoom, options);
      lyrics = { start: block.start, height: block.height, total: block.total };
      for (const line of block.lines) {
        hit(0, cols, { type: 'focus', list: 'lyrics' });
        lines.push(line);
      }
    } else if (model.chooser) {
      // "Add this song to which playlist?": the playlists YouTube Music offers for it.
      const chooser = model.chooser;
      // The first two columns of the title cancel, as Esc does.
      hit(0, 3, { type: 'key', key: 'escape' });
      lines.push(' ' + paint.dim('‹ ') + paint.bold(paint.blue(truncate(chooser.title, Math.max(4, listCols - 4)))));
      if (chooser.loading) lines.push('   ' + paint.dim(t('Loading…')));
      else if (chooser.choices.length === 0) lines.push('   ' + paint.dim(truncate(t('There is no playlist to add to yet. Create one in YouTube Music first.'), listCols - 4)));
      const start = scrollStart(chooser.cursor, heights.plain, chooser.choices.length);
      const room = Math.max(8, listCols - 6);
      const detail = Math.min(24, Math.floor(room * 0.4));
      for (const [offset, choice] of chooser.choices.slice(start, start + heights.plain).entries()) {
        hit(0, listCols, { type: 'choose', index: start + offset });
        lines.push(row(start + offset === chooser.cursor, true, [[choice.title, room - detail - 2], [choice.detail, detail, 'right']], listOptions));
      }
    } else if (showingPage && model.page) {
      const page = model.page;
      // The first two columns of the title go back one page.
      hit(0, 3, { type: 'back' });
      lines.push(' ' + paint.dim('‹ ') + (model.focus === 'page' ? paint.bold(paint.blue(truncate(page.title, Math.max(4, listCols - 4)))) : paint.dim(truncate(page.title, Math.max(4, listCols - 4)))));
      if (page.status === 'loading') lines.push('   ' + paint.dim(t('Loading…')));
      else if (page.status === 'error') lines.push('   ' + paint.dim(truncate(page.error ?? '', listCols - 4)));
      else if (page.entries.length === 0) lines.push('   ' + paint.dim(t('Nothing here yet.')));
      else pushEntries('page', page.entries, heights.results, model.focus === 'page');
    } else if (showingResults) {
      const results = model.results ?? [];
      // The first two columns of the title close the search, as Esc does.
      hit(0, 3, { type: 'key', key: 'escape' });
      lines.push(' ' + paint.dim('‹ ') + (model.focus !== 'lyrics' ? paint.bold(paint.blue(t('Search results'))) : paint.dim(t('Search results'))));
      if (hasFilters) {
        const filters = filterLine(model, listOptions);
        for (const chip of filters.chips) hit(chip.from, chip.to, { type: 'filter', index: chip.index });
        lines.push(filters.line);
      }
      if (model.searching) lines.push('   ' + paint.dim(t('Searching…')));
      else if (results.length === 0) lines.push('   ' + paint.dim(truncate(t('No results. Try a different search.'), listCols - 4)));
      else pushEntries('results', results, heights.results, model.focus !== 'lyrics');
    } else {
      const queue = upcoming(player);
      hit(0, listCols, { type: 'focus', list: 'queue' });
      // At the right of the title: autoplay (when the page says how it is set) and clearing the queue.
      const queueTitle = queue.length ? `${t('Up next')} (${queue.length})` : t('Up next');
      // Where the words do not fit, a sign stands for each: ∞ for autoplay (lit while it is on), ⌫ for clearing.
      const tools: Array<{ label: string; sign: string; action: Action; lit?: boolean }> = [];
      if (typeof player.autoplay === 'boolean') tools.push({ label: player.autoplay ? t('autoplay on') : t('autoplay off'), sign: '∞', action: { type: 'autoplay' }, lit: player.autoplay });
      if (queue.some((item) => !item.automix)) tools.push({ label: t('clear'), sign: '⌫', action: { type: 'clearQueue' } });
      const widthOf = (texts: string[]) => texts.reduce((sum, text) => sum + width(text) + 3, 0);
      const fits = (texts: string[]) => texts.length > 0 && 1 + width(queueTitle) + 2 + widthOf(texts) <= listCols - 2;
      const signs = !fits(tools.map((tool) => tool.label));
      const texts = tools.map((tool) => (signs ? tool.sign : tool.label));
      let titleLine = listTitle(queueTitle, model.focus === 'queue', listOptions);
      // They end where the song lengths below them end (a list line leaves two columns free at the right).
      if (fits(texts)) {
        let at = listCols - 2 - widthOf(texts);
        titleLine += ' '.repeat(at - 1 - width(queueTitle));
        for (const [index, tool] of tools.entries()) {
          hit(at, at + width(texts[index]) + 2, tool.action);
          titleLine += '  ' + (signs && tool.lit ? paint.blue(texts[index]) : paint.dim(texts[index])) + ' ';
          at += width(texts[index]) + 3;
        }
      }
      lines.push(titleLine);
      if (queue.length === 0) lines.push('   ' + paint.dim(t('The queue is empty.')));
      const start = scrollStart(model.cursor.queue, heights.queue, queue.length);
      for (const [offset, item] of queue.slice(start, start + heights.queue).entries()) {
        const index = start + offset;
        const selected = index === model.cursor.queue;
        const drawn = model.rowArt
          ? tallRow(selected, model.focus === 'queue', 0, item.title, item.artist, item.duration, listOptions, item.automix)
          : [row(selected, model.focus === 'queue', wide ? [[item.title, titleWidth], [item.artist, 22], [item.duration, 6, 'right']] : [[item.title, titleWidth], [item.duration, 6, 'right']], listOptions, item.automix)];
        if (model.rowArt && item.thumbnail) rowArt.push({ row: lines.length, col: 3, url: item.thumbnail });
        for (const [part, text] of drawn.entries()) {
          hit(0, listCols, { type: 'row', list: 'queue', index });
          if (part === 0) hit(listCols - 3, listCols, { type: 'more', list: 'queue', index });
          lines.push(part === 0 ? text + paint.dim('⋯') : text);
        }
      }
      lines.push('');
      hit(0, listCols, { type: 'focus', list: 'playlists' });
      lines.push(listTitle(t('Playlists'), model.focus === 'playlists', listOptions));
      if (model.playlists.length === 0) lines.push('   ' + paint.dim(model.playlistsLoading ? t('Loading…') : t('No playlists yet.')));
      pushEntries('playlists', model.playlists, heights.playlists, model.focus === 'playlists');
    }

    if (placement === 'side') {
      // The lists were drawn `listCols` wide; the lyrics go to their right, line by line.
      const block = lyricsBlock(model, lyricsCols, listsRoom, options);
      lyrics = { start: block.start, height: block.height, total: block.total };
      for (let offset = 0; offset < listsRoom; offset++) {
        const left = padTo(lines[listsTop + offset] ?? '', listCols);
        lines[listsTop + offset] = left + paint.dim(' │ ') + (block.lines[offset] ?? '');
        hits.push({ row: listsTop + offset, from: listCols + 3, to: cols, action: { type: 'focus', list: 'lyrics' } });
      }
    }
  }

  // The last three lines: a notice, the search box (or nothing), the keys.
  const footer: string[] = [];
  footer.push(model.notice ? ' ' + paint.yellow(truncate(model.notice, cols - 2)) : '');
  let keys: string;
  if (model.typing !== null) {
    // The search box is at the top, under "search"; only without the player on screen does it stand here.
    const label = t('Search') + ': ';
    const atTop = !model.help && !blocked && !!player;
    footer.push(atTop ? '' : ' ' + paint.bold(label) + truncate(model.typing, Math.max(1, cols - 3 - width(label))) + paint.inverse(' '));
    keys = t('enter search   esc cancel');
  } else {
    footer.push('');
    keys = model.help || model.menu
      ? t('esc close')
      : blocked
        ? session.link === 'pairing'
          ? t('y allow   n deny   q quit')
          : t('q quit   ? keys')
        : model.chooser
          ? t('enter add   ↑↓ choose   esc cancel')
          : model.focus === 'lyrics'
          ? lyricsPlacement(model, cols, rows) !== 'only'
            ? t('↑↓ scroll   tab lists   L hide lyrics   space play/pause   ? keys   q quit')
            : t('↑↓ scroll   L back to lists   space play/pause   n next   ? keys   q quit')
          : model.results !== null
            ? t('enter open/play   P play all   a play next   f filter   esc close   q quit')
            : model.page
              ? t('enter open/play   P play all   A add to playlist   esc back   ? keys   q quit')
            : model.focus === 'playlists'
              ? t('enter open/play   P play playlist   tab lists   / search   ? keys   q quit')
              : t('space play/pause   n next   / search   b browse   L lyrics   ? keys   q quit');
  }
  footer.push(' ' + paint.dim(truncate(keys, cols - 2)));

  const bodyRows = Math.max(0, rows - footer.length);
  const body = lines.slice(0, bodyRows);
  while (body.length < bodyRows) body.push('');
  // The cover needs all of its rows; without them it is left out.
  if (art && art.row + art.rows > bodyRows) art = null;
  // The hints are clickable whenever they are on screen. Approving the Chrome
  // extension is the exception: that takes the y key itself, never a click.
  const pairing = !!blocked && session.link === 'pairing';
  const hints = rows >= footer.length ? hintHits(keys, cols, rows - 1).filter((entry) => !pairing || (entry.action.type === 'key' && entry.action.key === 'q')) : [];
  return {
    // Whatever the layout above did, no line may be wider than the screen.
    lines: [...body, ...footer].slice(0, rows).map((line) => clip(line, cols)),
    // Only what is actually on screen can be clicked; on the help screen, only the hints. (While the search box is
    // open everything stays clickable: the player closes the box first, then does what was clicked.)
    hits: [...(model.help ? [] : hits.filter((entry) => entry.row < bodyRows && entry.from < cols)), ...hints],
    art,
    // A small cover needs both of its rows on screen.
    rowArt: model.help || blocked ? [] : rowArt.filter((entry) => entry.row + 2 <= bodyRows),
    lyrics: model.help || blocked ? null : lyrics,
  };
}

/** The lines of `layout`: exactly `rows` of them, each at most `cols` columns wide. */
export function render(model: Model, options: RenderOptions): string[] {
  return layout(model, options).lines;
}

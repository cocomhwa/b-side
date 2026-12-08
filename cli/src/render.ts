// Draws the full-screen terminal player as lines of text.
//
// This file only turns a model into lines; it does not touch the terminal, so
// it can be tested directly. Every line it returns fits in `cols` columns.

import { Translate } from '../../core/i18n';
import { PlayerState, Playlist, PlaylistTrack, QueueItem, SearchFilter, SearchResult, Session } from '../../core/protocol';
import { clip, fit, fitRight, formatTime, Paint, stripAnsi, truncate, width } from './text';

export type Focus = 'queue' | 'playlists' | 'results';

/**
 * One line of the playlists list or of the search results. An open playlist is
 * followed by its songs, so the list is flat by the time it is drawn.
 */
export interface Entry {
  /** list: a playlist that opens; album: plays only as a whole; song: a search result; track: a song inside an open playlist; note: a message. */
  kind: 'list' | 'album' | 'song' | 'track' | 'note';
  title: string;
  detail: string;
  trailing: string;
  open?: boolean;
  videoId?: string;
  playlistId?: string;
}

/** The songs of a playlist that has been opened. */
export type Songs = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; tracks: PlaylistTrack[]; hasMore: boolean };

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
      out.push({ kind: 'song', title: item.title, detail: item.subtitle, trailing: '', videoId: item.videoId });
      continue;
    }
    const id = 'id' in item ? item.id : item.playlistId;
    if (!id) continue;
    if ('browsable' in item && !item.browsable) {
      out.push({ kind: 'album', title: item.title, detail: item.subtitle, trailing: '', playlistId: id });
      continue;
    }
    const isOpen = open.has(id);
    out.push({ kind: 'list', title: item.title, detail: item.subtitle ?? '', trailing: '', open: isOpen, playlistId: id });
    if (!isOpen) continue;
    const loaded = songs.get(id) ?? { status: 'loading' };
    const note = (title: string): Entry => ({ kind: 'note', title, detail: '', trailing: '', playlistId: id });
    if (loaded.status === 'loading') out.push(note(t('Loading songs…')));
    else if (loaded.status === 'error') out.push(note(loaded.error));
    else if (loaded.tracks.length === 0) out.push(note(t('This playlist has no songs.')));
    else {
      for (const track of loaded.tracks) {
        out.push({ kind: 'track', title: track.title, detail: track.artist, trailing: track.duration, videoId: track.videoId, playlistId: id });
      }
      if (loaded.hasMore) out.push(note(t('Only the first {0} songs are shown. The rest are in YouTube Music.', loaded.tracks.length)));
    }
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
  cursor: Record<Focus, number>;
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
export function listHeights(rows: number, showingResults: boolean, hasFilters = false): { queue: number; playlists: number; results: number } {
  // 9 lines of header and player above, 3 of notice and keys below, 2 list titles.
  const free = Math.max(4, rows - 9 - 3);
  if (showingResults) return { queue: 0, playlists: 0, results: Math.max(2, free - 1 - (hasFilters ? 1 : 0)) };
  const body = Math.max(4, free - 3); // two titles and the gap between the lists
  const playlists = Math.max(2, Math.min(6, Math.floor(body / 3)));
  return { queue: Math.max(2, body - playlists), playlists, results: 0 };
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

/** A playlist or result line: an arrow for playlists that open, songs inside them one step in. */
function entryRow(entry: Entry, selected: boolean, focused: boolean, options: RenderOptions): string {
  const { cols } = options;
  const inside = entry.kind === 'track' || entry.kind === 'note';
  const lead = (inside ? '    ' : '') + (entry.kind === 'list' ? (entry.open ? '▾ ' : '▸ ') : '  ');
  const room = Math.max(8, cols - 6); // what `row` leaves for the cells
  if (entry.kind === 'note') return row(selected, focused, [[lead + entry.title, room]], options, true);
  if (cols < 60) {
    return entry.trailing
      ? row(selected, focused, [[lead + entry.title, room - 8], [entry.trailing, 6, 'right']], options)
      : row(selected, focused, [[lead + entry.title, room]], options);
  }
  const detail = Math.min(30, Math.floor(room * 0.4));
  return row(selected, focused, [[lead + entry.title, room - detail - 2 - 8], [entry.detail, detail], [entry.trailing, 6, 'right']], options);
}

function entryList(entries: Entry[], cursor: number, height: number, focused: boolean, options: RenderOptions): string[] {
  const start = scrollStart(cursor, height, entries.length);
  return entries.slice(start, start + height).map((entry, offset) => entryRow(entry, start + offset === cursor, focused, options));
}

/** The search filters on one line; the applied one (or "All") is highlighted. */
function filterLine(model: Model, { cols, t, paint }: RenderOptions): string {
  const chips = [{ label: t('All'), on: model.filterParams === null }, ...model.filters.map((filter) => ({ label: filter.label, on: filter.params === model.filterParams }))];
  let line = '   ';
  let used = 3;
  for (const chip of chips) {
    const text = ` ${chip.label} `;
    if (used + width(text) + 1 > cols - 1) break;
    line += (chip.on ? paint.inverse(text) : paint.dim(text)) + ' ';
    used += width(text) + 1;
  }
  return line;
}

function listTitle(label: string, focused: boolean, { paint }: RenderOptions): string {
  return ' ' + (focused ? paint.bold(paint.blue(label)) : paint.dim(label));
}

function help({ t, cols, paint }: RenderOptions): string[] {
  const keys: Array<[string, string]> = [
    ['space', t('play / pause')],
    ['n  p', t('next / previous song')],
    ['←  →', t('back / forward 10 seconds')],
    ['+  -', t('volume up / down')],
    ['m', t('mute')],
    ['l', t('like')],
    ['s', t('shuffle the queue')],
    ['r', t('repeat mode')],
    ['tab', t('switch between the queue and playlists')],
    ['↑ ↓  j k', t('move in the list')],
    ['enter', t('open the selected playlist, or play the selected song')],
    ['P', t('play the whole playlist')],
    ['a', t('play the selected song next')],
    ['f  F', t('next / previous search filter')],
    ['d', t('remove the selected song from the queue')],
    ['/', t('search')],
    ['g', t('reload playlists')],
    ['esc', t('close search or this help')],
    ['q', t('quit')],
  ];
  return ['', ' ' + paint.bold(t('Keys')), '', ...keys.map(([key, text]) => truncate(`   ${fit(key, 10)} ${text}`, cols))];
}

/** Returns exactly `rows` lines, each at most `cols` columns wide. */
export function render(model: Model, options: RenderOptions): string[] {
  const { cols, rows, t, paint } = options;
  const lines: string[] = [];
  const { session } = model;
  const player = session.player;

  const status =
    session.link === 'connected' ? paint.green('● ' + t('Connected')) : session.link === 'error' ? paint.red('● ' + t('Error')) : paint.yellow('● ' + t('Waiting'));
  const statusWidth = width(stripAnsi(status));
  lines.push(' ' + paint.bold(paint.blue('B-Side')) + ' '.repeat(Math.max(1, cols - 8 - statusWidth - 1)) + status);

  const blocked = gate(model, options);
  if (model.help) {
    lines.push(...help(options));
  } else if (blocked) {
    lines.push(...blocked);
  } else if (player) {
    const inner = Math.max(10, cols - 6);
    const track = player.track;
    lines.push('');
    if (track) {
      const icon = player.playing ? paint.green('▶') : paint.dim('‖');
      const heart = track.likeStatus === 'LIKE' ? paint.red('♥') : ' ';
      lines.push(` ${icon} ${paint.bold(fit(track.title || t('Untitled'), inner - 2))} ${heart}`);
      const album = player.adPlaying ? t('Ad playing') : track.album;
      lines.push('   ' + paint.dim(truncate([track.artist, album].filter(Boolean).join(' · '), inner)));
      const ratio = track.durationSec > 0 ? Math.max(0, Math.min(1, model.positionSec / track.durationSec)) : 0;
      const filled = Math.round(ratio * inner);
      lines.push('   ' + paint.blue('━'.repeat(filled)) + paint.dim('─'.repeat(inner - filled)));
      const now = formatTime(Math.min(model.positionSec, track.durationSec || model.positionSec));
      const total = formatTime(track.durationSec);
      lines.push('   ' + now + ' '.repeat(Math.max(1, inner - now.length - total.length)) + total);
    } else {
      lines.push('   ' + paint.dim(truncate(t('Nothing is playing. Pick a playlist below to start.'), inner)), '', '', '');
    }
    const repeat = { NONE: t('Repeat off'), ALL: t('Repeat all'), ONE: t('Repeat one') }[player.repeat];
    const volume = player.muted ? t('muted') : t('volume {0}', player.volume);
    lines.push('   ' + paint.dim(truncate(`${repeat} · ${volume}`, inner)));
    lines.push('');

    const showingResults = model.results !== null || model.searching;
    const hasFilters = showingResults && model.filters.length > 0;
    const heights = listHeights(rows, showingResults, hasFilters);
    // Narrow terminals show the title and length only.
    const wide = cols >= 60;
    const titleWidth = Math.max(8, wide ? cols - 38 : cols - 14);

    if (showingResults) {
      const results = model.results ?? [];
      lines.push(listTitle(t('Search results'), true, options));
      if (hasFilters) lines.push(filterLine(model, options));
      if (model.searching) lines.push('   ' + paint.dim(t('Searching…')));
      else if (results.length === 0) lines.push('   ' + paint.dim(truncate(t('No results. Try a different search.'), cols - 4)));
      else lines.push(...entryList(results, model.cursor.results, heights.results, true, options));
    } else {
      const queue = upcoming(player);
      lines.push(listTitle(queue.length ? `${t('Up next')} (${queue.length})` : t('Up next'), model.focus === 'queue', options));
      if (queue.length === 0) lines.push('   ' + paint.dim(t('The queue is empty.')));
      const start = scrollStart(model.cursor.queue, heights.queue, queue.length);
      for (const [offset, item] of queue.slice(start, start + heights.queue).entries()) {
        const index = start + offset;
        lines.push(
          row(
            index === model.cursor.queue,
            model.focus === 'queue',
            wide ? [[item.title, titleWidth], [item.artist, 22], [item.duration, 6, 'right']] : [[item.title, titleWidth], [item.duration, 6, 'right']],
            options,
            item.automix,
          ),
        );
      }
      lines.push('');
      lines.push(listTitle(t('Playlists'), model.focus === 'playlists', options));
      if (model.playlists.length === 0) lines.push('   ' + paint.dim(model.playlistsLoading ? t('Loading…') : t('No playlists yet.')));
      lines.push(...entryList(model.playlists, model.cursor.playlists, heights.playlists, model.focus === 'playlists', options));
    }
  }

  // The last three lines: a notice, the search box (or nothing), the keys.
  const footer: string[] = [];
  footer.push(model.notice ? ' ' + paint.yellow(truncate(model.notice, cols - 2)) : '');
  if (model.typing !== null) {
    const label = t('Search') + ': ';
    footer.push(' ' + paint.bold(label) + truncate(model.typing, Math.max(1, cols - 3 - width(label))) + paint.inverse(' '));
    footer.push(' ' + paint.dim(truncate(t('enter search   esc cancel'), cols - 2)));
  } else {
    footer.push('');
    const keys = model.help
      ? t('esc close')
      : blocked
        ? session.link === 'pairing'
          ? t('y allow   n deny   q quit')
          : t('q quit   ? keys')
        : model.results !== null
          ? t('enter open/play   P play all   a play next   f filter   esc close   q quit')
          : model.focus === 'playlists'
            ? t('enter open/play   P play playlist   tab lists   / search   ? keys   q quit')
            : t('space play/pause   n next   p prev   / search   tab lists   ? keys   q quit');
    footer.push(' ' + paint.dim(truncate(keys, cols - 2)));
  }

  const bodyRows = Math.max(0, rows - footer.length);
  const body = lines.slice(0, bodyRows);
  while (body.length < bodyRows) body.push('');
  // Whatever the layout above did, no line may be wider than the screen.
  return [...body, ...footer].slice(0, rows).map((line) => clip(line, cols));
}

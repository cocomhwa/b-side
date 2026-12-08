// One-shot commands: `bside next`, `bside status`, `bside search …`.
//
// Every piece of text that comes from YouTube Music has already had control
// characters removed by the connection layer (core/link.ts, core/parse.ts), so
// a song title cannot send escape sequences to the terminal.

import { errorText, Translate } from '../../core/i18n';
import { Link, safeId } from '../../core/link';
import { toPlaylists, toSearchResults } from '../../core/parse';
import { PlayerState, Playlist, QueueItem, SearchResult } from '../../core/protocol';
import { CliError, Context, settle, waitForPlayer } from './client';
import { loadCache, saveCache } from './config';
import { fit, formatTime, Paint, parseTime, width } from './text';

export interface CommandContext extends Context {
  link: Link;
  paint: Paint;
  json: boolean;
  format: string | undefined;
  out(line: string): void;
}

type Handler = (context: CommandContext, args: string[]) => Promise<void>;

/** Runs a player command and turns an error code into a sentence. */
export async function send(link: Link, t: Translate, name: string, args?: unknown): Promise<unknown> {
  try {
    return await link.send(name, args);
  } catch (error) {
    throw new CliError(errorText((error as Error).message, t));
  }
}

// ----------------------------------------------------------------- output

function upcoming(player: PlayerState): QueueItem[] {
  const selected = player.queue.findIndex((item) => item.selected);
  return selected >= 0 ? player.queue.slice(selected + 1) : player.queue;
}

export function statusLine(player: PlayerState, { t, paint }: Pick<CommandContext, 't' | 'paint'>): string {
  const track = player.track;
  if (!track) return paint.dim(t('Nothing is playing'));
  const icon = player.playing ? paint.green('▶') : paint.dim('‖');
  const title = track.artist ? `${track.title} — ${track.artist}` : track.title;
  const time = `${formatTime(player.positionSec)} / ${formatTime(track.durationSec)}`;
  const volume = player.muted ? t('muted') : t('volume {0}', player.volume);
  return `${icon} ${title}   ${paint.dim(`${time}   ${volume}`)}`;
}

function formatted(player: PlayerState, template: string, t: Translate): string {
  const track = player.track;
  const values: Record<string, string> = {
    title: track?.title ?? '',
    artist: track?.artist ?? '',
    album: track?.album ?? '',
    state: !track ? 'stopped' : player.playing ? 'playing' : 'paused',
    icon: !track ? '' : player.playing ? '▶' : '‖',
    position: formatTime(player.positionSec),
    duration: formatTime(track?.durationSec ?? 0),
    volume: String(player.volume),
    liked: track?.likeStatus === 'LIKE' ? '♥' : '',
    repeat: player.repeat.toLowerCase(),
  };
  if (!track && !/\{(state|volume)\}/.test(template)) return t('Nothing is playing');
  return template.replace(/\{([a-z]+)\}/g, (match, key: string) => (key in values ? values[key] : match));
}

function printStatus(context: CommandContext, player: PlayerState): void {
  if (context.json) {
    const { queue, source, ...rest } = player;
    context.out(JSON.stringify({ ...rest, queueLength: queue.length }, null, 2));
  } else if (context.format !== undefined) {
    context.out(formatted(player, context.format, context.t));
  } else {
    context.out(statusLine(player, context));
  }
}

/** Prints a numbered table: number, then columns padded to a common width. */
function printList(context: CommandContext, rows: string[][], dimLast = true): void {
  if (rows.length === 0) return;
  const columns = rows[0].length;
  const widths = Array.from({ length: columns }, (_, c) => Math.min(44, Math.max(...rows.map((row) => width(row[c])))));
  const digits = String(rows.length).length;
  rows.forEach((row, index) => {
    const cells = row.map((cell, c) => (c === columns - 1 ? cell : fit(cell, widths[c])));
    if (dimLast && columns > 1) cells[columns - 1] = context.paint.dim(cells[columns - 1]);
    context.out(`${String(index + 1).padStart(digits)}  ${cells.join('  ')}`.trimEnd());
  });
}

function pick<T>(list: T[], value: string | undefined, { t }: Context, what: string): T {
  const index = Number(value);
  if (!value || !Number.isInteger(index) || index < 1 || index > list.length) {
    throw new CliError(list.length ? t('Give a number from 1 to {0}.', list.length) : what, 2);
  }
  return list[index - 1];
}

// --------------------------------------------------------------- commands

/** Sends a command, then shows the state once `changed` holds (or after a short wait). */
async function act(context: CommandContext, name: string, args: unknown, changed: (before: PlayerState, now: PlayerState) => boolean): Promise<void> {
  const before = await waitForPlayer(context.link, context);
  await send(context.link, context.t, name, args);
  const after = await settle(context.link, (now) => changed(before, now));
  printStatus(context, after ?? before);
}

const trackChanged = (before: PlayerState, now: PlayerState) => now.track?.videoId !== before.track?.videoId && !!now.track;

const handlers: Record<string, Handler> = {
  status: async (context) => {
    printStatus(context, await waitForPlayer(context.link, context));
  },

  toggle: (context) => act(context, 'playPause', null, (before, now) => now.playing !== before.playing),
  pause: (context) => act(context, 'pause', null, (_before, now) => !now.playing),
  next: (context) => act(context, 'next', null, trackChanged),
  prev: (context) => act(context, 'previous', null, (before, now) => trackChanged(before, now) || now.positionSec < before.positionSec),
  like: (context) => act(context, 'toggleLike', null, (before, now) => now.track?.likeStatus !== before.track?.likeStatus),
  shuffle: (context) => act(context, 'shuffle', null, (before, now) => JSON.stringify(now.queue) !== JSON.stringify(before.queue)),
  mute: (context) => act(context, 'toggleMute', null, (before, now) => now.muted !== before.muted),

  repeat: async (context) => {
    const before = await waitForPlayer(context.link, context);
    await send(context.link, context.t, 'cycleRepeat');
    const after = (await settle(context.link, (now) => now.repeat !== before.repeat)) ?? before;
    const names = { NONE: context.t('Repeat off'), ALL: context.t('Repeat all'), ONE: context.t('Repeat one') };
    context.out(context.json ? JSON.stringify({ repeat: after.repeat }) : names[after.repeat]);
  },

  /** `bside play` resumes; `bside play 2` plays the second result of the last search. */
  play: async (context, args) => {
    if (args.length === 0) return act(context, 'play', null, (_before, now) => now.playing);
    const results = (loadCache().search ?? []).filter((item) => safeId(item.videoId, 64));
    const item = pick(results, args[0], context, context.t('Search first: bside search <words>'));
    return act(context, 'playVideo', { videoId: item.videoId }, trackChanged);
  },

  /** `bside add 2` puts the second result of the last search right after the current song. */
  add: async (context, args) => {
    const results = (loadCache().search ?? []).filter((item) => safeId(item.videoId, 64));
    const item = pick(results, args[0], context, context.t('Search first: bside search <words>'));
    await waitForPlayer(context.link, context);
    await send(context.link, context.t, 'queueAdd', { videoId: item.videoId, where: 'next' });
    context.out(context.t('Playing next: {0}', item.title));
  },

  seek: async (context, args) => {
    const value = args[0] ?? '';
    const before = await waitForPlayer(context.link, context);
    const relative = /^[+-]/.test(value);
    const amount = parseTime(value.replace(/^[+-]/, ''));
    if (amount === null) throw new CliError(context.t('Give a time such as 90, 1:30, +10 or -10.'), 2);
    const target = relative ? before.positionSec + (value.startsWith('-') ? -amount : amount) : amount;
    const positionSec = Math.max(0, Math.min(before.track?.durationSec || target, target));
    await send(context.link, context.t, 'seek', { positionSec });
    const after = await settle(context.link, (now) => Math.abs(now.positionSec - positionSec) < 3);
    printStatus(context, after ?? before);
  },

  volume: async (context, args) => {
    const value = args[0];
    const before = await waitForPlayer(context.link, context);
    if (value === undefined) {
      context.out(context.json ? JSON.stringify({ volume: before.volume, muted: before.muted }) : String(before.volume));
      return;
    }
    if (!/^[+-]?\d{1,3}$/.test(value)) throw new CliError(context.t('Give a volume from 0 to 100, or a change such as +5 or -5.'), 2);
    const target = /^[+-]/.test(value) ? before.volume + Number(value) : Number(value);
    const volume = Math.max(0, Math.min(100, target));
    await send(context.link, context.t, 'setVolume', { volume });
    const after = (await settle(context.link, (now) => now.volume === volume)) ?? before;
    context.out(context.json ? JSON.stringify({ volume: after.volume, muted: after.muted }) : String(after.volume));
  },

  queue: async (context) => {
    const player = await waitForPlayer(context.link, context);
    const items = upcoming(player);
    if (context.json) {
      context.out(JSON.stringify(items.map(({ index, thumbnail, selected, ...rest }) => rest), null, 2));
      return;
    }
    if (items.length === 0) context.out(context.paint.dim(context.t('The queue is empty.')));
    printList(context, items.map((item) => [item.title, item.artist, item.duration]));
  },

  /** `bside jump 3` plays the third song of `bside queue`. */
  jump: async (context, args) => {
    const player = await waitForPlayer(context.link, context);
    const item = pick(upcoming(player), args[0], context, context.t('The queue is empty.'));
    await send(context.link, context.t, 'playQueueIndex', { index: item.index });
    const after = await settle(context.link, (now) => trackChanged(player, now));
    printStatus(context, after ?? player);
  },

  playlists: async (context) => {
    await waitForPlayer(context.link, context);
    const library = toPlaylists(await send(context.link, context.t, 'getPlaylists'), context.t('Untitled playlist'));
    const liked: Playlist = { id: 'LM', title: context.t('Liked Music'), subtitle: '', thumbnail: null };
    const items = library.some((item) => item.id === liked.id) ? library : [liked, ...library];
    saveCache({ playlists: items });
    if (context.json) {
      context.out(JSON.stringify(items.map(({ thumbnail, ...rest }) => rest), null, 2));
      return;
    }
    printList(context, items.map((item) => [item.title, item.subtitle ?? '']));
  },

  /** `bside playlist 2` plays the second playlist of `bside playlists`. */
  playlist: async (context, args) => {
    const items = (loadCache().playlists ?? []).filter((item) => safeId(item.id, 128));
    const item = pick(items, args[0], context, context.t('List them first: bside playlists'));
    return act(context, 'playVideo', { playlistId: item.id }, trackChanged);
  },

  search: async (context, args) => {
    const query = args.join(' ').trim();
    if (!query) throw new CliError(context.t('Give something to search for: bside search <words>'), 2);
    await waitForPlayer(context.link, context);
    const results: SearchResult[] = toSearchResults(await send(context.link, context.t, 'search', { query: query.slice(0, 200) }));
    saveCache({ search: results });
    if (context.json) {
      context.out(JSON.stringify(results.map(({ thumbnail, ...rest }) => rest), null, 2));
      return;
    }
    if (results.length === 0) {
      context.out(context.paint.dim(context.t('No results. Try a different search.')));
      return;
    }
    printList(context, results.map((item) => [item.title, item.subtitle]));
    context.out(context.paint.dim(context.t('Play one with: bside play <number>   Play it next with: bside add <number>')));
  },
};

handlers.previous = handlers.prev;

export function isCommand(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(handlers, name);
}

export function runCommand(name: string, context: CommandContext, args: string[]): Promise<void> {
  return handlers[name](context, args);
}

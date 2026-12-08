// One-shot commands: `bside next`, `bside status`, `bside search …`.
//
// Every piece of text that comes from YouTube Music has already had control
// characters removed by the connection layer (core/link.ts, core/parse.ts), so
// a song title cannot send escape sequences to the terminal.

import { errorText, Translate } from '../../core/i18n';
import { addTargets, addToPlaylist, findMusic, playlistTracks, songLyrics } from '../../core/library';
import { Link, safeId } from '../../core/link';
import { toPlaylists } from '../../core/parse';
import { PlayerState, Playlist, QueueItem } from '../../core/protocol';
import { CliError, Context, settle, waitForPlayer } from './client';
import { loadCache, saveCache } from './config';
import { fit, formatTime, Paint, parseTime, width } from './text';

export interface CommandContext extends Context {
  link: Link;
  paint: Paint;
  json: boolean;
  format: string | undefined;
  /** --filter: the name (or part of it) of one of YouTube Music's search filters. */
  filter: string | undefined;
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
    const item = pick(loadCache().search ?? [], args[0], context, context.t('Search first: bside search <words>'));
    // A song plays by itself; an album, a playlist or an artist plays as a list.
    return act(context, 'playVideo', item.videoId ? { videoId: item.videoId } : { playlistId: item.playlistId }, trackChanged);
  },

  /** `bside add 2` puts the second result of the last search right after the current song. */
  add: async (context, args) => {
    const item = pick(loadCache().search ?? [], args[0], context, context.t('Search first: bside search <words>'));
    if (!item.videoId) throw new CliError(context.t('Only a song can be added to the queue. Play this one with: bside play <number>'), 2);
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

  /**
   * `bside playlist 2` lists the songs of the second playlist of `bside playlists`;
   * `bside playlist 2 play` plays all of it; `bside playlist 2 5` plays its fifth song.
   */
  playlist: async (context, args) => {
    const items = (loadCache().playlists ?? []).filter((item) => safeId(item.id, 128));
    const list = pick(items, args[0], context, context.t('List them first: bside playlists'));
    const what = args[1];
    if (what === 'play') return act(context, 'playVideo', { playlistId: list.id }, trackChanged);
    if (what !== undefined && !/^\d+$/.test(what)) throw new CliError(context.t('After the playlist number, give "play" or a song number.'), 2);

    await waitForPlayer(context.link, context);
    let songs;
    try {
      songs = await playlistTracks(context.link, list.id);
    } catch (error) {
      throw new CliError(errorText((error as Error).message, context.t));
    }
    if (what !== undefined) {
      const song = pick(songs.tracks, what, context, context.t('This playlist has no songs.'));
      // Played inside its playlist, so the rest of the playlist follows.
      return act(context, 'playVideo', { videoId: song.videoId, playlistId: list.id }, trackChanged);
    }
    if (context.json) {
      context.out(JSON.stringify({ id: list.id, title: list.title, hasMore: songs.hasMore, tracks: songs.tracks.map(({ thumbnail, ...rest }) => rest) }, null, 2));
      return;
    }
    context.out(context.paint.bold(list.title));
    if (songs.tracks.length === 0) context.out(context.paint.dim(context.t('This playlist has no songs.')));
    printList(context, songs.tracks.map((song) => [song.title, song.artist, song.duration]));
    if (songs.hasMore) context.out(context.paint.dim(context.t('Only the first {0} songs are shown. The rest are in YouTube Music.', songs.tracks.length)));
    context.out(context.paint.dim(context.t('Play all of it: bside playlist {0} play   One song: bside playlist {0} <number>', args[0])));
  },

  /**
   * `bside save` lists the playlists the playing song can be added to;
   * `bside save 2` adds it to the second of them.
   */
  save: async (context, args) => {
    const player = await waitForPlayer(context.link, context);
    const track = player.track;
    if (!track) throw new CliError(context.t('Nothing is playing'));
    let targets;
    try {
      targets = await addTargets(context.link, track.videoId);
    } catch (error) {
      throw new CliError(errorText((error as Error).message, context.t));
    }
    if (args[0] === undefined) {
      if (context.json) {
        context.out(JSON.stringify(targets.map(({ thumbnail, ...rest }) => rest), null, 2));
        return;
      }
      if (targets.length === 0) {
        context.out(context.paint.dim(context.t('There is no playlist to add to yet. Create one in YouTube Music first.')));
        return;
      }
      printList(context, targets.map((target) => [target.title, target.subtitle]));
      context.out(context.paint.dim(context.t('Add "{0}" to one of them with: bside save <number>', track.title)));
      return;
    }
    const target = pick(targets, args[0], context, context.t('There is no playlist to add to yet. Create one in YouTube Music first.'));
    let result;
    try {
      result = await addToPlaylist(context.link, track.videoId, target.id);
    } catch (error) {
      throw new CliError(errorText((error as Error).message, context.t));
    }
    const { keys, ...outcome } = result;
    // With --json, an answer B-Side does not know is described by the names of its parts, to help recognise it.
    if (context.json) context.out(JSON.stringify({ videoId: track.videoId, playlistId: target.id, ...outcome, ...(keys.length ? { answer: keys } : {}) }));
    else if (result.added) context.out(context.t('Added "{0}" to {1}', track.title, target.title));
    else if (result.duplicate) context.out(context.t('"{0}" is already in {1}; nothing was added', track.title, target.title));
    else throw new CliError(errorText('playlist_add_failed', context.t));
  },

  /** `bside clear` takes every waiting song out of the queue; the playing one stays. */
  clear: async (context) => {
    const before = await waitForPlayer(context.link, context);
    const waiting = (player: PlayerState) => upcoming(player).filter((item) => !item.automix).length;
    await send(context.link, context.t, 'queueClear');
    const after = (await settle(context.link, (now) => waiting(now) === 0)) ?? before;
    context.out(context.json ? JSON.stringify({ queueLength: waiting(after) }) : context.t('The queue is empty.'));
  },

  /** `bside autoplay` says whether autoplay is on; `bside autoplay on|off` sets it. */
  autoplay: async (context, args) => {
    const before = await waitForPlayer(context.link, context);
    if (args[0] !== undefined && args[0] !== 'on' && args[0] !== 'off') throw new CliError(context.t('Say "on" or "off".'), 2);
    if (typeof before.autoplay !== 'boolean') throw new CliError(context.t('YouTube Music does not say whether autoplay is on. Reload its window and try again.'));
    let state = before.autoplay;
    if (args[0] !== undefined && (args[0] === 'on') !== state) {
      const wanted = args[0] === 'on';
      await send(context.link, context.t, 'setAutoplay', { enabled: wanted });
      state = ((await settle(context.link, (now) => now.autoplay === wanted)) ?? before).autoplay === wanted ? wanted : state;
    }
    context.out(context.json ? JSON.stringify({ autoplay: state }) : state ? context.t('Autoplay is on') : context.t('Autoplay is off'));
  },

  /** `bside lyrics` prints the words of the song that is playing. */
  lyrics: async (context) => {
    const player = await waitForPlayer(context.link, context);
    const track = player.track;
    if (!track) throw new CliError(context.t('Nothing is playing'));
    let found;
    try {
      found = await songLyrics(context.link, track.videoId);
    } catch (error) {
      throw new CliError(errorText((error as Error).message, context.t));
    }
    if (context.json) {
      context.out(JSON.stringify({ videoId: track.videoId, title: track.title, artist: track.artist, lyrics: found.lyrics, source: found.source }, null, 2));
      return;
    }
    if (!found.lyrics) {
      context.out(context.paint.dim(context.t('No lyrics for this song.')));
      return;
    }
    context.out(context.paint.bold(track.artist ? `${track.title} — ${track.artist}` : track.title));
    context.out('');
    context.out(found.lyrics);
    if (found.source) context.out('\n' + context.paint.dim(found.source));
  },

  search: async (context, args) => {
    const query = args.join(' ').trim();
    if (!query) throw new CliError(context.t('Give something to search for: bside search <words>'), 2);
    await waitForPlayer(context.link, context);
    const find = async (params: string | null) => {
      try {
        return await findMusic(context.link, query, params);
      } catch (error) {
        throw new CliError(errorText((error as Error).message, context.t));
      }
    };
    let response = await find(null);
    const filters = response.filters;
    if (context.filter !== undefined) {
      // The filters are YouTube Music's own, named in the language it is shown in.
      const wanted = context.filter.trim().toLowerCase();
      const match = filters.find((filter) => filter.label.toLowerCase() === wanted) ?? filters.find((filter) => wanted && filter.label.toLowerCase().includes(wanted));
      if (!match) {
        const names = filters.map((filter) => filter.label).join(', ');
        throw new CliError(names ? context.t('There is no filter "{0}". YouTube Music offers: {1}', context.filter, names) : context.t('YouTube Music offered no filters for this search.'), 2);
      }
      response = await find(match.params);
    }
    const results = response.items;
    saveCache({ search: results });
    if (context.json) {
      context.out(JSON.stringify({ filters: filters.map((filter) => filter.label), results: results.map(({ thumbnail, browsable, ...rest }) => rest) }, null, 2));
      return;
    }
    if (results.length === 0) {
      context.out(context.paint.dim(context.t('No results. Try a different search.')));
      return;
    }
    printList(context, results.map((item) => [item.title, item.subtitle]));
    context.out(context.paint.dim(context.t('Play one with: bside play <number>   Play it next with: bside add <number>')));
    if (filters.length > 0 && context.filter === undefined) {
      context.out(context.paint.dim(context.t('Narrow it down with --filter and one of: {0}', filters.map((filter) => filter.label).join(', '))));
    }
  },
};

handlers.previous = handlers.prev;

export function isCommand(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(handlers, name);
}

export function runCommand(name: string, context: CommandContext, args: string[]): Promise<void> {
  return handlers[name](context, args);
}

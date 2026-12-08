// Requests every front end makes the same way: searching (with the fallback
// for an older Chrome extension), listing a playlist's songs, and lyrics.

import { Link, safeId } from './link';
import { safeFilterParams, toLyrics, toPlaylistTracks, toSearchResponse } from './parse';
import { Lyrics, PlaylistTracks, SearchResponse } from './protocol';

/**
 * Searches, optionally with one of the filters a previous search offered.
 * A Chrome extension older than 0.4 does not know `find`; it is then asked
 * the old way, which returns songs only and no filters.
 */
export async function findMusic(link: Link, query: string, params?: string | null): Promise<SearchResponse> {
  const filter = safeFilterParams(params);
  try {
    return toSearchResponse(await link.send('find', { query: query.slice(0, 200), params: filter || null }));
  } catch (error) {
    if ((error as Error).message !== 'unknown_command') throw error;
    return toSearchResponse(await link.send('search', { query: query.slice(0, 200) }));
  }
}

export async function playlistTracks(link: Link, playlistId: string): Promise<PlaylistTracks> {
  return toPlaylistTracks(await link.send('getPlaylistTracks', { playlistId }));
}

/** The lyrics of a song. A Chrome extension older than 0.6 answers `unknown_command`. */
export async function songLyrics(link: Link, videoId: string): Promise<Lyrics> {
  const id = safeId(videoId, 64);
  if (!id) throw new Error('missing_song');
  return toLyrics(await link.send('getLyrics', { videoId: id }), id);
}

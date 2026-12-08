// Requests every front end makes the same way: searching (with the fallback
// for an older Chrome extension), listing a playlist's songs, lyrics, the
// pages of Browse, and adding a song to a playlist.

import { Link, safeId } from './link';
import { safeFilterParams, safePageId, toAddResult, toAddTargets, toLyrics, toPage, toPlaylistTracks, toSearchResponse, toSongLinks } from './parse';
import { AddResult, AddTarget, Lyrics, Page, PlaylistTracks, SearchResponse, SongLinks } from './protocol';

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

function song(videoId: string): string {
  const id = safeId(videoId, 64);
  if (!id) throw new Error('missing_song');
  return id;
}

/** A page of Browse: `home`, `charts`, `new`, `history`, or the id of an album or an artist. */
export async function musicPage(link: Link, pageId: string): Promise<Page> {
  const id = safePageId(pageId);
  if (!id) throw new Error('unknown_page');
  return toPage(await link.send('getPage', { pageId: id }), id);
}

/** The playlists a song can be added to. */
export async function addTargets(link: Link, videoId: string): Promise<AddTarget[]> {
  return toAddTargets(await link.send('getAddTargets', { videoId: song(videoId) }));
}

/** Adds a song to one of those playlists. This is the only thing in B-Side, besides a like, that changes the library. */
export async function addToPlaylist(link: Link, videoId: string, playlistId: string): Promise<AddResult> {
  const list = safeId(playlistId, 128);
  if (!list) throw new Error('playlist_not_offered');
  return toAddResult(await link.send('addToPlaylist', { videoId: song(videoId), playlistId: list }));
}

export async function songLinks(link: Link, videoId: string): Promise<SongLinks> {
  const id = song(videoId);
  return toSongLinks(await link.send('getSongLinks', { videoId: id }), id);
}

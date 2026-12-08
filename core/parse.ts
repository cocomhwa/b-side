// Rebuilds the answers to `getPlaylists`, `getPlaylistTracks`, `getLyrics`,
// `find` and `search` field by field. They come from the web page, so nothing in them is
// taken as given.

import { httpsUrl, safeId, safeText } from './link';
import { Lyrics, Playlist, PlaylistTracks, SearchFilter, SearchResponse, SearchResult } from './protocol';

export function toPlaylists(data: unknown, untitled: string): Playlist[] {
  if (!Array.isArray(data)) return [];
  const out: Playlist[] = [];
  for (const raw of data.slice(0, 300)) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const id = safeId(p.id, 128);
    if (!id) continue;
    out.push({ id, title: safeText(p.title) || untitled, subtitle: safeText(p.subtitle), thumbnail: httpsUrl(p.thumbnail) });
  }
  return out;
}

export function toPlaylistTracks(data: unknown): PlaylistTracks {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const tracks: PlaylistTracks['tracks'] = [];
  for (const raw of Array.isArray(d.tracks) ? d.tracks.slice(0, 300) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    const videoId = safeId(t.videoId, 64);
    if (!videoId) continue;
    tracks.push({ videoId, title: safeText(t.title), artist: safeText(t.artist), duration: safeText(t.duration, 16), thumbnail: httpsUrl(t.thumbnail) });
  }
  return { tracks, hasMore: !!d.hasMore };
}

/**
 * Lyrics are the one piece of outside text with line breaks. Each line is
 * cleaned like any other text, so the breaks are the only control characters
 * that survive.
 */
export function toLyrics(data: unknown, videoId: string): Lyrics {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const lines =
    typeof d.lyrics === 'string'
      ? d.lyrics
          .slice(0, 20000)
          .split(/\r\n|\r|\n/)
          .slice(0, 600)
          .map((line) => safeText(line, 400).trimEnd())
      : [];
  const lyrics = lines.join('\n').trim();
  return { videoId, lyrics: lyrics || null, source: lyrics ? safeText(d.source, 120).trim() : '' };
}

/** A filter value is opaque to us, but it is only ever base64-like text (sometimes %-encoded). */
export function safeFilterParams(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_%=-]{1,200}$/.test(value) ? value : '';
}

function toSearchItems(data: unknown): SearchResult[] {
  if (!Array.isArray(data)) return [];
  const out: SearchResult[] = [];
  for (const raw of data.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const videoId = safeId(r.videoId, 64) || null;
    const playlistId = videoId ? null : safeId(r.playlistId, 128) || null;
    if (!videoId && !playlistId) continue;
    out.push({
      videoId,
      playlistId,
      browsable: !!playlistId && r.browsable === true,
      title: safeText(r.title),
      subtitle: safeText(r.subtitle),
      thumbnail: httpsUrl(r.thumbnail),
    });
  }
  return out;
}

/** Accepts the answer of `find` ({ items, filters }) and of the older `search` (a plain list of songs). */
export function toSearchResponse(data: unknown): SearchResponse {
  if (Array.isArray(data)) return { items: toSearchItems(data), filters: [] };
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const filters: SearchFilter[] = [];
  for (const raw of Array.isArray(d.filters) ? d.filters.slice(0, 20) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const f = raw as Record<string, unknown>;
    const params = safeFilterParams(f.params);
    const label = safeText(f.label, 40);
    if (params && label) filters.push({ label, params, selected: f.selected === true });
  }
  return { items: toSearchItems(d.items), filters };
}

export function toSearchResults(data: unknown): SearchResult[] {
  return toSearchResponse(data).items;
}

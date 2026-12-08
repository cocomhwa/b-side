// Rebuilds the answers to `getPlaylists` and `search` field by field. They come
// from the web page, so nothing in them is taken as given.

import { httpsUrl, safeId, safeText } from './link';
import { Playlist, SearchResult } from './protocol';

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

export function toSearchResults(data: unknown): SearchResult[] {
  if (!Array.isArray(data)) return [];
  const out: SearchResult[] = [];
  for (const raw of data.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const videoId = safeId(r.videoId, 64);
    if (!videoId) continue;
    out.push({ videoId, title: safeText(r.title), subtitle: safeText(r.subtitle), thumbnail: httpsUrl(r.thumbnail) });
  }
  return out;
}

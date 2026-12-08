// Rebuilds the answers to `getPlaylists`, `getPlaylistTracks`, `getLyrics`,
// `getPage`, `getAddTargets`, `addToPlaylist`, `getSongLinks`, `find` and
// `search` field by field. They come from the web page, so nothing in them is
// taken as given.

import { httpsUrl, safeId, safeText } from './link';
import { AddResult, AddTarget, Lyrics, Page, PageItem, PageShelf, Playlist, PlaylistTracks, SearchFilter, SearchResponse, SearchResult, SongLinks } from './protocol';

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

/** The fixed pages, by the names every part of B-Side uses for them. */
export const FIXED_PAGES = ['home', 'charts', 'new', 'history'] as const;

/** A page is one of the fixed ones, an album (MPREb_…) or an artist (UC…); anything else is not asked for. */
export function safePageId(value: unknown): string {
  if (typeof value !== 'string') return '';
  if ((FIXED_PAGES as readonly string[]).includes(value)) return value;
  return /^(MPREb_[A-Za-z0-9_-]{6,40}|UC[A-Za-z0-9_-]{20,30})$/.test(value) ? value : '';
}

function toPageItem(raw: unknown): PageItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const base = { title: safeText(r.title), subtitle: safeText(r.subtitle), thumbnail: httpsUrl(r.thumbnail), trailing: '', inList: false, number: null };
  const videoId = safeId(r.videoId, 64) || null;
  const playlistId = safeId(r.playlistId, 128) || null;
  const pageId = safePageId(r.pageId) || null;
  if (r.kind === 'song' && videoId) {
    const number = typeof r.number === 'number' && Number.isInteger(r.number) && r.number > 0 && r.number < 1000 ? r.number : null;
    return { ...base, kind: 'song', videoId, playlistId: null, pageId: null, trailing: safeText(r.trailing, 16), inList: r.inList === true, number };
  }
  if (r.kind === 'playlist' && playlistId) return { ...base, kind: 'playlist', videoId: null, playlistId, pageId: null };
  if (r.kind === 'album' && pageId && pageId.startsWith('MPREb_')) return { ...base, kind: 'album', videoId: null, playlistId, pageId };
  if (r.kind === 'artist' && pageId && pageId.startsWith('UC')) return { ...base, kind: 'artist', videoId: null, playlistId: null, pageId };
  return null;
}

export function toPage(data: unknown, pageId: string): Page {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const shelves: PageShelf[] = [];
  for (const raw of Array.isArray(d.shelves) ? d.shelves.slice(0, 30) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as Record<string, unknown>;
    const items = (Array.isArray(s.items) ? s.items.slice(0, 100) : []).map(toPageItem).filter((item): item is PageItem => item !== null);
    if (items.length > 0) shelves.push({ title: safeText(s.title, 120), items });
  }
  return {
    id: pageId,
    title: safeText(d.title, 200),
    subtitle: safeText(d.subtitle, 200),
    thumbnail: httpsUrl(d.thumbnail),
    playlistId: safeId(d.playlistId, 128) || null,
    round: d.round === true,
    shelves,
  };
}

export function toAddTargets(data: unknown): AddTarget[] {
  if (!Array.isArray(data)) return [];
  const out: AddTarget[] = [];
  for (const raw of data.slice(0, 300)) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    const id = safeId(t.id, 128);
    const title = safeText(t.title);
    if (id && title) out.push({ id, title, subtitle: safeText(t.subtitle, 80), thumbnail: httpsUrl(t.thumbnail) });
  }
  return out;
}

export function toAddResult(data: unknown): AddResult {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const added = d.added === true;
  const duplicate = !added && d.duplicate === true;
  const keys = added || duplicate || !Array.isArray(d.keys) ? [] : d.keys.filter((key): key is string => typeof key === 'string' && /^[A-Za-z]{3,40}$/.test(key)).slice(0, 60);
  return { added, duplicate, keys };
}

export function toSongLinks(data: unknown, videoId: string): SongLinks {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const album = safePageId(d.albumId);
  const artist = safePageId(d.artistId);
  return { videoId, albumId: album.startsWith('MPREb_') ? album : null, artistId: artist.startsWith('UC') ? artist : null };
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

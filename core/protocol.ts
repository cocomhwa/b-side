// Shapes shared by the connection layer, the extension and the sidebar.
// The Chrome extension (chrome-extension/inject.js) produces PlayerState.

export type LikeStatus = 'LIKE' | 'DISLIKE' | 'INDIFFERENT' | 'UNKNOWN';
export type RepeatMode = 'NONE' | 'ALL' | 'ONE';

export interface Track {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  thumbnail: string | null;
  durationSec: number;
  likeStatus: LikeStatus;
}

export interface QueueItem {
  /** Position in YouTube Music's queue; used to play or remove the item. */
  index: number;
  videoId: string;
  title: string;
  artist: string;
  duration: string;
  thumbnail: string | null;
  selected: boolean;
  /** True for songs YouTube Music added itself after the real queue ("autoplay"). */
  automix: boolean;
}

export interface PlayerState {
  track: Track | null;
  playing: boolean;
  buffering: boolean;
  adPlaying: boolean;
  positionSec: number;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  queue: QueueItem[];
  playlistId: string | null;
  /** Whether similar songs follow the queue. Null when the page does not say (limited mode, an older Chrome extension). */
  autoplay: boolean | null;
  source: { hook: boolean; store: boolean };
}

export interface Progress {
  positionSec: number;
  playing: boolean;
  buffering: boolean;
}

export interface Playlist {
  id: string;
  title: string;
  subtitle?: string;
  thumbnail: string | null;
}

/** A search result: a song or video (`videoId`), or something that plays as a list (`playlistId`). */
export interface SearchResult {
  videoId: string | null;
  playlistId: string | null;
  /** True for a playlist whose songs can be listed. */
  browsable: boolean;
  title: string;
  subtitle: string;
  thumbnail: string | null;
}

/** One of YouTube Music's own search filters, as offered for a search. */
export interface SearchFilter {
  /** The filter's name, in the language YouTube Music is shown in. */
  label: string;
  /** The value YouTube Music itself uses for the filter; passed back as is. */
  params: string;
  selected: boolean;
}

export interface SearchResponse {
  items: SearchResult[];
  filters: SearchFilter[];
}

export interface PlaylistTrack {
  videoId: string;
  title: string;
  artist: string;
  duration: string;
  thumbnail: string | null;
}

export interface PlaylistTracks {
  tracks: PlaylistTrack[];
  /** True when the playlist has more songs than were returned. */
  hasMore: boolean;
}

/**
 * A page from Browse: Home, Charts, New albums, Recently played, an album or
 * an artist. It is made of shelves; a shelf is a title and the things under it.
 */
export interface Page {
  id: string;
  /** Empty for the fixed pages (Home, Charts…), which the front end names itself. */
  title: string;
  subtitle: string;
  thumbnail: string | null;
  /** Plays all of it (an album). */
  playlistId: string | null;
  /** True for an artist, whose picture is shown round. */
  round: boolean;
  shelves: PageShelf[];
}

export interface PageShelf {
  title: string;
  items: PageItem[];
}

/**
 * song: `videoId`. playlist: `playlistId`, and its songs can be listed.
 * album: `pageId` opens it, `playlistId` plays it. artist: `pageId` opens it.
 */
export interface PageItem {
  kind: 'song' | 'playlist' | 'album' | 'artist';
  title: string;
  subtitle: string;
  thumbnail: string | null;
  videoId: string | null;
  playlistId: string | null;
  pageId: string | null;
  /** A song's length, where the page gives it. */
  trailing: string;
  /** One of the page's own songs (an album's): played inside the page's list, and numbered. */
  inList: boolean;
  number: number | null;
}

/** A playlist a song can be added to: one that YouTube Music's "Save to playlist" menu offers. */
export interface AddTarget {
  id: string;
  title: string;
  subtitle: string;
  thumbnail: string | null;
}

export interface AddResult {
  added: boolean;
  /** True when the song was already in the playlist, so nothing was added. */
  duplicate: boolean;
  /**
   * When it was neither added nor already there: the names of the parts of
   * YouTube Music's answer (not their contents), for the log.
   */
  keys: string[];
}

/** The pages of a song's album and artist, where it has them. */
export interface SongLinks {
  videoId: string;
  albumId: string | null;
  artistId: string | null;
}

export interface Lyrics {
  videoId: string;
  /** The words, a line per line; null when YouTube Music has none for the song. */
  lyrics: string | null;
  /** The credit YouTube Music shows under them, for example "Source: LyricFind". */
  source: string;
}

/**
 * starting   - not listening yet
 * waiting    - listening, but the Chrome extension is not connected
 * pairing    - the Chrome extension asked to connect and is waiting for approval
 * connected  - the Chrome extension is connected (player may still be null)
 * error      - the port could not be used
 */
export type LinkStatus = 'starting' | 'waiting' | 'pairing' | 'connected' | 'error';

export interface Session {
  link: LinkStatus;
  pairingCode: string | null;
  player: PlayerState | null;
  /** A short code such as `port_in_use`; the UI turns it into text. */
  error: string | null;
  /** The version of the connected Chrome extension, when it is connected and said so. */
  bridgeVersion: string | null;
}

export const EMPTY_SESSION: Session = { link: 'starting', pairingCode: null, player: null, error: null, bridgeVersion: null };

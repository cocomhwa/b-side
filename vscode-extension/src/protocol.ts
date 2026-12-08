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

export interface SearchResult {
  videoId: string;
  title: string;
  subtitle: string;
  thumbnail: string | null;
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
}

export const EMPTY_SESSION: Session = { link: 'starting', pairingCode: null, player: null, error: null };

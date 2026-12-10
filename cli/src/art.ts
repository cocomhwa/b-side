// The cover picture next to the song in the full-screen player.
//
// The picture is drawn by the terminal itself, in one of two ways: the
// inline-image protocol iTerm2 introduced (iTerm2, WezTerm), or the graphics
// protocol kitty introduced (kitty, Ghostty, Rex). Terminals with neither
// simply show no cover.
//
// The image is fetched from the address YouTube Music gave for the song. As
// in the VS Code sidebar, only Google's artwork servers are contacted, over
// HTTPS; nothing but the image address is sent.

import * as https from 'https';

const ALLOWED_HOSTS = [/(^|\.)googleusercontent\.com$/, /(^|\.)ytimg\.com$/, /(^|\.)ggpht\.com$/];
const MAX_BYTES = 1024 * 1024;

export type ArtMode = 'iterm' | 'kitty' | 'none';

/** True in a terminal that draws pictures the way kitty does: kitty itself, Ghostty, Rex. */
function speaksKitty(env: NodeJS.ProcessEnv): boolean {
  return !!env.KITTY_WINDOW_ID || env.TERM === 'xterm-kitty' || env.TERM === 'xterm-ghostty' || env.TERM_PROGRAM === 'ghostty' || env.TERM_PROGRAM === 'rex';
}

/** Whether this terminal can show pictures, and how. `choice` is the --art option or BSIDE_ART. */
export function artMode(choice: string | undefined, env: NodeJS.ProcessEnv): ArtMode {
  if (choice === 'off' || choice === 'none') return 'none';
  if (choice === 'iterm' || choice === 'kitty') return choice;
  if (choice === 'on') return speaksKitty(env) ? 'kitty' : 'iterm';
  // Inside tmux or screen the picture would need wrapping they do not all pass on.
  if (env.TMUX || /^screen/.test(env.TERM ?? '')) return 'none';
  if (speaksKitty(env)) return 'kitty';
  if (env.TERM_PROGRAM === 'iTerm.app' || env.TERM_PROGRAM === 'WezTerm' || env.LC_TERMINAL === 'iTerm2') return 'iterm';
  return 'none';
}

/** True for an HTTPS address on one of Google's artwork hosts. */
export function isArtUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && ALLOWED_HOSTS.some((host) => host.test(parsed.hostname));
  } catch {
    return false;
  }
}

/** True when the bytes start like a JPEG, PNG, WebP or GIF. Anything else is not handed to the terminal. */
export function looksLikeImage(data: Buffer): boolean {
  if (data.length < 12) return false;
  const jpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const png = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  const gif = data.subarray(0, 4).toString('latin1') === 'GIF8';
  return jpeg || png || webp || gif;
}

/** True when the bytes start like a PNG. */
export function looksLikePng(data: Buffer): boolean {
  return data.length >= 12 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

/**
 * The same cover as a PNG, which is the only kind of file the kitty protocol
 * takes. Google's artwork servers choose the size and the format from the
 * options after "=" in the address ("=w544-h544-l90-rj"): this asks for a PNG
 * no larger than 256 pixels. Null for an address without such options (a
 * video's still picture on ytimg.com): there is no PNG of it to ask for.
 */
export function pngArtUrl(url: string): string | null {
  if (!isArtUrl(url)) return null;
  const parsed = new URL(url);
  if (/(^|\.)ytimg\.com$/.test(parsed.hostname) || parsed.search) return null;
  const at = parsed.pathname.lastIndexOf('=');
  if (at < 0) return null;
  const options = parsed.pathname.slice(at + 1).split('-');
  if (!options.every((option) => /^[a-z]+[0-9]*$/.test(option))) return null;
  const kept = options
    .filter((option) => !/^r[a-z]+$/.test(option)) // the format: rj (JPEG), rw (WebP), rp (PNG)
    .map((option) => option.replace(/^([whs])(\d+)$/, (_all, side: string, size: string) => side + Math.min(256, Number(size))));
  return `${parsed.origin}${parsed.pathname.slice(0, at)}=${[...kept, 'rp'].join('-')}`;
}

const cache = new Map<string, Buffer | null>();

/**
 * Fetches a cover; null when the address is not an artwork address or the
 * answer is not an image. With `png`, the cover is asked for as a PNG and
 * anything else is refused.
 */
export function fetchArt(address: string, png = false): Promise<Buffer | null> {
  const url = png ? pngArtUrl(address) : address;
  if (!url || !isArtUrl(url)) return Promise.resolve(null);
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  return new Promise((resolve) => {
    const done = (data: Buffer | null) => {
      if (cache.size >= 20) cache.delete(cache.keys().next().value as string);
      cache.set(url, data);
      resolve(data);
    };
    const call = https.get(url, { timeout: 8000, headers: { 'User-Agent': 'b-side' } }, (response) => {
      // No redirects are followed: an artwork address answers directly.
      if (response.statusCode !== 200) {
        response.resume();
        done(null);
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) call.destroy();
        else chunks.push(chunk);
      });
      response.on('end', () => {
        const data = Buffer.concat(chunks);
        done(size <= MAX_BYTES && (png ? looksLikePng(data) : looksLikeImage(data)) ? data : null);
      });
      response.on('error', () => done(null));
    });
    call.on('timeout', () => call.destroy());
    call.on('error', () => done(null));
  });
}

/** The escape sequence that draws `data` over `cols` by `rows` character cells at the cursor. */
export function itermImage(data: Buffer, cols: number, rows: number): string {
  return `\x1b]1337;File=inline=1;width=${cols};height=${rows};preserveAspectRatio=1:${data.toString('base64')}\x07`;
}

/**
 * The same for a terminal that speaks kitty's graphics protocol: a PNG, sent
 * in pieces, drawn `cols` cells wide at the cursor. Only the width is given,
 * so the terminal keeps the picture's shape: a square cover comes out about
 * half as many rows tall. `q=2` asks the terminal not to answer (an answer
 * would arrive as key presses), and `C=1` leaves the cursor where it is.
 */
export function kittyImage(png: Buffer, cols: number): string {
  const data = png.toString('base64');
  const pieces: string[] = [];
  for (let at = 0; at < data.length; at += 4096) pieces.push(data.slice(at, at + 4096));
  return pieces
    .map((piece, index) => {
      const more = index < pieces.length - 1 ? 1 : 0;
      const keys = index === 0 ? `a=T,f=100,c=${cols},C=1,q=2,m=${more}` : `q=2,m=${more}`;
      return `\x1b_G${keys};${piece}\x1b\\`;
    })
    .join('');
}

/** Takes every picture drawn with the kitty protocol off the screen again. */
export const KITTY_CLEAR = '\x1b_Ga=d,d=A,q=2\x1b\\';

/** A picture on screen: which one, the cells it covers (rows and columns counted from 0), and its bytes. */
export interface Picture {
  url: string;
  row: number;
  col: number;
  rows: number;
  cols: number;
  data: Buffer;
}

/**
 * What to write so that the terminal shows `lines` with `pictures` over them.
 * `shown` is what the last call left on screen (for each row under a picture,
 * which picture); the new one is returned to be handed back next time. With
 * `repaint`, nothing on screen is trusted (the terminal was resized).
 *
 * The two ways differ in what a picture is. The kitty way keeps pictures apart
 * from the text: the text is always written whole, and when the pictures
 * change they are all taken down and drawn again. The iTerm2 way makes a
 * picture part of the text: writing over its cells erases it, so a picture
 * that is already there is written around, and one that is new, moved or
 * different is drawn after its cells were written. For that the text under a
 * picture, and to its left, must be plain spaces and letters, one column each.
 */
export function paintScreen(mode: ArtMode, lines: string[], pictures: Picture[], shown: ReadonlyMap<number, string>, repaint = false): { output: string; shown: Map<number, string> } {
  const sign = (picture: Picture) => `${picture.url}@${picture.row},${picture.col}`;
  const under = new Map<number, Picture>();
  const next = new Map<number, string>();
  for (const picture of mode === 'none' ? [] : pictures) {
    for (let row = picture.row; row < picture.row + picture.rows; row++) {
      under.set(row, picture);
      next.set(row, sign(picture));
    }
  }
  const whole = (line: string, row: number) => `\x1b[${row + 1};1H${line}\x1b[K`;
  if (mode !== 'iterm') {
    const changed = repaint || next.size !== shown.size || [...next].some(([row, picture]) => shown.get(row) !== picture);
    let output = changed && mode === 'kitty' ? KITTY_CLEAR : '';
    lines.forEach((line, row) => (output += whole(line, row)));
    if (changed) for (const picture of new Set(under.values())) output += `\x1b[${picture.row + 1};${picture.col + 1}H${kittyImage(picture.data, picture.cols)}`;
    return { output, shown: next };
  }
  const isThere = (picture: Picture) => {
    if (repaint) return false;
    for (let row = picture.row; row < picture.row + picture.rows; row++) if (shown.get(row) !== sign(picture)) return false;
    return true;
  };
  let output = repaint ? '\x1b[2J' : '';
  lines.forEach((line, row) => {
    const picture = under.get(row);
    if (picture && isThere(picture)) {
      const after = picture.col + picture.cols;
      output += `\x1b[${row + 1};1H${line.slice(0, picture.col)}\x1b[${row + 1};${after + 1}H${line.slice(after)}\x1b[K`;
    } else {
      output += whole(line, row);
    }
  });
  for (const picture of new Set(under.values())) {
    if (!isThere(picture)) output += `\x1b[${picture.row + 1};${picture.col + 1}H${itermImage(picture.data, picture.cols, picture.rows)}`;
  }
  return { output, shown: next };
}

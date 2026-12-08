// The cover picture next to the song in the full-screen player.
//
// The picture is drawn by the terminal itself, using the inline-image
// protocol iTerm2 introduced (iTerm2, WezTerm and others understand it).
// Terminals without it simply show no cover.
//
// The image is fetched from the address YouTube Music gave for the song. As
// in the VS Code sidebar, only Google's artwork servers are contacted, over
// HTTPS; nothing but the image address is sent.

import * as https from 'https';

const ALLOWED_HOSTS = [/(^|\.)googleusercontent\.com$/, /(^|\.)ytimg\.com$/, /(^|\.)ggpht\.com$/];
const MAX_BYTES = 1024 * 1024;

export type ArtMode = 'iterm' | 'none';

/** Whether this terminal can show pictures, and how. `choice` is the --art option or BSIDE_ART. */
export function artMode(choice: string | undefined, env: NodeJS.ProcessEnv): ArtMode {
  if (choice === 'off' || choice === 'none') return 'none';
  if (choice === 'on' || choice === 'iterm') return 'iterm';
  // Inside tmux or screen the picture would need wrapping they do not all pass on.
  if (env.TMUX || /^screen/.test(env.TERM ?? '')) return 'none';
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

const cache = new Map<string, Buffer | null>();

/** Fetches a cover; null when the address is not an artwork address or the answer is not an image. */
export function fetchArt(url: string): Promise<Buffer | null> {
  if (!isArtUrl(url)) return Promise.resolve(null);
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
        done(size <= MAX_BYTES && looksLikeImage(data) ? data : null);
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

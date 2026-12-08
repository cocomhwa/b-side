// The secret the Chrome extension must present, and where B-Side keeps it.
//
// It is a file only the current user can read (mode 0600), in B-Side's config
// folder, so that every B-Side front end on this computer (VS Code, the
// terminal app) shares one approval of the Chrome extension. The token only
// lets its holder control playback and read what is playing; it has nothing
// to do with the Google account.

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** B-Side's own folder: ~/.config/b-side, or %APPDATA%\b-side on Windows. */
export function configDir(): string {
  if (process.env.BSIDE_CONFIG_DIR) return process.env.BSIDE_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) return path.join(process.env.APPDATA, 'b-side');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'b-side');
}

export function tokenPath(): string {
  return path.join(configDir(), 'token');
}

export function newToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const POSIX = process.platform !== 'win32';

/** True when `stats` describes something this user owns that nobody else can read or write. */
function isPrivate(stats: fs.Stats): boolean {
  if (!POSIX) return true; // Windows keeps %APPDATA% per user; POSIX modes do not apply there.
  const uid = typeof process.getuid === 'function' ? process.getuid() : stats.uid;
  return stats.uid === uid && (stats.mode & 0o077) === 0;
}

/**
 * The saved token, or null when there is none.
 *
 * A token is only accepted from a regular file (not a link) that belongs to
 * this user and that nobody else can read. A file others could read is deleted
 * (tightening its permissions would not un-read it), so a new token is made
 * and the Chrome extension has to be approved again.
 */
export async function readToken(): Promise<string | null> {
  const file = tokenPath();
  try {
    const stats = await fs.promises.lstat(file);
    if (!stats.isFile()) return null;
    if (!isPrivate(stats)) {
      await fs.promises.unlink(file).catch(() => undefined);
      return null;
    }
    const value = (await fs.promises.readFile(file, 'utf8')).trim();
    return TOKEN_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Makes sure the config folder exists and only this user can enter it. */
export async function ensureDir(): Promise<void> {
  const dir = configDir();
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  if (!POSIX) return;
  const stats = await fs.promises.lstat(dir);
  if (!stats.isDirectory()) throw new Error(`${dir} is not a folder`);
  if (!isPrivate(stats)) await fs.promises.chmod(dir, 0o700);
}

/**
 * Returns the saved token, creating one when there is none. `initial` is used
 * as the first value if given (the VS Code extension passes the token older
 * versions kept in its own storage, so the Chrome extension stays approved).
 */
export async function ensureToken(initial?: string | null): Promise<string> {
  const existing = await readToken();
  if (existing) return existing;
  await ensureDir();
  const created = initial && TOKEN_PATTERN.test(initial) ? initial : newToken();
  try {
    // "wx" fails if another process created the file first; then theirs wins.
    await fs.promises.writeFile(tokenPath(), created + '\n', { mode: 0o600, flag: 'wx' });
    return created;
  } catch {
    const winner = await readToken();
    if (winner) return winner;
    // The file exists but cannot be trusted (a link, damaged, or it was
    // readable by others): replace it with a brand-new token, never `initial`.
    return resetToken();
  }
}

/** Replaces the token. Everything that was approved must be approved again. */
export async function resetToken(value: string = newToken()): Promise<string> {
  await ensureDir();
  // Written beside the target and renamed over it, so the result is always a
  // fresh regular file with private permissions, whatever was there before.
  const temporary = `${tokenPath()}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(temporary, value + '\n', { mode: 0o600, flag: 'wx' });
  await fs.promises.rename(temporary, tokenPath());
  return value;
}

/**
 * Calls `onChange` when the token file changes (for example a reset from
 * another window or from the terminal). Returns a function that stops watching.
 */
export function watchToken(onChange: () => void, intervalMs = 2000): () => void {
  const file = tokenPath();
  const listener = (current: fs.Stats, previous: fs.Stats) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) onChange();
  };
  fs.watchFile(file, { interval: intervalMs, persistent: false }, listener);
  return () => fs.unwatchFile(file, listener);
}

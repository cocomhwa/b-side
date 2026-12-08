// `bside update` on a real computer: the network, the disk and the editors'
// command-line tools that update.ts works through, and what happens after the
// files are in place (asking Chrome and VS Code to pick up the new version).

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { Translate } from '../../core/i18n';
import { Link } from '../../core/link';
import { Session } from '../../core/protocol';
import { configDir } from '../../core/token';
import { createLink } from './client';
import { chromeFollowUp, HttpAnswer, update, UpdateDeps, UpdateError } from './update';

/** The folder Chrome should load the extension from; `bside update` keeps it current. */
export function chromeExtensionDir(): string {
  return path.join(configDir(), 'chrome-extension');
}

function request(url: string, maxBytes: number): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    const call = https.get(
      url,
      {
        headers: { 'User-Agent': 'b-side-updater', Accept: url.includes('api.github.com') ? 'application/vnd.github+json' : 'application/octet-stream' },
        timeout: 30000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            call.destroy(new Error('too large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const location = response.headers.location;
          resolve({ status: response.statusCode ?? 0, location: typeof location === 'string' ? location : null, body: Buffer.concat(chunks) });
        });
        response.on('error', reject);
      },
    );
    call.on('timeout', () => call.destroy(new Error('timeout')));
    call.on('error', reject);
  });
}

function run(command: string, args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    // By name and argument list; no shell is involved.
    execFile(command, args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') reject(error);
      else resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout) });
    });
  });
}

/** The file to replace when updating, or null when running from a source checkout. */
function selfPath(): string | null {
  try {
    const file = fs.realpathSync(process.argv[1]);
    const inCheckout = file.endsWith(path.join('cli', 'dist', 'bside.js')) && fs.existsSync(path.join(path.dirname(file), '..', 'package.json'));
    return inCheckout || !fs.statSync(file).isFile() ? null : file;
  } catch {
    return null;
  }
}

function realDeps(version: string, t: Translate, out: (line: string) => void): UpdateDeps {
  return {
    currentVersion: version,
    t,
    out,
    request,
    run,
    selfPath: selfPath(),
    chromeDir: chromeExtensionDir(),
    readText: async (file) => {
      try {
        return await fs.promises.readFile(file, 'utf8');
      } catch {
        return null;
      }
    },
    writeFile: async (file, data, mode) => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await fs.promises.writeFile(file, data, { mode });
      await fs.promises.chmod(file, mode);
    },
    rename: (from, to) => fs.promises.rename(from, to),
    remove: (target) => fs.promises.rm(target, { recursive: true, force: true }),
    tempDir: () => fs.promises.mkdtemp(path.join(os.tmpdir(), 'bside-update-')),
  };
}

/** Resolves once `ready` holds for the session, or with false when the time is up. */
function waitForSession(link: Link, ready: (session: Session) => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const check = () => {
      if (ready(link.session)) finish(true);
    };
    const finish = (value: boolean) => {
      clearTimeout(timer);
      link.off('session', check);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    link.on('session', check);
    check();
  });
}

export interface UpdateFlags {
  check: boolean;
  withVscode: boolean;
  keepPlaying: boolean;
}

export async function runUpdate(version: string, port: number, t: Translate, out: (line: string) => void, flags: UpdateFlags): Promise<number> {
  const deps = realDeps(version, t, out);
  // Connect while downloading, so the running parts can be told afterwards.
  const link = flags.check ? null : createLink(port);
  link?.start();
  try {
    const result = await update(deps, { check: flags.check, withVscode: flags.withVscode });
    if (!link) return 0;

    const editorsUpdated = result.installed.some((part) => part !== 'bside' && part !== 'chrome');
    await waitForSession(link, (session) => session.link === 'connected' || session.link === 'error', 5000);
    const connected = link.session.link === 'connected';

    if (editorsUpdated) {
      link.announceUpdate(result.latest);
      out(t('Reload your VS Code windows to start using it (open windows will offer to).'));
    }

    const dir = deps.chromeDir;
    const howToLoad = () => {
      out(t('To load it from the folder bside update keeps current: on chrome://extensions remove B-Side Bridge if it is there, turn on Developer mode, choose "Load unpacked", and pick this folder (in the file dialog, Cmd+Shift+G lets you paste it):'));
      out(`  ${dir}`);
    };
    const next = chromeFollowUp({ connected, bridgeVersion: link.session.bridgeVersion, latest: result.latest, chromeChanged: result.chromeChanged, keepPlaying: flags.keepPlaying });
    if (next === 'reload') {
      out(t('Reloading the Chrome extension (YouTube Music reloads too, so playback stops for a moment)…'));
      link.reloadBridge();
      if (await waitForSession(link, (session) => session.bridgeVersion === result.latest, 15000)) {
        out(t('Chrome extension: now running {0}.', result.latest));
      } else {
        out(t('The Chrome extension did not come back with the new version. Chrome may be loading it from another folder.'));
        howToLoad();
      }
    } else if (next === 'reload-later') {
      out(t('The Chrome extension will use the new files once you reload it on chrome://extensions.'));
    } else if (next === 'how-to-load') {
      out(t('The Chrome extension files are in place. It uses them the next time it is reloaded.'));
      howToLoad();
    } else if (next === 'running-old') {
      out(t('The Chrome extension that is running is {0}, older than its files ({1}). Reload it on chrome://extensions.', link.session.bridgeVersion ?? '?', result.latest));
      howToLoad();
    }
    return 0;
  } catch (error) {
    if (error instanceof UpdateError) {
      process.stderr.write(error.message + '\n');
      return 1;
    }
    process.stderr.write(t('The update failed: {0}', (error as Error).message) + '\n');
    return 1;
  } finally {
    link?.dispose();
  }
}

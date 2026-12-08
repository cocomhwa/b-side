// `bside update`: brings every part of B-Side on this computer to the latest
// release: the terminal program itself, the VS Code extension, and the files of
// the Chrome extension.
//
// This is the only place where B-Side contacts a server on its own account,
// and only when the user runs the command. What it trusts:
//
// - It talks to GitHub only (the hosts in ALLOWED_HOSTS), over HTTPS, and only
//   fetches the release of this project's repository.
// - Every file is checked against the SHA-256 list published with the release
//   before anything is installed; one mismatch stops the whole update.
// - The Chrome extension arrives as a list of files; each path is checked so
//   nothing can be written outside the extension's folder.
// - The only programs it starts are the editor's own command-line tool
//   (`code` and its relatives), by name with a fixed argument list, no shell.
//
// Everything that touches the network, the disk or other programs comes in
// through `UpdateDeps`, so the logic can be tested without any of them.

import * as crypto from 'crypto';
import * as path from 'path';
import { Translate } from '../../core/i18n';

export const REPOSITORY = 'cocomhwa/b-side';
const RELEASE_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;
const ALLOWED_HOSTS = [/^api\.github\.com$/, /^github\.com$/, /^([a-z0-9-]+\.)*githubusercontent\.com$/];
const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const EXTENSION_ID = 'cocomhwa.b-side';
/** Command-line tools of editors that can hold the VS Code extension. */
const EDITORS = ['code', 'code-insiders', 'cursor', 'codium'];

export interface HttpAnswer {
  status: number;
  /** The Location header of a redirect, if any. */
  location: string | null;
  body: Buffer;
}

export interface UpdateDeps {
  currentVersion: string;
  t: Translate;
  out(line: string): void;
  /** One HTTPS GET without following redirects, reading at most `maxBytes`. */
  request(url: string, maxBytes: number): Promise<HttpAnswer>;
  /** Runs a program by name with arguments (no shell). Rejects with code ENOENT when it does not exist. */
  run(command: string, args: string[]): Promise<{ code: number; stdout: string }>;
  /** The file this program runs from, or null when it should not replace itself (a source checkout). */
  selfPath: string | null;
  /** The folder Chrome loads the extension from. */
  chromeDir: string;
  readText(file: string): Promise<string | null>;
  /** Writes a file (creating folders), private to the user unless `mode` says otherwise. */
  writeFile(file: string, data: Buffer, mode: number): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(target: string): Promise<void>;
  tempDir(): Promise<string>;
}

export interface UpdateOptions {
  /** Only report whether an update exists. */
  check: boolean;
  /** Install the VS Code extension even where it is not installed yet. */
  withVscode: boolean;
}

export interface UpdateResult {
  latest: string;
  /** What was installed: 'bside', 'chrome', or an editor's command name. */
  installed: string[];
  /** True when the Chrome extension's files changed and it has to load them again. */
  chromeChanged: boolean;
}

export class UpdateError extends Error {}

// ------------------------------------------------------------------ versions

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Negative when a < b, zero when equal, positive when a > b. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

// ------------------------------------------------------------------ download

/** Refuses anything that is not HTTPS to one of GitHub's hosts. */
export function checkUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UpdateError(`refused: ${url}`);
  }
  const ok = parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && ALLOWED_HOSTS.some((host) => host.test(parsed.hostname));
  if (!ok) throw new UpdateError(`refused: ${parsed.protocol}//${parsed.hostname}`);
  return parsed;
}

/** Fetches a URL, following redirects by hand so that every hop is checked. */
async function download(url: string, deps: UpdateDeps, maxBytes = MAX_ASSET_BYTES): Promise<Buffer> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    checkUrl(current);
    const answer = await deps.request(current, maxBytes);
    if ([301, 302, 303, 307, 308].includes(answer.status) && answer.location) {
      current = new URL(answer.location, current).toString();
      continue;
    }
    if (answer.status !== 200) throw new UpdateError(deps.t('GitHub answered with status {0}.', answer.status));
    if (answer.body.length > maxBytes) throw new UpdateError(deps.t('A downloaded file was larger than expected.'));
    return answer.body;
  }
  throw new UpdateError(deps.t('Too many redirects.'));
}

interface Release {
  version: string;
  /** Asset name -> download URL. */
  assets: Map<string, string>;
}

async function latestRelease(deps: UpdateDeps): Promise<Release> {
  let data: unknown;
  try {
    data = JSON.parse((await download(RELEASE_URL, deps, 1024 * 1024)).toString('utf8'));
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(deps.t('Could not read the list of releases from GitHub.'));
  }
  const release = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
  const version = tag.replace(/^v/, '');
  if (!VERSION.test(version)) throw new UpdateError(deps.t('Could not read the list of releases from GitHub.'));
  const assets = new Map<string, string>();
  for (const raw of Array.isArray(release.assets) ? release.assets : []) {
    const asset = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = typeof asset.name === 'string' ? asset.name : '';
    const url = typeof asset.browser_download_url === 'string' ? asset.browser_download_url : '';
    // Only this repository's own release files, addressed the way GitHub addresses them.
    if (/^[A-Za-z0-9._-]{1,80}$/.test(name) && url === `${DOWNLOAD_PREFIX}${tag}/${name}`) assets.set(name, url);
  }
  return { version, assets };
}

/** Parses the published list: "<sha256>  <file name>" per line. */
export function parseChecksums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([0-9a-f]{64}) [ *]([A-Za-z0-9._-]{1,80})$/.exec(line.trim());
    if (match) sums.set(match[2], match[1]);
  }
  return sums;
}

function sha256(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

// ------------------------------------------------------- the Chrome extension

/** A file of the Chrome extension: where it goes (inside the extension's folder) and its bytes. */
export interface BundleFile {
  path: string;
  data: Buffer;
}

/**
 * Reads the Chrome extension as published for updates: JSON with the version
 * and every file in base64. Paths are plain relative names: no "..", no
 * absolute paths, no odd characters, so nothing can land outside the folder.
 */
export function parseBundle(raw: Buffer, expectedVersion: string, t: Translate): BundleFile[] {
  const broken = () => new UpdateError(t('The Chrome extension in this release could not be read.'));
  let data: unknown;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    throw broken();
  }
  const bundle = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const files = bundle.files && typeof bundle.files === 'object' && !Array.isArray(bundle.files) ? (bundle.files as Record<string, unknown>) : null;
  if (bundle.version !== expectedVersion || !files) throw broken();
  const out: BundleFile[] = [];
  for (const [name, content] of Object.entries(files)) {
    const segments = name.split('/');
    const safe =
      name.length <= 120 &&
      segments.length <= 6 &&
      segments.every((segment) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(segment)) &&
      typeof content === 'string' &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(content);
    if (!safe) throw broken();
    out.push({ path: name, data: Buffer.from(content as string, 'base64') });
  }
  if (out.length === 0 || out.length > 200) throw broken();
  const manifest = out.find((file) => file.path === 'manifest.json');
  try {
    if (!manifest || JSON.parse(manifest.data.toString('utf8')).version !== expectedVersion) throw broken();
  } catch {
    throw broken();
  }
  return out;
}

async function installedChromeVersion(deps: UpdateDeps): Promise<string | null> {
  try {
    const text = await deps.readText(path.join(deps.chromeDir, 'manifest.json'));
    const version = text ? JSON.parse(text).version : null;
    return typeof version === 'string' && VERSION.test(version) ? version : null;
  } catch {
    return null;
  }
}

/** Writes the new files next to the folder, then swaps the folder in one step. */
async function installChrome(files: BundleFile[], deps: UpdateDeps): Promise<void> {
  const fresh = `${deps.chromeDir}.new-${crypto.randomBytes(4).toString('hex')}`;
  const old = `${deps.chromeDir}.old-${crypto.randomBytes(4).toString('hex')}`;
  try {
    for (const file of files) await deps.writeFile(path.join(fresh, ...file.path.split('/')), file.data, 0o644);
    const existed = (await deps.readText(path.join(deps.chromeDir, 'manifest.json'))) !== null;
    if (existed) await deps.rename(deps.chromeDir, old);
    await deps.rename(fresh, deps.chromeDir);
    if (existed) await deps.remove(old);
  } catch (error) {
    await deps.remove(fresh).catch(() => undefined);
    throw error;
  }
}

// ------------------------------------------------------------------- editors

interface Editor {
  command: string;
  /** The installed version of the B-Side extension, or null when it is not installed. */
  installed: string | null;
}

async function findEditors(deps: UpdateDeps): Promise<Editor[]> {
  const found: Editor[] = [];
  for (const command of EDITORS) {
    try {
      const { code, stdout } = await deps.run(command, ['--list-extensions', '--show-versions']);
      if (code !== 0) continue;
      const line = stdout.split('\n').find((entry) => entry.trim().toLowerCase().startsWith(`${EXTENSION_ID}@`));
      const version = line ? line.trim().slice(EXTENSION_ID.length + 1) : null;
      found.push({ command, installed: version && VERSION.test(version) ? version : null });
    } catch {
      /* this editor is not on the computer */
    }
  }
  return found;
}

// -------------------------------------------------------------------- update

export async function update(deps: UpdateDeps, options: UpdateOptions): Promise<UpdateResult> {
  const { t, out } = deps;
  const release = await latestRelease(deps);
  const latest = release.version;
  const result: UpdateResult = { latest, installed: [], chromeChanged: false };

  const editors = await findEditors(deps);
  const chromeVersion = await installedChromeVersion(deps);
  const needsSelf = deps.selfPath !== null && compareVersions(latest, deps.currentVersion) > 0;
  const needsChrome = chromeVersion === null || compareVersions(latest, chromeVersion) > 0;
  const editorsToUpdate = editors.filter((editor) => (editor.installed === null ? options.withVscode : compareVersions(latest, editor.installed) > 0));

  if (options.check) {
    // Say which parts are behind, with the version each one has here.
    const behind: string[] = [];
    if (compareVersions(latest, deps.currentVersion) > 0) behind.push(`bside ${deps.currentVersion}`);
    for (const editor of editors) {
      if (editor.installed !== null && compareVersions(latest, editor.installed) > 0) behind.push(t('VS Code extension {0} ({1})', editor.installed, editor.command));
    }
    if (chromeVersion !== null && needsChrome) behind.push(t('Chrome extension {0}', chromeVersion));
    out(behind.length > 0 ? t('B-Side {0} is available. Older here: {1}. Run: bside update', latest, behind.join(', ')) : t('B-Side is up to date ({0}).', latest));
    return result;
  }
  if (!needsSelf && !needsChrome && editorsToUpdate.length === 0) {
    out(t('B-Side is up to date ({0}).', latest));
    return result;
  }

  // Download and verify everything first; install only if all of it checks out.
  const wanted: string[] = [];
  if (needsSelf) wanted.push(`bside-${latest}.js`);
  if (needsChrome) wanted.push(`chrome-extension-${latest}.json`);
  if (editorsToUpdate.length > 0) wanted.push(`b-side-${latest}.vsix`);

  const sumsUrl = release.assets.get('SHA256SUMS');
  if (!sumsUrl) throw new UpdateError(t('Release {0} has no checksum list, so it cannot be verified. Install it by hand from the release page.', latest));
  const sums = parseChecksums((await download(sumsUrl, deps, 64 * 1024)).toString('utf8'));

  out(t('Downloading B-Side {0}…', latest));
  const files = new Map<string, Buffer>();
  for (const name of wanted) {
    const url = release.assets.get(name);
    const expected = sums.get(name);
    if (!url || !expected) throw new UpdateError(t('Release {0} is missing {1}. Install it by hand from the release page.', latest, name));
    const data = await download(url, deps);
    if (sha256(data) !== expected) throw new UpdateError(t('{0} does not match its published checksum. Nothing was installed.', name));
    files.set(name, data);
  }
  const chromeFiles = needsChrome ? parseBundle(files.get(`chrome-extension-${latest}.json`) as Buffer, latest, t) : null;
  const self = needsSelf ? (files.get(`bside-${latest}.js`) as Buffer) : null;
  if (self && !self.subarray(0, 19).toString('utf8').startsWith('#!/usr/bin/env node')) {
    throw new UpdateError(t('The terminal program in this release could not be read.'));
  }

  // Install.
  if (chromeFiles) {
    await installChrome(chromeFiles, deps);
    result.installed.push('chrome');
    result.chromeChanged = true;
    out(t('Chrome extension: {0}', latest));
  }

  if (editorsToUpdate.length > 0) {
    const folder = await deps.tempDir();
    const vsix = path.join(folder, `b-side-${latest}.vsix`);
    try {
      await deps.writeFile(vsix, files.get(`b-side-${latest}.vsix`) as Buffer, 0o600);
      for (const editor of editorsToUpdate) {
        const { code } = await deps.run(editor.command, ['--install-extension', vsix, '--force']);
        if (code !== 0) throw new UpdateError(t('{0} could not install the extension.', editor.command));
        result.installed.push(editor.command);
        out(t('VS Code extension ({0}): {1}', editor.command, latest));
      }
    } finally {
      await deps.remove(folder).catch(() => undefined);
    }
  }

  if (self && deps.selfPath) {
    // Written beside the program and moved over it, so a failure leaves the old one in place.
    const fresh = `${deps.selfPath}.new-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await deps.writeFile(fresh, self, 0o755);
      await deps.rename(fresh, deps.selfPath);
    } catch {
      await deps.remove(fresh).catch(() => undefined);
      throw new UpdateError(t('Could not replace {0}. Check that you may write to it.', deps.selfPath));
    }
    result.installed.push('bside');
    out(t('bside: {0}', latest));
  }

  if (editors.length > 0 && editors.every((editor) => editor.installed === null) && !options.withVscode) {
    out(t('The VS Code extension is not installed. To install it too: bside update --with-vscode'));
  }
  return result;
}

// ------------------------------------------------------------ after the update

/** What to do about the Chrome extension that is running, once the files are in place. */
export type ChromeFollowUp =
  /** It already runs the latest version, or nothing can be said: do nothing. */
  | 'nothing'
  /** Its files just changed and it is connected: ask it to reload itself. */
  | 'reload'
  /** Its files just changed but playback was to be left alone: it has to be reloaded later. */
  | 'reload-later'
  /** Its files just changed and it is not connected: explain how to load or reload it. */
  | 'how-to-load'
  /** Nothing changed now, but the one running is older than its files: it needs reloading, or Chrome loads it from elsewhere. */
  | 'running-old';

/**
 * Decides that. The running extension is only asked to reload itself when its
 * files changed in this run: reloading also reloads YouTube Music, so it must
 * not happen on every `bside update`.
 */
export function chromeFollowUp(state: { connected: boolean; bridgeVersion: string | null; latest: string; chromeChanged: boolean; keepPlaying: boolean }): ChromeFollowUp {
  if (state.connected && state.bridgeVersion === state.latest) return 'nothing';
  if (state.chromeChanged) {
    if (state.keepPlaying) return 'reload-later';
    return state.connected ? 'reload' : 'how-to-load';
  }
  // An older B-Side in between does not pass the version on (null): then nothing is known.
  return state.connected && state.bridgeVersion !== null ? 'running-old' : 'nothing';
}

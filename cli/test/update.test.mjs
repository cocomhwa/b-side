// Tests for `bside update`: what it downloads, what it refuses, and that
// nothing is installed unless everything checks out. The network, the disk and
// the editors are stand-ins here.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const app = require('../dist/testable.js');
const t = (message, ...args) => app.translate('en', message, ...args);

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(`ok    ${name}`);
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${error.message}`);
    process.exitCode = 1;
  }
}

const REPO = 'https://github.com/cocomhwa/b-side/releases/download';
const API = 'https://api.github.com/repos/cocomhwa/b-side/releases/latest';
const sha = (data) => createHash('sha256').update(data).digest('hex');
const bundle = (version, files) => Buffer.from(JSON.stringify({ version, files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, Buffer.from(text).toString('base64')])) }));

/** A pretend GitHub release, a pretend disk, and pretend editors. */
function world({ latest = '1.2.0', current = '1.0.0', chrome = '1.0.0', editors = { code: '1.0.0' }, tamper = {}, drop = [], chromeFiles, self, redirectTo } = {}) {
  const tag = `v${latest}`;
  const assets = {
    [`bside-${latest}.js`]: Buffer.from(self ?? `#!/usr/bin/env node\nconsole.log('${latest}')\n`),
    [`b-side-${latest}.vsix`]: Buffer.from('vsix bytes ' + latest),
    [`chrome-extension-${latest}.json`]: bundle(latest, chromeFiles ?? { 'manifest.json': JSON.stringify({ version: latest }), 'background.js': '// new', '_locales/en/messages.json': '{}' }),
  };
  const sums = Object.entries(assets).map(([name, data]) => `${sha(data)}  ${name}`).join('\n') + '\n';
  // What is actually served may differ from what the checksum list promises.
  const served = { ...assets, SHA256SUMS: Buffer.from(sums), ...tamper };
  for (const name of drop) delete served[name];

  const disk = new Map();
  if (chrome) disk.set('/cfg/chrome-extension/manifest.json', Buffer.from(JSON.stringify({ version: chrome })));
  disk.set('/bin/bside', Buffer.from('#!/usr/bin/env node\n// old\n'));
  const w = { requests: [], ran: [], output: [], disk, modes: new Map() };

  w.deps = {
    currentVersion: current,
    t,
    out: (line) => w.output.push(line),
    request: async (url, maxBytes) => {
      w.requests.push(url);
      if (url === API) {
        const listed = Object.keys(served).map((name) => ({ name, browser_download_url: `${REPO}/${tag}/${name}` }));
        listed.push({ name: 'evil.js', browser_download_url: 'https://github.com/someone-else/repo/releases/download/v9/evil.js' });
        return { status: 200, location: null, body: Buffer.from(JSON.stringify({ tag_name: tag, assets: listed })) };
      }
      const cdn = 'https://release-assets.githubusercontent.com/files/';
      if (url.startsWith(`${REPO}/${tag}/`)) {
        const name = url.slice(`${REPO}/${tag}/`.length);
        // GitHub answers a download with a redirect to its file servers.
        return { status: 302, location: redirectTo ?? cdn + name, body: Buffer.alloc(0) };
      }
      if (url.startsWith(cdn)) {
        const data = served[url.slice(cdn.length)];
        return data ? { status: 200, location: null, body: data.subarray(0, maxBytes + 1) } : { status: 404, location: null, body: Buffer.alloc(0) };
      }
      throw new Error('unexpected request: ' + url);
    },
    run: async (command, args) => {
      if (!(command in editors)) throw Object.assign(new Error('not found'), { code: 'ENOENT' });
      w.ran.push([command, ...args.map((arg) => (arg.endsWith('.vsix') ? `<vsix:${disk.get(arg)?.toString()}>` : arg))]);
      if (args[0] === '--list-extensions') return { code: 0, stdout: `ms.other@1.0.0\n${editors[command] ? `cocomhwa.b-side@${editors[command]}\n` : ''}` };
      return { code: 0, stdout: '' };
    },
    selfPath: '/bin/bside',
    chromeDir: '/cfg/chrome-extension',
    readText: async (file) => (disk.has(file) ? disk.get(file).toString('utf8') : null),
    writeFile: async (file, data, mode) => {
      disk.set(file, data);
      w.modes.set(file, mode);
    },
    rename: async (from, to) => {
      for (const key of [...disk.keys()]) {
        if (key === from || key.startsWith(from + '/')) {
          disk.set(to + key.slice(from.length), disk.get(key));
          disk.delete(key);
        }
      }
    },
    remove: async (target) => {
      for (const key of [...disk.keys()]) if (key === target || key.startsWith(target + '/')) disk.delete(key);
    },
    tempDir: async () => '/tmp/bside-update-x',
  };
  w.files = () => [...disk.keys()].sort();
  w.run = (options = {}) => app.update(w.deps, { check: false, withVscode: false, ...options });
  return w;
}

const untouched = ['/bin/bside', '/cfg/chrome-extension/manifest.json'];

await step('versions compare by number, not by text', () => {
  assert.ok(app.compareVersions('0.10.0', '0.9.9') > 0);
  assert.ok(app.compareVersions('1.0.0', '1.0.1') < 0);
  assert.equal(app.compareVersions('2.3.4', '2.3.4'), 0);
});

await step('only HTTPS to GitHub hosts is allowed', () => {
  for (const ok of ['https://api.github.com/x', 'https://github.com/a/b', 'https://objects.githubusercontent.com/x', 'https://release-assets.githubusercontent.com/x']) app.checkUrl(ok);
  for (const bad of [
    'http://github.com/a',
    'https://github.com.evil.example/a',
    'https://evilgithub.com/a',
    'https://githubusercontent.com.evil.example/a',
    'https://user:pass@github.com/a',
    'https://github.com:8443/a',
    'https://127.0.0.1/a',
    'file:///etc/passwd',
    'not a url',
  ]) {
    assert.throws(() => app.checkUrl(bad), app.UpdateError, bad);
  }
});

await step('a newer release updates the program, the VS Code extension and the Chrome files', async () => {
  const w = world();
  const result = await w.run();
  assert.deepEqual(result, { latest: '1.2.0', installed: ['chrome', 'code', 'bside'], chromeChanged: true });
  assert.equal(w.disk.get('/bin/bside').toString(), "#!/usr/bin/env node\nconsole.log('1.2.0')\n");
  assert.equal(w.modes.get([...w.modes.keys()].find((file) => file.startsWith('/bin/bside.new-'))), 0o755, 'the program must stay runnable');
  assert.deepEqual(w.files(), ['/bin/bside', '/cfg/chrome-extension/_locales/en/messages.json', '/cfg/chrome-extension/background.js', '/cfg/chrome-extension/manifest.json']);
  assert.equal(JSON.parse(w.disk.get('/cfg/chrome-extension/manifest.json')).version, '1.2.0');
  assert.deepEqual(w.ran, [
    ['code', '--list-extensions', '--show-versions'],
    ['code', '--install-extension', '<vsix:vsix bytes 1.2.0>', '--force'],
  ]);
  assert.ok(w.requests.every((url) => /^https:\/\/(api\.github\.com|github\.com|release-assets\.githubusercontent\.com)\//.test(url)));
  assert.ok(!w.requests.some((url) => url.includes('evil')), 'a file from another repository must be ignored');
});

await step('up to date: nothing is downloaded or changed', async () => {
  const w = world({ latest: '1.0.0' });
  const result = await w.run();
  assert.deepEqual(result.installed, []);
  assert.deepEqual(w.requests, [API]);
  assert.deepEqual(w.files(), untouched);
  assert.match(w.output.join('\n'), /up to date \(1\.0\.0\)/);
});

await step('--check only reports', async () => {
  const w = world();
  await w.run({ check: true });
  assert.deepEqual(w.requests, [API]);
  assert.deepEqual(w.files(), untouched);
  assert.equal(w.output.join('\n'), 'B-Side 1.2.0 is available. Older here: bside 1.0.0, VS Code extension 1.0.0 (code), Chrome extension 1.0.0. Run: bside update');
  const same = world({ latest: '1.0.0' });
  await same.run({ check: true });
  assert.match(same.output.join('\n'), /up to date/);
  // Only the editor extension is behind: the message says so, not that this program is old.
  const editorOnly = world({ latest: '1.2.0', current: '1.2.0', chrome: '1.2.0', editors: { code: '1.1.0', cursor: null } });
  await editorOnly.run({ check: true });
  assert.equal(editorOnly.output.join('\n'), 'B-Side 1.2.0 is available. Older here: VS Code extension 1.1.0 (code). Run: bside update');
});

await step('a file that does not match its checksum stops everything', async () => {
  for (const name of ['bside-1.2.0.js', 'b-side-1.2.0.vsix', 'chrome-extension-1.2.0.json']) {
    const w = world({ tamper: { [name]: Buffer.from('#!/usr/bin/env node\n// tampered') } });
    await assert.rejects(w.run(), (error) => error instanceof app.UpdateError && /does not match its published checksum/.test(error.message), name);
    assert.deepEqual(w.files(), untouched, `${name}: something was written`);
    assert.equal(w.ran.filter((call) => call[1] === '--install-extension').length, 0, `${name}: an editor was run`);
  }
});

await step('a release without a checksum list, or missing a file, is not installed', async () => {
  const noSums = world({ drop: ['SHA256SUMS'] });
  await assert.rejects(noSums.run(), /no checksum list/);
  assert.deepEqual(noSums.files(), untouched);
  const missing = world({ drop: ['b-side-1.2.0.vsix'] });
  await assert.rejects(missing.run(), /is missing b-side-1\.2\.0\.vsix/);
  assert.deepEqual(missing.files(), untouched);
  // A checksum list that simply does not mention a file does not vouch for it.
  const unlisted = world({ tamper: { SHA256SUMS: Buffer.from('') } });
  await assert.rejects(unlisted.run(), app.UpdateError);
  assert.deepEqual(unlisted.files(), untouched);
});

await step('a redirect away from GitHub is refused', async () => {
  for (const target of ['https://downloads.evil.example/bside.js', 'http://release-assets.githubusercontent.com/x', 'https://github.com.evil.example/x']) {
    const w = world({ redirectTo: target });
    await assert.rejects(w.run(), (error) => error instanceof app.UpdateError && /refused/.test(error.message), target);
    assert.ok(!w.requests.includes(target), 'the bad address must never be contacted');
    assert.deepEqual(w.files(), untouched);
  }
});

await step('Chrome extension files cannot be written outside its folder', async () => {
  const manifest = JSON.stringify({ version: '1.2.0' });
  for (const name of ['../evil.js', '../../bin/bside', '/etc/passwd', 'a/../../x', '.hidden', 'a\\b', 'a//b', 'x y.js', '']) {
    const w = world({ chromeFiles: { 'manifest.json': manifest, [name]: 'x' } });
    await assert.rejects(w.run(), /Chrome extension in this release could not be read/, JSON.stringify(name));
    assert.deepEqual(w.files(), untouched, `${JSON.stringify(name)}: something was written`);
    assert.equal(w.ran.filter((call) => call[1] === '--install-extension').length, 0);
  }
  const wrongVersion = world({ chromeFiles: { 'manifest.json': JSON.stringify({ version: '9.9.9' }) } });
  await assert.rejects(wrongVersion.run(), /could not be read/);
  const noManifest = world({ chromeFiles: { 'background.js': 'x' } });
  await assert.rejects(noManifest.run(), /could not be read/);
  assert.throws(() => app.parseBundle(Buffer.from('not json'), '1.2.0', t), app.UpdateError);
  assert.throws(() => app.parseBundle(Buffer.from(JSON.stringify({ version: '1.2.0', files: { 'manifest.json': '***not base64***' } })), '1.2.0', t), app.UpdateError);
});

await step('a terminal program that is not a Node script is refused', async () => {
  const w = world({ self: 'MZ\x90\x00 some binary' });
  await assert.rejects(w.run(), /terminal program in this release could not be read/);
  assert.deepEqual(w.files(), untouched);
});

await step('the VS Code extension is only installed where it already is, unless asked', async () => {
  const absent = world({ editors: { code: null, cursor: '1.1.0' } });
  await absent.run();
  assert.deepEqual(absent.ran.filter((call) => call[1] === '--install-extension').map((call) => call[0]), ['cursor']);
  const asked = world({ editors: { code: null } });
  await asked.run({ withVscode: true });
  assert.deepEqual(asked.ran.filter((call) => call[1] === '--install-extension').map((call) => call[0]), ['code']);
  const none = world({ editors: { code: null } });
  await none.run();
  assert.equal(none.ran.filter((call) => call[1] === '--install-extension').length, 0);
  assert.match(none.output.join('\n'), /bside update --with-vscode/);
  const noEditors = world({ editors: {} });
  const result = await noEditors.run();
  assert.deepEqual(result.installed, ['chrome', 'bside']);
});

await step('first run: the Chrome extension folder is created even when the rest is current', async () => {
  const w = world({ latest: '1.0.0', chrome: null });
  const result = await w.run();
  assert.deepEqual(result.installed, ['chrome']);
  assert.ok(w.disk.has('/cfg/chrome-extension/manifest.json'));
  assert.equal(w.disk.get('/bin/bside').toString(), '#!/usr/bin/env node\n// old\n');
});

await step('running from a source checkout never replaces the program', async () => {
  const w = world();
  w.deps.selfPath = null;
  const result = await w.run();
  assert.ok(!result.installed.includes('bside'));
  assert.ok(!w.requests.some((url) => url.includes('bside-1.2.0.js')));
});

await step('the running Chrome extension is asked to reload only when its files just changed', () => {
  const base = { connected: true, bridgeVersion: '1.0.0', latest: '1.2.0', chromeChanged: true, keepPlaying: false };
  assert.equal(app.chromeFollowUp(base), 'reload');
  assert.equal(app.chromeFollowUp({ ...base, keepPlaying: true }), 'reload-later');
  assert.equal(app.chromeFollowUp({ ...base, connected: false }), 'how-to-load');
  assert.equal(app.chromeFollowUp({ ...base, bridgeVersion: '1.2.0' }), 'nothing', 'it already runs the new version');
  // Nothing changed in this run: playback must be left alone, whatever version is running.
  assert.equal(app.chromeFollowUp({ ...base, chromeChanged: false }), 'running-old');
  assert.equal(app.chromeFollowUp({ ...base, chromeChanged: false, bridgeVersion: null }), 'nothing', 'the version is unknown');
  assert.equal(app.chromeFollowUp({ ...base, chromeChanged: false, connected: false }), 'nothing');
  for (const connected of [true, false]) {
    for (const bridgeVersion of [null, '1.0.0', '1.2.0']) {
      for (const keepPlaying of [true, false]) {
        assert.notEqual(app.chromeFollowUp({ connected, bridgeVersion, latest: '1.2.0', chromeChanged: false, keepPlaying }), 'reload');
        assert.notEqual(app.chromeFollowUp({ connected, bridgeVersion, latest: '1.2.0', chromeChanged: true, keepPlaying: true }), 'reload');
      }
    }
  }
});

await step('the checksum list is read strictly', () => {
  const good = 'a'.repeat(64);
  const sums = app.parseChecksums(`${good}  bside-1.0.0.js\n${good} *b-side-1.0.0.vsix\nshort  x.js\n${good}  ../evil\n${good}  has space.js\n`);
  assert.deepEqual([...sums.keys()], ['bside-1.0.0.js', 'b-side-1.0.0.vsix']);
});

console.log(results.join('\n'));

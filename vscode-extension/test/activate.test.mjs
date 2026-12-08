// Loads the built extension with a stand-in for the `vscode` module and walks
// through a real session: activate, approve the Chrome extension, receive
// state, drive the sidebar. Run with: npm run build && npm test

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Module from 'node:module';
import net from 'node:net';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(check, label, timeout = 4000) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

// ------------------------------------------------------------ fake vscode

const port = await freePort();

// B-Side keeps its token in a config folder; give the test its own.
process.env.BSIDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'bside-test-'));
const tokenFile = join(process.env.BSIDE_CONFIG_DIR, 'token');
const savedToken = () => readFileSync(tokenFile, 'utf8').trim();
// A version before 0.3 left its token in VS Code's secret storage.
const LEGACY_TOKEN = 'ab'.repeat(32);
const registered = new Map();
const statusItems = [];
const infoMessages = [];
const errorMessages = [];
const executed = [];
let clipboard = '';
let answerPairing = 'Allow';
let language = 'en';
let provider = null;
let providerOptions = null;

const emitter = () => {
  const listeners = [];
  const event = (fn) => {
    listeners.push(fn);
    return { dispose() {} };
  };
  event.fire = (value) => listeners.forEach((fn) => fn(value));
  return event;
};

const Uri = {
  parse: (value) => ({ toString: () => value, path: value }),
  joinPath: (base, ...parts) => Uri.parse([base.path, ...parts].join('/')),
};

const settingValues = { port };
const configurationChanged = emitter();
let quickPickAnswer = () => undefined;
const quickPicks = [];

const vscode = {
  Uri,
  ConfigurationTarget: { Global: 1, Workspace: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  window: {
    state: { focused: true },
    createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
    createStatusBarItem: () => {
      const item = { text: '', tooltip: '', command: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
      statusItems.push(item);
      return item;
    },
    registerWebviewViewProvider: (id, instance, options) => {
      provider = instance;
      providerOptions = { id, options };
      return { dispose() {} };
    },
    showInformationMessage: async (message, ...buttons) => {
      infoMessages.push({ message, buttons });
      return answerPairing;
    },
    showWarningMessage: async (message, options, ...buttons) => {
      warnings.push({ message, buttons });
      return answerWarning;
    },
    showErrorMessage: async (message) => {
      errorMessages.push({ message });
      return undefined;
    },
    showQuickPick: async (items, options) => {
      quickPicks.push({ items: JSON.parse(JSON.stringify(items)), options });
      return quickPickAnswer(items);
    },
    setStatusBarMessage: (message) => infoMessages.push({ status: message }),
  },
  workspace: {
    getConfiguration: (section) => ({
      get: (key, fallback) => (key in settingValues ? settingValues[key] : fallback),
      update: async (key, value) => {
        settingValues[key] = value;
        configurationChanged.fire({ affectsConfiguration: (name) => name === `${section}.${key}` });
      },
    }),
    onDidChangeConfiguration: configurationChanged,
  },
  commands: {
    registerCommand: (id, handler) => {
      registered.set(id, handler);
      return { dispose() {} };
    },
    executeCommand: async (id, ...args) => executed.push([id, ...args]),
  },
  env: {
    get language() {
      return language;
    },
    clipboard: { writeText: async (value) => (clipboard = value) },
    openExternal: async () => true,
  },
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? vscode : originalLoad.call(this, request, ...rest);
};

const secrets = new Map([['bside.token', LEGACY_TOKEN]]);
const warnings = [];
let answerWarning;
const secretsChanged = emitter();
const globalState = new Map();
const context = {
  extension: { packageJSON: { version: manifest.version } },
  subscriptions: [],
  extensionUri: Uri.parse('/ext'),
  secrets: {
    get: async (key) => secrets.get(key),
    store: async (key, value) => {
      secrets.set(key, value);
      secretsChanged.fire({ key }); // VS Code reports our own writes too
    },
    delete: async (key) => {
      secrets.delete(key);
      secretsChanged.fire({ key });
    },
    onDidChange: secretsChanged,
  },
  globalState: { get: (key) => globalState.get(key), update: async (key, value) => void globalState.set(key, value) },
};

// ---------------------------------------------------------------- helpers

function fakeBridge(token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://abcdefghijklmnop' });
  const bridge = { ws, messages: [], closed: null };
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'bridge', token, version: 'test' })));
  ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    bridge.messages.push(message);
    // Answer commands the way the page script would.
    if (message.type === 'cmd') {
      const data = message.name === 'getPlaylists' ? [{ id: 'PLabc', title: '코딩할 때', subtitle: '곡 42개', thumbnail: 'https://yt3.ggpht.com/p' }] : null;
      ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data }));
    }
  });
  ws.on('close', (code) => (bridge.closed = code));
  ws.on('error', () => undefined);
  bridge.find = (type) => bridge.messages.find((m) => m.type === type);
  bridge.command = (name) => bridge.messages.find((m) => m.type === 'cmd' && m.name === name);
  bridge.send = (message) => ws.send(JSON.stringify(message));
  return bridge;
}

const state = {
  track: { videoId: 'abc123', title: '새벽 코딩 $(flame)', artist: '파란 고양이 밴드', album: '야간 작업', thumbnail: 'https://lh3.googleusercontent.com/a', durationSec: 221, likeStatus: 'LIKE' },
  playing: true,
  buffering: false,
  adPlaying: false,
  positionSec: 10,
  volume: 65,
  muted: false,
  repeat: 'NONE',
  queue: [{ index: 0, videoId: 'abc123', title: '새벽 코딩', artist: '파란 고양이 밴드', duration: '3:41', thumbnail: null, selected: true, automix: false }],
  playlistId: 'PL1',
  source: { hook: true, store: true },
};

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

// ------------------------------------------------------------------ tests

const extension = require('../dist/extension.js');
let bridge;
const webviewPosts = [];
/** The sidebar as the editor last handed it to the extension; a test sets `visible` to false to stand for a closed sidebar. */
let sidebar = null;
let toExtension = null;

await step('activates and registers every command the manifest declares', async () => {
  extension.activate(context);
  const declared = manifest.contributes.commands.map((c) => c.command).sort();
  assert.deepEqual([...registered.keys()].sort(), declared);
  assert.equal(providerOptions.id, manifest.contributes.views.bside[0].id);
});

await step('every menu entry points at a declared command', () => {
  const declared = new Set(manifest.contributes.commands.map((c) => c.command));
  for (const entries of Object.values(manifest.contributes.menus)) {
    for (const entry of entries) assert.ok(declared.has(entry.command), entry.command);
  }
});

await step('the sidebar page allows only its own script and artwork hosts', async () => {
  const webview = {
    options: null,
    html: '',
    cspSource: 'vscode-resource:',
    asWebviewUri: (uri) => `vscode-resource:${uri.path}`,
    onDidReceiveMessage: (fn) => (toExtension = fn),
    postMessage: async (message) => webviewPosts.push(JSON.parse(JSON.stringify(message))),
  };
  provider.resolveWebviewView((sidebar = { webview, visible: true, onDidDispose: () => undefined }));
  const csp = webview.html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]+'$|script-src 'nonce-[A-Za-z0-9+/=]+';/);
  assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
  assert.ok(!/img-src[^;]*\*(?!\.)/.test(csp), 'no bare wildcard for images');
  assert.deepEqual(webview.options.localResourceRoots.map((u) => u.path), ['/ext/media']);
});

await step('the sidebar gets the current session when it loads', async () => {
  toExtension({ type: 'ready' });
  const session = await waitFor(() => webviewPosts.find((m) => m.type === 'session'), 'session post');
  assert.ok(['starting', 'waiting'].includes(session.session.link));
  assert.ok(webviewPosts.find((m) => m.type === 'playlists').playlists.items.some((p) => p.id === 'LM'));
});

await step('a new Chrome extension triggers an approval prompt showing the code', async () => {
  bridge = fakeBridge(null);
  const pair = await waitFor(() => bridge.find('pair'), 'pair');
  const prompt = await waitFor(() => infoMessages.find((m) => m.message && m.message.includes(pair.code)), 'prompt');
  assert.deepEqual(prompt.buttons, ['Allow', 'Deny']);
  await waitFor(() => bridge.find('welcome'), 'welcome');
  // Creating the token for the first time must not restart the connection.
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(bridge.closed, null, 'the first connection was dropped');
  assert.equal(infoMessages.filter((m) => m.message).length, 1, 'asked for approval more than once');
  assert.equal(bridge.find('paired').token, savedToken());
});

await step('the token moves from VS Code storage to a private file, unchanged', async () => {
  assert.equal(savedToken(), LEGACY_TOKEN, 'the Chrome extension would have to be approved again');
  assert.equal(secrets.has('bside.token'), false, 'the old copy should be removed');
  if (process.platform !== 'win32') assert.equal(statSync(tokenFile).mode & 0o777, 0o600, 'only the user may read the token');
});

await step('state reaches the sidebar and the status bar; playlists are fetched once', async () => {
  bridge.send({ type: 'state', state });
  await waitFor(() => webviewPosts.find((m) => m.type === 'session' && m.session.player), 'player in sidebar');
  const title = await waitFor(() => statusItems.find((i) => i.text.includes('새벽 코딩')), 'status bar title');
  assert.ok(title.visible);
  assert.ok(!title.text.includes('$(flame)'), 'song titles cannot inject status bar icons');
  assert.equal(statusItems.find((i) => i.command === 'bside.playPause').text, '$(debug-pause)');
  await waitFor(() => bridge.command('getPlaylists'), 'getPlaylists');
  const lists = await waitFor(() => webviewPosts.find((m) => m.type === 'playlists' && m.playlists.items.length === 2), 'playlists');
  assert.deepEqual(lists.playlists.items.map((p) => p.id), ['LM', 'PLabc']);
});

await step('sidebar commands are forwarded; anything not on the list is dropped', async () => {
  toExtension({ type: 'cmd', name: 'playPause', args: null });
  toExtension({ type: 'cmd', name: 'queueRemove', args: { index: 0 } }); // menu-only, not allowed from the page
  toExtension({ type: 'cmd', name: 'eval', args: 'x' });
  toExtension({ type: 'cmd', name: 'seek', args: { positionSec: 30 } });
  await waitFor(() => bridge.command('seek'), 'seek');
  assert.ok(bridge.command('playPause'));
  assert.equal(bridge.command('queueRemove'), undefined);
  assert.equal(bridge.command('eval'), undefined);
});

await step('palette and menu commands work', async () => {
  registered.get('bside.next')();
  registered.get('bside.volumeUp')();
  registered.get('bside.ctx.removeFromQueue')({ webviewSection: 'queueItem', index: 0 });
  registered.get('bside.ctx.play')({ webviewSection: 'playlist', playlistId: 'PLabc' });
  await waitFor(() => bridge.command('playVideo'), 'playVideo');
  assert.ok(bridge.command('next'));
  assert.deepEqual(bridge.command('volumeBy').args, { delta: 10 });
  assert.deepEqual(bridge.command('queueRemove').args, { index: 0 });
  assert.deepEqual(bridge.command('playVideo').args, { playlistId: 'PLabc' });
  await registered.get('bside.copyLink')();
  assert.equal(clipboard, 'https://music.youtube.com/watch?v=abc123');
  await registered.get('bside.ctx.copyLink')({ webviewSection: 'playlist', playlistId: 'PLabc' });
  assert.equal(clipboard, 'https://music.youtube.com/playlist?list=PLabc');
});

await step('errors reach the user as sentences in their language, not codes', async () => {
  const before = infoMessages.length;
  bridge.ws.removeAllListeners('message');
  bridge.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.type === 'cmd') bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: false, error: 'player_not_ready' }));
  });
  // With the sidebar on screen, it is said there, where the person is looking.
  const posted = webviewPosts.length;
  registered.get('bside.toggleLike')();
  const english = await waitFor(() => webviewPosts.slice(posted).find((m) => m.type === 'toast'), 'a notice in the sidebar');
  assert.deepEqual(english, { type: 'toast', text: 'The player is not ready yet.', tone: 'error' });
  assert.equal(infoMessages.slice(before).filter((m) => m.status).length, 0, 'not in the status bar as well');

  // With the sidebar closed, in the status bar.
  language = 'ko';
  sidebar.visible = false;
  const mark = infoMessages.length;
  registered.get('bside.toggleLike')();
  const korean = await waitFor(() => infoMessages.slice(mark).find((m) => m.status), 'status message');
  assert.equal(korean.status, 'B-Side: 플레이어가 아직 준비되지 않았습니다.');
  sidebar.visible = true;

  toExtension({ type: 'search', query: 'x', requestId: 3 });
  const reply = await waitFor(() => webviewPosts.find((m) => m.type === 'searchResults' && m.requestId === 3), 'search error');
  assert.equal(reply.error, '플레이어가 아직 준비되지 않았습니다.');
  language = 'en';

  bridge.ws.removeAllListeners('message');
  bridge.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    bridge.messages.push(message);
    if (message.type === 'cmd') bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data: null }));
  });
});

await step('the sidebar page is created in the display language', async () => {
  const make = () => {
    const webview = { options: null, html: '', cspSource: 'x:', asWebviewUri: (uri) => `x:${uri.path}`, onDidReceiveMessage: () => undefined, postMessage: async (message) => webviewPosts.push(JSON.parse(JSON.stringify(message))) };
    provider.resolveWebviewView((sidebar = { webview, visible: true, onDidDispose: () => undefined }));
    return webview.html;
  };
  language = 'ko-KR';
  assert.match(make(), /<html lang="ko">/);
  language = 'en-US';
  const html = make();
  assert.match(html, /<html lang="en">/);
  assert.ok(html.indexOf('strings.js') < html.indexOf('main.js'), 'strings must load before the UI script');
  language = 'en';
});

await step('the language can be chosen, and the change applies at once', async () => {
  // A stand-in sidebar we can watch being rebuilt.
  const webview = { options: null, html: '', cspSource: 'x:', asWebviewUri: (uri) => `x:${uri.path}`, onDidReceiveMessage: () => undefined, postMessage: async (message) => webviewPosts.push(JSON.parse(JSON.stringify(message))) };
  provider.resolveWebviewView((sidebar = { webview, visible: true, onDidDispose: () => undefined }));
  assert.match(webview.html, /<html lang="en">/);
  const previous = statusItems.find((i) => i.command === 'bside.previous');
  assert.equal(previous.tooltip, 'Previous song');

  // Pick Korean from the "Change Language" list while VS Code itself is English.
  quickPickAnswer = (items) => items.find((item) => item.value === 'ko');
  await registered.get('bside.changeLanguage')();
  assert.deepEqual(quickPicks.at(-1).items.map((i) => [i.value, i.label]), [['auto', 'Auto'], ['en', 'English'], ['ko', '한국어']]);
  assert.match(quickPicks.at(-1).items[0].description, /Follow VS Code \(English\).*current/);
  assert.equal(settingValues.language, 'ko');
  assert.match(webview.html, /<html lang="ko">/, 'the sidebar was not rebuilt in Korean');
  assert.equal(previous.tooltip, '이전 곡');
  assert.equal(statusItems.find((i) => i.command === 'bside.playPause').tooltip, '일시정지');

  // The list itself is now in Korean and marks the current choice.
  quickPickAnswer = (items) => items.find((item) => item.value === 'en');
  language = 'ko';
  await registered.get('bside.changeLanguage')();
  const shown = quickPicks.at(-1);
  assert.equal(shown.options.title, 'B-Side 언어');
  assert.equal(shown.items[0].label, '자동');
  assert.match(shown.items[2].description, /현재/);

  // "English" wins even though VS Code is set to Korean.
  assert.equal(settingValues.language, 'en');
  assert.match(webview.html, /<html lang="en">/);
  assert.equal(previous.tooltip, 'Previous song');

  // Cancelling the list changes nothing; "auto" goes back to following VS Code.
  quickPickAnswer = () => undefined;
  await registered.get('bside.changeLanguage')();
  assert.equal(settingValues.language, 'en');
  quickPickAnswer = (items) => items.find((item) => item.value === 'auto');
  await registered.get('bside.changeLanguage')();
  assert.match(webview.html, /<html lang="ko">/);
  language = 'en';
  delete settingValues.language;
});

await step('the sidebar can search with a filter and open a playlist; answers are rebuilt before they reach it', async () => {
  bridge.ws.removeAllListeners('message');
  bridge.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    bridge.messages.push(message);
    if (message.type !== 'cmd') return;
    let data = null;
    if (message.name === 'find') {
      data = {
        items: [
          { videoId: 'song_1', title: 'A song\u001b[2J', subtitle: 'Song', thumbnail: 'javascript:alert(1)' },
          { videoId: null, playlistId: 'PLfound', browsable: true, title: 'A playlist', subtitle: 'Playlist' },
          { videoId: 'bad id', title: 'Dropped' },
        ],
        filters: [{ label: 'Songs', params: 'EgWKAQII', selected: false }, { label: 'Odd', params: 'a b&c' }],
      };
    }
    if (message.name === 'getPlaylistTracks') {
      data = { tracks: [{ videoId: 'trk_1', title: 'First', artist: 'Band', duration: '3:01' }, { videoId: '<script>', title: 'Dropped' }], hasMore: true };
    }
    if (message.name === 'getPage') {
      data = {
        title: 'Night Shift\u001b[2J', subtitle: 'Album • 2025', thumbnail: 'https://lh3.googleusercontent.com/cover', playlistId: 'OLAK5uy_night', round: 'yes',
        shelves: [
          { title: 'Songs\u0007', items: [
            { kind: 'song', videoId: 'trk_000001', title: 'Midnight Commit', subtitle: 'The Blue Cats', trailing: '3:41', inList: true, number: 1, thumbnail: 'javascript:alert(1)' },
            { kind: 'song', videoId: 'bad id', title: 'Dropped' },
            { kind: 'album', pageId: 'MPREb_dayjob12', playlistId: 'OLAK5uy_dayjob', title: 'Day Job', subtitle: 'Album' },
            { kind: 'album', pageId: 'https://evil.example/', title: 'Dropped too' },
            { kind: 'artist', pageId: 'UCabcdefghijklmnopqrstuv', title: 'Segfault' },
            { kind: 'artist', pageId: 'MPREb_dayjob12', title: 'An album is not an artist' },
            { kind: 'playlist', playlistId: 'RDCLAK5uy_mix', title: 'Focus Mix' },
            { kind: 'settings', title: 'Unknown kind' },
          ] },
          { title: 'Empty', items: [{ kind: 'song' }] },
        ],
      };
    }
    if (message.name === 'getAddTargets') data = [{ id: 'PLmine-1', title: 'Lo-fi for Coding', subtitle: '42 songs' }, { id: 'bad id', title: 'Dropped' }, { id: 'PLmine-2', title: '집중 모드\u202e', subtitle: '18 songs' }];
    if (message.name === 'addToPlaylist') data = message.args.playlistId === 'PLmine-2' ? { added: false, duplicate: true } : { added: true, duplicate: false };
    if (message.name === 'getSongLinks') data = message.args.videoId === 'no_album_1' ? { albumId: null, artistId: 'UCabcdefghijklmnopqrstuv' } : { albumId: 'MPREb_night12345', artistId: 'javascript:alert(1)' };
    if (message.name === 'getLyrics') {
      data =
        message.args.videoId === 'no_words'
          ? { videoId: 'no_words', lyrics: null, source: '' }
          : { videoId: 'someone_else', lyrics: 'First line\u001b[2J\r\n둘째 줄\u202e\n\n\nLast line   \n', source: 'Source: LyricFind\u0007' };
    }
    bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data }));
  });

  // A page from Browse: only the fixed pages, albums and artists are asked for, and the answer is rebuilt.
  toExtension({ type: 'page', pageId: 'MPREb_night12345', requestId: 41 });
  const page = (await waitFor(() => webviewPosts.find((m) => m.type === 'page' && m.requestId === 41), 'a page')).page;
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'getPage').at(-1).args, { pageId: 'MPREb_night12345' });
  assert.deepEqual([page.id, page.title, page.subtitle, page.thumbnail, page.playlistId, page.round], ['MPREb_night12345', 'Night Shift [2J', 'Album • 2025', 'https://lh3.googleusercontent.com/cover', 'OLAK5uy_night', false]);
  assert.equal(page.shelves.length, 1, 'a shelf with nothing usable in it is left out');
  assert.equal(page.shelves[0].title, 'Songs ');
  assert.deepEqual(page.shelves[0].items.map((item) => [item.kind, item.videoId || item.pageId || item.playlistId, item.thumbnail]), [
    ['song', 'trk_000001', null],
    ['album', 'MPREb_dayjob12', null],
    ['artist', 'UCabcdefghijklmnopqrstuv', null],
    ['playlist', 'RDCLAK5uy_mix', null],
  ]);
  assert.deepEqual([page.shelves[0].items[0].number, page.shelves[0].items[0].inList, page.shelves[0].items[0].trailing, page.shelves[0].items[1].playlistId], [1, true, '3:41', 'OLAK5uy_dayjob']);
  for (const [requestId, pageId] of [[42, 'FEmusic_settings'], [43, 'VLPLabc'], [44, '../home']]) {
    toExtension({ type: 'page', pageId, requestId });
    assert.ok((await waitFor(() => webviewPosts.find((m) => m.type === 'page' && m.requestId === requestId), 'a refused page')).error);
  }
  toExtension({ type: 'page', pageId: 'history', requestId: 45 });
  await waitFor(() => webviewPosts.find((m) => m.type === 'page' && m.requestId === 45), 'the history page');
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'getPage').map((m) => m.args.pageId), ['MPREb_night12345', 'history'], 'only our own pages are asked for');

  // The queue buttons are ordinary player commands.
  toExtension({ type: 'cmd', name: 'queueClear', args: null });
  toExtension({ type: 'cmd', name: 'setAutoplay', args: { enabled: false } });
  await waitFor(() => bridge.messages.find((m) => m.name === 'setAutoplay'), 'autoplay switched');
  assert.ok(bridge.messages.find((m) => m.name === 'queueClear'));

  // Adding to a playlist: the playlists YouTube Music offers are shown in the editor's chooser; the choice is sent.
  quickPickAnswer = (items) => items.find((item) => item.id === 'PLmine-1');
  toExtension({ type: 'addToPlaylist', videoId: 'song_words1', title: 'Midnight Commit\u001b[2J' });
  await waitFor(() => bridge.messages.find((m) => m.name === 'addToPlaylist'), 'the song added');
  assert.deepEqual(bridge.messages.find((m) => m.name === 'getAddTargets').args, { videoId: 'song_words1' });
  assert.deepEqual(quickPicks.at(-1).items, [{ label: 'Lo-fi for Coding', description: '42 songs', id: 'PLmine-1' }, { label: '집중 모드 ', description: '18 songs', id: 'PLmine-2' }]);
  assert.equal(quickPicks.at(-1).options.placeHolder, 'Add "Midnight Commit [2J" to which playlist?');
  assert.deepEqual(bridge.messages.find((m) => m.name === 'addToPlaylist').args, { videoId: 'song_words1', playlistId: 'PLmine-1' });
  // The result is said in the sidebar, where the song was added from.
  await waitFor(() => webviewPosts.find((m) => m.type === 'toast' && m.text === 'Added to Lo-fi for Coding'), 'the confirmation');
  assert.deepEqual(webviewPosts.filter((m) => m.type === 'toast').at(-1), { type: 'toast', text: 'Added to Lo-fi for Coding', tone: 'ok' });
  assert.ok(!infoMessages.some((m) => typeof m.message === 'string' && m.message.includes('Added to')), 'no notification of the editor');
  // From the right-click menu, to a playlist that already has the song.
  quickPickAnswer = (items) => items.find((item) => item.id === 'PLmine-2');
  await registered.get('bside.ctx.addToPlaylist')({ webviewSection: 'queueItem', videoId: 'song_words1', title: 'Midnight Commit' });
  await waitFor(() => webviewPosts.find((m) => m.type === 'toast' && m.text.startsWith('Already in 집중 모드')), 'the duplicate notice');
  assert.equal(webviewPosts.filter((m) => m.type === 'toast').at(-1).tone, 'warn');
  assert.ok(!warnings.some((m) => m.message.includes('Already in')), 'no notification of the editor');
  // With the sidebar closed it is said in the status bar instead.
  sidebar.visible = false;
  const toasts = webviewPosts.filter((m) => m.type === 'toast').length;
  await registered.get('bside.ctx.addToPlaylist')({ webviewSection: 'queueItem', videoId: 'song_words1', title: 'Midnight Commit' });
  await waitFor(() => infoMessages.find((m) => typeof m.status === 'string' && m.status.startsWith('B-Side: Already in 집중 모드')), 'the notice with the sidebar closed');
  assert.equal(webviewPosts.filter((m) => m.type === 'toast').length, toasts);
  sidebar.visible = true;
  // Closing the chooser adds nothing; neither does a malformed song id.
  quickPickAnswer = () => undefined;
  const addsBefore = bridge.messages.filter((m) => m.name === 'addToPlaylist').length;
  await registered.get('bside.ctx.addToPlaylist')({ webviewSection: 'queueItem', videoId: 'song_words1' });
  await registered.get('bside.ctx.addToPlaylist')({ webviewSection: 'queueItem', videoId: 'bad id&x' });
  toExtension({ type: 'addToPlaylist', videoId: '../x' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(bridge.messages.filter((m) => m.name === 'addToPlaylist').length, addsBefore);

  // Go to album / artist: the page opens in the sidebar; an id that is not a page is never opened.
  await registered.get('bside.ctx.goToAlbum')({ webviewSection: 'queueItem', videoId: 'song_words1' });
  assert.deepEqual(webviewPosts.filter((m) => m.type === 'openPage').at(-1), { type: 'openPage', pageId: 'MPREb_night12345' });
  const opened = webviewPosts.filter((m) => m.type === 'openPage').length;
  await registered.get('bside.ctx.goToArtist')({ webviewSection: 'queueItem', videoId: 'song_words1' });
  await registered.get('bside.ctx.goToAlbum')({ webviewSection: 'queueItem', videoId: 'no_album_1' });
  assert.equal(webviewPosts.filter((m) => m.type === 'openPage').length, opened, 'no page to go to');
  await registered.get('bside.ctx.goToArtist')({ webviewSection: 'queueItem', videoId: 'no_album_1' });
  assert.deepEqual(webviewPosts.filter((m) => m.type === 'openPage').at(-1), { type: 'openPage', pageId: 'UCabcdefghijklmnopqrstuv' });

  // Lyrics: cleaned line by line (only the line breaks survive), kept for the copy button, asked for once per song.
  toExtension({ type: 'lyrics', videoId: 'song_words1', requestId: 31 });
  const words = await waitFor(() => webviewPosts.find((m) => m.type === 'lyrics' && m.requestId === 31), 'lyrics');
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'getLyrics').at(-1).args, { videoId: 'song_words1' });
  assert.equal(words.lyrics, 'First line [2J\n둘째 줄\n\n\nLast line');
  assert.equal(words.source, 'Source: LyricFind');
  toExtension({ type: 'lyrics', videoId: 'song_words1', requestId: 32 });
  await waitFor(() => webviewPosts.find((m) => m.type === 'lyrics' && m.requestId === 32), 'lyrics again');
  assert.equal(bridge.messages.filter((m) => m.name === 'getLyrics').length, 1, 'the same song must not be asked for twice');
  toExtension({ type: 'copyLyrics', videoId: 'song_words1' });
  await waitFor(() => clipboard.startsWith('First line'), 'lyrics on the clipboard');
  assert.equal(clipboard, words.lyrics);
  toExtension({ type: 'copyLyrics', videoId: 'never_seen' });
  toExtension({ type: 'lyrics', videoId: 'no_words', requestId: 33 });
  const silent = await waitFor(() => webviewPosts.find((m) => m.type === 'lyrics' && m.requestId === 33), 'a song without lyrics');
  assert.equal(silent.lyrics, null);
  assert.equal(silent.source, '');
  toExtension({ type: 'lyrics', videoId: 'bad id&x=1', requestId: 34 });
  const refused = await waitFor(() => webviewPosts.find((m) => m.type === 'lyrics' && m.requestId === 34), 'a malformed song id');
  assert.ok(refused.error);
  assert.equal(bridge.messages.filter((m) => m.name === 'getLyrics').length, 2, 'a malformed song id must not be passed on');
  assert.equal(clipboard, words.lyrics, 'copying a song that was never fetched changes nothing');

  // Open/closed and the height are remembered; nonsense is replaced by sensible values.
  toExtension({ type: 'lyricsPrefs', open: true, height: 364.4 });
  await waitFor(() => globalState.get('bside.lyrics')?.open === true, 'lyrics preferences saved');
  assert.deepEqual(globalState.get('bside.lyrics'), { open: true, height: 364 });
  toExtension({ type: 'ready' });
  const config = await waitFor(() => webviewPosts.filter((m) => m.type === 'config').at(-1)?.config.lyrics?.open && webviewPosts.filter((m) => m.type === 'config').at(-1), 'config with lyrics');
  assert.deepEqual(config.config.lyrics, { open: true, height: 364 });
  toExtension({ type: 'lyricsPrefs', open: 'yes', height: 1e9 });
  await waitFor(() => globalState.get('bside.lyrics')?.open === false, 'odd preferences cleaned');
  assert.deepEqual(globalState.get('bside.lyrics'), { open: false, height: 2000 });
  toExtension({ type: 'lyricsPrefs', open: false, height: 'tall' });
  await waitFor(() => globalState.get('bside.lyrics')?.height === 210, 'a height that is not a number');

  toExtension({ type: 'search', query: 'lofi', params: 'EgWKAQII', requestId: 21 });
  const found = await waitFor(() => webviewPosts.find((m) => m.type === 'searchResults' && m.requestId === 21), 'filtered search');
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'find').at(-1).args, { query: 'lofi', params: 'EgWKAQII' });
  assert.deepEqual(found.items.map((i) => [i.videoId, i.playlistId, i.browsable, i.title, i.thumbnail]), [
    ['song_1', null, false, 'A song [2J', null],
    [null, 'PLfound', true, 'A playlist', null],
  ]);
  assert.deepEqual(found.filters, [{ label: 'Songs', params: 'EgWKAQII', selected: false }]);

  toExtension({ type: 'search', query: 'lofi', params: 'x&continuation=evil', requestId: 22 });
  await waitFor(() => webviewPosts.find((m) => m.type === 'searchResults' && m.requestId === 22), 'search with a malformed filter');
  assert.equal(bridge.messages.filter((m) => m.name === 'find').at(-1).args.params, null, 'a malformed filter value must not be passed on');

  toExtension({ type: 'playlistTracks', playlistId: 'PLfound', requestId: 23 });
  const songs = await waitFor(() => webviewPosts.find((m) => m.type === 'playlistTracks' && m.requestId === 23), 'playlist songs');
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'getPlaylistTracks').at(-1).args, { playlistId: 'PLfound' });
  assert.equal(songs.playlistId, 'PLfound');
  assert.deepEqual(songs.tracks, [{ videoId: 'trk_1', title: 'First', artist: 'Band', duration: '3:01', thumbnail: null }]);
  assert.equal(songs.hasMore, true);

  // Playing a song inside a playlist from the right-click menu keeps the playlist.
  registered.get('bside.ctx.play')({ webviewSection: 'playlistTrack', videoId: 'trk_1', playlistId: 'PLfound' });
  await waitFor(() => bridge.messages.find((m) => m.name === 'playVideo' && m.args.videoId === 'trk_1'), 'play in playlist');
  assert.deepEqual(bridge.messages.filter((m) => m.name === 'playVideo').at(-1).args, { videoId: 'trk_1', playlistId: 'PLfound' });
  await registered.get('bside.ctx.copyLink')({ webviewSection: 'playlistTrack', videoId: 'trk_1', playlistId: 'PLfound' });
  assert.equal(clipboard, 'https://music.youtube.com/watch?v=trk_1&list=PLfound');
  await registered.get('bside.ctx.copyLink')({ webviewSection: 'queueItem', videoId: 'abc123', index: 0 });
  assert.equal(clipboard, 'https://music.youtube.com/watch?v=abc123');

  // A Chrome extension from before 0.4 does not know `find`: the old search is used.
  bridge.ws.removeAllListeners('message');
  bridge.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    bridge.messages.push(message);
    if (message.type !== 'cmd') return;
    if (message.name === 'find') bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: false, error: 'unknown_command' }));
    else bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data: message.name === 'search' ? [{ videoId: 'old_1', title: 'Old', subtitle: '' }] : null }));
  });
  toExtension({ type: 'search', query: 'lofi', params: null, requestId: 24 });
  const old = await waitFor(() => webviewPosts.find((m) => m.type === 'searchResults' && m.requestId === 24), 'old-style search');
  assert.deepEqual(old.items.map((i) => i.videoId), ['old_1']);
  assert.deepEqual(old.filters, []);

  bridge.ws.removeAllListeners('message');
  bridge.ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    bridge.messages.push(message);
    if (message.type === 'cmd') bridge.ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data: null }));
  });
});

await step('when another B-Side front end installs an update, the window offers to reload', async () => {
  const { WebSocket: Socket } = require('ws');
  const controller = new Socket(`ws://127.0.0.1:${port}`);
  await new Promise((resolve) => controller.on('open', resolve));
  controller.send(JSON.stringify({ type: 'hello', role: 'controller', token: savedToken() }));
  await new Promise((resolve) => controller.once('message', resolve));

  const before = infoMessages.length;
  answerPairing = 'Reload window'; // what the person clicks on the notification
  controller.send(JSON.stringify({ type: 'announce', version: '9.9.9' }));
  const offer = await waitFor(() => infoMessages.slice(before).find((m) => m.message && m.message.includes('9.9.9')), 'reload offer');
  assert.deepEqual(offer.buttons, ['Reload window']);
  await waitFor(() => executed.find((call) => call[0] === 'workbench.action.reloadWindow'), 'window reload');

  // The same announcement again, or one for the version already running, does not ask twice.
  const count = infoMessages.length;
  controller.send(JSON.stringify({ type: 'announce', version: '9.9.9' }));
  controller.send(JSON.stringify({ type: 'announce', version: manifest.version }));
  controller.send(JSON.stringify({ type: 'announce', version: '1.0.0; rm -rf ~' }));
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(infoMessages.length, count);
  controller.close();
  answerPairing = 'Allow';
});

await step('search results come back to the sidebar', async () => {
  toExtension({ type: 'search', query: 'hello', requestId: 7 });
  const reply = await waitFor(() => webviewPosts.find((m) => m.type === 'searchResults' && m.requestId === 7), 'search reply');
  assert.equal(reply.requestId, 7);
  assert.deepEqual(reply.items, []);
});

await step('resetting the connection forces a new approval', async () => {
  const oldToken = savedToken();
  answerWarning = undefined; // closing the confirmation changes nothing
  await registered.get('bside.resetPairing')();
  assert.equal(savedToken(), oldToken);
  answerWarning = 'Reset';
  await registered.get('bside.resetPairing')();
  assert.deepEqual(warnings.at(-1).buttons, ['Reset']);
  await waitFor(() => bridge.closed !== null, 'old connection dropped');
  answerPairing = 'Deny';
  const again = await (async () => {
    // The port is briefly busy while the old listener shuts down.
    for (let i = 0; i < 40; i++) {
      const candidate = fakeBridge(oldToken);
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (candidate.find('pair') || candidate.find('welcome')) return candidate;
      candidate.ws.terminate();
    }
    throw new Error('could not reconnect');
  })();
  assert.equal(again.find('welcome'), undefined, 'old token must not be accepted');
  await waitFor(() => again.find('denied'), 'denied');
  assert.notEqual(savedToken(), oldToken);
  assert.match(savedToken(), /^[0-9a-f]{64}$/);
});

for (const item of context.subscriptions) item.dispose();
console.log(results.join('\n'));
setTimeout(() => process.exit(process.exitCode ?? 0), 100);

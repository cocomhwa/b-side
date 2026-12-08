// End-to-end tests: the real `bside` program against a stand-in for the Chrome
// extension, including the full-screen player inside a real pseudo-terminal.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const program = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'bside.js');

const TOKEN = '12'.repeat(32);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** A private config folder with a saved token, as after a first approval. */
function configFolder(port, extra = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'bside-cli-')), 'b-side');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'token'), TOKEN + '\n', { mode: 0o600 });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port, ...extra }), { mode: 0o600 });
  return dir;
}

function song(videoId, title, artist) {
  return { videoId, title, artist, album: 'Night Shift', thumbnail: null, durationSec: 221, likeStatus: 'INDIFFERENT' };
}

function makeState(overrides = {}) {
  return {
    track: song('vid1', 'Midnight Commit', 'The Blue Cats'),
    playing: true,
    buffering: false,
    adPlaying: false,
    positionSec: 84,
    volume: 65,
    muted: false,
    repeat: 'NONE',
    queue: [
      { index: 0, videoId: 'vid1', title: 'Midnight Commit', artist: 'The Blue Cats', duration: '3:41', selected: true, automix: false },
      { index: 1, videoId: 'vid2', title: 'Semicolon Nights', artist: 'Loop & Break', duration: '4:02', selected: false, automix: false },
      { index: 2, videoId: 'vid3', title: '디버그 왈츠', artist: '스택 트레이스', duration: '3:15', selected: false, automix: true },
    ],
    playlistId: 'PL1',
    source: { hook: true, store: true },
    ...overrides,
  };
}

/**
 * Plays the Chrome extension: keeps trying to connect to the port (as the real
 * one does), presents a token, sends the player state, and answers commands.
 */
function fakeChrome(port, { token = TOKEN, state = makeState(), onCommand } = {}) {
  const chrome = { commands: [], messages: [], state, stopped: false, socket: null };
  const connect = () => {
    if (chrome.stopped) return;
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://abcdefghijklmnop' });
    chrome.socket = ws;
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'bridge', token, version: 'test' })));
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      chrome.messages.push(message);
      if (message.type === 'welcome') ws.send(JSON.stringify({ type: 'state', state: chrome.state }));
      if (message.type === 'cmd') {
        chrome.commands.push({ name: message.name, args: message.args });
        const result = onCommand ? onCommand(message, chrome) : undefined;
        ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data: null, ...result }));
        ws.send(JSON.stringify({ type: 'state', state: chrome.state }));
      }
    });
    ws.on('error', () => undefined);
    ws.on('close', () => setTimeout(connect, 60));
  };
  connect();
  chrome.stop = () => {
    chrome.stopped = true;
    chrome.socket?.terminate();
  };
  return chrome;
}

function bside(args, { dir, env = {}, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [program, ...args], {
      env: { ...process.env, BSIDE_CONFIG_DIR: dir, BSIDE_WAIT_MS: '3000', LANG: 'en_US.UTF-8', LC_ALL: '', BSIDE_LANG: '', NO_COLOR: '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    if (input !== undefined) child.stdin.write(input);
    child.stdin.end();
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(`ok    ${name}`);
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${error.message}`);
    process.exitCode = 1;
  }
  // Printed as it happens, so that a hang shows which step it is in.
  console.log(results.at(-1));
}

// ------------------------------------------------------------- commands

const port = await freePort();
const dir = configFolder(port);
const controls = (message, chrome) => {
  const s = chrome.state;
  if (message.name === 'next') chrome.state = { ...s, track: song('vid2', 'Semicolon Nights', 'Loop & Break'), positionSec: 0 };
  if (message.name === 'playPause') chrome.state = { ...s, playing: !s.playing };
  if (message.name === 'pause') chrome.state = { ...s, playing: false };
  if (message.name === 'setVolume') chrome.state = { ...s, volume: message.args.volume };
  if (message.name === 'seek') chrome.state = { ...s, positionSec: message.args.positionSec };
  if (message.name === 'playVideo') chrome.state = { ...s, track: song(message.args.videoId || 'fromlist', 'Found Song', 'Some Singer') };
  if (message.name === 'search') {
    return { data: [{ videoId: 'srch_1', title: 'Found Song', subtitle: 'Song • Some Singer • 3:10' }, { videoId: 'bad id!', title: 'Dropped', subtitle: '' }, { videoId: 'srch_2', title: '찾은 노래', subtitle: '노래 • 가수' }] };
  }
  if (message.name === 'getPlaylists') return { data: [{ id: 'PLabc', title: 'Lo-fi for Coding', subtitle: '42 songs' }] };
  if (message.name === 'queueRemove') return { ok: false, error: 'invalid_queue_index' };
  return undefined;
};
let chrome = fakeChrome(port, { onCommand: controls });

await step('help and version work without any connection', async () => {
  const help = await bside(['help'], { dir });
  assert.equal(help.code, 0);
  assert.match(help.stdout, /bside search <words>/);
  const korean = await bside(['help', '--lang', 'ko'], { dir });
  assert.match(korean.stdout, /터미널에서 YouTube Music을 조작합니다/);
  const version = await bside(['--version'], { dir });
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

await step('bad input is refused with exit code 2 and no connection attempt', async () => {
  for (const args of [['nonsense'], ['--frobnicate'], ['status', '--port', '80'], ['status', '--lang', 'xx']]) {
    const run = await bside(args, { dir });
    assert.equal(run.code, 2, args.join(' '));
    assert.equal(run.stdout, '');
  }
});

await step('status shows the song; --json and --format reshape it', async () => {
  const plain = await bside(['status'], { dir });
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /^▶ Midnight Commit — The Blue Cats\s+1:24 \/ 3:41\s+volume 65\n$/);
  const json = JSON.parse((await bside(['status', '--json'], { dir })).stdout);
  assert.equal(json.track.title, 'Midnight Commit');
  assert.equal(json.queueLength, 3);
  assert.equal(json.queue, undefined);
  const custom = await bside(['status', '--format', '{icon} {title} / {artist} [{position}/{duration}] {unknown}'], { dir });
  assert.equal(custom.stdout, '▶ Midnight Commit / The Blue Cats [1:24/3:41] {unknown}\n');
  const korean = await bside(['status'], { dir, env: { LANG: 'ko_KR.UTF-8' } });
  assert.match(korean.stdout, /볼륨 65/);
});

await step('next, pause, volume and seek reach the player and report the new state', async () => {
  const next = await bside(['next'], { dir });
  assert.match(next.stdout, /Semicolon Nights — Loop & Break/);
  const pause = await bside(['pause'], { dir });
  assert.match(pause.stdout, /^‖ Semicolon Nights/);
  const volume = await bside(['volume', '+5'], { dir });
  assert.equal(volume.stdout.trim(), '70');
  assert.deepEqual(chrome.commands.at(-1), { name: 'setVolume', args: { volume: 70 } });
  await bside(['volume', '400'], { dir });
  assert.deepEqual(chrome.commands.at(-1).args, { volume: 100 }, 'the volume must be capped');
  await bside(['seek', '1:30'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'seek', args: { positionSec: 90 } });
  await bside(['seek', '-10'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'seek', args: { positionSec: 80 } });
  const bad = await bside(['seek', 'soon'], { dir });
  assert.equal(bad.code, 2);
  assert.equal((await bside(['volume', 'loud'], { dir })).code, 2);
});

await step('queue lists what comes next and jump plays from it', async () => {
  const queue = await bside(['queue'], { dir });
  const lines = queue.stdout.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^1\s+Semicolon Nights\s+Loop & Break\s+4:02$/);
  assert.match(lines[1], /^2\s+디버그 왈츠/);
  await bside(['jump', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playQueueIndex', args: { index: 2 } });
  const outside = await bside(['jump', '9'], { dir });
  assert.equal(outside.code, 2);
  assert.match(outside.stderr, /1 to 2/);
});

await step('search remembers its list, and play/add use it; malformed ids never reach the player', async () => {
  const search = await bside(['search', 'found', 'song'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'search', args: { query: 'found song' } });
  const lines = search.stdout.trim().split('\n');
  assert.match(lines[0], /^1\s+Found Song\s+Song • Some Singer • 3:10$/);
  assert.match(lines[1], /^2\s+찾은 노래/);
  assert.ok(!search.stdout.includes('Dropped'));
  await bside(['play', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { videoId: 'srch_2' } });
  const added = await bside(['add', '1'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'queueAdd', args: { videoId: 'srch_1', where: 'next' } });
  assert.match(added.stdout, /Playing next: Found Song/);

  // Someone edits the cache by hand: the entry is ignored, not sent.
  const cache = join(dir, 'cache.json');
  const edited = JSON.parse(readFileSync(cache, 'utf8'));
  edited.search = [{ videoId: 'x"; rm -rf ~', title: '\u001b[2Jevil', subtitle: '' }];
  writeFileSync(cache, JSON.stringify(edited));
  const before = chrome.commands.length;
  const refused = await bside(['play', '1'], { dir });
  assert.equal(refused.code, 2);
  assert.equal(chrome.commands.length, before);
});

await step('playlists are listed and can be played by number', async () => {
  const list = await bside(['playlists'], { dir });
  assert.match(list.stdout, /^1\s+Liked Music\n2\s+Lo-fi for Coding\s+42 songs\n$/);
  await bside(['playlist', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { playlistId: 'PLabc' } });
});

await step('a hostile song title cannot send escape sequences to the terminal', async () => {
  chrome.state = makeState({ track: song('vid9', '\u001b]0;owned\u0007\u001b[2J\u001b[31mRed', 'A\u009b31mB\r\nC') });
  chrome.socket.send(JSON.stringify({ type: 'state', state: chrome.state }));
  await sleep(100);
  for (const args of [['status'], ['status', '--format', '{title} {artist}'], ['status', '--json']]) {
    const run = await bside(args, { dir });
    assert.equal(run.code, 0);
    assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(run.stdout), `${args.join(' ')}: a control character was printed`);
    assert.ok(run.stdout.includes('Red'));
  }
  chrome.state = makeState();
});

await step('errors from the player are sentences, in the chosen language', async () => {
  chrome.stop();
  chrome = fakeChrome(port, { onCommand: () => ({ ok: false, error: 'player_not_ready' }) });
  const english = await bside(['next'], { dir });
  assert.equal(english.code, 1);
  assert.equal(english.stderr.trim(), 'The player is not ready yet.');
  const korean = await bside(['next', '--lang', 'ko'], { dir });
  assert.equal(korean.stderr.trim(), '플레이어가 아직 준비되지 않았습니다.');
  const odd = fakeChromeAnswer('<b>raw text from somewhere</b>');
  chrome.stop();
  chrome = odd;
  const generic = await bside(['next'], { dir });
  assert.equal(generic.stderr.trim(), 'The command failed.');
  chrome.stop();
});
function fakeChromeAnswer(error) {
  return fakeChrome(port, { onCommand: () => ({ ok: false, error }) });
}

await step('with nothing to connect to, it says so and exits 1', async () => {
  const run = await bside(['status'], { dir, env: { BSIDE_WAIT_MS: '700' } });
  assert.equal(run.code, 1);
  assert.match(run.stderr, /Could not reach YouTube Music/);
  assert.equal(run.stdout, '');
});

await step('a Chrome extension that was never approved gets nothing without a person saying yes', async () => {
  const stranger = fakeChrome(port, { token: 'ff'.repeat(32) });
  const run = await bside(['next'], { dir, input: 'y\n' }); // not a terminal: typing "y" into a pipe must not approve
  assert.equal(run.code, 2);
  assert.match(run.stderr, /has to be approved first/);
  assert.equal(stranger.messages.find((m) => m.type === 'welcome' || m.type === 'paired'), undefined);
  assert.equal(stranger.commands.length, 0);
  assert.equal(readFileSync(join(dir, 'token'), 'utf8').trim(), TOKEN, 'the token must not change');
  stranger.stop();
});

await step('the language choice is saved and used', async () => {
  const fresh = configFolder(port);
  assert.match((await bside(['lang'], { dir: fresh })).stdout, /auto \(the terminal's language: English\)/);
  assert.equal((await bside(['lang', 'ko'], { dir: fresh })).stdout.trim(), '언어: 한국어');
  assert.equal(JSON.parse(readFileSync(join(fresh, 'config.json'), 'utf8')).port, port, 'other settings must survive');
  assert.match((await bside(['help'], { dir: fresh })).stdout, /명령/);
  assert.match((await bside(['help', '--lang', 'en'], { dir: fresh })).stdout, /Commands/);
  assert.equal((await bside(['lang', 'fr'], { dir: fresh })).code, 2);
});

await step('bside serve keeps the connection open, and commands then answer through it', async () => {
  chrome = fakeChrome(port, { onCommand: controls });
  const server = spawn(process.execPath, [program, 'serve'], { env: { ...process.env, BSIDE_CONFIG_DIR: dir, LANG: 'en_US.UTF-8', LC_ALL: '', BSIDE_LANG: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', (chunk) => (log += chunk));
  for (let i = 0; i < 100 && !log.includes('Midnight Commit'); i++) await sleep(50);
  assert.match(log, /B-Side is running on port \d+/);
  assert.match(log, /▶ Midnight Commit — The Blue Cats/);

  const started = Date.now();
  const status = await bside(['status'], { dir });
  assert.match(status.stdout, /Midnight Commit/);
  assert.ok(Date.now() - started < 1500, 'a command through a running server should be quick');
  await bside(['next'], { dir });
  for (let i = 0; i < 40 && !log.includes('Semicolon Nights'); i++) await sleep(50);
  assert.match(log, /Semicolon Nights/, 'the server did not report the new song');
  server.kill('SIGTERM');
  await new Promise((resolve) => server.on('close', resolve));
  chrome.stop();
});

// -------------------------------------------------- the full-screen player

/**
 * Runs `bside` with no arguments inside a pseudo-terminal. Python's `pty`
 * module opens it, which behaves the same on macOS and Linux. Each entry of
 * `keys` is [condition, text, patience]: once the condition holds for what has
 * been drawn so far (or the patience, 15 s by default, runs out), the text is typed.
 */
const PTY = `
import os, pty, sys
status = pty.spawn(sys.argv[1:])
sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else status >> 8)
`;

function inTerminal(keys, { dir, env = {} }) {
  return new Promise((resolve, reject) => {
    const quote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;
    const command = `stty rows 30 cols 90; exec ${quote(process.execPath)} ${quote(program)}`;
    const child = spawn('python3', ['-c', PTY, 'sh', '-c', command], {
      env: { ...process.env, BSIDE_CONFIG_DIR: dir, LANG: 'en_US.UTF-8', LC_ALL: '', BSIDE_LANG: '', TERM: 'xterm-256color', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true, // its own process group, so everything in it can be stopped together
    });
    let output = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
      resolve(result);
    };
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stdin.on('error', () => undefined);
    child.on('error', (error) => {
      settled = true;
      clearTimeout(limit);
      reject(error);
    });
    child.on('close', (code) => finish({ code, output, timedOut: false }));
    // Never wait forever: report what was drawn so far.
    const limit = setTimeout(() => finish({ code: null, output, timedOut: true }), 60000);
    (async () => {
      for (const [waitFor, key, patienceMs = 15000] of keys) {
        const deadline = Date.now() + patienceMs;
        while (!waitFor(output) && !settled && Date.now() < deadline) await sleep(50);
        if (settled) return;
        child.stdin.write(key);
      }
    })();
  });
}

const visible = (output) => output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

await step('the full-screen player runs in a real terminal: draws, takes keys, and restores the screen', async () => {
  chrome = fakeChrome(port, { onCommand: controls });
  let run;
  try {
    run = await inTerminal(
      [
        [(out) => visible(out).includes('Midnight Commit'), 'n'],
        [(out) => visible(out).includes('▶ Semicolon Nights'), '/'],
        [(out) => visible(out).includes('Search:'), 'found\r'],
        [(out) => visible(out).includes('Found Song'), '\r'],
        [() => chrome.commands.some((c) => c.name === 'playVideo'), '\x1b'],
        // Wait until the lists are back: Esc and q typed together would read as Alt+q.
        [(out) => visible(out).lastIndexOf('Up next') > visible(out).lastIndexOf('Search results'), 'q'],
      ],
      { dir },
    );
  } catch (error) {
    chrome.stop();
    if (error.code === 'ENOENT') return; // no python3 on this system
    throw error;
  }
  chrome.stop();
  assert.equal(run.timedOut, false, `the player did not exit; last screen:\n${visible(run.output).slice(-600)}`);
  const text = visible(run.output);
  assert.ok(run.output.includes('\x1b[?1049h'), 'did not switch to the alternate screen');
  assert.ok(run.output.includes('\x1b[?1049l') && run.output.includes('\x1b[?25h'), 'did not restore the screen and cursor on exit');
  for (const expected of ['B-Side', 'Connected', 'Midnight Commit', 'Up next', 'Playlists', 'Lo-fi for Coding', 'Search results', 'Found Song']) {
    assert.ok(text.includes(expected), `never showed: ${expected}`);
  }
  assert.deepEqual(chrome.commands.find((c) => c.name === 'next'), { name: 'next', args: null });
  assert.deepEqual(chrome.commands.find((c) => c.name === 'search'), { name: 'search', args: { query: 'found' } });
  assert.deepEqual(chrome.commands.find((c) => c.name === 'playVideo'), { name: 'playVideo', args: { videoId: 'srch_1' } });
});

await step('in the full-screen player, approval needs an explicit y; other keys do not approve', async () => {
  const stranger = fakeChrome(port, { token: 'ee'.repeat(32) });
  const approved = () => stranger.messages.some((m) => m.type === 'paired');
  let run;
  try {
    run = await inTerminal(
      [
        [(out) => visible(out).includes('y allow'), ' \rjx'], // space, enter and other keys: nothing happens
        [() => false, 'n', 3000], // waits three seconds, during which nothing may be approved
        [() => stranger.messages.some((m) => m.type === 'denied'), 'q'],
      ],
      { dir },
    );
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  assert.ok(visible(run.output).includes('Waiting for approval'));
  assert.equal(approved(), false, 'the Chrome extension was approved without a y');
  assert.ok(stranger.messages.some((m) => m.type === 'denied'), 'n did not deny');
  stranger.stop();

  const welcome = fakeChrome(port, { token: 'dd'.repeat(32) });
  const second = await inTerminal(
    [
      [(out) => visible(out).includes('y allow'), 'y'],
      [(out) => visible(out).includes('Midnight Commit'), 'q'],
    ],
    { dir },
  );
  assert.equal(welcome.messages.find((m) => m.type === 'paired')?.token, TOKEN, 'y did not approve');
  assert.ok(visible(second.output).includes('Midnight Commit'));
  welcome.stop();
});

setTimeout(() => process.exit(process.exitCode ?? 0), 100);

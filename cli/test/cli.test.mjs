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
    autoplay: true,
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
  if (message.name === 'find') {
    const songs = [
      { videoId: 'srch_1', title: 'Found Song', subtitle: 'Song • Some Singer • 3:10' },
      { videoId: 'bad id!', title: 'Dropped', subtitle: '' },
      { videoId: 'srch_2', title: '찾은 노래', subtitle: '노래 • 가수' },
    ];
    const lists = [
      { videoId: null, playlistId: 'PLfound', browsable: true, title: 'Found Playlist', subtitle: 'Playlist • Someone' },
      { videoId: null, playlistId: 'OLAK5album', browsable: false, title: 'Found Album', subtitle: 'Album • Some Band' },
    ];
    const filters = [
      { label: 'Songs', params: 'filt_songs', selected: false },
      { label: 'Albums', params: 'filt_albums', selected: false },
      { label: 'Community playlists', params: 'filt_lists', selected: false },
      { label: 'Broken', params: 'has spaces & more', selected: false },
    ];
    const items = message.args.params === 'filt_songs' ? songs : message.args.params ? lists : [...songs, ...lists];
    return { data: { items, filters } };
  }
  if (message.name === 'getPlaylistTracks') {
    return {
      data: {
        hasMore: true,
        tracks: [
          { videoId: 'trk_1', title: 'First Track', artist: 'Band One', duration: '3:01' },
          { videoId: 'no good', title: 'Dropped track', artist: '', duration: '' },
          { videoId: 'trk_2', title: '두 번째 곡', artist: '밴드 둘', duration: '4:10' },
        ],
      },
    };
  }
  if (message.name === 'queueClear') {
    const selected = s.queue.findIndex((item) => item.selected);
    chrome.state = { ...s, queue: s.queue.filter((item, index) => index <= selected || item.automix) };
  }
  if (message.name === 'setAutoplay') {
    const on = message.args.enabled === true;
    // As the real page script: with autoplay off, what it would have suggested is not listed.
    chrome.state = { ...s, autoplay: on, queue: on ? makeState().queue.filter((item) => item.automix || s.queue.some((kept) => kept.videoId === item.videoId)) : s.queue.filter((item) => !item.automix) };
  }
  if (message.name === 'getAddTargets') {
    return { data: [{ id: 'PLmine-1', title: 'Lo-fi for Coding', subtitle: '42 songs' }, { id: 'no good', title: 'Dropped' }, { id: 'PLmine-2', title: '집중 모드', subtitle: '18 songs' }] };
  }
  if (message.name === 'addToPlaylist') {
    if (message.args.videoId === 'oddanswer1') return { data: { added: false, duplicate: false, keys: ['status', 'actions', 'not a name!'] } };
    return { data: message.args.playlistId === 'PLmine-2' ? { added: false, duplicate: true } : { added: true, duplicate: false } };
  }
  if (message.name === 'getSongLinks') return { data: { albumId: 'MPREb_night12345', artistId: 'UCabcdefghijklmnopqrstuv' } };
  if (message.name === 'getPage') {
    if (message.args.pageId === 'MPREb_night12345') {
      return { data: { title: 'Night Shift', subtitle: 'The Blue Cats • Album • 2025', playlistId: 'OLAK5uy_night', shelves: [
        { title: '', items: [{ kind: 'song', videoId: 'trk_000001', title: 'Midnight Commit', subtitle: 'The Blue Cats', trailing: '3:41', inList: true, number: 1 }, { kind: 'song', videoId: 'trk_000002', title: 'Second Shift', subtitle: 'The Blue Cats', trailing: '4:10', inList: true, number: 2 }] },
      ] } };
    }
    return { data: { title: '', shelves: [
      { title: 'Quick picks', items: [{ kind: 'song', videoId: 'quick_00001', title: 'Type Error\u001b[2J', subtitle: 'Song • The Compilers' }, { kind: 'song', videoId: 'no good', title: 'Dropped pick' }] },
      { title: 'Albums for you', items: [{ kind: 'album', pageId: 'MPREb_night12345', playlistId: 'OLAK5uy_night', title: 'Night Shift', subtitle: 'Album • The Blue Cats' }, { kind: 'artist', pageId: 'UCabcdefghijklmnopqrstuv', title: 'Segfault', subtitle: 'Artist' }] },
    ] } };
  }
  if (message.name === 'getLyrics') {
    if (message.args.videoId === 'nowords1') return { data: { videoId: 'nowords1', lyrics: null, source: '' } };
    // Forty verses' worth of lines, with an escape sequence tucked into one of them.
    const lines = ['First line of the song', 'Second\u001b[2J line', '', ...Array.from({ length: 40 }, (_, index) => `Line number ${index + 3}`), '마지막 줄'];
    return { data: { videoId: message.args.videoId, lyrics: lines.join('\r\n'), source: 'Source: LyricFind\u0007' } };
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

await step('search finds songs, playlists and albums; play and add use the remembered list', async () => {
  const search = await bside(['search', 'found', 'song'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'find', args: { query: 'found song', params: null } });
  const lines = search.stdout.trim().split('\n');
  assert.match(lines[0], /^1\s+Found Song\s+Song • Some Singer • 3:10$/);
  assert.match(lines[1], /^2\s+찾은 노래/);
  assert.match(lines[2], /^3\s+Found Playlist\s+Playlist • Someone$/);
  assert.match(lines[3], /^4\s+Found Album/);
  assert.ok(!search.stdout.includes('Dropped'));
  assert.match(search.stdout, /Narrow it down with --filter and one of: Songs, Albums, Community playlists\n/, 'the real filters should be offered; the malformed one dropped');

  await bside(['play', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { videoId: 'srch_2' } });
  await bside(['play', '4'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { playlistId: 'OLAK5album' } }, 'an album plays as a list');
  const added = await bside(['add', '1'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'queueAdd', args: { videoId: 'srch_1', where: 'next' } });
  assert.match(added.stdout, /Playing next: Found Song/);
  const before = chrome.commands.length;
  const notASong = await bside(['add', '3'], { dir });
  assert.equal(notASong.code, 2);
  assert.match(notASong.stderr, /Only a song can be added/);
  assert.equal(chrome.commands.length, before);

  // Someone edits the cache by hand: the entry is ignored, not sent.
  const cache = join(dir, 'cache.json');
  const edited = JSON.parse(readFileSync(cache, 'utf8'));
  edited.search = [{ videoId: 'x"; rm -rf ~', playlistId: '../../etc', title: '\u001b[2Jevil', subtitle: '' }];
  writeFileSync(cache, JSON.stringify(edited));
  const refused = await bside(['play', '1'], { dir });
  assert.equal(refused.code, 2);
  assert.equal(chrome.commands.length, before);
});

await step("search --filter uses YouTube Music's own filter, matched by name", async () => {
  const songs = await bside(['search', '--filter', 'songs', 'found'], { dir });
  assert.deepEqual(chrome.commands.slice(-2), [
    { name: 'find', args: { query: 'found', params: null } },
    { name: 'find', args: { query: 'found', params: 'filt_songs' } },
  ]);
  assert.equal(songs.stdout.trim().split('\n').filter((line) => /^\d/.test(line)).length, 2);
  assert.ok(!songs.stdout.includes('Found Playlist'));
  const partial = await bside(['search', 'found', '--filter=community'], { dir });
  assert.equal(chrome.commands.at(-1).args.params, 'filt_lists');
  assert.match(partial.stdout, /^1\s+Found Playlist/);
  const json = JSON.parse((await bside(['search', 'found', '--json'], { dir })).stdout);
  assert.deepEqual(json.filters, ['Songs', 'Albums', 'Community playlists']);
  assert.deepEqual(json.results.map((r) => r.videoId || r.playlistId), ['srch_1', 'srch_2', 'PLfound', 'OLAK5album']);

  const before = chrome.commands.length;
  const unknown = await bside(['search', '--filter', 'podcasts', 'found'], { dir });
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /There is no filter "podcasts"\. YouTube Music offers: Songs, Albums, Community playlists/);
  assert.equal(chrome.commands.length, before + 1, 'only the unfiltered search may have run');
  const broken = await bside(['search', '--filter', 'broken', 'found'], { dir });
  assert.equal(broken.code, 2, 'a filter whose value is malformed must not be usable');
});

await step('playlists are listed; a playlist shows its songs, plays whole, or plays one song inside it', async () => {
  const list = await bside(['playlists'], { dir });
  assert.match(list.stdout, /^1\s+Liked Music\n2\s+Lo-fi for Coding\s+42 songs\n$/);

  const songs = await bside(['playlist', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'getPlaylistTracks', args: { playlistId: 'PLabc' } }, 'listing must not start playback');
  const lines = songs.stdout.trim().split('\n');
  assert.equal(lines[0], 'Lo-fi for Coding');
  assert.match(lines[1], /^1\s+First Track\s+Band One\s+3:01$/);
  assert.match(lines[2], /^2\s+두 번째 곡\s+밴드 둘\s+4:10$/);
  assert.ok(!songs.stdout.includes('Dropped track'));
  assert.match(songs.stdout, /Only the first 2 songs are shown/);
  assert.match(songs.stdout, /bside playlist 2 play/);

  await bside(['playlist', '2', 'play'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { playlistId: 'PLabc' } });
  await bside(['playlist', '2', '2'], { dir });
  assert.deepEqual(chrome.commands.at(-1), { name: 'playVideo', args: { videoId: 'trk_2', playlistId: 'PLabc' } }, 'a song is played inside its playlist');
  assert.equal((await bside(['playlist', '2', '9'], { dir })).code, 2);
  assert.equal((await bside(['playlist', '2', 'shuffle'], { dir })).code, 2);
  assert.equal((await bside(['playlist', '7'], { dir })).code, 2);
  const json = JSON.parse((await bside(['playlist', '2', '--json'], { dir })).stdout);
  assert.deepEqual(json.tracks.map((t) => t.videoId), ['trk_1', 'trk_2']);
});

await step('lyrics prints the words of the song that is playing, cleaned, with their source', async () => {
  const run = await bside(['lyrics'], { dir });
  assert.equal(run.code, 0, run.stderr);
  assert.deepEqual(chrome.commands.at(-1), { name: 'getLyrics', args: { videoId: chrome.state.track.videoId } });
  const lines = run.stdout.split('\n');
  assert.match(lines[0], / — /, 'the first line names the song');
  assert.deepEqual(lines.slice(1, 5), ['', 'First line of the song', 'Second [2J line', '']);
  assert.ok(run.stdout.includes('Line number 42\n마지막 줄\n\nSource: LyricFind'));
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(run.stdout), 'a control character was printed');

  const json = JSON.parse((await bside(['lyrics', '--json'], { dir })).stdout);
  assert.equal(json.videoId, chrome.state.track.videoId);
  assert.equal(json.lyrics.split('\n').length, 44);
  assert.equal(json.source, 'Source: LyricFind');

  chrome.state = makeState({ track: song('nowords1', 'Instrumental', 'Nobody') });
  const none = await bside(['lyrics'], { dir });
  assert.equal(none.code, 0);
  assert.equal(none.stdout, 'No lyrics for this song.\n');
  assert.equal(JSON.parse((await bside(['lyrics', '--json'], { dir })).stdout).lyrics, null);

  chrome.state = makeState({ track: null, queue: [] });
  const idle = await bside(['lyrics'], { dir });
  assert.equal(idle.code, 1);
  assert.match(idle.stderr, /Nothing is playing/);
  chrome.state = makeState();
});

await step('save lists the playlists the playing song can go into and adds it to one; clear and autoplay work on the queue', async () => {
  const list = await bside(['save'], { dir });
  assert.equal(list.code, 0, list.stderr);
  assert.deepEqual(chrome.commands.at(-1), { name: 'getAddTargets', args: { videoId: chrome.state.track.videoId } });
  assert.match(list.stdout, /^1\s+Lo-fi for Coding\s+42 songs\n2\s+집중 모드\s+18 songs\n/);
  assert.ok(!list.stdout.includes('Dropped'));
  assert.match(list.stdout, /bside save <number>/);
  assert.ok(!chrome.commands.some((c) => c.name === 'addToPlaylist'), 'listing must not add anything');

  const added = await bside(['save', '1'], { dir });
  assert.equal(added.code, 0, added.stderr);
  assert.deepEqual(chrome.commands.at(-1), { name: 'addToPlaylist', args: { videoId: chrome.state.track.videoId, playlistId: 'PLmine-1' } });
  assert.match(added.stdout, /^Added ".+" to Lo-fi for Coding\n$/);
  const twice = await bside(['save', '2'], { dir });
  assert.match(twice.stdout, /is already in 집중 모드; nothing was added/);
  const before = chrome.commands.filter((c) => c.name === 'addToPlaylist').length;
  assert.equal((await bside(['save', '3'], { dir })).code, 2);
  assert.equal((await bside(['save', 'all'], { dir })).code, 2);
  assert.equal(chrome.commands.filter((c) => c.name === 'addToPlaylist').length, before, 'a number that is not on the list adds nothing');
  assert.deepEqual(JSON.parse((await bside(['save', '1', '--json'], { dir })).stdout), { videoId: chrome.state.track.videoId, playlistId: 'PLmine-1', added: true, duplicate: false });
  // An answer B-Side does not know: said to have failed; with --json, the names of the answer's parts come along.
  chrome.state = makeState({ track: song('oddanswer1', 'Odd', 'Answer') });
  const odd = await bside(['save', '1'], { dir });
  assert.equal(odd.code, 1);
  assert.match(odd.stderr, /Could not add the song to the playlist/);
  assert.deepEqual(JSON.parse((await bside(['save', '1', '--json'], { dir })).stdout), { videoId: 'oddanswer1', playlistId: 'PLmine-1', added: false, duplicate: false, answer: ['status', 'actions'] });
  chrome.state = makeState();

  assert.equal((await bside(['autoplay'], { dir })).stdout, 'Autoplay is on\n');
  assert.equal((await bside(['autoplay', 'off'], { dir })).stdout, 'Autoplay is off\n');
  assert.deepEqual(chrome.commands.at(-1), { name: 'setAutoplay', args: { enabled: false } });
  const sets = chrome.commands.filter((c) => c.name === 'setAutoplay').length;
  assert.equal((await bside(['autoplay', 'off'], { dir })).stdout, 'Autoplay is off\n');
  assert.equal(chrome.commands.filter((c) => c.name === 'setAutoplay').length, sets, 'already off: nothing is sent');
  assert.deepEqual(JSON.parse((await bside(['autoplay', 'on', '--json'], { dir })).stdout), { autoplay: true });
  assert.equal((await bside(['autoplay', 'maybe'], { dir })).code, 2);

  const cleared = await bside(['clear'], { dir });
  assert.equal(cleared.stdout, 'The queue is empty.\n');
  assert.ok(chrome.commands.some((c) => c.name === 'queueClear'));
  assert.deepEqual(chrome.state.queue.map((item) => item.videoId), ['vid1', 'vid3'], 'the playing song and what autoplay suggests stay');
  chrome.state = makeState();
});

await step('with a Chrome extension from before 0.4, search still works (songs only)', async () => {
  chrome.stop();
  chrome = fakeChrome(port, {
    onCommand: (message) => {
      if (message.name === 'find') return { ok: false, error: 'unknown_command' };
      if (message.name === 'search') return { data: [{ videoId: 'old_1', title: 'Old Style Result', subtitle: 'Song' }] };
      return undefined;
    },
  });
  const search = await bside(['search', 'anything'], { dir });
  assert.equal(search.code, 0, search.stderr);
  assert.deepEqual(chrome.commands.slice(-2).map((c) => c.name), ['find', 'search']);
  assert.match(search.stdout, /^1\s+Old Style Result\s+Song\n/);
  assert.ok(!search.stdout.includes('--filter'), 'no filters to offer');
  chrome.stop();
  chrome = fakeChrome(port, { onCommand: controls });
});

await step('a hostile song title cannot send escape sequences to the terminal', async () => {
  chrome.state = makeState({ track: song('vid9', '\u001b]0;owned\u0007\u001b[2J\u001b[31mRed', 'A\u009b31mB\r\nC') });
  // (The stand-in sends its current state each time a command connects.)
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

function inTerminal(keys, { dir, env = {}, cols = 90, rows = 30 }) {
  return new Promise((resolve, reject) => {
    const quote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;
    const command = `stty rows ${rows} cols ${cols}; exec ${quote(process.execPath)} ${quote(program)}`;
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
        // Mouse: a click on ">>" in the controls line (row 7, column 14), then on the second song of the queue (row 11).
        [(out) => visible(out).includes('▶ Semicolon Nights'), '\x1b[<0;14;7M\x1b[<0;14;7m'],
        [() => chrome.commands.filter((c) => c.name === 'next').length === 2, '\x1b[<0;10;11M\x1b[<0;10;11m'],
        [() => chrome.commands.some((c) => c.name === 'playQueueIndex'), '/'],
        [(out) => visible(out).includes('Search  '), 'found\r'],
        [(out) => visible(out).includes('Found Song'), '\r'],
        // f: the next filter (Songs). The playlist result disappears.
        [() => chrome.commands.some((c) => c.name === 'playVideo'), 'f'],
        [() => chrome.commands.some((c) => c.name === 'find' && c.args.params === 'filt_songs'), '\x1b'],
        // Back at the lists (Esc and the next key typed together would read as Alt+key): go to the playlists.
        [(out) => visible(out).lastIndexOf('Up next') > visible(out).lastIndexOf('Search results'), '\t'],
        [(out) => visible(out).includes('P play playlist'), 'j'],
        // Enter on the second playlist opens it; nothing plays yet.
        [() => true, '\r', 300],
        [(out) => visible(out).includes('First Track'), 'j'],
        // Enter on its first song plays that song inside the playlist; P plays the whole playlist.
        [() => true, '\r', 300],
        [() => chrome.commands.some((c) => c.name === 'playVideo' && c.args.videoId === 'trk_1'), 'P'],
        [() => chrome.commands.filter((c) => c.name === 'playVideo').length >= 3, 'q'],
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
  for (const expected of ['B-Side', 'Connected', 'Midnight Commit', 'Up next', 'Playlists', '▸ Lo-fi for Coding', '▾ Lo-fi for Coding', 'Search results', 'Found Song', '▸ Found Playlist', ' All ', ' Songs ', 'First Track', '두 번째 곡']) {
    assert.ok(text.includes(expected), `never showed: ${expected}`);
  }
  assert.deepEqual(chrome.commands.find((c) => c.name === 'next'), { name: 'next', args: null });
  assert.ok(run.output.includes('\x1b[?1000h') && run.output.includes('\x1b[?1006h'), 'mouse reports were not turned on');
  assert.ok(run.output.lastIndexOf('\x1b[?1000l') > run.output.lastIndexOf('\x1b[?1000h'), 'mouse reports were left on at exit');
  assert.equal(chrome.commands.filter((c) => c.name === 'next').length, 2, 'the n key, then a click on >>');
  assert.deepEqual(chrome.commands.find((c) => c.name === 'playQueueIndex'), { name: 'playQueueIndex', args: { index: 2 } }, 'a click on the second upcoming song plays it');
  assert.ok(!run.output.includes('\x1b]1337'), 'no picture may be sent to a terminal that cannot show one');
  assert.deepEqual(chrome.commands.find((c) => c.name === 'find'), { name: 'find', args: { query: 'found', params: null } });
  const opened = chrome.commands.findIndex((c) => c.name === 'getPlaylistTracks');
  assert.deepEqual(chrome.commands[opened], { name: 'getPlaylistTracks', args: { playlistId: 'PLabc' } });
  assert.deepEqual(
    chrome.commands.filter((c) => c.name === 'playVideo').map((c) => c.args),
    [{ videoId: 'srch_1' }, { videoId: 'trk_1', playlistId: 'PLabc' }, { playlistId: 'PLabc' }],
    'search result, then a song inside the opened playlist, then the whole playlist',
  );
  assert.ok(!chrome.commands.slice(0, opened + 1).some((c) => c.name === 'playVideo' && c.args.playlistId), 'opening a playlist must not play it');
});

await step('in the full-screen player, L shows the lyrics with the lists: above them when narrow, beside them when wide, and remembered', async () => {
  chrome = fakeChrome(port, { onCommand: controls });
  const lyricsDir = configFolder(port);
  const saved = () => JSON.parse(readFileSync(join(lyricsDir, 'config.json'), 'utf8')).lyrics;
  const after = (out, mark) => visible(out).slice(visible(out).lastIndexOf(mark));
  let narrow, wide;
  try {
    // 90 columns: the lyrics are a section above the lists; the wheel and End scroll them; L hides them again.
    narrow = await inTerminal(
      [
        [(out) => visible(out).includes('L lyrics'), 'L'],
        [(out) => after(out, 'First line of the song').includes('Up next') && after(out, 'First line of the song').includes('Playlists'), '\x1b[<65;20;12M'],
        [(out) => /4–\d+ of 46/.test(visible(out)), '\x1b[F'],
        [(out) => visible(out).includes('Source: LyricFind'), 'L'],
        [(out) => after(out, 'Source: LyricFind').includes('Up next'), 'q'],
      ],
      { dir: lyricsDir },
    );
    assert.equal(saved(), false, 'switching the lyrics off was not remembered');

    // 130 columns: lists and lyrics side by side; tab reaches the lyrics; left on, they are there next time.
    await inTerminal([[(out) => visible(out).includes('L lyrics'), 'L'], [(out) => visible(out).includes('First line of the song'), 'q']], { dir: lyricsDir, cols: 130 });
    assert.equal(saved(), true, 'switching the lyrics on was not remembered');
    wide = await inTerminal(
      [
        [(out) => visible(out).includes('First line of the song'), '\t\t'],
        [(out) => visible(out).includes('L hide lyrics'), 'q'],
      ],
      { dir: lyricsDir, cols: 130 },
    );
  } catch (error) {
    chrome.stop();
    if (error.code === 'ENOENT') return; // no python3 on this system
    throw error;
  }
  chrome.stop();
  for (const run of [narrow, wide]) assert.equal(run.timedOut, false, `the player did not exit; last screen:\n${visible(run.output).slice(-600)}`);
  const text = visible(narrow.output);
  assert.ok(after(narrow.output, 'First line of the song').includes('Lo-fi for Coding'), 'the lists must stay under the lyrics');
  assert.ok(text.includes('Second [2J line') && !narrow.output.includes('Second\x1b[2J'), 'an escape sequence in the lyrics reached the terminal');
  assert.ok(text.includes('마지막 줄'), 'End did not reach the last line');
  assert.equal(chrome.commands.filter((c) => c.name === 'getLyrics').length, 3, 'one request per run; nothing is asked while the lyrics are off');
  const side = visible(wide.output);
  assert.ok(side.includes('Up next') && side.includes('Playlists') && side.includes('│'), 'the lists must stay beside the lyrics on a wide terminal');
  assert.ok(side.includes('First line of the song') && side.includes('L hide lyrics'), 'the lyrics were not there from the start of the third run');
});

await step('in the full-screen player: Browse and its pages, adding a song to a playlist, clearing the queue and autoplay', async () => {
  chrome = fakeChrome(port, { onCommand: controls });
  const browseDir = configFolder(port);
  const count = (name) => chrome.commands.filter((c) => c.name === name).length;
  let run;
  try {
    run = await inTerminal(
      [
        // b: Browse. Enter on its first line: Home.
        [(out) => visible(out).includes('b browse'), 'b'],
        [(out) => visible(out).includes('Recently played'), '\r'],
        // On Home the first song is selected (never the title of a shelf); one down is the album, past the next title.
        [(out) => visible(out).includes('Browse › Home') && visible(out).includes('Albums for you'), 'j'],
        [() => true, '\r', 300],
        // The album's page. A on its first song asks which playlist; Enter adds it to the first.
        [(out) => visible(out).includes('1. Midnight Commit'), 'A'],
        [(out) => visible(out).includes('Add "Midnight Commit" to a playlist') && visible(out).includes('집중 모드'), '\r'],
        // Back one page with Esc, then b closes Browse; C clears the queue and t switches autoplay.
        [(out) => visible(out).includes('Added to Lo-fi for Coding'), '\x1b'],
        // (Esc and the next key typed together would read as Alt+key: wait until Home is back.)
        [(out) => visible(out).lastIndexOf('Quick picks') > visible(out).lastIndexOf('2. Second Shift'), 'b'],
        [(out) => visible(out).lastIndexOf('Up next') > visible(out).lastIndexOf('Browse ›'), 'C'],
        [() => count('queueClear') === 1, 't'],
        [(out) => count('setAutoplay') === 1 && visible(out).includes('autoplay off'), 'o'],
        // o: the album of the selected song opens as a page, under Browse.
        [(out) => visible(out).lastIndexOf('Browse › Night Shift') > visible(out).lastIndexOf('Up next'), 'q'],
      ],
      { dir: browseDir },
    );
  } catch (error) {
    chrome.stop();
    if (error.code === 'ENOENT') return; // no python3 on this system
    throw error;
  }
  chrome.stop();
  assert.equal(run.timedOut, false, `the player did not exit; last screen:\n${visible(run.output).slice(-800)}`);
  const text = visible(run.output);
  for (const expected of ['Home', 'Charts', 'New albums', 'Recently played', 'Quick picks', 'Type Error [2J', 'Night Shift', 'Segfault', 'Browse › Home › Night Shift', '2. Second Shift', 'Lo-fi for Coding', 'autoplay on', 'autoplay off', 'clear']) {
    assert.ok(text.includes(expected), `never showed: ${expected}; commands: ${JSON.stringify(chrome.commands.slice(-6))}; last screen:\n${text.slice(-900)}`);
  }
  assert.ok(!text.includes('Dropped pick') && !run.output.includes('Error\x1b[2J'), 'what does not look right is left out, and no escape sequence gets through');
  assert.deepEqual(chrome.commands.filter((c) => c.name === 'getPage').map((c) => c.args.pageId), ['home', 'MPREb_night12345', 'MPREb_night12345']);
  assert.deepEqual(chrome.commands.find((c) => c.name === 'getAddTargets').args, { videoId: 'trk_000001' });
  assert.deepEqual(chrome.commands.filter((c) => c.name === 'addToPlaylist').map((c) => c.args), [{ videoId: 'trk_000001', playlistId: 'PLmine-1' }]);
  assert.deepEqual(chrome.commands.find((c) => c.name === 'setAutoplay').args, { enabled: false });
  assert.equal(count('getSongLinks'), 1);
  assert.ok(!chrome.commands.some((c) => c.name === 'playVideo'), 'browsing must not start playback');
});

/** A click of the left button at that column and row (counted from 1): the press, then the release. */
const click = (col, row) => `\x1b[<0;${col};${row}M\x1b[<0;${col};${row}m`;

await step('the full-screen player can be used with the mouse alone: key hints, the menu, a song\'s ⋯, quitting', async () => {
  chrome = fakeChrome(port, { onCommand: controls });
  const fresh = configFolder(port);
  let run;
  try {
    run = await inTerminal(
      [
        // "search" at the top opens the search box under it; a click on an empty place closes it again.
        [(out) => visible(out).includes('Midnight Commit') && visible(out).includes('Lo-fi for Coding'), click(10, 1)],
        [(out) => visible(out).includes('Search  '), click(40, 25)],
        // "/ search" at the bottom opens it too; "esc cancel" closes it.
        [(out) => visible(out).lastIndexOf('n next') > visible(out).lastIndexOf('Search  '), click(31, 30)],
        [(out) => visible(out).lastIndexOf('Search  ') > visible(out).lastIndexOf('n next'), click(19, 30)],
        // "menu" at the top lists what otherwise only has a key; its "Keys" line opens the help.
        [(out) => visible(out).lastIndexOf('n next') > visible(out).lastIndexOf('Search  '), click(33, 1)],
        // (The menu: Search, Browse, Show the lyrics, Turn autoplay off, Clear the queue, Reload, Keys, Quit, Close.)
        [(out) => visible(out).includes('Reload'), click(10, 16)],
        // A click anywhere closes the help.
        [(out) => visible(out).includes('play / pause'), click(40, 15)],
        // ⋯ at the end of the first upcoming song lists what can be done with it; "Remove from the queue" does that.
        [(out) => visible(out).lastIndexOf('Up next') > visible(out).lastIndexOf('play / pause'), click(89, 10)],
        [(out) => visible(out).includes('Remove from the queue'), click(10, 14)],
        // Dragging the progress bar: press near its start, move to its middle, let go. Only letting go seeks.
        [() => chrome.commands.some((c) => c.name === 'queueRemove'), '\x1b[<0;10;5M'],
        [() => true, '\x1b[<32;30;5M\x1b[<32;46;6M', 300],
        [() => true, '\x1b[<0;46;6m', 300],
        // Dragging the volume bar, from its second column to its eighth.
        [() => chrome.commands.some((c) => c.name === 'seek'), '\x1b[<0;53;7M'],
        [() => true, '\x1b[<32;59;7M', 300],
        [() => true, '\x1b[<0;59;7m', 300],
        // The menu again, and "Quit".
        [() => chrome.commands.some((c) => c.name === 'setVolume'), click(33, 1)],
        [() => false, click(10, 17), 800],
      ],
      { dir: fresh },
    );
  } catch (error) {
    chrome.stop();
    if (error.code === 'ENOENT') return; // no python3 on this system
    throw error;
  }
  chrome.stop();
  const text = visible(run.output);
  assert.equal(run.timedOut, false, `the player did not exit; last screen:\n${text.slice(-700)}`);
  assert.equal(run.code, 0);
  for (const expected of ['menu', 'Search  ', 'Reload', 'Turn autoplay off', 'Clear the queue', 'Show the lyrics', 'play / pause', 'Add to a playlist…', 'Remove from the queue', '⋯']) {
    assert.ok(text.includes(expected), `never showed: ${expected}`);
  }
  assert.deepEqual(chrome.commands.find((c) => c.name === 'queueRemove'), { name: 'queueRemove', args: { index: 1 } }, 'the song whose ⋯ was clicked');
  assert.ok(!chrome.commands.some((c) => c.name === 'find'), 'the search was cancelled, not run');
  // The bar is 84 columns wide for a 221 second song; the button came up on its 43rd column.
  const seeks = chrome.commands.filter((c) => c.name === 'seek');
  assert.equal(seeks.length, 1, 'a drag seeks once, when the button comes up');
  assert.ok(Math.abs(seeks[0].args.positionSec - (42.5 / 84) * 221) < 0.2, `the drag ended at ${seeks[0].args.positionSec}`);
  assert.deepEqual(chrome.commands.filter((c) => c.name === 'setVolume').map((c) => c.args), [{ volume: 80 }], 'the volume bar was let go on its eighth column');
  assert.ok(run.output.includes('\x1b[?1002h'), 'drags were not asked for');
  assert.ok(run.output.lastIndexOf('\x1b[?1002l') > run.output.lastIndexOf('\x1b[?1002h'), 'drag reports were left on at exit');
  assert.ok(!chrome.commands.some((c) => ['playQueueIndex', 'playVideo', 'next', 'playPause', 'setAutoplay', 'queueClear'].includes(c.name)), 'nothing was played or switched by these clicks');
  assert.ok(run.output.lastIndexOf('\x1b[?1000l') > run.output.lastIndexOf('\x1b[?1000h'), 'mouse reports were left on at exit');
});

await step('in Rex, kitty or Ghostty the cover is drawn with kitty\'s protocol, and taken down on exit', async () => {
  // The fake song has no picture, so nothing is fetched or drawn; what is checked is that the terminal is left clean.
  chrome = fakeChrome(port, { onCommand: controls });
  const fresh = configFolder(port);
  let run;
  try {
    run = await inTerminal([[(out) => visible(out).includes('Midnight Commit'), 'q']], { dir: fresh, env: { TERM_PROGRAM: 'rex' } });
  } catch (error) {
    chrome.stop();
    if (error.code === 'ENOENT') return;
    throw error;
  }
  chrome.stop();
  assert.equal(run.code, 0);
  assert.ok(!run.output.includes('\x1b]1337'), 'the iTerm2 way is not used here');
  assert.ok(!run.output.includes('\x1b_Ga=T'), 'a song without a picture draws none');
  assert.ok(run.output.lastIndexOf('\x1b_Ga=d,d=A,q=2') > 0 && run.output.lastIndexOf('\x1b_Ga=d,d=A,q=2') < run.output.lastIndexOf('\x1b[?1049l'), 'pictures are taken down before leaving');
});

await step('in the full-screen player, approval needs an explicit y; other keys do not approve', async () => {
  const stranger = fakeChrome(port, { token: 'ee'.repeat(32) });
  const approved = () => stranger.messages.some((m) => m.type === 'paired');
  let run;
  try {
    run = await inTerminal(
      [
        [(out) => visible(out).includes('y allow'), ' \rjx'], // space, enter and other keys: nothing happens
        // Clicks do not approve either: on "y allow" at the bottom, and all over the middle of the screen.
        [() => true, click(3, 30) + [5, 6, 7, 8, 9, 10, 11, 12].map((row) => click(41, row) + click(45, row)).join(''), 300],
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

// Tests for the parts of the terminal app that do not need a terminal:
// drawing, text width, key parsing, and the safety of the token file and of
// text that comes from outside.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const app = require('../dist/testable.js');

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

const plain = app.paint(false);
const colored = app.paint(true);
const english = (message, ...args) => app.translate('en', message, ...args);
const korean = (message, ...args) => app.translate('ko', message, ...args);

function player(overrides = {}) {
  const titles = ['이전 곡', '새벽 코딩', '세미콜론의 밤', '머지 컨플릭트 블루스 (feat. 아주 긴 이름을 가진 피처링 아티스트와 친구들)', 'Type Error', '디버그 왈츠', '널 포인터'];
  return {
    track: { videoId: 'vid1', title: '새벽 코딩', artist: '파란 고양이 밴드', album: '야간 작업', thumbnail: null, durationSec: 221, likeStatus: 'LIKE' },
    playing: true,
    buffering: false,
    adPlaying: false,
    positionSec: 84,
    volume: 65,
    muted: false,
    repeat: 'ALL',
    queue: titles.map((title, index) => ({ index, videoId: 'vid' + index, title, artist: '아티스트 ' + index, duration: '3:4' + index, thumbnail: null, selected: index === 1, automix: index >= 5 })),
    playlistId: 'PL1',
    source: { hook: true, store: true },
    ...overrides,
  };
}

function model(overrides = {}) {
  return {
    session: { link: 'connected', pairingCode: null, player: player(), error: null },
    positionSec: 84,
    playlists: [
      { id: 'LM', title: '좋아요 표시한 음악', subtitle: '', thumbnail: null },
      { id: 'PL1', title: '코딩할 때 듣는 로파이', subtitle: '곡 42개', thumbnail: null },
    ],
    playlistsLoading: false,
    focus: 'queue',
    cursor: { queue: 0, playlists: 0, results: 0 },
    typing: null,
    results: null,
    searching: false,
    notice: null,
    help: false,
    port: 47821,
    ...overrides,
  };
}

const session = (link, extra = {}) => ({ link, pairingCode: null, player: null, error: null, ...extra });
const searchResults = [
  { videoId: 's1', title: '검색된 노래', subtitle: '노래 • 어떤 가수 • 3:10', thumbnail: null },
  { videoId: 's2', title: 'Another Song', subtitle: 'Video • Another Singer', thumbnail: null },
];

const screens = {
  playing: model(),
  paused: model({ session: session('connected', { player: player({ playing: false, muted: true, repeat: 'ONE' }) }) }),
  'nothing playing': model({ session: session('connected', { player: player({ track: null, queue: [] }) }), playlists: [] }),
  'playlists focused': model({ focus: 'playlists', cursor: { queue: 0, playlists: 1, results: 0 } }),
  results: model({ results: searchResults, focus: 'results' }),
  searching: model({ searching: true, focus: 'results' }),
  typing: model({ typing: '로파이 hip hop 아주 긴 검색어 '.repeat(4) }),
  notice: model({ notice: '플레이어가 아직 준비되지 않았습니다. '.repeat(5) }),
  help: model({ help: true }),
  waiting: model({ session: session('waiting') }),
  starting: model({ session: session('starting') }),
  pairing: model({ session: session('pairing', { pairingCode: '4827' }) }),
  'port in use': model({ session: session('error', { error: 'port_in_use' }) }),
  'no window': model({ session: session('connected') }),
};

await step('text width counts Korean as two columns', () => {
  assert.equal(app.width('abc'), 3);
  assert.equal(app.width('한글'), 4);
  assert.equal(app.width('a한b'), 4);
  assert.equal(app.width(app.fit('한글', 7)), 7);
  assert.equal(app.width(app.truncate('가나다라마바사', 6)), 5); // 2 characters and …, never half a character
  assert.equal(app.truncate('가나다라마바사', 6), '가나…');
  assert.equal(app.fit('abc', 2), 'a…');
});

await step('clipping a coloured line keeps the colours and resets them', () => {
  const line = colored.blue('가나다라마바사') + ' tail';
  const cut = app.clip(line, 5);
  assert.equal(app.width(app.stripAnsi(cut)), 4);
  assert.ok(cut.startsWith('\x1b[34m') && cut.endsWith('\x1b[0m'));
  assert.equal(app.clip('short', 10), 'short');
});

await step('every screen fits every terminal size, in both languages', () => {
  let checked = 0;
  for (const [name, m] of Object.entries(screens)) {
    for (const t of [english, korean]) {
      for (const cols of [20, 34, 47, 59, 60, 80, 131, 200]) {
        for (const rows of [6, 12, 24, 50]) {
          for (const paint of [plain, colored]) {
            const lines = app.render(m, { cols, rows, t, paint });
            assert.equal(lines.length, rows, `${name} ${cols}x${rows}: wrong number of lines`);
            for (const line of lines) {
              const w = app.width(app.stripAnsi(line));
              assert.ok(w <= cols, `${name} ${cols}x${rows}: a line is ${w} wide: ${JSON.stringify(app.stripAnsi(line))}`);
              checked++;
            }
          }
        }
      }
    }
  }
  assert.ok(checked > 10000);
});

await step('the playing screen shows the song, the progress and the lists', () => {
  const text = app.render(screens.playing, { cols: 80, rows: 30, t: korean, paint: plain }).join('\n');
  for (const expected of ['B-Side', '연결됨', '▶ 새벽 코딩', '파란 고양이 밴드 · 야간 작업', '1:24', '3:41', '전체 반복 · 볼륨 65', '다음 곡 (5)', '세미콜론의 밤', '재생목록', '코딩할 때 듣는 로파이', 'space 재생/정지']) {
    assert.ok(text.includes(expected), `missing: ${expected}`);
  }
  assert.ok(!text.includes('이전 곡'), 'songs already played are not listed');
  const bar = text.split('\n').find((line) => line.includes('━'));
  const filled = (bar.match(/━/g) || []).length;
  const empty = (bar.match(/─/g) || []).length;
  assert.ok(Math.abs(filled / (filled + empty) - 84 / 221) < 0.02, 'the progress bar is at the wrong place');
});

await step('the selected row is highlighted only in the focused list', () => {
  const queueFocused = app.render(screens.playing, { cols: 80, rows: 30, t: english, paint: colored });
  const highlighted = queueFocused.filter((line) => line.includes('\x1b[7m'));
  assert.equal(highlighted.length, 1);
  assert.ok(app.stripAnsi(highlighted[0]).includes('▸ 세미콜론의 밤'));
  const playlistsFocused = app.render(screens['playlists focused'], { cols: 80, rows: 30, t: english, paint: colored });
  const other = playlistsFocused.filter((line) => line.includes('\x1b[7m'));
  assert.equal(other.length, 1);
  assert.ok(app.stripAnsi(other[0]).includes('코딩할 때 듣는 로파이'));
});

await step('the approval screen shows the code and how to answer', () => {
  const text = app.render(screens.pairing, { cols: 60, rows: 20, t: english, paint: plain }).join('\n');
  assert.ok(text.includes('4 8 2 7'));
  assert.ok(text.includes('y allow   n deny'));
  assert.ok(!text.includes('Up next'));
});

await step('long lists scroll so the cursor stays visible', () => {
  assert.equal(app.scrollStart(0, 5, 3), 0);
  assert.equal(app.scrollStart(0, 5, 100), 0);
  assert.equal(app.scrollStart(99, 5, 100), 95);
  for (let cursor = 0; cursor < 100; cursor++) {
    const start = app.scrollStart(cursor, 7, 100);
    assert.ok(cursor >= start && cursor < start + 7);
  }
  const many = model({ session: session('connected', { player: player({ queue: Array.from({ length: 60 }, (_, index) => ({ index, videoId: 'v' + index, title: 'Song ' + index, artist: '', duration: '', thumbnail: null, selected: index === 0, automix: false })) }) }), cursor: { queue: 40, playlists: 0, results: 0 } });
  const text = app.render(many, { cols: 80, rows: 24, t: english, paint: plain }).join('\n');
  assert.ok(text.includes('▸ Song 41'), 'the selected song is off screen');
});

await step('keys are parsed: arrows, escape, Korean text, and unknown sequences are dropped', () => {
  assert.deepEqual(app.parseKeys('\x1b[A\x1b[B\x1b[C\x1b[D'), [{ name: 'up' }, { name: 'down' }, { name: 'right' }, { name: 'left' }]);
  assert.deepEqual(app.parseKeys('\x1b'), [{ name: 'escape' }]);
  assert.deepEqual(app.parseKeys(' n\r\t\x7f\x03'), [{ char: ' ' }, { char: 'n' }, { name: 'enter' }, { name: 'tab' }, { name: 'backspace' }, { name: 'ctrl-c' }]);
  assert.deepEqual(app.parseKeys('로파이'), [{ char: '로' }, { char: '파' }, { char: '이' }]);
  assert.deepEqual(app.parseKeys('\x1b[200~q\x1b[201~'), [{ char: 'q' }], 'bracketed-paste markers must not turn into keys');
  assert.deepEqual(app.parseKeys('\x1b[1;5C'), []);
  assert.deepEqual(app.parseKeys('\x1bq'), [], 'Alt+q is not q');
  assert.deepEqual(app.parseKeys('\x00\x01\x02'), []);
  assert.deepEqual(app.parseKeys('a\x9b31mb\x85'), [{ char: 'a' }, { char: '3' }, { char: '1' }, { char: 'm' }, { char: 'b' }], 'control characters in a paste must not be kept');
});

await step('times are read strictly', () => {
  assert.equal(app.parseTime('90'), 90);
  assert.equal(app.parseTime('1:30'), 90);
  assert.equal(app.parseTime('1:02:03'), 3723);
  for (const bad of ['', 'abc', '1:', '-5', '1.5', '1:2:3:4', '9'.repeat(400) + 'x']) assert.equal(app.parseTime(bad), null);
});

// ------------------------------------------------------------ security

await step('text from outside cannot carry terminal escape sequences', () => {
  const hostile = '\x1b]0;owned\x07\x1b[2J\x1b[31mSong\x9b31m‮gnos\r\n';
  assert.ok(!/[\x00-\x1f\x7f-\x9f‪-‮]/.test(app.safeText(hostile)));
  const state = app.normalizePlayer({
    ...player(),
    track: { ...player().track, title: hostile, artist: hostile, album: hostile },
    queue: [{ index: 0, videoId: 'vid0', title: hostile, artist: hostile, duration: hostile, selected: false, automix: false }],
  });
  const lines = app.render(model({ session: session('connected', { player: state }) }), { cols: 80, rows: 24, t: english, paint: plain });
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(lines.join('')), 'a control character reached the screen');
  const found = app.toSearchResults([{ videoId: 'abc_-123', title: hostile, subtitle: hostile }]);
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(JSON.stringify(found) === '' ? '' : found[0].title + found[0].subtitle));
});

await step('ids that do not look like YouTube ids are dropped', () => {
  assert.equal(app.safeId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  for (const bad of ['', 'a b', 'a/b', '../x', 'a&list=1', 'x'.repeat(200), 'a\nb', '"; rm -rf ~', 42, null]) assert.equal(app.safeId(bad), '');
  assert.deepEqual(app.toSearchResults([{ videoId: 'bad id', title: 'x' }, { videoId: 'good_id-1', title: 'y' }]).map((r) => r.videoId), ['good_id-1']);
  assert.deepEqual(app.toPlaylists([{ id: 'PL1?x=1', title: 'x' }, { id: 'PLok', title: '' }], 'Untitled'), [{ id: 'PLok', title: 'Untitled', subtitle: '', thumbnail: null }]);
  assert.equal(app.normalizePlayer({ ...player(), track: { ...player().track, videoId: 'x y' } }).track, null);
});

const posix = process.platform !== 'win32';
const mode = (path) => statSync(path).mode & 0o777;
function freshConfig() {
  process.env.BSIDE_CONFIG_DIR = join(mkdtempSync(join(tmpdir(), 'bside-token-')), 'b-side');
  return process.env.BSIDE_CONFIG_DIR;
}

await step('a new token is random, and its file and folder are private', async () => {
  const dir = freshConfig();
  const token = await app.ensureToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(await app.ensureToken(), token, 'the same token must come back');
  assert.equal(readFileSync(app.tokenPath(), 'utf8').trim(), token);
  if (posix) {
    assert.equal(mode(app.tokenPath()), 0o600);
    assert.equal(mode(dir), 0o700);
  }
  freshConfig();
  assert.notEqual(await app.ensureToken(), token);
});

await step('a token passed on from VS Code is kept, but only if it looks like a token', async () => {
  freshConfig();
  assert.equal(await app.ensureToken('ab'.repeat(32)), 'ab'.repeat(32));
  freshConfig();
  const made = await app.ensureToken('not-a-token; rm -rf ~');
  assert.match(made, /^[0-9a-f]{64}$/);
});

await step('a token file other users could read is not trusted', async () => {
  if (!posix) return;
  const dir = freshConfig();
  mkdirSync(dir, { recursive: true });
  const exposed = 'cd'.repeat(32);
  writeFileSync(app.tokenPath(), exposed + '\n', { mode: 0o644 });
  chmodSync(app.tokenPath(), 0o644);
  chmodSync(dir, 0o755);
  assert.equal(await app.readToken(), null, 'an exposed token was accepted');
  assert.equal(await app.readToken(), null, 'an exposed token was accepted on the second look');
  const replaced = await app.ensureToken();
  assert.notEqual(replaced, exposed, 'the exposed token was reused');
  assert.match(replaced, /^[0-9a-f]{64}$/);
  assert.equal(mode(app.tokenPath()), 0o600);
  assert.equal(mode(dir), 0o700, 'the folder was left open');
});

await step('a link in place of the token file is not followed', async () => {
  if (!posix) return;
  const dir = freshConfig();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const elsewhere = join(dir, '..', 'someone-elses-file');
  const planted = 'ef'.repeat(32);
  writeFileSync(elsewhere, planted + '\n', { mode: 0o600 });
  symlinkSync(elsewhere, app.tokenPath());
  assert.equal(await app.readToken(), null, 'a token was read through a link');
  const token = await app.ensureToken();
  assert.notEqual(token, planted);
  assert.ok(lstatSync(app.tokenPath()).isFile(), 'the link is still there');
  assert.equal(readFileSync(elsewhere, 'utf8').trim(), planted, 'the file the link pointed at was overwritten');
});

await step('a damaged token file is replaced, and a reset changes the token', async () => {
  const dir = freshConfig();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(app.tokenPath(), 'garbage\n', { mode: 0o600 });
  assert.equal(await app.readToken(), null);
  const token = await app.ensureToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  const next = await app.resetToken();
  assert.notEqual(next, token);
  assert.equal(await app.readToken(), next);
  if (posix) assert.equal(mode(app.tokenPath()), 0o600);
  assert.ok(!existsSync(app.tokenPath() + '.tmp'));
});

console.log(results.join('\n'));

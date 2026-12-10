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

const library = [
  { id: 'LM', title: '좋아요 표시한 음악', subtitle: '', thumbnail: null },
  { id: 'PL1', title: '코딩할 때 듣는 로파이', subtitle: '곡 42개', thumbnail: null },
];
const songsOfPL1 = {
  status: 'ready',
  hasMore: true,
  tracks: [
    { videoId: 't1', title: '첫 번째 곡 (아주 아주 긴 제목을 가진 노래의 리마스터 버전)', artist: '가수 하나', duration: '3:01', thumbnail: null },
    { videoId: 't2', title: 'Second Track', artist: 'Singer Two', duration: '4:10', thumbnail: null },
  ],
};
/** The playlists list as the player lays it out: `open` playlists are followed by their songs. */
const playlistEntries = (open = [], songs = new Map([['PL1', songsOfPL1]]), t = english) => app.entriesFor(library, new Set(open), songs, t);

function model(overrides = {}) {
  return {
    session: { link: 'connected', pairingCode: null, player: player(), error: null },
    positionSec: 84,
    playlists: playlistEntries(),
    playlistsLoading: false,
    focus: 'queue',
    cursor: { queue: 0, playlists: 0, results: 0 },
    typing: null,
    results: null,
    filters: [],
    filterParams: null,
    searching: false,
    notice: null,
    help: false,
    port: 47821,
    ...overrides,
  };
}

const session = (link, extra = {}) => ({ link, pairingCode: null, player: null, error: null, ...extra });
const found = [
  { videoId: 's1', playlistId: null, browsable: false, title: '검색된 노래', subtitle: '노래 • 어떤 가수 • 3:10', thumbnail: null },
  { videoId: null, playlistId: 'PLfound', browsable: true, title: '집중할 때 듣는 재생목록', subtitle: '재생목록 • 누군가', thumbnail: null },
  { videoId: null, playlistId: 'OLAK5', browsable: false, title: 'Night Shift', subtitle: 'Album • The Blue Cats', thumbnail: null },
];
const searchResults = app.entriesFor(found, new Set(), new Map(), english);
const filters = ['노래', '동영상', '앨범', '아티스트', '커뮤니티 재생목록', '추천 재생목록', '팟캐스트'].map((label, index) => ({ label, params: 'f' + index, selected: false }));

const screens = {
  playing: model(),
  paused: model({ session: session('connected', { player: player({ playing: false, muted: true, repeat: 'ONE' }) }) }),
  'nothing playing': model({ session: session('connected', { player: player({ track: null, queue: [] }) }), playlists: [] }),
  'playlists focused': model({ focus: 'playlists', cursor: { queue: 0, playlists: 1, results: 0 } }),
  'playlist open': model({ focus: 'playlists', playlists: playlistEntries(['PL1']), cursor: { queue: 0, playlists: 2, results: 0 } }),
  'playlist loading': model({ focus: 'playlists', playlists: playlistEntries(['LM'], new Map()) }),
  results: model({ results: searchResults, focus: 'results' }),
  'results filtered': model({ results: searchResults, focus: 'results', filters, filterParams: 'f2' }),
  'results with an open playlist': model({ results: app.entriesFor(found, new Set(['PLfound']), new Map([['PLfound', songsOfPL1]]), english), focus: 'results', filters, cursor: { queue: 0, playlists: 0, results: 3 } }),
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
  for (const expected of ['B-Side', '연결됨', '▶ 새벽 코딩', '파란 고양이 밴드 · 야간 작업', '1:24', '3:41', '<<   ||   >>   셔플   전체 반복   볼륨 65 ━━━━━━━───', '다음 곡 (5)', '세미콜론의 밤', '재생목록', '코딩할 때 듣는 로파이', 'space 재생/정지']) {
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
  assert.ok(app.stripAnsi(highlighted[0]).includes('> 세미콜론의 밤'));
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
  assert.ok(text.includes('> Song 41'), 'the selected song is off screen');
});

// --------------------------------------------------------------- mouse

/** The action a click would cause at the first column where `text` appears on screen. */
function clickOn(screen, text, offset = 0) {
  const row = screen.lines.findIndex((line) => app.stripAnsi(line).includes(text));
  assert.ok(row >= 0, `"${text}" is not on screen`);
  const plain = app.stripAnsi(screen.lines[row]);
  const col = app.width(plain.slice(0, plain.indexOf(text))) + offset;
  return app.actionAt(screen.hits, row, col);
}

await step('clicks: the controls, the progress bar, and the heart', () => {
  const screen = app.layout(screens.playing, { cols: 90, rows: 30, t: english, paint: plain });
  assert.deepEqual(clickOn(screen, '<<'), { type: 'previous' });
  assert.deepEqual(clickOn(screen, '||'), { type: 'toggle' });
  assert.deepEqual(clickOn(screen, '>>'), { type: 'next' });
  assert.deepEqual(clickOn(screen, 'shuffle'), { type: 'shuffle' });
  assert.deepEqual(clickOn(screen, 'Repeat all', 4), { type: 'repeat' });
  assert.deepEqual(clickOn(screen, 'volume 65'), { type: 'mute' });
  // The volume bar: ten columns after the number, the first a tenth, the last full volume.
  const controlsRow = screen.lines.findIndex((line) => line.includes('volume 65'));
  const volumeAt = app.width(app.stripAnsi(screen.lines[controlsRow]).split('volume 65 ')[0]) + 'volume 65 '.length;
  assert.match(app.stripAnsi(screen.lines[controlsRow]), /volume 65 ━{7}─{3}$/);
  assert.deepEqual(app.actionAt(screen.hits, controlsRow, volumeAt), { type: 'volume', ratio: 0.1 });
  assert.deepEqual(app.actionAt(screen.hits, controlsRow, volumeAt + 9), { type: 'volume', ratio: 1 });
  assert.equal(app.actionAt(screen.hits, controlsRow, volumeAt + 10), null, 'right of the bar is not the bar');
  // While it is dragged, the bar and the number show where the pointer is.
  const dragged = app.stripAnsi(app.layout({ ...screens.playing, dragVolume: 20 }, { cols: 90, rows: 30, t: english, paint: plain }).lines[controlsRow]);
  assert.match(dragged, /volume 20 ━{2}─{8}$/);
  assert.deepEqual(clickOn(screen, '▶ 새벽'), { type: 'toggle' });
  assert.deepEqual(clickOn(screen, '♥'), { type: 'like' });

  // The bar: the left end is the start, the right end the end, the middle the middle.
  const barRow = screen.lines.findIndex((line) => line.includes('━'));
  const bar = app.stripAnsi(screen.lines[barRow]);
  const first = bar.search(/[━─]/);
  const last = bar.length - 1;
  const at = (col) => app.actionAt(screen.hits, barRow, col);
  assert.equal(at(first).type, 'seek');
  assert.ok(at(first).ratio < 0.02 && at(last).ratio > 0.98);
  assert.ok(Math.abs(at(Math.round((first + last) / 2)).ratio - 0.5) < 0.02);
  assert.equal(at(first - 1), null, 'left of the bar is not the bar');
  // Nothing is clickable on empty lines.
  assert.equal(app.actionAt(screen.hits, 1, 5), null);
});

await step('clicks: songs in the queue, playlists and their play mark, songs inside a playlist', () => {
  const screen = app.layout(screens['playlist open'], { cols: 90, rows: 34, t: english, paint: plain });
  assert.deepEqual(clickOn(screen, '세미콜론의 밤'), { type: 'row', list: 'queue', index: 0 });
  assert.deepEqual(clickOn(screen, 'Type Error'), { type: 'row', list: 'queue', index: 2 });
  assert.deepEqual(clickOn(screen, 'Up next'), { type: 'focus', list: 'queue' });
  assert.deepEqual(clickOn(screen, 'Playlists'), { type: 'focus', list: 'playlists' });
  assert.deepEqual(clickOn(screen, '▾ 코딩할 때'), { type: 'row', list: 'playlists', index: 1 }, 'the playlist itself opens or closes');
  assert.deepEqual(clickOn(screen, 'Second Track'), { type: 'row', list: 'playlists', index: 3 });
  const listRow = screen.lines.findIndex((line) => line.includes('▾ 코딩할 때'));
  const mark = app.width(app.stripAnsi(screen.lines[listRow]).split('▶')[0]);
  assert.deepEqual(app.actionAt(screen.hits, listRow, mark), { type: 'playAll', list: 'playlists', index: 1 }, 'the mark at the right plays the whole playlist');
  assert.equal(clickOn(screen, 'Only the first 2 songs'), null, 'a message line does nothing');
  const songRow = screen.lines.findIndex((line) => line.includes('Second Track'));
  assert.deepEqual(app.actionAt(screen.hits, songRow, 84), { type: 'row', list: 'playlists', index: 3 }, 'a song has no play-all mark');
});

await step('all by mouse: the key hints at the bottom are buttons', () => {
  const hintOn = (screen, text) => {
    const row = screen.lines.length - 1;
    const line = app.stripAnsi(screen.lines[row]);
    const at = line.indexOf(text);
    assert.ok(at >= 0, `"${text}" is not in the hints: ${line}`);
    return app.actionAt(screen.hits, row, app.width(line.slice(0, at)) + 1);
  };
  const playing = app.layout(screens.playing, { cols: 90, rows: 30, t: english, paint: plain });
  assert.deepEqual(hintOn(playing, 'space play/pause'), { type: 'key', key: ' ' });
  assert.deepEqual(hintOn(playing, 'n next'), { type: 'key', key: 'n' });
  assert.deepEqual(hintOn(playing, '/ search'), { type: 'key', key: '/' });
  assert.deepEqual(hintOn(playing, 'b browse'), { type: 'key', key: 'b' });
  assert.deepEqual(hintOn(playing, 'L lyrics'), { type: 'key', key: 'L' });
  assert.deepEqual(hintOn(playing, '? keys'), { type: 'key', key: '?' });
  assert.deepEqual(hintOn(playing, 'q quit'), { type: 'key', key: 'q' });
  assert.equal(app.actionAt(playing.hits, 28, 5), null, 'the empty line above the hints does nothing');

  // In Korean the same places press the same keys.
  const korean90 = app.layout(screens.playing, { cols: 90, rows: 30, t: korean, paint: plain });
  assert.deepEqual(hintOn(korean90, '/ 검색'), { type: 'key', key: '/' });
  assert.deepEqual(hintOn(korean90, 'q 종료'), { type: 'key', key: 'q' });

  // Typing a search: the two hints work. (Everything else is clickable too: the player closes the box first.)
  const typing = app.layout(screens.typing, { cols: 90, rows: 30, t: english, paint: plain });
  assert.deepEqual(typing.hits.filter((entry) => entry.row === 29).map((entry) => entry.action), [{ type: 'key', key: 'enter' }, { type: 'key', key: 'escape' }]);
  // × at the right end of the box closes it.
  assert.ok(app.stripAnsi(typing.lines[1]).endsWith('×'));
  assert.deepEqual(app.actionAt(typing.hits, 1, app.width(app.stripAnsi(typing.lines[1])) - 1), { type: 'key', key: 'escape' });
  assert.deepEqual(clickOn(typing, '<<'), { type: 'previous' }, 'the rest of the screen stays clickable');
  // The help: its hint closes it (so does a click anywhere; that is the player's doing).
  const help = app.layout(screens.help, { cols: 90, rows: 30, t: english, paint: plain });
  assert.deepEqual(help.hits.map((entry) => entry.action), [{ type: 'key', key: 'escape' }]);
  // Before connecting: quitting and the help.
  const waiting = app.layout(screens.waiting, { cols: 90, rows: 30, t: english, paint: plain });
  assert.deepEqual(waiting.hits.map((entry) => entry.action), [{ type: 'key', key: 'q' }, { type: 'key', key: '?' }]);

  // A hint that is cut off by a narrow screen is not a button; one that fits still is.
  const narrow = app.layout(screens.playing, { cols: 34, rows: 30, t: english, paint: plain });
  const keys = narrow.hits.filter((entry) => entry.row === 29).map((entry) => entry.action.key);
  assert.deepEqual(keys, [' ', 'n', '/']);
  assert.ok(narrow.hits.filter((entry) => entry.row === 29).every((entry) => entry.to <= 34));
  // A hint for several keys (↑↓) is not one button.
  assert.deepEqual(app.hintHits('↑↓ scroll   tab lists   q quit', 80, 0).map((entry) => entry.action.key), ['tab', 'q']);
});

await step('all by mouse: search, browse and lyrics are always in sight at the top; every screen has a way back', () => {
  const top = (screen, text) => {
    const line = app.stripAnsi(screen.lines[0]);
    const at = line.indexOf(text);
    assert.ok(at >= 0, `"${text}" is not at the top: ${line}`);
    return app.actionAt(screen.hits, 0, app.width(line.slice(0, at)) + 1);
  };
  for (const [t, names] of [[english, ['search', 'browse', 'lyrics', 'menu']], [korean, ['검색', '둘러보기', '가사', '메뉴']]]) {
    const wide = app.layout(screens.playing, { cols: 90, rows: 30, t, paint: plain });
    assert.deepEqual(names.map((name) => top(wide, name)), [{ type: 'key', key: '/' }, { type: 'key', key: 'b' }, { type: 'key', key: 'L' }, { type: 'menu' }]);
  }
  // A narrow screen keeps "menu" and as many of the others as fit, in that order; the status is never pushed out.
  for (const cols of [20, 26, 30, 34, 40, 47, 60]) {
    for (const t of [english, korean]) {
      const line = app.stripAnsi(app.layout(screens.playing, { cols, rows: 30, t, paint: plain }).lines[0]);
      assert.ok(app.width(line) <= cols, `${cols}: ${line}`);
      assert.ok(line.includes(t('Connected')), `${cols}: the status is gone: ${line}`);
      if (cols >= 30) assert.ok(line.includes(t('menu')), `${cols}: no menu: ${line}`);
    }
  }
  const narrow = app.layout(screens.playing, { cols: 34, rows: 30, t: korean, paint: plain });
  assert.deepEqual(top(narrow, '검색'), { type: 'key', key: '/' });
  assert.deepEqual(top(narrow, '메뉴'), { type: 'menu' });
  // Not on the help screen, and not before the player is there.
  for (const name of ['help', 'waiting', 'pairing']) assert.ok(!app.stripAnsi(app.layout(screens[name], { cols: 90, rows: 30, t: english, paint: plain }).lines[0]).includes('menu'), name);

  // The search box opens on the line under "search", which is lit while it is open; the bottom keeps only the two keys.
  const typing = app.layout(screens.typing, { cols: 90, rows: 30, t: english, paint: colored });
  assert.match(app.stripAnsi(typing.lines[1]), /^  Search  \S/);
  assert.ok(typing.lines[1].includes('\x1b[7m Search \x1b['), 'the box is not lit');
  assert.ok(typing.lines[0].includes('\x1b[7msearch\x1b['), '"search" at the top is not lit while the box is open');
  assert.equal(app.stripAnsi(typing.lines[28]), '');
  assert.match(app.stripAnsi(typing.lines[29]), /enter search {3}esc cancel/);
  assert.ok(!app.layout(screens.playing, { cols: 90, rows: 30, t: english, paint: colored }).lines[0].includes('\x1b[7m'), 'nothing is lit at the top otherwise');

  // Search results and the playlist question: the mark before their title leaves them, as Esc does. A page has its own.
  const results = app.layout(screens.results, { cols: 34, rows: 30, t: english, paint: plain });
  const resultsTitle = results.lines.findIndex((line) => line.includes('Search results'));
  assert.ok(app.stripAnsi(results.lines[resultsTitle]).startsWith(' ‹ Search results'));
  assert.deepEqual(app.actionAt(results.hits, resultsTitle, 1), { type: 'key', key: 'escape' });
  const chooser = app.layout({ ...screens.playing, chooser: { title: 'Add "Type Error" to a playlist', choices: [{ title: 'Mix', detail: '' }], cursor: 0, loading: false } }, { cols: 34, rows: 30, t: english, paint: plain });
  const chooserTitle = chooser.lines.findIndex((line) => line.includes('Add "Type'));
  assert.deepEqual(app.actionAt(chooser.hits, chooserTitle, 1), { type: 'key', key: 'escape' });
  assert.deepEqual(clickOn(chooser, 'Mix'), { type: 'choose', index: 0 });
});

await step('with small covers, songs and playlists are two rows tall as in the sidebar, and say where each cover goes', () => {
  const cover = (name) => `https://lh3.googleusercontent.com/${name}=w60-h60-l90-rj`;
  const base = model();
  const withThumbs = {
    ...base,
    rowArt: true,
    session: { ...base.session, player: { ...base.session.player, queue: base.session.player.queue.map((item) => ({ ...item, thumbnail: cover(item.videoId) })) } },
    playlists: app.entriesFor(library.map((list) => ({ ...list, thumbnail: cover(list.id) })), new Set(['PL1']), new Map([['PL1', { ...songsOfPL1, tracks: songsOfPL1.tracks.map((track) => ({ ...track, thumbnail: cover(track.videoId) })) }]]), english),
  };
  const screen = app.layout(withThumbs, { cols: 90, rows: 44, t: english, paint: plain });
  const text = screen.lines.map(app.stripAnsi);
  const lineOf = (word) => text.findIndex((line) => line.includes(word));
  // A song: its name and length on one row, the artist on the next, and room for the cover before both.
  const song = lineOf('세미콜론의 밤');
  assert.match(text[song], /^ > {6}세미콜론의 밤 +3:42 ⋯$/);
  assert.match(text[song + 1], /^ {8}아티스트 2 +$/);
  assert.equal(text[song + 2].includes('머지 컨플릭트'), true, 'the next song follows two rows down');
  for (const line of text) assert.ok(app.width(line) <= 90);
  // Both rows of a song are the song; ⋯ is on its first row.
  assert.deepEqual(app.actionAt(screen.hits, song, 20), { type: 'row', list: 'queue', index: 0 });
  assert.deepEqual(app.actionAt(screen.hits, song + 1, 20), { type: 'row', list: 'queue', index: 0 });
  assert.deepEqual(app.actionAt(screen.hits, song, 88), { type: 'more', list: 'queue', index: 0 });
  assert.deepEqual(app.actionAt(screen.hits, song + 1, 88), { type: 'row', list: 'queue', index: 0 });
  // A playlist: its arrow and name, the number of songs under it, the play mark on the first row.
  const list = lineOf('▾ 코딩할 때');
  assert.match(text[list], /▾ 코딩할 때 듣는 로파이 +▶ $/);
  assert.match(text[list + 1], /^ {8}곡 42개/);
  assert.deepEqual(app.actionAt(screen.hits, list, 86), { type: 'playAll', list: 'playlists', index: 1 });
  // A song inside it stands a step in, cover and all.
  const inside = lineOf('Second Track');
  assert.match(text[inside], /^ {10}Second Track/);
  // Where the covers go: two rows tall from the line's first row, before its text.
  const at = (row) => screen.rowArt.find((entry) => entry.row === row);
  assert.deepEqual(at(song), { row: song, col: 3, url: cover('vid2') });
  assert.deepEqual(at(list), { row: list, col: 3, url: cover('PL1') });
  assert.deepEqual(at(inside), { row: inside, col: 5, url: cover('t2') });
  assert.ok(screen.rowArt.every((entry) => entry.row + 2 <= 41), 'a cover is only drawn where both of its rows are on screen');
  // Half as many lines fit, and nothing is lost at the bottom.
  const short = app.layout(withThumbs, { cols: 90, rows: 24, t: english, paint: plain });
  assert.equal(short.lines.length, 24);
  assert.ok(short.rowArt.length > 0 && short.rowArt.every((entry) => entry.row + 2 <= 21));
  // Without it, nothing changes: one row per line and no covers to place.
  const plainRows = app.layout({ ...withThumbs, rowArt: false }, { cols: 90, rows: 44, t: english, paint: plain });
  assert.deepEqual(plainRows.rowArt, []);
  assert.match(app.stripAnsi(plainRows.lines[plainRows.lines.findIndex((line) => line.includes('세미콜론의 밤'))]), /세미콜론의 밤 +아티스트 2 +3:42 ⋯$/);
  // The help screen and the screens before connecting place none.
  assert.deepEqual(app.layout({ ...withThumbs, help: true }, { cols: 90, rows: 44, t: english, paint: plain }).rowArt, []);
});

await step('on a narrow screen autoplay and clearing the queue are signs beside "Up next", lit while autoplay is on', () => {
  const base = model();
  const withAutoplay = (autoplay) => ({ ...base, session: { ...base.session, player: { ...base.session.player, autoplay } } });
  const titleOf = (screen) => screen.lines.findIndex((line) => line.includes('Up next'));
  // Wide: the words, as before.
  const wide = app.layout(withAutoplay(true), { cols: 90, rows: 30, t: english, paint: plain });
  assert.match(app.stripAnsi(wide.lines[titleOf(wide)]), /Up next \(5\) +autoplay on {3}clear $/);
  assert.deepEqual(clickOn(wide, 'autoplay on'), { type: 'autoplay' });
  // Narrow: ∞ and ⌫ in their place, each still a button.
  for (const t of [english, korean]) {
    const narrow = app.layout(withAutoplay(true), { cols: 34, rows: 30, t, paint: plain });
    const title = narrow.lines.findIndex((line) => line.includes(t('Up next')));
    const line = app.stripAnsi(narrow.lines[title]);
    assert.match(line, /\) +∞ {3}⌫ $/);
    const columnOf = (sign) => app.width(line.slice(0, line.indexOf(sign)));
    assert.deepEqual(app.actionAt(narrow.hits, title, columnOf('∞')), { type: 'autoplay' });
    assert.deepEqual(app.actionAt(narrow.hits, title, columnOf('⌫')), { type: 'clearQueue' });
    assert.ok(app.width(line) <= 34);
  }
  // Lit (blue) while autoplay is on, dim while it is off.
  const lit = app.layout(withAutoplay(true), { cols: 34, rows: 30, t: english, paint: colored });
  const unlit = app.layout(withAutoplay(false), { cols: 34, rows: 30, t: english, paint: colored });
  assert.ok(lit.lines[titleOf(lit)].includes('\x1b[34m∞'), 'on: blue');
  assert.ok(unlit.lines[titleOf(unlit)].includes('\x1b[2m∞'), 'off: dim');
  // A terminal that does not say how autoplay is set shows no sign for it.
  assert.ok(!app.stripAnsi(app.layout(base, { cols: 34, rows: 30, t: english, paint: plain }).lines.join('\n')).includes('∞'));
});

await step('approving the Chrome extension is never a click', () => {
  const screen = app.layout(screens.pairing, { cols: 90, rows: 30, t: english, paint: plain });
  assert.match(app.stripAnsi(screen.lines[29]), /y allow {3}n deny {3}q quit/);
  assert.deepEqual(screen.hits.map((entry) => entry.action), [{ type: 'key', key: 'q' }], 'only quitting can be clicked');
  for (let row = 0; row < 30; row++) {
    for (let col = 0; col < 90; col++) {
      const action = app.actionAt(screen.hits, row, col);
      assert.ok(action === null || (action.type === 'key' && action.key === 'q'), `row ${row}, column ${col}`);
    }
  }
});

await step('all by mouse: "menu" at the top, and ⋯ on every song', () => {
  const screen = app.layout(screens['playlist open'], { cols: 90, rows: 34, t: english, paint: plain });
  assert.deepEqual(clickOn(screen, 'menu'), { type: 'menu' });
  // ⋯ ends a song's line, in the queue and inside a playlist; a playlist's own line keeps its play mark.
  const more = (text) => {
    const row = screen.lines.findIndex((line) => line.includes(text));
    const line = app.stripAnsi(screen.lines[row]);
    assert.ok(line.endsWith('⋯'), `no ⋯ on: ${line}`);
    return app.actionAt(screen.hits, row, app.width(line) - 1);
  };
  assert.deepEqual(more('Type Error'), { type: 'more', list: 'queue', index: 2 });
  assert.deepEqual(more('Second Track'), { type: 'more', list: 'playlists', index: 3 });
  const listRow = screen.lines.findIndex((line) => line.includes('▾ 코딩할 때'));
  assert.ok(!app.stripAnsi(screen.lines[listRow]).includes('⋯'));
  for (const line of screen.lines) assert.ok(app.width(app.stripAnsi(line)) <= 90);

  // An open menu takes the place of the lists; each line presses its key.
  const items = [{ label: 'Play', key: 'enter' }, { label: 'Add to a playlist…', key: 'A' }, { label: 'Close', key: '' }];
  const open = app.layout({ ...screens.playing, menu: { title: 'Type Error', items, cursor: 1 } }, { cols: 90, rows: 30, t: english, paint: plain });
  const text = open.lines.map(app.stripAnsi).join('\n');
  assert.match(text, /Type Error\n\s+Play\s*\n >\s+Add to a playlist…/);
  assert.ok(!text.includes('Playlists'), 'the lists make room for the menu');
  assert.deepEqual(clickOn(open, 'Add to a playlist…'), { type: 'pick', index: 1 });
  assert.deepEqual(clickOn(open, 'Close'), { type: 'pick', index: 2 });
  assert.match(app.stripAnsi(open.lines[29]), /esc close/);
  // On a narrow screen the lyrics would take the lists' place; a menu comes first.
  const withLyrics = { ...screens.playing, lyrics: { status: 'ready', text: 'la la', source: '' }, menu: { title: 'menu', items, cursor: 0 } };
  assert.match(app.layout(withLyrics, { cols: 60, rows: 30, t: english, paint: plain }).lines.map(app.stripAnsi).join('\n'), /Add to a playlist…/);
});

await step('clicks: search filters and results', () => {
  const screen = app.layout(screens['results filtered'], { cols: 100, rows: 30, t: korean, paint: plain });
  assert.deepEqual(clickOn(screen, '전체   노래'), { type: 'filter', index: -1 }); // the filter line, not "전체 반복" in the controls
  assert.deepEqual(clickOn(screen, ' 노래 ', 1), { type: 'filter', index: 0 });
  assert.deepEqual(clickOn(screen, ' 앨범 ', 1), { type: 'filter', index: 2 });
  assert.deepEqual(clickOn(screen, '검색된 노래'), { type: 'row', list: 'results', index: 0 });
  assert.deepEqual(clickOn(screen, 'Night Shift'), { type: 'row', list: 'results', index: 2 });
});

await step('on the help screen, or before connecting, only the key hints are clickable', () => {
  for (const name of ['help', 'waiting', 'pairing', 'port in use']) {
    const screen = app.layout(screens[name], { cols: 90, rows: 30, t: english, paint: plain });
    assert.ok(screen.hits.every((entry) => entry.row === 29 && entry.action.type === 'key'), name);
  }
});

await step('mouse reports are read; releases, drags and other buttons are ignored', () => {
  assert.deepEqual(app.parseKeys('\x1b[<0;12;5M'), [{ mouse: 'press', row: 4, col: 11 }]);
  assert.deepEqual(app.parseKeys('\x1b[<0;12;5m'), [{ mouse: 'release', row: 4, col: 11 }], 'a release is not a click');
  assert.deepEqual(app.parseKeys('\x1b[<64;3;9M\x1b[<65;3;9M'), [{ mouse: 'wheelUp', row: 8, col: 2 }, { mouse: 'wheelDown', row: 8, col: 2 }]);
  assert.deepEqual(app.parseKeys('\x1b[<2;1;1M\x1b[<1;1;1M\x1b[<2;1;1m\x1b[<34;4;4M'), [], 'right button, middle button, their release, a drag with the right button');
  // Dragging: the pointer moving with the left button held, then the button coming up.
  assert.deepEqual(app.parseKeys('\x1b[<0;4;5M\x1b[<32;9;5M\x1b[<32;20;6M\x1b[<0;20;6m'), [
    { mouse: 'press', row: 4, col: 3 },
    { mouse: 'drag', row: 4, col: 8 },
    { mouse: 'drag', row: 5, col: 19 },
    { mouse: 'release', row: 5, col: 19 },
  ]);
  assert.deepEqual(app.parseKeys('\x1b[<4;7;2M'), [{ mouse: 'press', row: 1, col: 6 }], 'a click with Shift held is still a click');
  assert.deepEqual(app.parseKeys('q\x1b[<0;1;1Mn'), [{ char: 'q' }, { mouse: 'press', row: 0, col: 0 }, { char: 'n' }]);
  assert.ok(!app.parseKeys('\x1b[<0;99999;1M').some((key) => 'mouse' in key), 'a report with absurd numbers is not a click');
  assert.ok(!app.parseKeys('\x1b[<0;1;').some((key) => 'mouse' in key), 'a cut-off report is not a click');
});

await step('the older mouse report is read as a click, never as key presses', () => {
  const x10 = (button, col, row) => '\x1b[M' + String.fromCharCode(button + 32, col + 32, row + 32);
  assert.deepEqual(app.parseKeys(x10(0, 12, 5)), [{ mouse: 'press', row: 4, col: 11 }]);
  assert.deepEqual(app.parseKeys(x10(3, 12, 5)), [{ mouse: 'release', row: 4, col: 11 }], 'a release');
  assert.deepEqual(app.parseKeys(x10(64, 3, 9) + x10(65, 3, 9)), [{ mouse: 'wheelUp', row: 8, col: 2 }, { mouse: 'wheelDown', row: 8, col: 2 }]);
  assert.deepEqual(app.parseKeys(x10(2, 1, 1) + x10(34, 4, 4)), [], 'right button, and a drag with it');
  assert.deepEqual(app.parseKeys(x10(32, 4, 4)), [{ mouse: 'drag', row: 3, col: 3 }], 'a drag with the left button');
  // Button 0 is a space, and columns can be the letters n, p, q: none of them may act as keys.
  for (const report of [x10(0, 78, 80), x10(0, 81, 1), x10(3, 78, 78)]) {
    assert.ok(!app.parseKeys(report).some((key) => 'char' in key || 'name' in key), JSON.stringify(report));
  }
  assert.deepEqual(app.parseKeys('n' + x10(0, 1, 1) + 'p'), [{ char: 'n' }, { mouse: 'press', row: 0, col: 0 }, { char: 'p' }]);
  assert.deepEqual(app.parseKeys('\x1b[M n'), [], 'a cut-off report is dropped whole');
});

await step('lists use the room there is: an opened playlist is not cut off while lines stay empty', () => {
  // Few songs in the queue: the playlists get the rest of the screen.
  assert.deepEqual(app.listHeights(24, false, false, 1, 7), { queue: 1, playlists: 8, results: 0 });
  assert.deepEqual(app.listHeights(24, false, false, 0, 3), { queue: 1, playlists: 8, results: 0 });
  // A long queue and few playlists: the queue gets the rest.
  assert.deepEqual(app.listHeights(24, false, false, 40, 2), { queue: 7, playlists: 2, results: 0 });
  // Both long: half each.
  assert.deepEqual(app.listHeights(24, false, false, 40, 40), { queue: 4, playlists: 5, results: 0 });
  for (const rows of [10, 16, 24, 40]) {
    for (const [queue, lists] of [[0, 0], [1, 30], [30, 1], [30, 30], [3, 3]]) {
      const heights = app.listHeights(rows, false, false, queue, lists);
      assert.ok(heights.queue >= 1 && heights.playlists >= 2, `${rows} rows, ${queue}/${lists}: ${JSON.stringify(heights)}`);
      assert.ok(heights.queue + heights.playlists <= Math.max(4, rows - 15), 'more lines than the screen has');
    }
  }
  const shortQueue = model({
    session: session('connected', { player: player({ queue: player().queue.slice(0, 3) }) }),
    focus: 'playlists',
    playlists: app.entriesFor([...library, { id: 'PL2', title: '집중 모드', subtitle: '곡 18개', thumbnail: null }], new Set(['LM', 'PL1']), new Map([['LM', songsOfPL1], ['PL1', songsOfPL1]]), english),
  });
  // Nine lines of playlists (two opened, with their songs and notes) fit a 26-line screen next to a one-song queue.
  const text = app.render(shortQueue, { cols: 80, rows: 26, t: english, paint: plain }).join('\n');
  for (const expected of ['▾ 좋아요 표시한 음악', '▾ 코딩할 때 듣는 로파이', 'Second Track', '▸ 집중 모드']) assert.ok(text.includes(expected), `cut off: ${expected}`);
});

// --------------------------------------------------------------- cover

await step('the cover gets room beside the song when asked for and there is space', () => {
  const withCover = model({ art: true, session: session('connected', { player: player({ track: { ...player().track, thumbnail: 'https://lh3.googleusercontent.com/x=w256-h256' } }) }) });
  const screen = app.layout(withCover, { cols: 100, rows: 30, t: english, paint: plain });
  assert.deepEqual(screen.art, { row: 1, col: 1, rows: 6, cols: 12 });
  for (let row = screen.art.row; row < screen.art.row + screen.art.rows; row++) {
    assert.equal(screen.lines[row].slice(0, 13).trim(), '', `line ${row} writes over the cover`);
  }
  assert.ok(screen.lines[2].slice(13).includes('▶ 새벽 코딩'), 'the song moves to the right of the cover');
  assert.deepEqual(clickOn(screen, '||'), { type: 'toggle' }, 'clicks follow the shifted layout');
  assert.ok(screen.lines.every((line) => app.width(app.stripAnsi(line)) <= 100));

  assert.equal(app.layout(withCover, { cols: 60, rows: 30, t: english, paint: plain }).art, null, 'too narrow');
  assert.equal(app.layout(withCover, { cols: 100, rows: 12, t: english, paint: plain }).art, null, 'too short');
  assert.equal(app.layout({ ...withCover, art: false }, { cols: 100, rows: 30, t: english, paint: plain }).art, null, 'not asked for');
  assert.equal(app.layout(model({ art: true }), { cols: 100, rows: 30, t: english, paint: plain }).art, null, 'the song has no picture');
  assert.equal(app.layout({ ...withCover, help: true }, { cols: 100, rows: 30, t: english, paint: plain }).art, null, 'the help screen has none');
});

await step('covers come only from Google artwork servers, and only real images are shown', () => {
  for (const ok of ['https://lh3.googleusercontent.com/abc=w256-h256', 'https://i.ytimg.com/vi/x/hqdefault.jpg', 'https://yt3.ggpht.com/p']) assert.equal(app.isArtUrl(ok), true, ok);
  for (const bad of [
    'http://lh3.googleusercontent.com/a',
    'https://googleusercontent.com.evil.example/a',
    'https://evil.example/lh3.googleusercontent.com/a',
    'https://notytimg.com/a',
    'https://user@i.ytimg.com/a',
    'https://i.ytimg.com:8443/a',
    'file:///etc/passwd',
    'https://127.0.0.1/a',
    '',
  ]) {
    assert.equal(app.isArtUrl(bad), false, bad);
  }
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
  for (const image of [jpeg, png, webp]) assert.equal(app.looksLikeImage(image), true);
  for (const other of [Buffer.from('<html><script>alert(1)</script></html>'), Buffer.from('\x1b]0;title\x07 not an image at all'), Buffer.alloc(4), Buffer.alloc(0)]) {
    assert.equal(app.looksLikeImage(other), false);
  }
  const sequence = app.itermImage(jpeg, 12, 6);
  assert.ok(sequence.startsWith('\x1b]1337;File=inline=1;width=12;height=6;preserveAspectRatio=1:') && sequence.endsWith('\x07'));
  assert.match(sequence.slice(sequence.indexOf(':') + 1, -1), /^[A-Za-z0-9+/=]+$/, 'the picture travels as base64 only');
});

await step('kitty, Ghostty and Rex get the cover as a PNG, from the same servers', () => {
  // The address's own options choose the format: the same picture, as a PNG, at most 256 pixels.
  assert.equal(app.pngArtUrl('https://lh3.googleusercontent.com/abc=w544-h544-l90-rj'), 'https://lh3.googleusercontent.com/abc=w256-h256-l90-rp');
  assert.equal(app.pngArtUrl('https://yt3.googleusercontent.com/abc=w120-h120-l90-rj'), 'https://yt3.googleusercontent.com/abc=w120-h120-l90-rp');
  assert.equal(app.pngArtUrl('https://lh3.googleusercontent.com/abc=s1200'), 'https://lh3.googleusercontent.com/abc=s256-rp');
  assert.equal(app.pngArtUrl('https://lh3.googleusercontent.com/abc=w256-h256-rp'), 'https://lh3.googleusercontent.com/abc=w256-h256-rp');
  for (const url of ['https://lh3.googleusercontent.com/abc=w544-h544-l90-rj', 'https://yt3.ggpht.com/x=s88-c-k']) assert.equal(app.isArtUrl(app.pngArtUrl(url)), true, url);
  // No options to change, or not an artwork address at all: no PNG to ask for.
  for (const none of ['https://i.ytimg.com/vi/x/hqdefault.jpg', 'https://yt3.ggpht.com/p', 'https://lh3.googleusercontent.com/abc=w10&h=1', 'https://lh3.googleusercontent.com/a=w1?x=1', 'https://evil.example/abc=w544-rj', 'http://lh3.googleusercontent.com/abc=w1', '']) {
    assert.equal(app.pngArtUrl(none), null, none);
  }
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9000, 7)]);
  assert.equal(app.looksLikePng(png), true);
  assert.equal(app.looksLikePng(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1])), false, 'a JPEG is refused');

  // Sent in pieces of at most 4096 characters; only the last says it is the last; the terminal is asked not to answer.
  const sequence = app.kittyImage(png, 12);
  const pieces = sequence.split('\x1b\\').filter(Boolean);
  assert.ok(pieces.length >= 3);
  // Only the width is given, so the terminal keeps the picture's shape.
  assert.ok(pieces[0].startsWith('\x1b_Ga=T,f=100,c=12,C=1,q=2,m=1;'));
  for (const [index, piece] of pieces.entries()) {
    const [keys, data] = piece.slice(3).split(';');
    assert.match(keys, /q=2/, 'no answer wanted: it would arrive as key presses');
    assert.match(keys, index === pieces.length - 1 ? /m=0$/ : /m=1$/);
    assert.ok(data.length <= 4096);
    assert.match(data, /^[A-Za-z0-9+/=]+$/, 'the picture travels as base64 only');
  }
  assert.equal(Buffer.from(pieces.map((piece) => piece.split(';')[1]).join(''), 'base64').equals(png), true);
});

await step('drawing pictures: the iTerm2 way writes around a picture that is there; the kitty way takes all down and draws again', () => {
  const lines = ['head', '   12345678 one', '   12345678 two', 'tail'];
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const cover = { url: 'https://lh3.googleusercontent.com/a=w60', row: 1, col: 3, rows: 2, cols: 4, data: jpeg };
  const image = '\x1b]1337;File=inline=1;width=4;height=2;preserveAspectRatio=1:';

  // iTerm2: the first time, every line whole, then the picture at its place.
  const first = app.paintScreen('iterm', lines, [cover], new Map());
  assert.ok(first.output.includes('\x1b[2;1H   12345678 one\x1b[K') && first.output.includes('\x1b[3;1H   12345678 two\x1b[K'));
  assert.ok(first.output.indexOf(`\x1b[2;4H${image}`) > first.output.indexOf('\x1b[4;1Htail'), 'the picture is drawn after the text');
  assert.ok(!first.output.includes('\x1b[2J'));
  // Again with nothing changed: the picture is not sent, and its cells are written around.
  const again = app.paintScreen('iterm', lines, [cover], first.shown);
  assert.ok(!again.output.includes('\x1b]1337'), 'a picture that is there is not sent again');
  assert.ok(again.output.includes('\x1b[2;1H   \x1b[2;8H5678 one\x1b[K') && again.output.includes('\x1b[3;1H   \x1b[3;8H5678 two\x1b[K'), 'its four columns are left alone');
  assert.ok(again.output.includes('\x1b[1;1Hhead\x1b[K') && again.output.includes('\x1b[4;1Htail\x1b[K'));
  // Another picture at the same place, or the same one moved: the lines whole again, then the picture.
  const other = app.paintScreen('iterm', lines, [{ ...cover, url: 'https://lh3.googleusercontent.com/b=w60' }], first.shown);
  assert.ok(other.output.includes('\x1b[2;1H   12345678 one\x1b[K') && other.output.includes(`\x1b[2;4H${image}`));
  const moved = app.paintScreen('iterm', lines, [{ ...cover, row: 2 }], first.shown);
  assert.ok(moved.output.includes('\x1b[2;1H   12345678 one\x1b[K'), 'the row it left is written whole, which erases it there');
  assert.ok(moved.output.includes(`\x1b[3;4H${image}`));
  // Gone: its lines are written whole; nothing is sent.
  const gone = app.paintScreen('iterm', lines, [], first.shown);
  assert.ok(gone.output.includes('\x1b[2;1H   12345678 one\x1b[K') && !gone.output.includes('\x1b]1337'));
  assert.equal(gone.shown.size, 0);
  // After a resize nothing on screen is trusted.
  const resized = app.paintScreen('iterm', lines, [cover], first.shown, true);
  assert.ok(resized.output.startsWith('\x1b[2J') && resized.output.includes(`\x1b[2;4H${image}`));

  // kitty: text and pictures are apart. The text is always whole; pictures are sent only when they change, all of them.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 1)]);
  const two = [{ ...cover, data: png }, { ...cover, url: 'https://lh3.googleusercontent.com/c=w60', row: 3, rows: 1, data: png }];
  const drawn = app.paintScreen('kitty', lines, two, new Map());
  assert.ok(drawn.output.startsWith('\x1b_Ga=d,d=A,q=2'));
  assert.equal(drawn.output.split('\x1b_Ga=T').length - 1, 2);
  assert.ok(drawn.output.includes('\x1b[2;4H\x1b_Ga=T,f=100,c=4,C=1,q=2') && drawn.output.includes('\x1b[4;4H\x1b_Ga=T'));
  const still = app.paintScreen('kitty', lines, two, drawn.shown);
  assert.ok(!still.output.includes('\x1b_G'), 'nothing about pictures while they stay');
  assert.ok(still.output.includes('\x1b[2;1H   12345678 one\x1b[K'));
  const fewer = app.paintScreen('kitty', lines, two.slice(0, 1), drawn.shown);
  assert.ok(fewer.output.startsWith('\x1b_Ga=d,d=A,q=2') && fewer.output.split('\x1b_Ga=T').length - 1 === 1);
  // A terminal without pictures: only the text.
  const none = app.paintScreen('none', lines, two, new Map());
  assert.ok(!none.output.includes('\x1b_G') && !none.output.includes('\x1b]1337') && none.shown.size === 0);
});

await step('which terminals show covers', () => {
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'iTerm.app' }), 'iterm');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'WezTerm' }), 'iterm');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'Apple_Terminal' }), 'none');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'vscode' }), 'none');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'iTerm.app', TMUX: '/tmp/tmux-1/default,1,0' }), 'none', 'not inside tmux');
  assert.equal(app.artMode('off', { TERM_PROGRAM: 'iTerm.app' }), 'none');
  assert.equal(app.artMode('on', { TERM_PROGRAM: 'vscode' }), 'iterm', 'it can be turned on by hand');
  // kitty's way of drawing: kitty itself, Ghostty, Rex.
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'rex', TERM: 'xterm-256color' }), 'kitty');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'ghostty', TERM: 'xterm-ghostty' }), 'kitty');
  assert.equal(app.artMode(undefined, { TERM: 'xterm-kitty', KITTY_WINDOW_ID: '1' }), 'kitty');
  assert.equal(app.artMode('on', { TERM_PROGRAM: 'rex' }), 'kitty');
  assert.equal(app.artMode('off', { TERM_PROGRAM: 'rex' }), 'none');
  assert.equal(app.artMode(undefined, { TERM_PROGRAM: 'rex', TMUX: '/tmp/tmux-1/default,1,0' }), 'none', 'not inside tmux');
  assert.equal(app.artMode('kitty', { TERM_PROGRAM: 'Apple_Terminal' }), 'kitty', 'or chosen by name');
});

await step('a playlist shows an arrow; opened, its songs are listed one step in', () => {
  const closed = app.render(screens['playlists focused'], { cols: 90, rows: 30, t: english, paint: plain }).join('\n');
  assert.ok(closed.includes('▸ 코딩할 때 듣는 로파이'), 'a closed playlist should show ▸');
  assert.ok(!closed.includes('Second Track'));
  assert.ok(closed.includes('enter open/play   P play playlist'), 'the keys for playlists are not shown');

  const lines = app.render(screens['playlist open'], { cols: 90, rows: 30, t: english, paint: plain });
  const text = lines.join('\n');
  assert.ok(text.includes('▾ 코딩할 때 듣는 로파이'), 'an open playlist should show ▾');
  const playlistLine = lines.find((line) => line.includes('▾ 코딩할 때'));
  const songLine = lines.find((line) => line.includes('Second Track'));
  assert.ok(songLine.indexOf('Second Track') > playlistLine.indexOf('코딩할 때'), 'songs must be indented under their playlist');
  assert.match(songLine, /Second Track\s+Singer Two\s+4:10/);
  assert.ok(text.includes('Only the first 2 songs are shown'));
  assert.ok(lines.find((line) => line.includes('첫 번째 곡')).startsWith(' > '), 'the cursor should be on the first song');

  const loading = app.render(screens['playlist loading'], { cols: 90, rows: 30, t: english, paint: plain }).join('\n');
  assert.ok(loading.includes('▾ 좋아요 표시한 음악') && loading.includes('Loading songs…'));
  assert.equal(playlistEntries(['LM'], new Map(), korean)[1].title, '곡을 불러오는 중…');
});

await step('laying out lists: songs, playlists that open, albums that only play, and messages', () => {
  const entries = app.entriesFor(found, new Set(['PLfound', 'OLAK5']), new Map([['PLfound', { status: 'ready', tracks: [], hasMore: false }]]), english);
  assert.deepEqual(entries.map((e) => [e.kind, e.videoId ?? null, e.playlistId ?? null, e.open ?? null]), [
    ['song', 's1', null, null],
    ['list', null, 'PLfound', true],
    ['note', null, 'PLfound', null],
    ['album', null, 'OLAK5', null], // cannot be opened, even if asked
  ]);
  assert.equal(entries[2].title, 'This playlist has no songs.');
  const failed = app.entriesFor(library, new Set(['PL1']), new Map([['PL1', { status: 'error', error: 'The request to YouTube Music failed.' }]]), english);
  assert.deepEqual(failed.map((e) => e.kind), ['list', 'list', 'note']);
  const open = playlistEntries(['PL1']);
  assert.deepEqual(open.map((e) => e.kind), ['list', 'list', 'track', 'track', 'note']);
  assert.deepEqual(open[2], { kind: 'track', title: songsOfPL1.tracks[0].title, detail: '가수 하나', trailing: '3:01', videoId: 't1', playlistId: 'PL1' });
});

await step('search results show the filters, with the applied one highlighted', () => {
  const none = app.render(model({ results: searchResults, focus: 'results', filters }), { cols: 100, rows: 30, t: english, paint: colored });
  const noneLine = none.find((line) => app.stripAnsi(line).includes('노래'));
  assert.ok(noneLine.includes('\x1b[7m All \x1b[27m'), '"All" should be highlighted when no filter is applied');
  const filtered = app.render(screens['results filtered'], { cols: 100, rows: 30, t: korean, paint: colored });
  const line = filtered.find((l) => app.stripAnsi(l).includes('동영상'));
  assert.ok(line.includes('\x1b[7m 앨범 \x1b[27m'), 'the applied filter is not highlighted');
  assert.ok(!line.includes('\x1b[7m 전체 \x1b[27m'));
  assert.ok(app.stripAnsi(line).startsWith('    전체   노래   동영상   앨범'));
  const text = filtered.map(app.stripAnsi).join('\n');
  assert.ok(text.includes('▸ 집중할 때 듣는 재생목록'), 'a playlist result should be openable');
  assert.ok(!text.includes('▸ Night Shift') && text.includes('Night Shift'), 'an album result is not openable');
  assert.ok(text.includes('f 필터'));
  const narrow = app.render(screens['results filtered'], { cols: 30, rows: 20, t: korean, paint: plain });
  assert.ok(narrow.every((l) => app.width(l) <= 30));
});

// ------------------------------------------------- pages and the playlist question

const nightShift = {
  id: 'MPREb_night12345', title: 'Night Shift', subtitle: 'The Blue Cats • Album • 2025', thumbnail: null, playlistId: 'OLAK5uy_night', round: false,
  shelves: [
    { title: '', items: [
      { kind: 'song', videoId: 'trk_000001', title: '새벽 코딩', subtitle: '파란 고양이 밴드', trailing: '3:41', inList: true, number: 1, thumbnail: null, playlistId: null, pageId: null },
      { kind: 'song', videoId: 'trk_000002', title: 'Second Shift', subtitle: 'The Blue Cats', trailing: '4:10', inList: true, number: 2, thumbnail: null, playlistId: null, pageId: null },
    ] },
    { title: 'More from The Blue Cats', items: [
      { kind: 'album', pageId: 'MPREb_dayjob12', playlistId: 'OLAK5uy_dayjob', title: 'Day Job', subtitle: 'Album • 2023', thumbnail: null, videoId: null, trailing: '', inList: false, number: null },
      { kind: 'album', pageId: 'MPREb_noplay12', playlistId: null, title: 'An album with no play button', subtitle: 'Album', thumbnail: null, videoId: null, trailing: '', inList: false, number: null },
      { kind: 'artist', pageId: 'UCabcdefghijklmnopqrstuv', title: '파란 고양이 밴드', subtitle: 'Artist', thumbnail: null, videoId: null, playlistId: null, trailing: '', inList: false, number: null },
      { kind: 'playlist', playlistId: 'PL1', title: 'Focus Mix', subtitle: 'Playlist', thumbnail: null, videoId: null, pageId: null, trailing: '', inList: false, number: null },
      { kind: 'song', videoId: 'other_00001', title: 'A song outside the album', subtitle: 'Song • Someone', trailing: '', inList: false, number: null, thumbnail: null, playlistId: null, pageId: null },
    ] },
  ],
};
const pageModel = (overrides = {}, open = []) =>
  model({ focus: 'page', cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0, page: 0 }, page: { title: 'Browse › Home › Night Shift', entries: app.pageEntries(nightShift, new Set(open), new Map([['PL1', songsOfPL1]]), english), status: 'ready' }, ...overrides });
const chooserModel = (overrides = {}) =>
  model({ chooser: { title: 'Add "새벽 코딩" to a playlist', choices: [{ title: 'Lo-fi for Coding', detail: '42 songs' }, { title: '집중 모드', detail: '트랙 18개' }, { title: 'A playlist with a very long name that will not fit on one line of a narrow terminal', detail: '7 songs' }], cursor: 1, loading: false }, ...overrides });

await step('a page is laid out as shelves; an album\'s songs are numbered and stay inside it; playlists open in place', () => {
  const entries = app.pageEntries(nightShift, new Set(), new Map(), english);
  assert.deepEqual(entries.map((e) => [e.kind, e.title, e.number, e.videoId || e.pageId || '', e.playlistId || '']), [
    ['song', '새벽 코딩', 1, 'trk_000001', 'OLAK5uy_night'],
    ['song', 'Second Shift', 2, 'trk_000002', 'OLAK5uy_night'],
    ['shelf', 'More from The Blue Cats', undefined, '', ''],
    ['album', 'Day Job', undefined, 'MPREb_dayjob12', 'OLAK5uy_dayjob'],
    ['album', 'An album with no play button', undefined, 'MPREb_noplay12', ''],
    ['artist', '파란 고양이 밴드', undefined, 'UCabcdefghijklmnopqrstuv', ''],
    ['list', 'Focus Mix', undefined, '', 'PL1'],
    ['song', 'A song outside the album', undefined, 'other_00001', ''],
  ]);
  const opened = app.pageEntries(nightShift, new Set(['PL1']), new Map([['PL1', songsOfPL1]]), english);
  assert.deepEqual(opened.slice(6, 10).map((e) => [e.kind, e.open ?? null]), [['list', true], ['track', null], ['track', null], ['note', null]]);
  assert.deepEqual(app.browseEntries(korean).map((e) => [e.kind, e.pageId, e.title]), [['place', 'home', '홈'], ['place', 'charts', '차트'], ['place', 'new', '새 앨범'], ['place', 'history', '최근 들은 곡']]);
});

await step('an open page takes the place of the lists: its path, numbers, where each line leads, and what a click does', () => {
  const screen = app.layout(pageModel(), { cols: 100, rows: 30, t: english, paint: plain });
  const text = screen.lines.join('\n');
  assert.ok(!text.includes('Up next') && !text.includes('Playlists'));
  const title = screen.lines.findIndex((line) => line.includes('Browse › Home › Night Shift'));
  assert.ok(title > 0 && screen.lines[title].includes('‹'));
  assert.match(screen.lines[title + 1], /^ > {3}1\. 새벽 코딩 .* 3:41 ⋯$/);
  assert.match(screen.lines[title + 3], /^ More from The Blue Cats$/);
  assert.match(screen.lines[title + 4], /Day Job .* ▶ +$/, 'an album that can be played shows the play mark');
  assert.match(screen.lines[title + 5], /An album with no play button .* › +$/);
  assert.match(screen.lines[title + 6], /파란 고양이 밴드 .* › +$/);
  assert.match(screen.lines[title + 7], /▸ Focus Mix .* ▶ +$/);
  assert.ok(screen.lines.at(-1).includes('esc back') && screen.lines.at(-1).includes('A add to playlist'));
  // Clicks: back on the mark before the path; a song; the title of a shelf does nothing; an album's play mark.
  assert.deepEqual(app.actionAt(screen.hits, title, 1), { type: 'back' });
  assert.equal(app.actionAt(screen.hits, title, 20), null);
  assert.deepEqual(app.actionAt(screen.hits, title + 2, 20), { type: 'row', list: 'page', index: 1 });
  assert.equal(app.actionAt(screen.hits, title + 3, 20), null);
  assert.deepEqual(app.actionAt(screen.hits, title + 4, 20), { type: 'row', list: 'page', index: 3 });
  assert.deepEqual(app.actionAt(screen.hits, title + 4, 97), { type: 'playAll', list: 'page', index: 3 });
  assert.deepEqual(app.actionAt(screen.hits, title + 5, 97), { type: 'row', list: 'page', index: 4 }, 'no play mark, so the whole line opens the album');
  // A search comes first; closing it brings the page back.
  const searching = app.layout(pageModel({ results: searchResults, focus: 'results' }), { cols: 100, rows: 30, t: english, paint: plain }).lines.join('\n');
  assert.ok(searching.includes('Search results') && !searching.includes('Night Shift ›') && !searching.includes('More from The Blue Cats'));
  const said = (page) => app.layout(pageModel({ page }), { cols: 100, rows: 30, t: korean, paint: plain }).lines.join('\n');
  assert.ok(said({ title: '둘러보기 › 홈', entries: [], status: 'loading' }).includes('불러오는 중…'));
  assert.ok(said({ title: '둘러보기 › 홈', entries: [], status: 'error', error: 'YouTube Music에 보낸 요청이 실패했습니다.' }).includes('요청이 실패했습니다'));
  assert.ok(said({ title: '둘러보기 › 홈', entries: [], status: 'ready' }).includes('아직 아무것도 없습니다.'));
});

await step('"add to which playlist?" shows the playlists; a click or Enter picks one; nothing else is clickable', () => {
  const screen = app.layout(chooserModel(), { cols: 90, rows: 24, t: english, paint: plain });
  const title = screen.lines.findIndex((line) => line.includes('Add "새벽 코딩" to a playlist'));
  assert.ok(title > 0);
  assert.match(screen.lines[title + 1], /^ {3}Lo-fi for Coding .* 42 songs +$/);
  assert.match(screen.lines[title + 2], /^ > 집중 모드 .* 트랙 18개 +$/);
  assert.equal(screen.lines.at(-1).trim(), 'enter add   ↑↓ choose   esc cancel');
  assert.deepEqual(app.actionAt(screen.hits, title + 1, 10), { type: 'choose', index: 0 });
  assert.deepEqual(app.actionAt(screen.hits, title + 3, 10), { type: 'choose', index: 2 });
  assert.ok(!screen.lines.join('\n').includes('Up next'));
  assert.ok(app.layout(chooserModel({ chooser: { title: 'Add', choices: [], cursor: 0, loading: true } }), { cols: 90, rows: 24, t: english, paint: plain }).lines.join('\n').includes('Loading…'));
  assert.ok(app.layout(chooserModel({ chooser: { title: 'Add', choices: [], cursor: 0, loading: false } }), { cols: 90, rows: 24, t: english, paint: plain }).lines.join('\n').includes('no playlist to add to'));
});

await step('the queue title offers autoplay and clearing, only when they apply', () => {
  const at = (overrides, cols = 90) => {
    const screen = app.layout(model({ session: session('connected', { player: player(overrides) }) }), { cols, rows: 24, t: english, paint: plain });
    const row = screen.lines.findIndex((line) => line.includes('Up next'));
    return { screen, row, line: screen.lines[row] };
  };
  const on = at({ autoplay: true });
  assert.match(on.line, /^ Up next \(5\) +autoplay on +clear +$/);
  assert.deepEqual(app.actionAt(on.screen.hits, on.row, on.line.indexOf('autoplay on') + 2), { type: 'autoplay' });
  assert.deepEqual(app.actionAt(on.screen.hits, on.row, on.line.indexOf('clear') + 1), { type: 'clearQueue' });
  assert.deepEqual(app.actionAt(on.screen.hits, on.row, 5), { type: 'focus', list: 'queue' });
  assert.ok(at({ autoplay: false }).line.includes('autoplay off'));
  // The page does not say (limited mode, an older Chrome extension): no autoplay switch.
  assert.ok(!at({ autoplay: null }).line.includes('autoplay'));
  assert.ok(!at({}).line.includes('autoplay'));
  // Only what autoplay suggests is left: nothing to clear.
  const suggestionsOnly = at({ autoplay: true, queue: player().queue.filter((item) => item.selected || item.automix) });
  assert.ok(suggestionsOnly.line.includes('autoplay on') && !suggestionsOnly.line.includes('clear'));
  // Too narrow for the words: a sign for each. Too narrow even for those: the title alone.
  assert.match(at({ autoplay: true }, 24).line, /^ Up next \(5\) +∞ {3}⌫ $/);
  assert.equal(at({ autoplay: true }, 18).line.trim(), 'Up next (5)');
});

await step('pages, the playlist question and the queue tools fit every terminal size, in both languages', () => {
  const words = { status: 'ready', text: Array.from({ length: 30 }, (_, index) => `가사 line ${index + 1}`).join('\n'), source: 'Source: LyricFind' };
  const variants = [pageModel(), pageModel({ cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0, page: 7 } }, ['PL1']), pageModel({ lyrics: words }), pageModel({ page: { title: '둘러보기 › 홈 › '.repeat(8), entries: app.browseEntries(korean), status: 'ready' } }), chooserModel(), chooserModel({ lyrics: words }), model({ session: session('connected', { player: player({ autoplay: true }) }) }), model({ session: session('connected', { player: player({ autoplay: false }) }), lyrics: words, focus: 'queue' })];
  let checked = 0;
  for (const m of variants) {
    for (const t of [english, korean]) {
      for (const cols of [20, 34, 47, 60, 80, 99, 100, 131, 200]) {
        for (const rows of [6, 12, 24, 50]) {
          for (const paint of [plain, colored]) {
            const screen = app.layout(m, { cols, rows, t, paint });
            assert.equal(screen.lines.length, rows);
            for (const line of screen.lines) {
              const w = app.width(app.stripAnsi(line));
              assert.ok(w <= cols, `${cols}x${rows}: a line is ${w} wide: ${JSON.stringify(app.stripAnsi(line))}`);
              checked++;
            }
            for (const hit of screen.hits) assert.ok((hit.row < rows - 3 || (hit.row === rows - 1 && hit.action.type === 'key')) && hit.from >= 0 && hit.from < cols && hit.to > hit.from, 'a click region is off the screen');
          }
        }
      }
    }
  }
  assert.ok(checked > 20000);
});

await step('pages, playlists to add to, and song links from outside are rebuilt; only our own pages are named', () => {
  for (const good of ['home', 'charts', 'new', 'history', 'MPREb_night12345', 'UCabcdefghijklmnopqrstuv']) assert.equal(app.safePageId(good), good);
  for (const bad of ['FEmusic_home', 'VLPLabc', 'MPREb_x', 'UCshort', 'home ', '../home', 'https://x', '', null, 7, {}, 'constructor']) assert.equal(app.safePageId(bad), '', JSON.stringify(bad));
  const page = app.toPage({
    title: 'Night\u001b[2J Shift', subtitle: 'Album\u202e', thumbnail: 'http://insecure/cover', playlistId: 'OLAK5uy_night', round: 1,
    shelves: [
      { title: 'Songs', items: [{ kind: 'song', videoId: 'trk_000001', title: 'One\u0007', subtitle: 'Band', trailing: '3:41', inList: true, number: 1 }, { kind: 'song', videoId: 'x y' }, { kind: 'song', videoId: 'trk_000002', number: 'two', inList: 'yes' }] },
      { title: 'Rest', items: [{ kind: 'album', pageId: 'UCabcdefghijklmnopqrstuv', title: 'An artist id is not an album' }, { kind: 'artist', pageId: 'UCabcdefghijklmnopqrstuv', title: 'Segfault', playlistId: 'PLignored' }, { kind: 'playlist', playlistId: 'PL ok' }, { kind: 'album', pageId: 'MPREb_dayjob12', playlistId: 'has space' }] },
      { title: 'Nothing usable', items: [null, 5, { kind: 'song' }] },
      'not a shelf',
    ],
  }, 'MPREb_night12345');
  assert.deepEqual([page.id, page.title, page.subtitle, page.thumbnail, page.playlistId, page.round], ['MPREb_night12345', 'Night [2J Shift', 'Album ', null, 'OLAK5uy_night', false]);
  assert.deepEqual(page.shelves.map((shelf) => [shelf.title, shelf.items.map((item) => [item.kind, item.videoId || item.pageId, item.number, item.inList, item.playlistId])]), [
    ['Songs', [['song', 'trk_000001', 1, true, null], ['song', 'trk_000002', null, false, null]]],
    ['Rest', [['artist', 'UCabcdefghijklmnopqrstuv', null, false, null], ['album', 'MPREb_dayjob12', null, false, null]]],
  ]);
  assert.equal(page.shelves[0].items[0].title, 'One ');
  assert.deepEqual(app.toPage('nonsense', 'home'), { id: 'home', title: '', subtitle: '', thumbnail: null, playlistId: null, round: false, shelves: [] });
  assert.deepEqual(app.toAddTargets([{ id: 'PLmine-1', title: 'Lo-fi\u001b[31m', subtitle: '42 songs' }, { id: 'bad id', title: 'Dropped' }, { id: 'PLnotitle' }, null]), [{ id: 'PLmine-1', title: 'Lo-fi [31m', subtitle: '42 songs', thumbnail: null }]);
  assert.deepEqual(app.toAddTargets('nonsense'), []);
  assert.deepEqual(app.toAddResult({ added: true, duplicate: true, keys: ['status'] }), { added: true, duplicate: false, keys: [] });
  assert.deepEqual(app.toAddResult({ added: 'yes', duplicate: true }), { added: false, duplicate: true, keys: [] });
  assert.deepEqual(app.toAddResult(null), { added: false, duplicate: false, keys: [] });
  assert.deepEqual(app.toAddResult({ keys: ['status', 'actions', 'has space', '\u001b[2J', 7, 'x'.repeat(50), 'addToToastAction'] }), { added: false, duplicate: false, keys: ['status', 'actions', 'addToToastAction'] });
  assert.deepEqual(app.toSongLinks({ albumId: 'MPREb_night12345', artistId: 'UCabcdefghijklmnopqrstuv' }, 'song_abc123'), { videoId: 'song_abc123', albumId: 'MPREb_night12345', artistId: 'UCabcdefghijklmnopqrstuv' });
  assert.deepEqual(app.toSongLinks({ albumId: 'UCabcdefghijklmnopqrstuv', artistId: 'javascript:alert(1)' }, 'song_abc123'), { videoId: 'song_abc123', albumId: null, artistId: null });
});

// ------------------------------------------------------------------ lyrics

const words = {
  status: 'ready',
  text: [
    '사무실 불은 열 시에 꺼지고',
    'The office lights went out at ten and nobody noticed that I was still here with one more line to write before the morning',
    '',
    ...Array.from({ length: 30 }, (_, index) => `Line ${index + 4}`),
    '마지막 줄',
  ].join('\n'),
  source: 'Source: LyricFind',
};
const withLyrics = (overrides = {}) => model({ lyrics: words, focus: 'lyrics', cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0 }, ...overrides });

await step('text is wrapped at spaces, inside a word only when it must, and by display width', () => {
  assert.deepEqual(app.wrapText('one two three', 7), ['one two', 'three']);
  assert.deepEqual(app.wrapText('', 10), ['']);
  assert.deepEqual(app.wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(app.wrapText('가나다라마 바사', 6), ['가나다', '라마', '바사']);
  assert.deepEqual(app.wrapText('ok 日本語のうた', 6), ['ok', '日本語', 'のうた']);
  for (const columns of [1, 2, 3, 7, 20]) {
    for (const text of ['The office lights went out at ten', '사무실 불은 열 시에 꺼지고', 'a  b   c', 'x'.repeat(50)]) {
      const lines = app.wrapText(text, columns);
      assert.ok(lines.every((line) => app.width(line) <= Math.max(2, columns)), `${JSON.stringify(text)} at ${columns}`);
      assert.equal(lines.join('').replace(/ /g, ''), text.replace(/ /g, ''), 'no character may be lost');
    }
  }
  assert.equal(app.width(app.stripAnsi(app.padTo(colored.blue('가나'), 10))), 10);
  assert.equal(app.width(app.stripAnsi(app.padTo(colored.blue('가나다라마바'), 5))), 5, 'cut before the wide character that does not fit, then filled up');
});

await step('lyrics are shown with the lists: a section above them when narrow, a column beside them when wide; alone only when the terminal is too short', () => {
  assert.equal(app.lyricsPlacement(model(), 200, 30), null, 'off unless switched on');
  assert.equal(app.lyricsPlacement(withLyrics(), 99, 30), 'stacked');
  assert.equal(app.lyricsPlacement(withLyrics(), 99, 23), 'stacked');
  assert.equal(app.lyricsPlacement(withLyrics(), 100, 30), 'side');
  assert.equal(app.lyricsPlacement(withLyrics(), 100, 12), 'side');
  assert.equal(app.lyricsPlacement(withLyrics({ results: searchResults }), 99, 30), 'stacked', 'a search keeps the lyrics above it');
  assert.equal(app.lyricsPlacement(withLyrics({ results: searchResults }), 100, 30), 'side');
  // Too short for both: the lyrics alone, and a search takes the room back.
  assert.equal(app.lyricsPlacement(withLyrics(), 99, 22), 'only');
  assert.equal(app.lyricsPlacement(withLyrics({ results: searchResults }), 99, 22), null);

  // As in the sidebar: the lyrics are one section, and the queue and the playlists stay under it.
  const narrow = app.layout(withLyrics(), { cols: 80, rows: 30, t: english, paint: plain });
  const text = narrow.lines.join('\n');
  const lineOf = (word) => narrow.lines.findIndex((line) => line.includes(word));
  assert.ok(text.includes('사무실 불은 열 시에 꺼지고'));
  assert.ok(lineOf('Lyrics') > 0 && lineOf('Lyrics') < lineOf('Up next') && lineOf('Up next') < lineOf('Playlists'), 'lyrics, then the queue, then the playlists');
  assert.ok(text.includes('세미콜론의 밤') && text.includes('좋아요 표시한 음악'), 'the lists are still there');
  assert.deepEqual(narrow.lyrics, { start: 0, height: 5, total: 37 });
  assert.match(text, /1–5 of 37/);
  assert.ok(text.includes('L hide lyrics') && !text.includes('L back to lists'));
  assert.deepEqual(app.actionAt(narrow.hits, lineOf('Lyrics') + 1, 30), { type: 'focus', list: 'lyrics' });
  assert.deepEqual(clickOn(narrow, '세미콜론의 밤'), { type: 'row', list: 'queue', index: 0 });
  // With a search open the lyrics stay above the results.
  const searchingNarrow = app.layout(withLyrics({ results: searchResults, focus: 'results' }), { cols: 80, rows: 30, t: english, paint: plain }).lines.join('\n');
  assert.ok(searchingNarrow.indexOf('Lyrics') < searchingNarrow.indexOf('Search results') && searchingNarrow.includes('검색된 노래'));

  // A terminal too short for both gives the lyrics the lists' room, until L is pressed again.
  const short = app.layout(withLyrics(), { cols: 80, rows: 22, t: english, paint: plain });
  const shortText = short.lines.join('\n');
  assert.ok(shortText.includes('Lyrics') && shortText.includes('사무실 불은 열 시에 꺼지고'));
  assert.ok(!shortText.includes('Up next') && !shortText.includes('Playlists'), 'the lists give their room to the lyrics');
  assert.ok(shortText.includes('L back to lists'));
  // The long line continues on the next one instead of being cut.
  const first = short.lines.findIndex((line) => line.includes('The office lights'));
  assert.ok(short.lines[first + 1].includes('morning'), 'a long line must wrap');
  assert.deepEqual(short.lyrics, { start: 0, height: 10, total: 37 });
  assert.match(shortText, /1–10 of 37/);
  assert.deepEqual(app.actionAt(short.hits, 10, 30), { type: 'focus', list: 'lyrics' });

  const wide = app.layout(withLyrics({ focus: 'queue' }), { cols: 120, rows: 24, t: english, paint: plain });
  const title = wide.lines.findIndex((line) => line.includes('Up next'));
  assert.ok(title > 0 && wide.lines[title].includes('│') && wide.lines[title].includes('Lyrics'), 'the lists and the lyrics start on the same line');
  assert.ok(wide.lines.some((line) => line.includes('Playlists')));
  // Columns on screen, not characters: Korean takes two.
  const barOf = (line) => app.width(line.slice(0, line.indexOf('│')));
  const bar = barOf(wide.lines[title]);
  for (const line of wide.lines.slice(title, 21)) assert.equal(barOf(line), bar, 'the dividing line must be straight: ' + JSON.stringify(line));
  // Left of the divider is the queue; right of it, the lyrics.
  assert.deepEqual(app.actionAt(wide.hits, title + 1, 5), { type: 'row', list: 'queue', index: 0 });
  assert.deepEqual(app.actionAt(wide.hits, title + 1, bar + 5), { type: 'focus', list: 'lyrics' });
  assert.equal(app.actionAt(wide.hits, title + 1, bar), null);
  assert.ok(wide.lines.at(-1).includes('L lyrics'));
  assert.ok(app.layout(withLyrics(), { cols: 120, rows: 24, t: english, paint: plain }).lines.at(-1).includes('L hide lyrics'));
  // Search results keep the left part too.
  const searching = app.layout(withLyrics({ results: searchResults, focus: 'results' }), { cols: 120, rows: 24, t: english, paint: plain });
  assert.ok(searching.lines.some((line) => line.includes('Search results') && line.includes('Lyrics')));
});

await step('lyrics scroll no further than their last line, and say when there are none', () => {
  // 22 rows: too short for the lists as well, so the lyrics have the room to themselves.
  const options = { cols: 80, rows: 22, t: english, paint: plain };
  const end = app.layout(withLyrics({ cursor: { queue: 0, playlists: 0, results: 0, lyrics: 9999 } }), options);
  assert.deepEqual(end.lyrics, { start: 27, height: 10, total: 37 });
  assert.ok(end.lines.some((line) => line.includes('마지막 줄')) && end.lines.some((line) => line.includes('Source: LyricFind')));
  assert.match(end.lines.join('\n'), /28–37 of 37/);
  assert.equal(app.layout(withLyrics({ cursor: { queue: 0, playlists: 0, results: 0, lyrics: -5 } }), options).lyrics.start, 0);
  // Short lyrics: nothing to scroll, no range shown.
  const short = app.layout(withLyrics({ lyrics: { status: 'ready', text: 'One\nTwo', source: '' } }), options);
  assert.deepEqual(short.lyrics, { start: 0, height: 10, total: 2 });
  assert.ok(!/ of \d/.test(short.lines.join('\n')));

  const said = (view, t = english) => app.layout(withLyrics({ lyrics: view }), { ...options, t }).lines.join('\n');
  assert.ok(said({ status: 'loading' }).includes('Loading lyrics…'));
  assert.ok(said({ status: 'none' }).includes('No lyrics for this song.'));
  assert.ok(said({ status: 'none' }, korean).includes('이 곡에는 가사가 없습니다.'));
  assert.ok(said({ status: 'error', error: 'The request to YouTube Music failed.' }).includes('The request to YouTube Music failed.'));
  // Nothing of the lyrics shows through the help screen or before connecting.
  assert.equal(app.layout(withLyrics({ help: true }), options).lyrics, null);
  assert.equal(app.layout(withLyrics({ session: session('waiting') }), options).lyrics, null);
});

await step('lyrics fit every terminal size, in both languages and every state', () => {
  const views = [words, { status: 'loading' }, { status: 'none' }, { status: 'error', error: '요청이 실패했습니다. '.repeat(12) }, { status: 'ready', text: 'x'.repeat(500) + '\n' + '가'.repeat(300), source: '' }];
  let checked = 0;
  for (const view of views) {
    for (const extra of [{}, { focus: 'queue' }, { results: searchResults, focus: 'results' }, { typing: 'lofi' }, { cursor: { queue: 0, playlists: 0, results: 0, lyrics: 17 } }]) {
      for (const t of [english, korean]) {
        for (const cols of [20, 47, 80, 99, 100, 101, 131, 200]) {
          for (const rows of [6, 12, 24, 50]) {
            for (const paint of [plain, colored]) {
              const screen = app.layout(withLyrics({ lyrics: view, ...extra }), { cols, rows, t, paint });
              assert.equal(screen.lines.length, rows);
              for (const line of screen.lines) {
                const w = app.width(app.stripAnsi(line));
                assert.ok(w <= cols, `${view.status} ${cols}x${rows}: a line is ${w} wide: ${JSON.stringify(app.stripAnsi(line))}`);
                checked++;
              }
              for (const hit of screen.hits) assert.ok((hit.row < rows - 3 || (hit.row === rows - 1 && hit.action.type === 'key')) && hit.from >= 0 && hit.from < cols, 'a click region is off the screen');
            }
          }
        }
      }
    }
  }
  assert.ok(checked > 20000);
});

await step('lyrics from outside keep their line breaks and nothing else that a terminal would obey', () => {
  const cleaned = app.toLyrics({ videoId: 'someone_else', lyrics: 'One\u001b[2J\r\nTwo\u202e\rThree\u0007\n\n\tFour  \n\n', source: 'Source:\u001b[31m LyricFind' }, 'song_abc123');
  assert.deepEqual(cleaned, { videoId: 'song_abc123', lyrics: 'One [2J\nTwo\nThree\n\n Four', source: 'Source: [31m LyricFind' });
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/.test(cleaned.lyrics));
  for (const nothing of [null, 'text', 5, {}, { lyrics: null }, { lyrics: '   \n \n' }, { lyrics: ['a'] }, { lyrics: 7, source: 'Source' }]) {
    assert.deepEqual(app.toLyrics(nothing, 'song_abc123'), { videoId: 'song_abc123', lyrics: null, source: '' });
  }
  // Very long answers are cut down: at most 600 lines of at most 400 characters.
  const huge = app.toLyrics({ lyrics: Array.from({ length: 900 }, () => 'y'.repeat(20)).join('\n') + '\n' + 'z'.repeat(5000) }, 'song_abc123');
  assert.ok(huge.lyrics.split('\n').length <= 600);
  assert.ok(app.toLyrics({ lyrics: 'w'.repeat(5000) }, 'song_abc123').lyrics.length <= 400);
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
  const results = app.toSearchResults([{ videoId: 'abc_-123', title: hostile, subtitle: hostile }]);
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(results[0].title + results[0].subtitle));
  const response = app.toSearchResponse({ items: [], filters: [{ label: hostile, params: 'EgWKAQIIAWoKEAkQBRAK' }] });
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(response.filters[0].label));
  const songs = app.toPlaylistTracks({ tracks: [{ videoId: 'ok_1', title: hostile, artist: hostile, duration: hostile }], hasMore: 1 });
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(JSON.stringify(songs).replace(/\\u[0-9a-f]{4}/g, 'X') + songs.tracks[0].title + songs.tracks[0].artist + songs.tracks[0].duration));
  assert.equal(songs.hasMore, true);
});

await step('search answers are rebuilt: mixed results, filters with odd values dropped, the old list form accepted', () => {
  const response = app.toSearchResponse({
    items: [
      { videoId: 'song_1', playlistId: 'ignored', browsable: true, title: 'A song', subtitle: 'Song' },
      { videoId: null, playlistId: 'PLxyz', browsable: true, title: 'A playlist', subtitle: 'Playlist' },
      { videoId: null, playlistId: 'OLAK5', browsable: 'yes', title: 'An album', subtitle: 'Album' },
      { videoId: null, playlistId: null, title: 'An artist with nothing to play' },
      { videoId: 'bad id', playlistId: 'also bad!', title: 'Dropped' },
      'not an object',
    ],
    filters: [
      { label: 'Songs', params: 'EgWKAQIIAWoKEAkQBRAK', selected: true },
      { label: 'Encoded', params: 'EgeKAQQoAEABagwQDhAK%3D' },
      { label: 'Evil', params: 'x&continuation=1' },
      { label: 'Spaces', params: 'a b' },
      { label: '', params: 'abc' },
      { params: 'abc' },
    ],
  });
  assert.deepEqual(response.items.map((i) => [i.videoId, i.playlistId, i.browsable]), [['song_1', null, false], [null, 'PLxyz', true], [null, 'OLAK5', false]]);
  assert.deepEqual(response.filters, [{ label: 'Songs', params: 'EgWKAQIIAWoKEAkQBRAK', selected: true }, { label: 'Encoded', params: 'EgeKAQQoAEABagwQDhAK%3D', selected: false }]);
  assert.deepEqual(app.toSearchResponse([{ videoId: 'old_1', title: 'Old', subtitle: '' }]), { items: [{ videoId: 'old_1', playlistId: null, browsable: false, title: 'Old', subtitle: '', thumbnail: null }], filters: [] });
  assert.deepEqual(app.toSearchResponse(null), { items: [], filters: [] });
  for (const bad of ['', 'a b', 'x&y=1', 'a/b', 'x'.repeat(300), 5, null]) assert.equal(app.safeFilterParams(bad), '');
  assert.deepEqual(app.toPlaylistTracks('nonsense'), { tracks: [], hasMore: false });
  assert.deepEqual(app.toPlaylistTracks({ tracks: [{ videoId: 'x y' }, { videoId: 'fine_1' }] }).tracks.map((t) => t.videoId), ['fine_1']);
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

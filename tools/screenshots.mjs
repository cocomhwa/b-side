// Takes the pictures the READMEs show, from the previews. Run it when something
// visible changed (not for every release), and commit the pictures that differ:
//
//   npm run screenshots
//
// It needs Chrome or Chromium (set CHROME_PATH if it is somewhere unusual) and
// a built terminal app (it runs `npm run build --workspace cli` itself).

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
const require = createRequire(import.meta.url);

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) throw new Error('Chrome was not found. Set CHROME_PATH to its program file.');
  return found;
}

/** Serves the repository's files to the headless browser, on this computer only. */
function serve() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const server = http.createServer((request, response) => {
    const path = normalize(join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname)));
    if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' }).end(readFileSync(path));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function shoot(chrome, profile, url, file, width, height) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      chrome,
      ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--virtual-time-budget=4000', `--screenshot=${file}`, url],
      { stdio: 'ignore' },
    );
    child.on('error', reject);
    child.on('close', () => (existsSync(file) ? resolve() : reject(new Error(`no picture for ${url}`))));
  });
}

// ------------------------------------------------------ the terminal picture

/** Turns the terminal app's coloured lines into a page where every character sits in its own cell. */
function terminalPage(lines, cover, small, cols) {
  const colors = { 31: '#f14c4c', 32: '#23d18b', 33: '#e5c07b', 34: '#3b8eea' };
  const cell = 9.6; // px per column at 16px Menlo
  const rowsHtml = lines.map((line) => {
    let html = '';
    let style = { bold: false, dim: false, inverse: false, color: null };
    const parts = line.split(/(\x1b\[[0-9;]*m)/);
    for (const part of parts) {
      const code = /^\x1b\[([0-9;]*)m$/.exec(part);
      if (code) {
        for (const n of code[1].split(';').map(Number)) {
          if (n === 0) style = { bold: false, dim: false, inverse: false, color: null };
          else if (n === 1) style.bold = true;
          else if (n === 2) style.dim = true;
          else if (n === 22) style.bold = style.dim = false;
          else if (n === 7) style.inverse = true;
          else if (n === 27) style.inverse = false;
          else if (n === 39) style.color = null;
          else if (colors[n]) style.color = colors[n];
        }
        continue;
      }
      for (const char of part) {
        const code = char.codePointAt(0);
        const wide = (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xff00 && code <= 0xff60);
        const css = [`width:${(wide ? 2 : 1) * cell}px`];
        const foreground = style.color || (style.dim ? '#8a8a8a' : '#d4d4d4');
        if (style.inverse) css.push('background:#d4d4d4', 'color:#1e1e1e');
        else css.push(`color:${foreground}`);
        if (style.bold) css.push('font-weight:700');
        const text = char === ' ' ? '&nbsp;' : char.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        html += `<span style="${css.join(';')}">${text}</span>`;
      }
    }
    return `<div class="line">${html}</div>`;
  });
  const note = '<svg viewBox="0 0 24 24"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>';
  // The pictures a terminal draws itself: the cover of the song, and a small one on every line (two rows tall, square).
  const tints = ['#1D9E75', '#D85A30', '#378ADD', '#D4537E', '#BA7517', '#7F77DD', '#639922'];
  const picture =
    (cover ? `<div class="cover" style="left:${14 + cover.col * cell}px;top:${40 + cover.row * 20}px;width:${cover.cols * cell}px;height:${cover.rows * 20}px">${note}</div>` : '') +
    small.map((box, index) => `<div class="cover small" style="left:${14 + box.col * cell}px;top:${40 + box.row * 20 + 1}px;width:${4 * cell}px;height:${4 * cell}px;background:${tints[index % tints.length]}"></div>`).join('');
  return `<!doctype html><meta charset="utf-8"><style>
  html { zoom: 2; }
  body { margin: 0; background: #1e1e1e; width: ${cols * cell + 28}px; }
  .bar { height: 26px; display: flex; align-items: center; gap: 7px; padding-left: 12px; background: #2d2d2d; }
  .bar i { width: 11px; height: 11px; border-radius: 50%; background: #5f5f5f; }
  .screen { position: relative; padding: 14px; font: 16px/20px Menlo, 'DejaVu Sans Mono', monospace; }
  .line { height: 20px; white-space: nowrap; }
  .line span { display: inline-block; height: 20px; text-align: center; overflow: visible; vertical-align: top; }
  .cover { position: absolute; background: #7F77DD; border-radius: 3px; display: flex; align-items: center; justify-content: center; }
  .cover svg { width: 40%; fill: #3C3489; }
  .cover.small { border-radius: 2px; }
  </style><div class="bar"><i></i><i></i><i></i></div><div class="screen">${rowsHtml.join('')}</div>${picture}`;
}

function terminalScreen(language) {
  const app = require(join(root, 'cli', 'dist', 'testable.js'));
  const korean = language === 'ko';
  const t = (message, ...args) => app.translate(language, message, ...args);
  const songs = korean
    ? [['새벽 코딩', '파란 고양이 밴드', '3:41'], ['세미콜론의 밤', '루프 앤 브레이크', '4:02'], ['머지 컨플릭트 블루스', '리베이스', '2:58'], ['타입 에러', '컴파일러스', '3:33'], ['디버그 왈츠', '스택 트레이스', '3:15']]
    : [['Midnight Commit', 'The Blue Cats', '3:41'], ['Semicolon Nights', 'Loop & Break', '4:02'], ['Merge Conflict Blues', 'Rebase', '2:58'], ['Type Error', 'The Compilers', '3:33'], ['Debug Waltz', 'Stack Trace', '3:15']];
  const player = {
    track: { videoId: 'v0', title: songs[0][0], artist: songs[0][1], album: korean ? '야간 작업' : 'Night Shift', thumbnail: 'https://lh3.googleusercontent.com/cover', durationSec: 221, likeStatus: 'LIKE' },
    playing: true, buffering: false, adPlaying: false, positionSec: 84, volume: 65, muted: false, repeat: 'ALL',
    queue: songs.map(([title, artist, duration], index) => ({ index, videoId: 'v' + index, title, artist, duration, thumbnail: 'https://lh3.googleusercontent.com/song' + index, selected: index === 0, automix: index >= 4 })),
    playlistId: 'PL1', autoplay: true, source: { hook: true, store: true },
  };
  const library = korean
    ? [{ id: 'LM', title: '좋아요 표시한 음악', subtitle: '', thumbnail: null }, { id: 'PL1', title: '코딩할 때 듣는 로파이', subtitle: '곡 42개', thumbnail: 'https://lh3.googleusercontent.com/list' }]
    : [{ id: 'LM', title: 'Liked Music', subtitle: '', thumbnail: null }, { id: 'PL1', title: 'Lo-fi for Coding', subtitle: '42 songs', thumbnail: 'https://lh3.googleusercontent.com/list' }];
  const tracks = (korean ? [['첫 번째 곡', '밴드 하나', '3:01'], ['두 번째 곡', '밴드 둘', '4:10']] : [['First Track', 'Band One', '3:01'], ['Second Track', 'Band Two', '4:10']]).map(([title, artist, duration], index) => ({ videoId: 't' + index, title, artist, duration, thumbnail: 'https://lh3.googleusercontent.com/track' + index }));
  const model = {
    session: { link: 'connected', pairingCode: null, player, error: null, bridgeVersion: null },
    positionSec: 84,
    playlists: app.entriesFor(library, new Set(['PL1']), new Map([['PL1', { status: 'ready', tracks, hasMore: false }]]), t),
    playlistsLoading: false, focus: 'queue', cursor: { queue: 0, playlists: 0, results: 0, lyrics: 0, page: 0 },
    typing: null, results: null, filters: [], filterParams: null, searching: false, notice: null, help: false, port: 47821, art: true,
    // As in iTerm2, kitty, Ghostty and Rex: a small cover on every line, on lines two rows tall.
    rowArt: true,
  };
  const cols = 92;
  const rows = 34;
  const screen = app.layout(model, { cols, rows, t, paint: app.paint(true) });
  return { html: terminalPage(screen.lines, screen.art, screen.rowArt, cols), width: Math.round((cols * 9.6 + 28) * 2), height: (26 + 28 + rows * 20) * 2 };
}

// ---------------------------------------------------------------------- run

execFileSync('npm', ['run', 'build', '--workspace', 'cli'], { cwd: root, stdio: 'ignore' });
mkdirSync(docs, { recursive: true });
const chrome = findChrome();
const profile = mkdtempSync(join(tmpdir(), 'bside-shots-'));
const scratch = join(root, 'tools', '.shots');
mkdirSync(scratch, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;

try {
  for (const language of ['en', 'ko']) {
    const suffix = language === 'en' ? '' : '.ko';
    const sidebar = `${base}/vscode-extension/test/preview.html?lang=${language}&zoom=2`;
    // The lyrics are closed until someone opens them; the picture shows them open, at a modest height.
    await shoot(chrome, profile, `${sidebar}&state=playing&open=PL1&lyrics=open&lyricsHeight=132`, join(docs, `sidebar${suffix}.png`), 600, 1860);
    await shoot(chrome, profile, `${sidebar}&state=search&q=lofi&filter=0`, join(docs, `search${suffix}.png`), 600, 1060);
    await shoot(chrome, profile, `${sidebar}&state=pairing`, join(docs, `pairing${suffix}.png`), 600, 500);
    // Browse: an album's page, reached from Home.
    await shoot(chrome, profile, `${sidebar}&state=playing&page=album:night`, join(docs, `browse${suffix}.png`), 600, 1420);
    const terminal = terminalScreen(language);
    writeFileSync(join(scratch, `terminal-${language}.html`), terminal.html);
    await shoot(chrome, profile, `${base}/tools/.shots/terminal-${language}.html`, join(docs, `terminal${suffix}.png`), terminal.width, terminal.height);
    console.log(`${language}: sidebar, search, pairing, browse, terminal`);
  }
} finally {
  server.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}

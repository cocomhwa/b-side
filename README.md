# B-Side

**English** | [한국어](README.ko.md)

**YouTube Music in your sidebar.** B-Side lets you control YouTube Music (the web app running in Chrome) from the VS Code sidebar.
Chrome plays the music; VS Code is the remote.

> This is a personal project and is not affiliated with Google or YouTube. YouTube Music is a trademark of Google LLC.

<img src="docs/screenshot.png" alt="The player, up-next list and playlists in the VS Code sidebar" width="300">

Available in English and Korean. See [Language](#language).

## Features

- Now playing: album art, title / artist / album, like, seek, previous / play / next, shuffle, repeat, volume
- Up next: the queue and autoplay songs; click to jump, right-click to remove from the queue
- Playlists: click a playlist to see its songs, then play one song inside it, or play the whole playlist with the button at its right
- Search: songs, videos, albums, playlists and artists, narrowed with YouTube Music's own filters; play a result right away or add it with "Play next"
- Hover: every button says what it does, and a title that was cut short shows in full
- Status bar: the current song and playback buttons, even with the sidebar closed
- Command palette: commands starting with `B-Side:` (bind your own shortcuts)
- Terminal: the same controls as `bside` commands and a full-screen player (see [Terminal](#terminal))
- Several VS Code windows all show the same player.

## Language

B-Side comes in English and Korean. By default it follows VS Code's display language; to pick one yourself:

- run **B-Side: Change Language** from the Command Palette, or choose it from the `…` menu at the top of the sidebar, or
- set `bside.language` to `auto`, `en` or `ko` in Settings.

The change applies immediately. It covers the sidebar, notifications, the status bar and the setup guide. Command names in the Command Palette and setting descriptions always follow VS Code's own display language; an extension cannot change those.

The Chrome extension's popup has its own **Language** selector at the bottom (default: Chrome's language).

## Terminal

`bside` is the same remote for the terminal. It works on its own or together with VS Code (they share one connection).

```
$ bside status
▶ Midnight Commit — The Blue Cats   1:24 / 3:41   volume 65
$ bside next
▶ Semicolon Nights — Loop & Break   0:00 / 4:02   volume 65
$ bside search --filter songs merge conflict
1  Merge Conflict Blues   Song • Rebase • 2:58
$ bside play 1
$ bside playlists
1  Liked Music
2  Lo-fi for Coding   42 songs
$ bside playlist 2          # its songs; "bside playlist 2 play" plays all, "bside playlist 2 5" the fifth
```

Run `bside` with no arguments for a full-screen player (`?` lists the keys):

```
 B-Side                                                          ● Connected

 ▶ Midnight Commit                                                         ♥
   The Blue Cats · Night Shift
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━──────────────────────────────────────────────
   1:24                                                                3:41
   Repeat all · volume 65

 Up next (5)
 ▸ Semicolon Nights                         Loop & Break              4:02
   Merge Conflict Blues                     Rebase                    2:58

 Playlists
   ▸ Liked Music
   ▾ Lo-fi for Coding                       42 songs
       First Track                          Band One                  3:01
       Second Track                         Band Two                  4:10

 space play/pause   n next   p prev   / search   tab lists   ? keys   q quit
```

In the playlists list, Enter opens a playlist and `P` plays all of it. In search results, `f` steps through the filters.

`bside help` lists every command. A few that are easy to miss:

- `bside search --filter <name> <words>` uses one of YouTube Music's filters. The names are the ones YouTube Music shows (in its language); a plain `bside search` lists them.
- `bside status --format "{icon} {title} — {artist}"` prints your own line, for a tmux status bar or a shell prompt. `--json` prints everything.
- `bside serve` keeps the connection open in the background. Without it (and without VS Code running), each command first waits a few seconds for Chrome to connect.
- `bside lang ko` (or `en`, `auto`) sets the language.

## How it works

```
YouTube Music (Chrome web app)
   │  chrome-extension/   reads the player state and runs commands inside the page
   │
   │  WebSocket on 127.0.0.1 only, approved once
   ▼
VS Code                   vscode-extension/   sidebar, status bar, commands
Terminal                  cli/                `bside` commands and full-screen player
      both use core/ (the connection, shared text, the token)
```

## Install

Download the files for the latest version from the [Releases](https://github.com/cocomhwa/b-side/releases) page. The Chrome extension is always needed; take the VS Code extension, the terminal program, or both.

- `chrome-extension-<version>.zip`: the Chrome extension
- `b-side-<version>.vsix`: the VS Code extension
- `bside-<version>.js`: the terminal program (needs Node.js 18 or newer)

### 1. Install YouTube Music as a Chrome app

Open <https://music.youtube.com> in Chrome, sign in, and click the install icon in the address bar (or menu → Cast, save, and share → Install page as app). A regular Chrome tab works too.

### 2. Load the Chrome extension

1. Unzip `chrome-extension-<version>.zip`.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. If YouTube Music was already open, reload that window.

### 3. Install the VS Code extension

```bash
code --install-extension b-side-<version>.vsix
```

Or, in the Extensions view, choose `…` → **Install from VSIX**.

### 4. Install the terminal program (optional)

It is a single file. Make it runnable and put it somewhere on your `PATH` under the name `bside`:

```bash
chmod +x bside-<version>.js && mv bside-<version>.js ~/.local/bin/bside
```

### 5. Approve the connection (once)

With YouTube Music open, click the B-Side icon in the VS Code activity bar. A 4-digit code appears. If the Chrome extension icon shows the same number, click **Allow**. In the terminal, run `bside` and press `y` instead. One approval covers both VS Code and the terminal.

<img src="docs/screenshot-pairing.png" alt="The connection approval screen" width="300">

## Security

- All communication stays on this computer (`127.0.0.1`). Nothing is sent to any outside server.
- Your Google sign-in never leaves Chrome. B-Side only receives song information and playback state.
- Playlists and search are requested inside the YouTube Music page, using the page's own session. Cookies are never extracted, stored or passed on.
- To keep other web pages and programs out, the origin of each connection is checked and the first connection must be approved by you, by comparing a 4-digit code. Nothing approves automatically: in the terminal only an explicit `y` does, and a command run without a terminal (a script, a pipe) cannot approve at all.
- After approval a random token is used. It is kept in `~/.config/b-side/token`, readable only by you (mode `0600`, in a folder with mode `0700`), so that VS Code and the terminal share one approval. B-Side refuses a token file that is a link, belongs to someone else, or that other users could read; such a file is discarded and approval is asked for again. The token only allows controlling playback and reading what is playing. Any program already running as you could read this file, but such a program could also control your browser directly.
- Text that comes from YouTube Music (titles, artists, search results) has control characters and invisible direction marks removed before it is shown, so a song title cannot send escape sequences to your terminal. Ids are only accepted if they look like YouTube ids.
- The sidebar never interprets outside text as HTML. It loads scripts only from the extension itself and images only from Google's artwork servers.
- The terminal program never runs other programs or shell commands.

## Good to know

- B-Side does not use an official YouTube Music API; it relies on the internals of the web page. When YouTube Music changes, some features may stop working until `chrome-extension/inject.js` is updated.
- If the page internals cannot be reached, B-Side falls back to a limited mode where only play / pause / skip / volume work. Reloading the YouTube Music window usually fixes it.
- Reordering the queue by dragging is not supported yet.
- An opened playlist shows the first page of songs YouTube Music returns (about a hundred). Playing the playlist still plays all of it.
- The VS Code extension, the Chrome extension and `bside` should be the same version. With an older Chrome extension, search finds songs only and playlists cannot be opened.
- The terminal program is tested on macOS and Linux; on Windows it is untried.
- Developed on macOS. The "Open app" button finds and opens the Chrome web app directly only on macOS; on other systems it opens the default browser.

## Development

```bash
npm install && npm test
```

The repository is an npm workspace: `core/` (shared code), `vscode-extension/`, `cli/`, plus `chrome-extension/` (plain JavaScript, no build). The tests:

- `vscode-extension/test/hub.test.mjs`: the connection layer. A fake Chrome extension is used to check approval, command round trips, several windows, and hand-over when a window closes.
- `vscode-extension/test/activate.test.mjs`: runs the whole extension against a stand-in for the `vscode` module.
- `vscode-extension/test/i18n.test.mjs`: fails when a piece of text exists in one language only.
- `tools/test-inject.mjs`: runs the page script against a simulated YouTube Music page. It cannot detect changes in the real YouTube Music.
- `cli/test/render.test.mjs`: the terminal layout at every size, key parsing, the token file's safety checks, and the cleaning of outside text.
- `cli/test/cli.test.mjs`: the real `bside` program against a fake Chrome extension, including the full-screen player inside a pseudo-terminal.

To build the installable file yourself:

```bash
npm run package --workspace vscode-extension   # b-side-<version>.vsix
npm run build --workspace cli                  # cli/dist/bside.js
```

To look at the UI in a browser, serve the repository root with any static server and open:

- `/vscode-extension/test/preview.html?state=playing` for the sidebar (`playing`, `empty`, `waiting`, `pairing`, `search`, `limited`, `error`; add `&lang=ko`, `&theme=light`)
- `/tools/popup-preview.html?state=connected` for the Chrome popup (`connected`, `pairing`, `none`, `searching`, `limited`; add `&lang=ko`)

Open the `vscode-extension` folder in VS Code and press F5 to run the extension in a development window.

### Releasing

Set the same version in `vscode-extension/package.json`, `cli/package.json` and `chrome-extension/manifest.json`, then push a tag for that version (for example `v0.3.0`). GitHub Actions builds the three files and attaches them to the release.

## License and acknowledgements

Distributed under [GPL-3.0](LICENSE).

- The way B-Side reaches the player inside the YouTube Music page follows the approach of [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop) (GPL-3.0).
- Icon shapes are from Google's [Material Icons](https://github.com/google/material-design-icons) (Apache License 2.0).

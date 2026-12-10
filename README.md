# B-Side

**English** | [한국어](README.ko.md)

**YouTube Music, on the side of wherever you work.**

B-Side puts a player beside your work, so you never have to switch windows to skip a song, look at what is next, or find something to play. YouTube Music keeps playing in Chrome; B-Side is the remote, in the place where you already are.

> This is a personal project and is not affiliated with Google or YouTube. YouTube Music is a trademark of Google LLC.

| In your editor | In your terminal |
| --- | --- |
| <img src="docs/sidebar.png" alt="B-Side in an editor's sidebar: the current song, its lyrics, what is next, and playlists with one opened" width="300"> | <img src="docs/terminal.png" alt="B-Side as a full-screen player in a terminal, with the cover, the queue and playlists" width="520"> |

## Where it runs

| Place | What you get | Status |
| --- | --- | --- |
| VS Code (and editors built on it, such as Cursor) | A sidebar, status bar controls, commands | Available |
| Terminal | `bside`: a full-screen player with mouse support, and one-line commands | Available |

Every place shows the same player at the same time, and one approval of the Chrome extension covers all of them.

## What you can do

- **Now playing**: cover, title, artist, album, like, seek, previous / play / next, shuffle, repeat, volume
- **Up next**: the queue and the songs YouTube Music added on its own; jump to a song, remove it, clear the queue, or switch autoplay on and off
- **Playlists**: open a playlist to see its songs, play one song inside it, or play the whole playlist; add any song to one of your playlists
- **Browse**: Home, Charts, New albums and Recently played, and from any song its album and its artist
- **Search**: songs, videos, albums, playlists and artists, narrowed with YouTube Music's own filters; play a result at once or put it next in the queue
- **Lyrics**: the words of the current song, where YouTube Music has them; closed until you ask for them
- **English and Korean**, switchable at any time (see [Language](#language))

| Search | Browse |
| --- | --- |
| <img src="docs/search.png" alt="Search results with YouTube Music's filters as chips" width="300"> | <img src="docs/browse.png" alt="An album opened as a page in the sidebar: its songs numbered, more albums and the artist below" width="300"> |

## Install

It takes a few minutes. You need **Chrome** and **Node.js 18 or newer**; `node --version` tells you whether you have it, and [nodejs.org](https://nodejs.org) has it if you do not. The commands below are for macOS and Linux.

### 1. Get `bside`

```bash
mkdir -p ~/.local/bin && curl -fsSL https://github.com/cocomhwa/b-side/releases/latest/download/bside.js -o ~/.local/bin/bside && chmod +x ~/.local/bin/bside
```

Then check that it runs:

```bash
bside --version
```

If the answer is "command not found", your shell does not look in `~/.local/bin` yet. Add it once, then open a new terminal:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

(With bash, write `~/.bashrc` in place of `~/.zshrc`.)

### 2. Let it install the rest

```bash
bside update --with-vscode
```

This installs the VS Code extension and puts the Chrome extension's files in a folder, whose path it prints (normally `~/.config/b-side/chrome-extension`). For the terminal only, leave out `--with-vscode`.

If it cannot find VS Code: in VS Code, open the Command Palette and run **Shell Command: Install 'code' command in PATH**, then run the line above again.

### 3. Add the extension to Chrome

1. Type `chrome://extensions` in Chrome's address bar.
2. Turn on **Developer mode**, at the top right.
3. Click **Load unpacked**.
4. Choose the folder from step 2. On a Mac, press Cmd+Shift+G in the file dialog and paste `~/.config/b-side/chrome-extension`.

"B-Side Bridge" now appears in the list. This is done once; `bside update` keeps the folder current from then on.

### 4. Open YouTube Music and allow the connection

1. Open [music.youtube.com](https://music.youtube.com) in Chrome and sign in. (Installing it as an app from the address bar works too.) If it was already open, reload it once.
2. Open the B-Side sidebar in VS Code, or run `bside` in a terminal. It shows a 4-digit code.
3. If the Chrome extension's icon shows the same number, click **Allow** (in the terminal, press `y`).

<img src="docs/pairing.png" alt="The approval screen with a 4-digit code" width="300">

That is all. Play something in YouTube Music and it shows up in B-Side; to check from a terminal:

```bash
bside status
```

### If something does not work

- **The sidebar keeps saying "Open YouTube Music"**: reload the YouTube Music window, and look at the status in the Chrome extension's popup (its icon in Chrome's toolbar).
- **"Limited mode"**: reload the YouTube Music window. A window that was open before the extension was loaded cannot do everything.
- **The port is in use**: set `bside.port` in VS Code (or `--port` for `bside`) and the port in the Chrome extension's popup to the same new number.

### Without the terminal program

Every part is also on the [Releases](https://github.com/cocomhwa/b-side/releases) page, to install by hand:

- `chrome-extension-<version>.zip`: unzip it and load the folder in Chrome as in step 3
- `b-side-<version>.vsix`: `code --install-extension b-side-<version>.vsix`, or **Install from VSIX** in the Extensions view
- `bside-<version>.js`: the terminal program of that version (`bside.js` is always the latest)

Installed this way, the parts are updated by hand too.

## Updating

```bash
bside update
```

This brings all three parts to the latest release: the terminal program, the editor extension, and the Chrome extension's files. Open editor windows offer to reload, and the Chrome extension reloads itself (YouTube Music reloads with it, so playback stops for a moment; `--keep-playing` leaves that for later). `bside update --check` only tells you whether there is something newer.

For this to reach the Chrome extension, Chrome has to load it from the folder `bside update` keeps current (the one you chose in step 3 of [Install](#install)). If you loaded it from somewhere else, `bside update` says so and shows the folder to switch to.

## In the editor

Click the B-Side icon in the activity bar. Everything is clickable; hover over a button to see what it does, and over a title that was cut short to read all of it. Right-click a song for more (play next, remove from the queue, copy link).

- **Lyrics** sits under the player, closed at first. Open it to read the words of the current song. Drag the bar under them to make the box taller or shorter; the height, and whether it is open, are remembered. The button beside the title copies the lyrics.
- **Up next** has two buttons beside its title: autoplay on or off (whether similar songs follow the queue), and clearing the queue. Clearing takes out the songs that wait; the playing one and what autoplay suggests stay.
- **Add to playlist**: the button beside the heart, or **Add to Playlist…** in a song's right-click menu, asks which of your playlists and adds the song. A song that is already there is not added twice.
- **Browse**, at the bottom, opens Home, Charts, New albums or Recently played as a page in place of the lists; the arrow at its top goes back. On a page, a song plays, a playlist opens in place, and an album or an artist opens as a page of its own. **Go to Album** and **Go to Artist** in a song's right-click menu lead there from anywhere.

- The status bar shows the current song with previous / play / next, even when the sidebar is closed.
- The Command Palette has every action under `B-Side:`; bind your own shortcuts to them.
- Several windows all show the same player.

## In the terminal

Run `bside` for the full-screen player.

- **Mouse**: everything can be done with the mouse alone, except typing the words of a search. Click a song, a playlist or a control; click or drag the progress bar and the volume bar; the wheel scrolls a list. The mark at the right of a playlist plays all of it, and `⋯` at the right of a song lists what can be done with it (play next, add to a playlist, its album or artist, remove from the queue). **search**, **browse** and **lyrics** are always at the top, with **menu** beside them for the rest (reload, keys, quit, and the way back out of whatever is open), and the keys named on the bottom line are buttons too. The search box opens under **search**; `×` at its end, or a click anywhere else, closes it. Approving the Chrome extension is the one thing that always takes the `y` key. (`--no-mouse` turns this off; while it is on, selecting text needs your terminal's modifier key, usually Option or Shift.)
- **Keys**: `space` play/pause, `n` / `p` next / previous, `←` `→` seek, `+` `-` volume, `l` like, `tab` switch lists, `enter` open a playlist or play a song, `P` play the whole playlist, `/` search, `f` step through the search filters, `L` lyrics, `?` all keys, `q` quit.
- **Lyrics**: `L` shows or hides them, and that is remembered. As in the sidebar, they are shown together with the lists: in a column beside them in a terminal at least 100 columns wide, as a section above them in a narrower one. Only a terminal shorter than 23 rows gives them the lists' place until you press `L` again. `tab` moves to them; `↑` `↓` and the wheel scroll.
- **Browse**: `b` opens Home, Charts, New albums and Recently played; `enter` goes in, `esc` goes back one page, `b` again closes it. `o` and `O` open the album and the artist of the selected song.
- **Add to playlist**: `A` on a song asks which playlist; `enter` adds it.
- **Queue**: `t` switches autoplay, `C` clears the queue. Both are also at the right of the "Up next" title, for the mouse.
- **Cover**: shown in terminals that can draw pictures the way iTerm2 does (iTerm2, WezTerm) or the way kitty does (kitty, Ghostty, Rex). `--art off` hides it; `--art on` tries it in another terminal. The kitty way takes PNG files only, so there the cover is asked for as a PNG, from the same Google artwork servers; a video's still picture has no PNG and shows no cover. Wherever covers are shown, every song and playlist also gets a small cover of its own, on lines two rows tall as in the sidebar; `c` (or **menu**) switches back to plain one-row lines, and that is remembered.

One-line commands do the same things from a script or a prompt:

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
$ bside lyrics              # the words of the song that is playing
$ bside save                # the playlists the playing song can go into; "bside save 2" adds it to the second
$ bside clear               # take every waiting song out of the queue
$ bside autoplay off        # or "on"; without a word it says which it is
```

`bside help` lists every command. A few that are easy to miss:

- `bside search --filter <name> <words>` uses one of YouTube Music's filters. The names are the ones YouTube Music shows (in its language); a plain `bside search` lists them.
- `bside status --format "{icon} {title} — {artist}"` prints your own line, for a tmux status bar or a shell prompt. `--json` prints everything.
- `bside serve` keeps the connection open in the background. Without it (and without an editor running), each command first waits a few seconds for Chrome to connect.

## Language

B-Side comes in English and Korean.

- **Editor**: follows the editor's display language. To pick one yourself, run **B-Side: Change Language** from the Command Palette (or the `…` menu at the top of the sidebar), or set `bside.language` to `auto`, `en` or `ko`. The change applies at once. Command names in the Command Palette and setting descriptions always follow the editor's own language; an extension cannot change those.
- **Terminal**: follows the terminal's language. `bside lang ko` (or `en`, `auto`) sets it; `--lang` sets it for one run.
- **Chrome extension popup**: has its own **Language** selector at the bottom (default: Chrome's language).

## How it works

```
YouTube Music (in Chrome)
   │  chrome-extension/   reads the player state and runs commands inside the page
   │
   │  WebSocket on 127.0.0.1 only, approved once
   ▼
editor                    vscode-extension/   sidebar, status bar, commands
terminal                  cli/                `bside`: full-screen player and commands
      both use core/ (the connection, shared text, the token)
```

## Security

- **Local only.** The Chrome extension and B-Side talk over `127.0.0.1`. B-Side contacts a server on its own in exactly two cases, both of them yours to control: `bside update`, which you run yourself, downloads the release from this GitHub repository; and cover pictures are loaded from Google's artwork servers, in the editor sidebar and, where covers are on, in the terminal.
- **Your Google sign-in never leaves Chrome.** B-Side only receives song information and playback state. Playlists, search, lyrics and the pages of Browse are requested inside the YouTube Music page with the page's own session; cookies are never extracted, stored or passed on.
- **Nothing connects without your approval.** The origin of each connection is checked and the first connection must be approved by you, by comparing a 4-digit code. Nothing approves automatically: in the terminal only an explicit `y` does, and a command run without a terminal (a script, a pipe) cannot approve at all.
- **The token.** After approval a random token is used. It is kept in `~/.config/b-side/token`, readable only by you (mode `0600`, in a folder with mode `0700`), so that every place shares one approval. B-Side refuses a token file that is a link, belongs to someone else, or that other users could read; such a file is discarded and approval is asked for again. With the token a program can control playback, read what is playing and what YouTube Music shows you (your playlists, Home, your listening history), like a song, and add a song to one of your playlists. It cannot remove a song, or create or delete a playlist: B-Side has no such requests, and the Chrome extension refuses anything but "add this song" to a playlist that YouTube Music's own menu offers for it. Any program already running as you could read this file, but such a program could also control your browser directly.
- **Updates are verified.** `bside update` talks to GitHub only, over HTTPS, checking every redirect. Each file is compared with the SHA-256 list published with the release before anything is installed; one mismatch stops the whole update. Files of the Chrome extension cannot be written outside its folder. The only program it starts is your editor's own command-line tool (`code` and its relatives), by name, without a shell. These checks protect against a damaged or swapped download; like any updater, they cannot help if the repository itself were taken over.
- **Text from outside is cleaned.** Titles, artists, search results and lyrics have control characters and invisible direction marks removed before they are shown, so a song title cannot send escape sequences to your terminal. Ids are only accepted if they look like YouTube ids. The sidebar never interprets outside text as HTML and loads scripts only from the extension itself. A cover is only handed to the terminal if it really is an image from an artwork server.

## Good to know

- B-Side does not use an official YouTube Music API; it relies on the internals of the web page. When YouTube Music changes, some features may stop working until `chrome-extension/inject.js` is updated.
- If the page internals cannot be reached, B-Side falls back to a limited mode where only play / pause / skip / volume work. Reloading the YouTube Music window usually fixes it.
- Reordering the queue by dragging is not supported yet.
- Lyrics are plain text. Lyrics that follow the song line by line are not available: YouTube Music does not give those to its web page.
- An opened playlist shows the first page of songs YouTube Music returns (about a hundred). Playing the playlist still plays all of it.
- A page in Browse shows what YouTube Music returns first: Home is its first few shelves, and a shelf shows at most a hundred things.
- All parts should be the same version; `bside update` keeps them so. With an older Chrome extension, search finds songs only, playlists cannot be opened, lyrics are not shown, and Browse, adding to a playlist and the queue buttons do not work.
- The terminal program is tested on macOS and Linux; on Windows it is untried. "Open app" in the editor finds the Chrome web app directly only on macOS.

## Development

```bash
npm install && npm test
```

The repository is an npm workspace: `core/` (shared code), `vscode-extension/`, `cli/`, plus `chrome-extension/` (plain JavaScript, no build). The tests:

- `vscode-extension/test/hub.test.mjs`: the connection layer. A fake Chrome extension is used to check approval, command round trips, several windows, and hand-over when a window closes.
- `vscode-extension/test/activate.test.mjs`: runs the whole extension against a stand-in for the `vscode` module.
- `vscode-extension/test/i18n.test.mjs`: fails when a piece of text exists in one language only.
- `tools/test-inject.mjs`: runs the page script against a simulated YouTube Music page. It cannot detect changes in the real YouTube Music.
- `cli/test/render.test.mjs`: the terminal layout at every size, what each click means, key and mouse parsing, the token file's safety checks, and the cleaning of outside text.
- `cli/test/update.test.mjs`: the updater against a pretend GitHub: what it installs and everything it refuses.
- `cli/test/cli.test.mjs`: the real `bside` program against a fake Chrome extension, including the full-screen player inside a pseudo-terminal.

To build the installable files yourself:

```bash
npm run package --workspace vscode-extension   # b-side-<version>.vsix
npm run build --workspace cli                  # cli/dist/bside.js
```

To look at the UI in a browser, serve the repository root with any static server and open:

- `/vscode-extension/test/preview.html?state=playing` for the sidebar (`playing`, `empty`, `waiting`, `pairing`, `search`, `limited`, `error`; add `&lang=ko`, `&theme=light`). It runs on made-up songs with a pretend player, so everything can be clicked; `&sample=1` adds a note saying so.
- `/tools/popup-preview.html?state=connected` for the Chrome popup (`connected`, `pairing`, `none`, `searching`, `limited`; add `&lang=ko`)

Open the `vscode-extension` folder in VS Code and press F5 to run the extension in a development window.

### Releasing

1. Set the same version in `vscode-extension/package.json`, `cli/package.json` and `chrome-extension/manifest.json`.
2. If anything visible changed (the sidebar, search, the approval screen, the terminal player), run `npm run screenshots` to retake the pictures in the READMEs (it needs Chrome) and commit the ones that differ. Skip this when the UI is unchanged.
3. Push a tag for that version (for example `v0.5.0`). GitHub Actions builds the files and the checksum list `bside update` relies on, and attaches them to the release.

## License and acknowledgements

Distributed under [GPL-3.0](LICENSE).

- The way B-Side reaches the player inside the YouTube Music page follows the approach of [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop) (GPL-3.0).
- Icon shapes are from Google's [Material Icons](https://github.com/google/material-design-icons) (Apache License 2.0).

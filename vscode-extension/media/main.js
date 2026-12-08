// The sidebar UI. Runs inside the VS Code webview.
//
// All song titles, artist names and other text from YouTube Music are put on
// the page with textContent only, never as HTML.

(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};

  // Icon shapes are from Google's Material Icons (Apache License 2.0).
  const ICONS = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
    previous: 'M6 6h2v12H6zm3.5 6l8.5 6V6z',
    shuffle:
      'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
    repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    repeatOne: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z',
    heart:
      'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z',
    heartFilled:
      'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    volume:
      'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    muted:
      'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    chevron: 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    search:
      'M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    playlist: 'M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z',
    playNext: 'M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z',
    note: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
    refresh:
      'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
    bars: 'M5 12h3v8H5zm5.5-8h3v16h-3zM16 9h3v11h-3z',
    back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
    home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    chart: 'M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z',
    album:
      'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 7.5 12 7.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5zm0-5.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1z',
    history:
      'M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
    person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
    trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
    autoplay:
      'M18.6 6.62c-1.44 0-2.8.56-3.77 1.53L12 10.66 10.48 12h.01L7.8 14.39c-.64.64-1.49.99-2.4.99-1.87 0-3.39-1.51-3.39-3.38S3.53 8.62 5.4 8.62c.91 0 1.76.35 2.44 1.03l1.13 1 1.51-1.34L9.22 8.2C8.2 7.18 6.84 6.62 5.4 6.62 2.42 6.62 0 9.04 0 12s2.42 5.38 5.4 5.38c1.44 0 2.8-.56 3.77-1.53l2.83-2.5.01.01L13.52 12h-.01l2.69-2.39c.64-.64 1.49-.99 2.4-.99 1.87 0 3.39 1.51 3.39 3.38s-1.52 3.38-3.39 3.38c-.9 0-1.76-.35-2.44-1.03l-1.14-1.01-1.51 1.34 1.27 1.12c1.02 1.01 2.37 1.57 3.82 1.57 2.98 0 5.4-2.41 5.4-5.38s-2.42-5.37-5.4-5.37z',
    save: 'M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-1 9h-4v4h-2v-4H9V9h4V5h2v4h4v2z',
    done: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
    info: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
    problem: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z',
    copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.appendChild(path);
    return svg;
  }

  function setIcon(host, name) {
    if (host.dataset.icon === name) return;
    host.dataset.icon = name;
    host.replaceChildren(icon(name));
  }

  function h(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  }

  function iconButton(name, label, onClick, className) {
    const button = h('button', 'icon-btn' + (className ? ' ' + className : ''));
    button.type = 'button';
    setLabel(button, label);
    setIcon(button, name);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick(event);
    });
    return button;
  }

  /** Names a control for screen readers and for the hover description (see "tooltips" below). */
  function setLabel(node, label) {
    node.setAttribute('aria-label', label);
    node.dataset.tip = label;
  }

  function textButton(label, onClick, primary) {
    const button = h('button', primary ? 'btn primary' : 'btn', label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function context(node, value) {
    node.dataset.vscodeContext = JSON.stringify({ preventDefaultContextMenuItems: true, ...value });
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const hrs = Math.floor(total / 3600);
    const min = Math.floor((total % 3600) / 60);
    const sec = String(total % 60).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${String(min).padStart(2, '0')}:${sec}` : `${min}:${sec}`;
  }

  // ------------------------------------------------------------------- text

  const STRINGS = window.BSIDE_STRINGS;
  const LANGUAGE = (document.documentElement.lang || 'en').toLowerCase().startsWith('ko') ? 'ko' : 'en';

  /** Looks up a string for the current language and fills in {0}, {1}, … */
  function t(key, ...args) {
    const template = STRINGS[LANGUAGE][key] ?? STRINGS.en[key] ?? key;
    return template.replace(/\{(\d+)\}/g, (match, index) => (index in args ? String(args[index]) : match));
  }

  function songCount(count) {
    return count === 1 ? t('songCountOne') : t('songCount', count);
  }

  function send(type, payload) {
    vscode.postMessage({ type, ...payload });
  }

  function command(name, args) {
    send('cmd', { name, args: args || null });
  }

  // ------------------------------------------------------------------ state

  let session = { link: 'starting', pairingCode: null, player: null, error: null };
  let playlists = { items: [], loading: false, error: null };
  let config = { queuePreviewCount: 5, port: 47821 };

  const ui = {
    collapsed: saved.collapsed || {},
    queueExpanded: false,
    searchOpen: false,
    searchRequest: 0,
    searchLoading: false,
    searchError: null,
    searchResults: null,
    /** What was searched for, and the filter (YouTube Music's own value) applied to it, if any. */
    searchQuery: '',
    searchParams: null,
    /** The filters YouTube Music offered for the current search words. */
    searchFilters: [],
  };

  // Songs of the playlists that have been opened, by playlist id:
  // { status: 'loading' | 'ready' | 'error', tracks, hasMore, error, requestId }
  const playlistSongs = new Map();
  /** Ids of the playlists that are open right now. */
  const openLists = new Set();
  let songsRequest = 0;
  /** Bumped whenever an open list or its songs change, so the lists redraw. */
  let listsVersion = 0;

  // Pages opened from Browse (Home, Charts, an album, an artist…), one inside
  // another; the last one is on screen. Each:
  // { id, title, status: 'loading' | 'ready' | 'error', page, error, requestId, scroll }
  // A page is { title, subtitle, thumbnail, playlistId, shelves: [{ title, items }] }, and an item is a
  // song (videoId), a playlist (playlistId, opens in place), or an album or artist (pageId, opens as a page).
  const pageStack = [];
  let pageRequest = 0;
  let pagesVersion = 0;

  // Lyrics stay closed until asked for, so nothing is requested for people who
  // never open them. Whether they are open, and how tall the box is, is kept
  // by the extension, so it is the same in every window and after a restart.
  const LYRICS_MIN_HEIGHT = 63;
  const LYRICS_MAX_HEIGHT = 2000;
  const LYRICS_DEFAULT_HEIGHT = 210;
  const lyricsUi = { open: false, height: LYRICS_DEFAULT_HEIGHT };
  /** The lyrics of one song: { videoId, status: 'loading' | 'ready' | 'none' | 'error', text, source, error, requestId } */
  let lyrics = null;
  let lyricsRequest = 0;
  let resizingLyrics = false;

  // Position is extrapolated between updates so the bar moves smoothly.
  const clock = { position: 0, at: performance.now(), playing: false, duration: 0 };
  let seeking = false;
  let ignoreProgressUntil = 0;
  let volumeHoldUntil = 0;
  let volumeTimer = null;

  function persist() {
    vscode.setState({ collapsed: ui.collapsed });
  }

  // -------------------------------------------------------------------- DOM

  const app = document.getElementById('app');
  context(app, {});
  const el = {};

  /** `control` ({ collapsed(), toggle() }) replaces the remembered open/closed state for a section that keeps its own. */
  function section(id, title, control) {
    const root = h('section', 'sec');
    const header = h('div', 'sec-h');
    header.tabIndex = 0;
    header.setAttribute('role', 'button');
    const chevron = h('span', 'sec-chevron');
    chevron.appendChild(icon('chevron'));
    const label = h('span', 'sec-title', title);
    const extra = h('span', 'sec-extra');
    header.append(chevron, label, extra);
    const body = h('div', 'sec-b');
    root.append(header, body);
    const apply = () => {
      const collapsed = control ? control.collapsed() : !!ui.collapsed[id];
      root.classList.toggle('collapsed', collapsed);
      header.setAttribute('aria-expanded', String(!collapsed));
    };
    const toggle = () => {
      if (control) {
        control.toggle();
      } else {
        ui.collapsed[id] = !ui.collapsed[id];
        persist();
      }
      apply();
    };
    header.addEventListener('click', toggle);
    header.addEventListener('keydown', (event) => {
      if (event.target !== header) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });
    apply();
    return { root, body, extra, apply };
  }

  function build() {
    // Search bar
    el.search = h('div', 'search');
    el.searchInput = h('input', 'search-input');
    el.searchInput.type = 'text';
    el.searchInput.placeholder = t('searchPlaceholder');
    el.searchInput.setAttribute('aria-label', t('searchLabel'));
    el.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') runSearch();
      if (event.key === 'Escape') closeSearch();
    });
    el.search.append(el.searchInput, iconButton('close', t('searchClose'), closeSearch));
    el.search.hidden = true;

    // Full-pane message (not connected, approval, errors)
    el.gate = h('div', 'gate');
    el.gateIcon = h('div', 'gate-icon');
    el.gateTitle = h('div', 'gate-title');
    el.gateBody = h('div', 'gate-body');
    el.gateCode = h('div', 'gate-code');
    el.gateActions = h('div', 'gate-actions');
    el.gate.append(el.gateIcon, el.gateTitle, el.gateBody, el.gateCode, el.gateActions);

    el.main = h('div', 'main');
    el.notice = h('div', 'notice');
    el.notice.hidden = true;

    // Now playing
    const now = section('now', t('nowPlaying'));
    el.now = h('div', 'now');
    context(el.now, { webviewSection: 'now' });

    const top = h('div', 'now-top');
    el.art = h('div', 'art');
    el.artImg = h('img');
    el.artImg.alt = '';
    el.artImg.addEventListener('error', () => el.art.classList.add('empty'));
    el.artImg.addEventListener('load', () => el.art.classList.remove('empty'));
    const artFallback = h('span', 'art-fallback');
    artFallback.appendChild(icon('note'));
    el.art.append(el.artImg, artFallback);
    const meta = h('div', 'meta');
    el.title = h('div', 'title');
    el.artist = h('div', 'sub');
    el.album = h('div', 'sub');
    meta.append(el.title, el.artist, el.album);
    el.like = iconButton('heart', t('like'), () => command('toggleLike'), 'like');
    el.save = iconButton('save', t('addToPlaylist'), () => {
      const track = session.player && session.player.track;
      if (track) send('addToPlaylist', { videoId: track.videoId, title: track.title });
    });
    top.append(el.art, meta, el.save, el.like);

    el.seek = h('input', 'range seek');
    el.seek.type = 'range';
    el.seek.min = '0';
    el.seek.max = '1000';
    el.seek.step = '1';
    setLabel(el.seek, t('seek'));
    el.seek.addEventListener('input', () => {
      seeking = true;
      const target = (Number(el.seek.value) / 1000) * clock.duration;
      el.timeNow.textContent = formatTime(target);
      setFill(el.seek, Number(el.seek.value) / 10);
    });
    el.seek.addEventListener('change', () => {
      const target = (Number(el.seek.value) / 1000) * clock.duration;
      seeking = false;
      clock.position = target;
      clock.at = performance.now();
      ignoreProgressUntil = performance.now() + 900;
      command('seek', { positionSec: Math.round(target * 10) / 10 });
    });
    const times = h('div', 'times');
    el.timeNow = h('span', '', '0:00');
    el.timeTotal = h('span', '', '0:00');
    times.append(el.timeNow, el.timeTotal);

    const controls = h('div', 'controls');
    el.shuffle = iconButton('shuffle', t('shuffle'), () => command('shuffle'));
    el.prev = iconButton('previous', t('previous'), () => command('previous'), 'big');
    el.play = iconButton('play', t('play'), () => command('playPause'), 'play');
    el.next = iconButton('next', t('next'), () => command('next'), 'big');
    el.repeat = iconButton('repeat', t('repeat'), () => command('cycleRepeat'));
    controls.append(el.shuffle, el.prev, el.play, el.next, el.repeat);

    const volume = h('div', 'volume');
    el.mute = iconButton('volume', t('mute'), () => command('toggleMute'));
    el.vol = h('input', 'range');
    el.vol.type = 'range';
    el.vol.min = '0';
    el.vol.max = '100';
    el.vol.step = '1';
    setLabel(el.vol, t('volume'));
    el.vol.addEventListener('input', () => {
      const value = Number(el.vol.value);
      volumeHoldUntil = performance.now() + 700;
      el.volValue.textContent = String(value);
      setFill(el.vol, value);
      if (volumeTimer) return;
      volumeTimer = setTimeout(() => {
        volumeTimer = null;
        command('setVolume', { volume: Number(el.vol.value) });
      }, 80);
    });
    el.volValue = h('span', 'vol-value', '0');
    volume.append(el.mute, el.vol, el.volValue);

    el.now.append(top, el.seek, times, controls, volume);
    el.nowEmpty = h('div', 'empty', t('nowEmpty'));
    now.body.append(el.now, el.nowEmpty);

    // Lyrics
    const words = section('lyrics', t('lyrics'), { collapsed: () => !lyricsUi.open, toggle: toggleLyrics });
    el.lyricsSection = words.root;
    el.lyricsApply = words.apply;
    el.lyricsCopy = iconButton('copy', t('copyLyrics'), () => lyrics && lyrics.status === 'ready' && send('copyLyrics', { videoId: lyrics.videoId }), 'small');
    words.extra.appendChild(el.lyricsCopy);
    el.lyricsNote = h('div', 'empty');
    el.lyricsRetry = h('button', 'more', t('tryAgain'));
    el.lyricsRetry.type = 'button';
    el.lyricsRetry.addEventListener('click', () => lyrics && loadLyrics(lyrics.videoId));
    el.lyricsBox = h('div', 'lyrics');
    el.lyricsBox.tabIndex = 0;
    el.lyricsBox.setAttribute('role', 'region');
    el.lyricsBox.setAttribute('aria-label', t('lyrics'));
    el.lyricsText = h('div', 'lyrics-text');
    el.lyricsSource = h('div', 'lyrics-source');
    el.lyricsBox.append(el.lyricsText, el.lyricsSource);
    el.lyricsGrip = h('div', 'grip');
    el.lyricsGrip.tabIndex = 0;
    el.lyricsGrip.setAttribute('role', 'separator');
    el.lyricsGrip.setAttribute('aria-orientation', 'horizontal');
    el.lyricsGrip.setAttribute('aria-valuemin', String(LYRICS_MIN_HEIGHT));
    setLabel(el.lyricsGrip, t('resizeLyrics'));
    wireLyricsGrip();
    words.body.append(el.lyricsNote, el.lyricsRetry, el.lyricsBox, el.lyricsGrip);

    // Up next
    const queue = section('queue', t('upNext'));
    el.queueSection = queue.root;
    el.queueCount = h('span', 'sec-count');
    el.autoplay = iconButton('autoplay', t('autoplayOn'), () => command('setAutoplay', { enabled: !(session.player && session.player.autoplay) }), 'small');
    el.clearQueue = iconButton('trash', t('clearQueue'), () => command('queueClear'), 'small');
    queue.extra.append(el.queueCount, el.autoplay, el.clearQueue);
    el.queueList = h('div', 'list');
    el.queueMore = h('button', 'more');
    el.queueMore.type = 'button';
    el.queueMore.addEventListener('click', () => {
      ui.queueExpanded = !ui.queueExpanded;
      renderQueue(true);
    });
    queue.body.append(el.queueList, el.queueMore);

    // Playlists
    const lists = section('playlists', t('playlists'));
    el.playlistSection = lists.root;
    lists.extra.appendChild(
      iconButton(
        'refresh',
        t('refreshPlaylists'),
        () => {
          playlistSongs.clear();
          for (const id of openLists) loadSongs(id);
          listsVersion++;
          send('refreshPlaylists');
          renderPlaylists();
        },
        'small',
      ),
    );
    el.playlistList = h('div', 'list');
    lists.body.append(el.playlistList);

    // Browse: the places to find something to play. Each opens as a page.
    const browse = section('browse', t('browse'));
    el.browseSection = browse.root;
    const places = h('div', 'list');
    for (const [id, name, picture] of [
      ['home', t('home'), 'home'],
      ['charts', t('charts'), 'chart'],
      ['new', t('newAlbums'), 'album'],
      ['history', t('recentlyPlayed'), 'history'],
    ]) {
      places.appendChild(row({ title: name, fallbackIcon: picture, plain: true, goesIn: true, onActivate: () => openPage(id, name) }));
    }
    browse.body.append(places);

    // A page (replaces the lists while one is open)
    el.page = h('section', 'sec');
    const pageHeader = h('div', 'sec-h static page-h');
    el.pageBack = iconButton('back', t('back'), closePage, 'small');
    el.pageTitle = h('span', 'sec-title');
    el.pagePlay = iconButton('play', t('playAll'), () => {
      const top = pageStack[pageStack.length - 1];
      if (top && top.page && top.page.playlistId) command('playVideo', { playlistId: top.page.playlistId });
    }, 'small');
    pageHeader.append(el.pageBack, el.pageTitle, el.pagePlay);
    el.pageList = h('div', 'list');
    el.page.append(pageHeader, el.pageList);
    el.page.hidden = true;

    // Search results (replaces the two lists above while searching)
    el.results = h('section', 'sec');
    const resultsHeader = h('div', 'sec-h static');
    el.resultsTitle = h('span', 'sec-title', t('searchResults'));
    resultsHeader.append(el.resultsTitle);
    el.filters = h('div', 'chips');
    el.filters.setAttribute('role', 'group');
    el.filters.setAttribute('aria-label', t('filters'));
    el.resultsList = h('div', 'list');
    el.results.append(resultsHeader, el.filters, el.resultsList);
    el.results.hidden = true;

    el.main.append(el.notice, now.root, words.root, queue.root, lists.root, browse.root, el.page, el.results);
    app.append(el.search, el.gate, el.main);
  }

  function setFill(range, percent) {
    range.style.setProperty('--p', `${Math.max(0, Math.min(100, percent))}%`);
  }

  // --------------------------------------------------------------- rendering

  function gateFor() {
    const { link, player } = session;
    if (link === 'connected' && player) return null;
    if (link === 'pairing') {
      return {
        icon: 'bars',
        title: t('pairingTitle'),
        body: t('pairingBody'),
        code: session.pairingCode,
        actions: [
          [t('allow'), () => send('pair', { allow: true }), true],
          [t('deny'), () => send('pair', { allow: false }), false],
        ],
      };
    }
    if (link === 'error') {
      return { icon: 'bars', title: t('errorTitle'), body: errorBody(session.error), actions: [] };
    }
    if (link === 'starting') {
      return { icon: 'bars', title: t('startingTitle'), body: '', actions: [] };
    }
    if (link === 'connected') {
      return {
        icon: 'bars',
        title: t('findingTitle'),
        body: t('findingBody'),
        actions: [[t('openApp'), () => send('openApp'), true]],
      };
    }
    return {
      icon: 'bars',
      title: t('waitingTitle'),
      body: t('waitingBody'),
      actions: [
        [t('openApp'), () => send('openApp'), true],
        [t('setupGuide'), () => send('guide'), false],
      ],
    };
  }

  /** The session carries an error code; turn it into a sentence. */
  function errorBody(code) {
    if (code === 'port_in_use') return t('errPortInUse', config.port);
    if (code === 'port_unavailable') return t('errPortUnavailable', config.port);
    return '';
  }

  let gateKey = '';

  function renderGate() {
    const gate = gateFor();
    el.gate.hidden = !gate;
    el.main.hidden = !!gate;
    if (!gate) {
      gateKey = '';
      return;
    }
    const key = JSON.stringify([gate.title, gate.body, gate.code, gate.actions.map((a) => a[0])]);
    if (key === gateKey) return;
    gateKey = key;
    setIcon(el.gateIcon, gate.icon);
    el.gateTitle.textContent = gate.title;
    el.gateBody.textContent = gate.body;
    el.gateBody.hidden = !gate.body;
    el.gateCode.textContent = gate.code || '';
    el.gateCode.hidden = !gate.code;
    el.gateActions.replaceChildren(...gate.actions.map(([label, onClick, primary]) => textButton(label, onClick, primary)));
  }

  function renderNow() {
    const player = session.player;
    const track = player && player.track;
    el.now.hidden = !track;
    el.nowEmpty.hidden = !!track;
    if (!player || !track) return;

    context(el.now, { webviewSection: 'now', videoId: track.videoId, title: track.title });
    el.title.textContent = track.title || t('untitled');
    el.artist.textContent = track.artist;
    el.album.textContent = player.adPlaying ? t('adPlaying') : track.album || '';
    el.album.hidden = !el.album.textContent;

    if (track.thumbnail) {
      if (el.artImg.getAttribute('src') !== track.thumbnail) el.artImg.src = track.thumbnail;
    } else {
      el.artImg.removeAttribute('src');
      el.art.classList.add('empty');
    }

    const liked = track.likeStatus === 'LIKE';
    setIcon(el.like, liked ? 'heartFilled' : 'heart');
    el.like.classList.toggle('on', liked);
    el.like.setAttribute('aria-pressed', String(liked));
    setLabel(el.like, liked ? t('unlike') : t('like'));

    setIcon(el.play, player.playing ? 'pause' : 'play');
    setLabel(el.play, player.playing ? t('pause') : t('play'));

    setIcon(el.repeat, player.repeat === 'ONE' ? 'repeatOne' : 'repeat');
    el.repeat.classList.toggle('on', player.repeat !== 'NONE');
    setLabel(el.repeat, { NONE: t('repeatNone'), ALL: t('repeatAll'), ONE: t('repeatOne') }[player.repeat]);

    setIcon(el.mute, player.muted || player.volume === 0 ? 'muted' : 'volume');
    setLabel(el.mute, player.muted ? t('unmute') : t('mute'));
    if (performance.now() > volumeHoldUntil) {
      el.vol.value = String(player.volume);
      el.volValue.textContent = String(player.volume);
      setFill(el.vol, player.volume);
    }

    clock.duration = track.durationSec;
    el.timeTotal.textContent = formatTime(track.durationSec);
    el.seek.disabled = !(track.durationSec > 0);
  }

  function tick() {
    if (!session.player || !session.player.track || seeking) return;
    const elapsed = clock.playing ? (performance.now() - clock.at) / 1000 : 0;
    const position = clock.duration > 0 ? Math.min(clock.duration, clock.position + elapsed) : clock.position + elapsed;
    el.timeNow.textContent = formatTime(position);
    const ratio = clock.duration > 0 ? position / clock.duration : 0;
    el.seek.value = String(Math.round(ratio * 1000));
    setFill(el.seek, ratio * 100);
  }

  function applyProgress(progress) {
    if (performance.now() < ignoreProgressUntil) {
      clock.playing = progress.playing;
      return;
    }
    clock.position = progress.positionSec;
    clock.at = performance.now();
    clock.playing = progress.playing && !progress.buffering;
  }

  // ------------------------------------------------------------------ lyrics

  function saveLyricsPrefs() {
    send('lyricsPrefs', { open: lyricsUi.open, height: lyricsUi.height });
  }

  function toggleLyrics() {
    lyricsUi.open = !lyricsUi.open;
    saveLyricsPrefs();
    renderLyrics();
  }

  function loadLyrics(videoId) {
    lyrics = { videoId, status: 'loading', requestId: ++lyricsRequest };
    send('lyrics', { videoId, requestId: lyrics.requestId });
    renderLyrics();
  }

  /** The tallest the box may be: no taller than the words themselves. */
  function lyricsHeightLimit() {
    return Math.max(LYRICS_MIN_HEIGHT, Math.min(LYRICS_MAX_HEIGHT, el.lyricsBox.scrollHeight));
  }

  function setLyricsHeight(height) {
    lyricsUi.height = Math.round(Math.max(LYRICS_MIN_HEIGHT, Math.min(lyricsHeightLimit(), height)));
    applyLyricsHeight();
  }

  // The saved height is an upper limit: short lyrics take only the room they need.
  function applyLyricsHeight() {
    el.lyricsBox.style.maxHeight = `${lyricsUi.height}px`;
    el.lyricsGrip.setAttribute('aria-valuenow', String(lyricsUi.height));
    el.lyricsGrip.setAttribute('aria-valuemax', String(LYRICS_MAX_HEIGHT));
  }

  /** Drag the bar under the lyrics to make the box taller or shorter; arrow keys do the same, a double click resets it. */
  function wireLyricsGrip() {
    const grip = el.lyricsGrip;
    let startY = 0;
    let startHeight = 0;
    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      resizingLyrics = true;
      startY = event.clientY;
      startHeight = el.lyricsBox.getBoundingClientRect().height;
      grip.setPointerCapture(event.pointerId);
      grip.classList.add('dragging');
    });
    grip.addEventListener('pointermove', (event) => {
      if (resizingLyrics) setLyricsHeight(startHeight + event.clientY - startY);
    });
    const finish = () => {
      if (!resizingLyrics) return;
      resizingLyrics = false;
      grip.classList.remove('dragging');
      saveLyricsPrefs();
    };
    grip.addEventListener('pointerup', finish);
    grip.addEventListener('pointercancel', finish);
    grip.addEventListener('dblclick', () => {
      setLyricsHeight(LYRICS_DEFAULT_HEIGHT);
      saveLyricsPrefs();
    });
    grip.addEventListener('keydown', (event) => {
      const current = el.lyricsBox.getBoundingClientRect().height;
      const target = { ArrowUp: current - 21, ArrowDown: current + 21, Home: LYRICS_MIN_HEIGHT, End: LYRICS_MAX_HEIGHT }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      setLyricsHeight(target);
      saveLyricsPrefs();
    });
  }

  let lyricsKey = null;

  function renderLyrics() {
    const track = session.player && session.player.track;
    el.lyricsSection.hidden = !track;
    el.lyricsApply();
    if (!track) return;
    if (lyricsUi.open && (!lyrics || lyrics.videoId !== track.videoId)) {
      loadLyrics(track.videoId);
      return;
    }
    const shown = lyricsUi.open && lyrics ? lyrics : null;
    const key = shown ? `${shown.videoId} ${shown.status} ${shown.requestId}` : '';
    if (key !== lyricsKey) {
      lyricsKey = key;
      const status = shown ? shown.status : '';
      el.lyricsCopy.hidden = status !== 'ready';
      el.lyricsBox.hidden = status !== 'ready';
      el.lyricsGrip.hidden = status !== 'ready';
      el.lyricsRetry.hidden = status !== 'error';
      el.lyricsNote.hidden = !status || status === 'ready';
      el.lyricsNote.textContent = { loading: t('loadingLyrics'), none: t('noLyrics'), error: (shown && shown.error) || '' }[status] || '';
      el.lyricsText.textContent = status === 'ready' ? shown.text : '';
      el.lyricsSource.textContent = status === 'ready' ? shown.source : '';
      el.lyricsSource.hidden = !el.lyricsSource.textContent;
      el.lyricsBox.scrollTop = 0;
    }
    if (!resizingLyrics) applyLyricsHeight();
  }

  function thumb(url, fallbackIcon) {
    const box = h('div', 'thumb');
    const fallback = h('span', 'thumb-fallback');
    fallback.appendChild(icon(fallbackIcon));
    box.appendChild(fallback);
    if (url) {
      const img = h('img');
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => img.remove());
      img.src = url;
      box.appendChild(img);
    }
    return box;
  }

  /**
   * One row of a list. `actions` are buttons at the right edge; `expandable`
   * adds an arrow that shows whether the row's songs are open.
   */
  function row({ title, subtitle, trailing, image, fallbackIcon, onActivate, ctx, current, dim, actions, expandable, open, child, plain, round, goesIn, number }) {
    const node = h('div', 'row');
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    if (current) node.classList.add('current');
    if (dim) node.classList.add('dim');
    if (child) node.classList.add('child');
    // A song says its title too, so that "Add to playlist…" can name it.
    if (ctx) context(node, ctx.videoId && title ? { ...ctx, title } : ctx);
    if (expandable) {
      node.setAttribute('aria-expanded', String(!!open));
      const arrow = h('span', 'row-chevron' + (open ? ' open' : ''));
      arrow.appendChild(icon('chevron'));
      node.appendChild(arrow);
    }
    // The songs of an album are numbered instead of repeating its cover.
    const picture = number ? h('div', 'thumb number', String(number)) : thumb(image, fallbackIcon || 'note');
    if (plain) {
      node.classList.add('plain');
      picture.classList.add('plain');
    }
    if (round) picture.classList.add('round');
    if (current) {
      const badge = h('span', 'thumb-badge');
      badge.appendChild(icon('bars'));
      picture.appendChild(badge);
    }
    const body = h('div', 'row-text');
    body.appendChild(h('div', 'row-title', title || t('untitled')));
    if (subtitle) body.appendChild(h('div', 'row-sub', subtitle));
    node.append(picture, body);
    for (const action of actions || []) node.appendChild(action);
    if (trailing) node.appendChild(h('span', 'row-trail', trailing));
    if (goesIn) {
      // An arrow at the right edge: this row opens a page.
      const arrow = h('span', 'row-go');
      arrow.appendChild(icon('chevron'));
      node.appendChild(arrow);
    }
    node.addEventListener('click', onActivate);
    node.addEventListener('keydown', (event) => {
      if (event.target !== node) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onActivate();
      }
    });
    return node;
  }

  // ---------------------------------------------- playlists and their songs

  function loadSongs(playlistId) {
    const requestId = ++songsRequest;
    playlistSongs.set(playlistId, { status: 'loading', requestId });
    send('playlistTracks', { playlistId, requestId });
  }

  function toggleList(playlistId) {
    if (openLists.has(playlistId)) {
      openLists.delete(playlistId);
    } else {
      openLists.add(playlistId);
      const known = playlistSongs.get(playlistId);
      if (!known || known.status === 'error') loadSongs(playlistId);
    }
    listsVersion++;
    renderPlaylists();
    renderResults();
    renderPage();
  }

  /**
   * A playlist: clicking the row opens or closes its songs; the button at the
   * right plays the whole playlist. Returns the row followed by its song rows.
   */
  function listRows({ id, title, subtitle, image, section }) {
    const open = openLists.has(id);
    const nodes = [
      row({
        title,
        subtitle,
        image,
        fallbackIcon: 'playlist',
        expandable: true,
        open,
        ctx: { webviewSection: section, playlistId: id },
        actions: [iconButton('play', t('playPlaylist'), () => command('playVideo', { playlistId: id }), 'small')],
        onActivate: () => toggleList(id),
      }),
    ];
    if (!open) return nodes;
    const songs = playlistSongs.get(id) || { status: 'loading' };
    if (songs.status === 'loading') {
      nodes.push(h('div', 'empty child', t('loadingSongs')));
    } else if (songs.status === 'error') {
      nodes.push(h('div', 'empty child', songs.error));
    } else if (songs.tracks.length === 0) {
      nodes.push(h('div', 'empty child', t('noSongs')));
    } else {
      for (const song of songs.tracks) {
        nodes.push(
          row({
            title: song.title,
            subtitle: song.artist,
            trailing: song.duration,
            image: song.thumbnail,
            child: true,
            ctx: { webviewSection: 'playlistTrack', videoId: song.videoId, playlistId: id },
            actions: [iconButton('playNext', t('playNext'), () => command('queueAdd', { videoId: song.videoId, where: 'next' }), 'small row-action')],
            // Played inside its playlist, so the rest of the playlist follows.
            onActivate: () => command('playVideo', { videoId: song.videoId, playlistId: id }),
          }),
        );
      }
      if (songs.hasMore) nodes.push(h('div', 'empty child', t('moreSongs', songs.tracks.length)));
    }
    return nodes;
  }

  let queueKey = '';

  function renderQueue(force) {
    const player = session.player;
    const queue = (player && player.queue) || [];
    const selected = queue.findIndex((item) => item.selected);
    const upcoming = selected >= 0 ? queue.slice(selected) : queue;
    const after = upcoming.length - (selected >= 0 ? 1 : 0);
    const limit = (selected >= 0 ? 1 : 0) + config.queuePreviewCount;
    const visible = ui.queueExpanded ? upcoming : upcoming.slice(0, limit);
    const hiddenCount = upcoming.length - visible.length;

    el.queueCount.textContent = after > 0 ? songCount(after) : '';
    // An older Chrome extension does not say whether autoplay is on; then there is no button for it.
    const autoplay = player ? player.autoplay : undefined;
    el.autoplay.hidden = typeof autoplay !== 'boolean';
    el.autoplay.classList.toggle('on', autoplay === true);
    el.autoplay.setAttribute('aria-pressed', String(autoplay === true));
    setLabel(el.autoplay, autoplay ? t('autoplayOn') : t('autoplayOff'));
    // Only songs that were put in the queue can be cleared; what autoplay suggests is not the queue.
    el.clearQueue.hidden = !upcoming.some((item) => !item.selected && !item.automix);

    const key = JSON.stringify([visible, hiddenCount, ui.queueExpanded, player ? player.playing : false]);
    if (!force && key === queueKey) return;
    queueKey = key;

    const nodes = [];
    let dividerShown = false;
    for (const item of visible) {
      if (item.automix && !dividerShown) {
        dividerShown = true;
        const divider = h('div', 'divider');
        divider.appendChild(h('span', '', t('autoplay')));
        nodes.push(divider);
      }
      nodes.push(
        row({
          title: item.title,
          subtitle: item.artist,
          trailing: item.duration,
          image: item.thumbnail,
          current: item.selected,
          dim: item.automix,
          ctx: { webviewSection: item.automix ? 'automixItem' : 'queueItem', index: item.index, videoId: item.videoId },
          onActivate: () => (item.selected ? command('playPause') : command('playQueueIndex', { index: item.index })),
        }),
      );
    }
    if (nodes.length === 0) nodes.push(h('div', 'empty', t('queueEmpty')));
    el.queueList.replaceChildren(...nodes);

    el.queueMore.hidden = !(hiddenCount > 0 || (ui.queueExpanded && upcoming.length > limit));
    el.queueMore.textContent = ui.queueExpanded ? t('showLess') : t('showMore', hiddenCount);
  }

  let playlistKey = '';

  function renderPlaylists() {
    const key = JSON.stringify(playlists) + listsVersion;
    if (key === playlistKey) return;
    playlistKey = key;
    const nodes = playlists.items.flatMap((item) =>
      listRows({ id: item.id, title: item.title, subtitle: item.subtitle || '', image: item.thumbnail, section: 'playlist' }),
    );
    if (nodes.length === 0) {
      const message = playlists.loading
        ? t('loading')
        : playlists.error || t('playlistsEmpty');
      nodes.push(h('div', 'empty', message));
    }
    el.playlistList.replaceChildren(...nodes);
  }

  function renderFilters() {
    el.filters.hidden = ui.searchFilters.length === 0;
    el.filters.replaceChildren(
      ...ui.searchFilters.map((filter) => {
        const on = filter.params === ui.searchParams;
        const chip = h('button', on ? 'chip on' : 'chip', filter.label);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(on));
        // Pressing the selected filter again goes back to all results.
        chip.addEventListener('click', () => search(ui.searchQuery, on ? null : filter.params));
        return chip;
      }),
    );
  }

  function renderResults() {
    const showing = searchShowing();
    showLists();
    if (!showing) return;
    renderFilters();
    const nodes = [];
    if (ui.searchLoading) {
      nodes.push(h('div', 'empty', t('searching')));
    } else if (ui.searchError) {
      nodes.push(h('div', 'empty', ui.searchError));
    } else if (ui.searchResults.length === 0) {
      nodes.push(h('div', 'empty', t('searchEmpty')));
    } else {
      for (const item of ui.searchResults) {
        if (item.videoId) {
          // A song or a video: click plays it.
          nodes.push(
            row({
              title: item.title,
              subtitle: item.subtitle,
              image: item.thumbnail,
              ctx: { webviewSection: 'searchItem', videoId: item.videoId },
              actions: [iconButton('playNext', t('playNext'), () => command('queueAdd', { videoId: item.videoId, where: 'next' }), 'small row-action')],
              onActivate: () => command('playVideo', { videoId: item.videoId }),
            }),
          );
        } else if (item.browsable) {
          // A playlist: click shows its songs, the button plays all of it.
          nodes.push(...listRows({ id: item.playlistId, title: item.title, subtitle: item.subtitle, image: item.thumbnail, section: 'searchList' }));
        } else {
          // An album or an artist: it can only be played as a whole.
          nodes.push(
            row({
              title: item.title,
              subtitle: item.subtitle,
              image: item.thumbnail,
              fallbackIcon: 'playlist',
              ctx: { webviewSection: 'searchList', playlistId: item.playlistId },
              actions: [iconButton('play', t('play'), () => command('playVideo', { playlistId: item.playlistId }), 'small')],
              onActivate: () => command('playVideo', { playlistId: item.playlistId }),
            }),
          );
        }
      }
    }
    el.resultsList.replaceChildren(...nodes);
  }

  // ------------------------------------------------------------------ pages

  function searchShowing() {
    return !!(ui.searchOpen && (ui.searchLoading || ui.searchError || ui.searchResults));
  }

  /** Search results and an open page each take the place of the lists; search comes first. */
  function showLists() {
    const searching = searchShowing();
    const paging = !searching && pageStack.length > 0;
    el.results.hidden = !searching;
    el.page.hidden = !paging;
    for (const part of [el.queueSection, el.playlistSection, el.browseSection]) part.hidden = searching || paging;
  }

  function openPage(id, title) {
    const top = pageStack[pageStack.length - 1];
    if (top) top.scroll = document.scrollingElement.scrollTop;
    const entry = { id, title: title || '', status: 'loading', requestId: ++pageRequest, scroll: 0 };
    pageStack.push(entry);
    send('page', { pageId: id, requestId: entry.requestId });
    pagesVersion++;
    renderPage();
    document.scrollingElement.scrollTop = 0;
  }

  /** Back: to the page this one was opened from, or to the lists. */
  function closePage() {
    pageStack.pop();
    pagesVersion++;
    renderPage();
    const top = pageStack[pageStack.length - 1];
    document.scrollingElement.scrollTop = top ? top.scroll : 0;
  }

  /** One thing on a page. */
  function pageItem(item, page) {
    const base = { title: item.title, subtitle: item.subtitle, image: item.thumbnail, trailing: item.trailing };
    if (item.kind === 'song') {
      // A song of an album is played inside the album, so the rest of it follows.
      const inside = page.playlistId && item.inList ? page.playlistId : null;
      const playing = session.player && session.player.track && session.player.track.videoId === item.videoId;
      return [
        row({
          ...base,
          current: playing,
          number: inside && !playing ? item.number : undefined,
          ctx: { webviewSection: 'pageItem', videoId: item.videoId, ...(inside ? { playlistId: inside } : {}) },
          actions: [iconButton('playNext', t('playNext'), () => command('queueAdd', { videoId: item.videoId, where: 'next' }), 'small row-action')],
          onActivate: () => command('playVideo', inside ? { videoId: item.videoId, playlistId: inside } : { videoId: item.videoId }),
        }),
      ];
    }
    if (item.kind === 'playlist') return listRows({ id: item.playlistId, title: item.title, subtitle: item.subtitle, image: item.thumbnail, section: 'pageList' });
    if (item.kind === 'artist') {
      return [row({ ...base, fallbackIcon: 'person', round: true, goesIn: true, ctx: { webviewSection: 'pageArtist', pageId: item.pageId }, onActivate: () => openPage(item.pageId, item.title) })];
    }
    // An album: the row opens it; the button plays all of it.
    return [
      row({
        ...base,
        fallbackIcon: 'album',
        goesIn: true,
        ctx: { webviewSection: 'pageAlbum', pageId: item.pageId, playlistId: item.playlistId },
        actions: item.playlistId ? [iconButton('play', t('playAll'), () => command('playVideo', { playlistId: item.playlistId }), 'small row-action')] : [],
        onActivate: () => openPage(item.pageId, item.title),
      }),
    ];
  }

  let pageKey = '';

  function renderPage() {
    showLists();
    const top = pageStack[pageStack.length - 1];
    if (!top) {
      pageKey = '';
      return;
    }
    const playingId = session.player && session.player.track ? session.player.track.videoId : '';
    const key = `${top.requestId} ${top.status} ${pagesVersion} ${listsVersion} ${playingId}`;
    if (key === pageKey) return;
    pageKey = key;
    const page = top.page;
    el.pageTitle.textContent = (page && page.title) || top.title;
    el.pagePlay.hidden = !(page && page.playlistId);
    const nodes = [];
    if (top.status === 'loading') {
      nodes.push(h('div', 'empty', t('loading')));
    } else if (top.status === 'error') {
      nodes.push(h('div', 'empty', top.error));
    } else {
      if (page.subtitle || page.thumbnail) {
        // What the page is about: an album's cover and year, an artist's picture.
        const about = h('div', 'page-about');
        const picture = thumb(page.thumbnail, page.round ? 'person' : 'album');
        if (page.round) picture.classList.add('round');
        const words = h('div', 'row-text');
        words.append(h('div', 'row-title', page.title || top.title), h('div', 'row-sub', page.subtitle || ''));
        about.append(picture, words);
        nodes.push(about);
      }
      for (const shelf of page.shelves) {
        if (shelf.title) nodes.push(h('div', 'shelf', shelf.title));
        for (const item of shelf.items) nodes.push(...pageItem(item, page));
      }
      if (page.shelves.every((shelf) => shelf.items.length === 0)) nodes.push(h('div', 'empty', t('pageEmpty')));
    }
    el.pageList.replaceChildren(...nodes);
  }

  function renderNotice() {
    const player = session.player;
    const limited = !!player && !player.source.store;
    el.notice.hidden = !limited;
    if (limited) {
      el.notice.textContent = t('limited');
    }
  }

  function render() {
    renderGate();
    el.search.hidden = !ui.searchOpen || !session.player;
    if (!session.player) return;
    renderNotice();
    renderNow();
    renderLyrics();
    renderQueue(false);
    renderPlaylists();
    renderResults();
    renderPage();
    tick();
  }

  // ------------------------------------------------------------------ search

  function openSearch() {
    ui.searchOpen = true;
    render();
    el.searchInput.focus();
    el.searchInput.select();
  }

  function closeSearch() {
    ui.searchOpen = false;
    ui.searchLoading = false;
    ui.searchError = null;
    ui.searchResults = null;
    ui.searchFilters = [];
    ui.searchParams = null;
    ui.searchRequest++;
    render();
  }

  /** Searches for `query`, with one of the offered filters (`params`) or none. */
  function search(query, params) {
    // New words start without a filter; the same words keep the filters already offered.
    if (query !== ui.searchQuery) ui.searchFilters = [];
    ui.searchQuery = query;
    ui.searchParams = params;
    ui.searchRequest++;
    ui.searchLoading = true;
    ui.searchError = null;
    ui.searchResults = null;
    send('search', { query, params, requestId: ui.searchRequest });
    render();
  }

  function runSearch() {
    const query = el.searchInput.value.trim();
    if (query) search(query, null);
  }

  // ---------------------------------------------------------------- messages

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message.type !== 'string') return;
    switch (message.type) {
      case 'session':
        session = message.session;
        if (session.player) applyProgress(session.player);
        render();
        break;
      case 'progress':
        if (session.player) {
          session.player.playing = message.playing;
          session.player.buffering = message.buffering;
          session.player.positionSec = message.positionSec;
          applyProgress(message);
          setIcon(el.play, message.playing ? 'pause' : 'play');
          setLabel(el.play, message.playing ? t('pause') : t('play'));
          renderQueue(false);
          tick();
        }
        break;
      case 'playlists':
        playlists = message.playlists;
        if (session.player) renderPlaylists();
        break;
      case 'config':
        if (message.config.lyrics && !resizingLyrics) {
          lyricsUi.open = !!message.config.lyrics.open;
          lyricsUi.height = message.config.lyrics.height;
          if (session.player) renderLyrics();
        }
        config = { ...config, ...message.config };
        if (session.player) renderQueue(true);
        else renderGate();
        break;
      case 'searchResults':
        if (message.requestId !== ui.searchRequest) break;
        ui.searchLoading = false;
        ui.searchError = message.error || null;
        ui.searchResults = message.error ? null : message.items;
        // The filters are the ones offered for the unfiltered search of these words.
        if (!message.error && ui.searchParams === null) ui.searchFilters = message.filters || [];
        renderResults();
        break;
      case 'playlistTracks': {
        const known = playlistSongs.get(message.playlistId);
        if (!known || known.requestId !== message.requestId) break;
        playlistSongs.set(
          message.playlistId,
          message.error
            ? { status: 'error', error: message.error, requestId: message.requestId }
            : { status: 'ready', tracks: message.tracks, hasMore: !!message.hasMore, requestId: message.requestId },
        );
        listsVersion++;
        renderPlaylists();
        renderResults();
        break;
      }
      case 'page': {
        const entry = pageStack.find((candidate) => candidate.requestId === message.requestId);
        if (!entry) break;
        if (message.error) Object.assign(entry, { status: 'error', error: message.error });
        else Object.assign(entry, { status: 'ready', page: message.page });
        renderPage();
        break;
      }
      case 'toast':
        if (typeof message.text === 'string' && message.text) showNotice(message.text, message.tone);
        break;
      case 'openPage':
        // "Go to album" and "Go to artist" from the right-click menu.
        if (typeof message.pageId === 'string') openPage(message.pageId, message.title || '');
        break;
      case 'lyrics':
        if (!lyrics || lyrics.requestId !== message.requestId) break;
        lyrics = message.error
          ? { ...lyrics, status: 'error', error: message.error }
          : { ...lyrics, status: message.lyrics ? 'ready' : 'none', text: message.lyrics || '', source: message.source || '' };
        renderLyrics();
        break;
      case 'focusSearch':
        openSearch();
        break;
      default:
        break;
    }
  });

  // ----------------------------------------------------------------- notices
  //
  // What an action led to ("Added to …", "Already in …", an error) is said
  // here, in the sidebar, where the action was taken: a box at the bottom that
  // goes away by itself, or at a click.

  const notice = h('div', 'toast');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.hidden = true;
  const noticeIcon = h('span', 'toast-icon');
  const noticeText = h('span', 'toast-text');
  const noticeClose = iconButton('close', t('closeNotice'), () => hideNotice(), 'small toast-close');
  notice.append(noticeIcon, noticeText, noticeClose);
  document.body.appendChild(notice);
  let noticeTimer = null;
  let noticeStay = 0;

  function hideNotice() {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
    notice.hidden = true;
  }

  /** `tone`: ok (it was done), warn (nothing was done, and why), error. */
  function showNotice(text, tone) {
    hideNotice();
    notice.className = `toast ${tone === 'warn' || tone === 'error' ? tone : 'ok'}`;
    noticeIcon.replaceChildren(icon(tone === 'error' ? 'problem' : tone === 'warn' ? 'info' : 'done'));
    noticeText.textContent = text;
    notice.hidden = false;
    // Long enough to read at leisure; something that was not done stays longer still.
    noticeStay = tone === 'ok' ? 8000 : 12000;
    noticeTimer = setTimeout(hideNotice, noticeStay);
  }

  // It does not go away while the pointer is on it, or while its button has the keyboard.
  const holdNotice = () => {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
  };
  const releaseNotice = () => {
    if (!notice.hidden && !noticeTimer) noticeTimer = setTimeout(hideNotice, Math.min(noticeStay, 4000));
  };
  notice.addEventListener('pointerenter', holdNotice);
  notice.addEventListener('pointerleave', releaseNotice);
  notice.addEventListener('focusin', holdNotice);
  notice.addEventListener('focusout', releaseNotice);

  // ---------------------------------------------------------------- tooltips
  //
  // Hovering a button shows what it does; hovering text that was cut short
  // with "…" shows all of it. (Drawn here instead of with the browser's own
  // title tooltips so that they appear quickly and look like the editor's.)

  const tip = h('div', 'tip');
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.appendChild(tip);
  let tipTimer = null;
  let tipOwner = null;

  /** The element under `target` that has something to say, and what it says. */
  function tipFor(target) {
    for (let node = target; node && node !== document.body; node = node.parentElement) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.dataset.tip) return { owner: node, text: node.dataset.tip };
      if (node.matches('.title, .sub, .row-title, .row-sub, .chip') && node.scrollWidth > node.clientWidth + 1) {
        return { owner: node, text: node.textContent };
      }
    }
    return null;
  }

  function placeTip(owner) {
    const box = owner.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const left = Math.max(4, Math.min(window.innerWidth - width - 4, box.left + box.width / 2 - width / 2));
    const below = box.bottom + 6;
    const top = below + height > window.innerHeight - 4 ? Math.max(4, box.top - height - 6) : below;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function showTip(found) {
    tipOwner = found.owner;
    tip.textContent = found.text;
    tip.hidden = false;
    placeTip(found.owner);
  }

  function hideTip() {
    if (tipTimer) clearTimeout(tipTimer);
    tipTimer = null;
    tipOwner = null;
    tip.hidden = true;
  }

  document.addEventListener('pointerover', (event) => {
    const found = tipFor(event.target);
    if (!found) {
      hideTip();
      return;
    }
    if (found.owner === tipOwner) return;
    const wasShowing = !tip.hidden;
    hideTip();
    // Once one is showing, moving to the next control switches at once.
    if (wasShowing) showTip(found);
    else tipTimer = setTimeout(() => showTip(found), 450);
  });
  document.addEventListener('pointerleave', hideTip);
  document.addEventListener('pointerdown', hideTip);
  document.addEventListener('keydown', hideTip);
  document.addEventListener('scroll', hideTip, true);
  window.addEventListener('blur', hideTip);
  // Keyboard users get the same descriptions when a control takes focus.
  document.addEventListener('focusin', (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) return;
    const found = tipFor(event.target);
    if (found && found.owner === event.target) showTip(found);
  });
  document.addEventListener('focusout', hideTip);

  build();
  render();
  setInterval(tick, 250);
  send('ready');
})();

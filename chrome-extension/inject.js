// Runs inside the YouTube Music page itself (the "MAIN" world), from document_start.
//
// It reads the player's state and runs player commands. Everything it sends
// goes to content.js through window.postMessage and from there to VS Code on
// this computer. Nothing here talks to any server other than YouTube Music.
//
// Acknowledgement: the way this script reaches the player (watching the
// provider map, the store actions, the service-request events) follows the
// approach of YouTube Music Desktop App (https://github.com/ytmdesktop/ytmdesktop,
// GPL-3.0). This project is distributed under GPL-3.0 as well.
//
// How it reaches the player: YouTube Music registers its player controller and
// its state store in an internal dependency-injection map. We watch Map.set
// briefly while the page boots to catch those two objects, then put Map.set
// back. If that misses (for example the extension was loaded after the page),
// we fall back to the player element and the visible queue in the page.

(() => {
  'use strict';

  if (window.__bsideInjected) return;
  window.__bsideInjected = true;

  const TO_PAGE = 'to-page';
  const FROM_PAGE = 'from-page';
  const MAX_QUEUE = 500;

  const hooked = { controller: null, stateStore: null };

  // ---------------------------------------------------------------- hook

  const originalSet = Map.prototype.set;
  let hookActive = true;

  function restoreMapSet() {
    if (!hookActive) return;
    hookActive = false;
    try {
      if (Map.prototype.set === hookedSet) {
        Object.defineProperty(Map.prototype, 'set', { value: originalSet });
      }
    } catch {
      /* leave it; the wrapper is a plain pass-through once inactive */
    }
  }

  function hookedSet(key, value) {
    if (hookActive) {
      try {
        const name = key != null ? key.name : undefined;
        if (name === 'PLAYER_CONTROLLER_TOKEN' && value && value.useClass) {
          const Original = value.useClass;
          value.useClass = new Proxy(Original, {
            construct(target, args, newTarget) {
              const instance = Reflect.construct(target, args, newTarget);
              hooked.controller = instance;
              if (hooked.stateStore) restoreMapSet();
              return instance;
            },
          });
        } else if (name === 'STATE_STORE_TOKEN' && value && value.useFactory) {
          const factory = value.useFactory;
          value.useFactory = new Proxy(factory, {
            apply(target, thisArg, args) {
              const instance = Reflect.apply(target, thisArg, args);
              hooked.stateStore = instance;
              if (hooked.controller) restoreMapSet();
              return instance;
            },
          });
        }
      } catch {
        /* never let our hook break the page */
      }
    }
    return originalSet.call(this, key, value);
  }

  try {
    Object.defineProperty(Map.prototype, 'set', { value: hookedSet });
  } catch {
    hookActive = false;
  }
  // Whatever happens, stop watching after two minutes.
  setTimeout(restoreMapSet, 120000);

  // ------------------------------------------------------------- helpers

  function safe(fn, fallback = null) {
    try {
      const value = fn();
      return value === undefined ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function post(message) {
    window.postMessage({ __ytms: FROM_PAGE, ...message }, location.origin);
  }

  function text(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node.runs)) return node.runs.map((run) => run.text || '').join('');
    return node.simpleText || '';
  }

  function pickThumb(thumbs, size) {
    if (!Array.isArray(thumbs) || thumbs.length === 0) return null;
    const sorted = thumbs
      .filter((t) => t && typeof t.url === 'string')
      .sort((a, b) => (a.width || 0) - (b.width || 0));
    if (sorted.length === 0) return null;
    const chosen = sorted.find((t) => (t.width || 0) >= size) || sorted[sorted.length - 1];
    let url = chosen.url;
    if (url.startsWith('//')) url = 'https:' + url;
    // Google-hosted artwork carries its size in the URL; ask for the size we need.
    if (/=w\d+-h\d+/.test(url)) url = url.replace(/=w\d+-h\d+/, `=w${size}-h${size}`);
    return url.startsWith('https://') ? url : null;
  }

  function unwrapQueueItem(item) {
    if (!item) return null;
    return (
      item.playlistPanelVideoRenderer ||
      safe(() => item.playlistPanelVideoWrapperRenderer.primaryRenderer.playlistPanelVideoRenderer) ||
      null
    );
  }

  function deepFind(root, key, limit) {
    const found = [];
    const stack = [root];
    let visited = 0;
    while (stack.length && found.length < limit && visited < 200000) {
      const node = stack.pop();
      visited++;
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        if (k === key) found.push(node[k]);
        else stack.push(node[k]);
      }
    }
    return found;
  }

  // ------------------------------------------------- finding the player

  function playerBar() {
    return document.querySelector('ytmusic-app-layout > ytmusic-player-bar') || document.querySelector('ytmusic-player-bar');
  }

  function findPlayerApi() {
    const fromHook = safe(() => hooked.controller.playerApi);
    if (fromHook && typeof fromHook.getPlayerState === 'function') return fromHook;
    const bar = playerBar();
    const fromBar = safe(() => bar.playerApi) || safe(() => bar.playerApi_) || safe(() => bar.controller.playerApi);
    if (fromBar && typeof fromBar.getPlayerState === 'function') return fromBar;
    const element = document.getElementById('movie_player');
    if (element && typeof element.getPlayerState === 'function') return element;
    return null;
  }

  function findStore() {
    const fromHook = safe(() => hooked.stateStore.store);
    if (fromHook && typeof fromHook.getState === 'function') return fromHook;
    const bar = playerBar();
    const app = document.querySelector('ytmusic-app');
    const candidates = [safe(() => bar.store), safe(() => app.store), safe(() => bar.controller.store)];
    for (const candidate of candidates) {
      if (candidate && typeof candidate.getState === 'function' && typeof candidate.dispatch === 'function') {
        return candidate;
      }
    }
    return null;
  }

  // ------------------------------------------------------ reading state

  function overlayLikeStatus(state) {
    const overlay = safe(() => state.playerPage.playerOverlay.playerOverlayRenderer);
    if (!overlay) return null;
    if (overlay.actions) {
      return safe(() => overlay.actions[0].likeButtonRenderer.likeStatus);
    }
    if (overlay.videoActionBar) {
      return safe(
        () =>
          overlay.videoActionBar.videoActionBarViewModel.buttons[0].buttonViewModel.segmentedLikeDislikeButtonViewModel
            .likeButtonViewModel.likeButtonViewModel.likeStatusEntity.likeStatus,
      );
    }
    return null;
  }

  function queueFromStore(state) {
    const out = [];
    const items = safe(() => state.queue.items, []) || [];
    const automix = safe(() => state.queue.automixItems, []) || [];
    const add = (list, offset, isAutomix) => {
      for (let i = 0; i < list.length && out.length < MAX_QUEUE; i++) {
        const r = unwrapQueueItem(list[i]);
        if (!r) continue;
        out.push({
          index: offset + i,
          videoId: r.videoId || '',
          title: text(r.title),
          artist: text(r.shortBylineText),
          duration: text(r.lengthText),
          thumbnail: pickThumb(safe(() => r.thumbnail.thumbnails), 96),
          selected: !!r.selected,
          automix: isAutomix,
        });
      }
    };
    add(items, 0, false);
    add(automix, items.length, true);
    return out;
  }

  function queueFromDom() {
    const elements = document.querySelectorAll('ytmusic-player-queue ytmusic-player-queue-item');
    const out = [];
    for (let i = 0; i < elements.length && i < MAX_QUEUE; i++) {
      const el = elements[i];
      const img = el.querySelector('img');
      const src = img && typeof img.src === 'string' && img.src.startsWith('https://') ? img.src : null;
      out.push({
        index: i,
        videoId: '',
        title: (safe(() => el.querySelector('.song-title').textContent) || '').trim(),
        artist: (safe(() => el.querySelector('.byline').textContent) || '').trim(),
        duration: (safe(() => el.querySelector('.duration').textContent) || '').trim(),
        thumbnail: src,
        selected: el.hasAttribute('selected'),
        automix: !!el.closest('#automix-contents'),
      });
    }
    return out;
  }

  function selectedRenderer(state, videoId) {
    const items = safe(() => state.queue.items, []) || [];
    const automix = safe(() => state.queue.automixItems, []) || [];
    for (const list of [items, automix]) {
      for (const item of list) {
        const r = unwrapQueueItem(item);
        if (r && r.selected && (!videoId || r.videoId === videoId)) return r;
      }
    }
    return null;
  }

  function albumOf(renderer) {
    const runs = safe(() => renderer.longBylineText.runs, []) || [];
    for (const run of runs) {
      const pageType = safe(
        () =>
          run.navigationEndpoint.browseEndpoint.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig
            .pageType,
      );
      if (pageType === 'MUSIC_PAGE_TYPE_ALBUM') return run.text || null;
    }
    return null;
  }

  function collect() {
    const api = findPlayerApi();
    if (!api) return null;
    const store = findStore();
    const state = store ? safe(() => store.getState()) : null;

    const details = safe(() => api.getPlayerResponse().videoDetails);
    const videoData = safe(() => api.getVideoData());
    const videoId = (details && details.videoId) || (videoData && videoData.video_id) || null;
    const media = safe(() => navigator.mediaSession.metadata);

    let track = null;
    if (videoId) {
      const sel = state ? selectedRenderer(state, videoId) : null;
      const thumbs =
        safe(() => sel.thumbnail.thumbnails) ||
        safe(() => details.thumbnail.thumbnails) ||
        (media && Array.isArray(media.artwork)
          ? media.artwork.map((a) => ({ url: a.src, width: parseInt(a.sizes, 10) || 0 }))
          : null);
      const storedLike = state ? safe(() => state.likeStatus.videos[videoId]) : null;
      track = {
        videoId,
        title: (sel && text(sel.title)) || (details && details.title) || (media && media.title) || (videoData && videoData.title) || '',
        artist: (sel && text(sel.shortBylineText)) || (details && details.author) || (media && media.artist) || (videoData && videoData.author) || '',
        album: (sel && albumOf(sel)) || (media && media.album) || null,
        thumbnail: pickThumb(thumbs, 256),
        durationSec: Number(details && details.lengthSeconds) || Math.round(safe(() => api.getDuration(), 0) || 0),
        likeStatus: storedLike || (state ? overlayLikeStatus(state) : null) || 'UNKNOWN',
      };
    }

    const playerState = safe(() => api.getPlayerState(), -1);
    const storeVolume = state ? safe(() => state.player.volume) : null;
    const storeMuted = state ? safe(() => state.player.muted) : null;

    return {
      track,
      playing: playerState === 1,
      buffering: playerState === 3,
      adPlaying: !!(state && safe(() => state.player.adPlaying)),
      positionSec: position(api),
      volume: Math.round(typeof storeVolume === 'number' ? storeVolume : safe(() => api.getVolume(), 0) || 0),
      muted: typeof storeMuted === 'boolean' ? storeMuted : !!safe(() => api.isMuted(), false),
      repeat: (state && safe(() => state.queue.repeatMode)) || 'NONE',
      queue: state ? queueFromStore(state) : queueFromDom(),
      playlistId: safe(() => api.getPlaylistId()) || null,
      source: { hook: !!(hooked.controller && hooked.stateStore), store: !!store },
    };
  }

  function position(api) {
    const fromProgress = safe(() => api.getProgressState().current);
    if (typeof fromProgress === 'number') return fromProgress;
    return safe(() => api.getCurrentTime(), 0) || 0;
  }

  // ------------------------------------------------------ sending state

  let lastStateJson = '';
  let lastProgressJson = '';
  let stateTimer = null;

  function sendState(force) {
    const state = safe(collect);
    const json = JSON.stringify(state, (key, value) => (key === 'positionSec' ? undefined : value));
    if (!force && json === lastStateJson) return;
    lastStateJson = json;
    post({ type: 'state', state });
  }

  function scheduleState() {
    if (stateTimer) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      sendState(false);
    }, 120);
  }

  function sendProgress() {
    const api = findPlayerApi();
    if (!api) return;
    const playerState = safe(() => api.getPlayerState(), -1);
    const message = {
      type: 'progress',
      positionSec: Math.round(position(api) * 10) / 10,
      playing: playerState === 1,
      buffering: playerState === 3,
    };
    const json = JSON.stringify(message);
    if (json === lastProgressJson) return;
    lastProgressJson = json;
    post(message);
  }

  // ----------------------------------------------------------- commands

  function serviceRequest(endpoint) {
    const app = document.querySelector('ytmusic-app');
    if (!app) throw new Error('app_not_found');
    const returnValue = [];
    app.dispatchEvent(
      new CustomEvent('yt-action', {
        bubbles: true,
        cancelable: false,
        composed: true,
        detail: { actionName: 'yt-service-request', args: [app, endpoint], optionalAction: false, returnValue },
      }),
    );
    return returnValue;
  }

  function navigate(watchEndpoint) {
    document.dispatchEvent(new CustomEvent('yt-navigate', { detail: { endpoint: { watchEndpoint } } }));
  }

  function likeEndpoints(state, kind) {
    // kind is 'LIKE' or 'DISLIKE'. Returns the commands for "set" and "clear".
    const overlay = safe(() => state.playerPage.playerOverlay.playerOverlayRenderer);
    if (!overlay) return null;
    if (overlay.actions) {
      let set = null;
      let clear = null;
      const endpoints = safe(() => overlay.actions[0].likeButtonRenderer.serviceEndpoints, []) || [];
      for (const endpoint of endpoints) {
        const status = safe(() => endpoint.likeEndpoint.status);
        if (status === kind) set = endpoint;
        else if (status === 'INDIFFERENT') clear = endpoint;
      }
      return set && clear ? { set, clear } : null;
    }
    if (overlay.videoActionBar) {
      const segmented = safe(
        () => overlay.videoActionBar.videoActionBarViewModel.buttons[0].buttonViewModel.segmentedLikeDislikeButtonViewModel,
      );
      const toggle =
        kind === 'LIKE'
          ? safe(() => segmented.likeButtonViewModel.likeButtonViewModel.toggleButtonViewModel.toggleButtonViewModel)
          : safe(() => segmented.dislikeButtonViewModel.dislikeButtonViewModel.toggleButtonViewModel.toggleButtonViewModel);
      const set = safe(() => toggle.defaultButtonViewModel.buttonViewModel.onTap.innertubeCommand);
      const clear = safe(() => toggle.toggledButtonViewModel.buttonViewModel.onTap.innertubeCommand);
      return set && clear ? { set, clear } : null;
    }
    return null;
  }

  function toggleRating(kind) {
    const api = findPlayerApi();
    const store = findStore();
    const state = store ? safe(() => store.getState()) : null;
    const videoId = safe(() => api.getPlayerResponse().videoDetails.videoId);
    if (state && videoId) {
      const endpoints = likeEndpoints(state, kind);
      if (endpoints) {
        const current = safe(() => state.likeStatus.videos[videoId]) || overlayLikeStatus(state) || 'INDIFFERENT';
        serviceRequest(current === kind ? endpoints.clear : endpoints.set);
        return;
      }
    }
    // Fallback: press the button in the player bar.
    const id = kind === 'LIKE' ? 'like' : 'dislike';
    const button =
      document.querySelector(`ytmusic-player-bar #button-shape-${id} button`) ||
      document.querySelector(`ytmusic-player-bar ytmusic-like-button-renderer .${id}`);
    if (!button) throw new Error('like_unavailable');
    button.click();
  }

  function setVolume(api, store, value) {
    const volume = Math.max(0, Math.min(100, Math.round(Number(value))));
    if (Number.isNaN(volume)) throw new Error('invalid_volume');
    api.setVolume(volume);
    if (store) safe(() => store.dispatch({ type: 'SET_VOLUME', payload: volume }));
    if (volume > 0 && safe(() => api.isMuted(), false)) setMuted(api, store, false);
  }

  function setMuted(api, store, muted) {
    if (muted) api.mute();
    else api.unMute();
    if (store) safe(() => store.dispatch({ type: 'SET_MUTED', payload: muted }));
  }

  const REPEAT_ORDER = ['NONE', 'ALL', 'ONE'];

  function queueTarget(state, combinedIndex) {
    const items = safe(() => state.queue.items, []) || [];
    const automix = safe(() => state.queue.automixItems, []) || [];
    const item = combinedIndex < items.length ? items[combinedIndex] : automix[combinedIndex - items.length];
    return unwrapQueueItem(item);
  }

  async function queueAdd(store, target, where) {
    if (!store) throw new Error('queue_edit_unavailable');
    const returnValue = serviceRequest({ queueAddEndpoint: { queueTarget: target } });
    const promise = safe(() => returnValue[0].ajaxPromise);
    if (!promise) throw new Error('queue_add_failed');
    const response = await promise;
    const items = safe(() => response.data.queueDatas.map((data) => data.content), []) || [];
    if (items.length === 0) throw new Error('queue_add_failed');
    const state = store.getState();
    const queueItems = safe(() => state.queue.items, []) || [];
    let index = queueItems.length;
    if (where === 'next') {
      const selected = queueItems.findIndex((item) => safe(() => unwrapQueueItem(item).selected));
      if (selected >= 0) index = selected + 1;
    }
    store.dispatch({
      type: 'ADD_ITEMS',
      payload: {
        nextQueueItemId: state.queue.nextQueueItemId,
        index,
        items,
        shuffleEnabled: state.queue.shuffleEnabled,
        shouldAssignIds: true,
      },
    });
  }

  // -------------------------------------------- library and search (API)

  function ytConfig(key) {
    return safe(() => window.ytcfg.get(key)) ?? safe(() => window.yt.config_[key]);
  }

  function cookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name.replace(/[-.]/g, '\\$&') + '=([^;]*)'));
    return match ? match[1] : null;
  }

  async function sha1Hex(input) {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Calls YouTube Music's own API the same way the page does: same origin,
  // the browser's own session. The session cookie never leaves this page.
  async function innertube(path, body) {
    const context = ytConfig('INNERTUBE_CONTEXT');
    if (!context) throw new Error('config_unavailable');
    const headers = {
      'Content-Type': 'application/json',
      'X-Origin': location.origin,
      'X-Goog-AuthUser': String(ytConfig('SESSION_INDEX') ?? 0),
    };
    const pageId = ytConfig('DELEGATED_SESSION_ID');
    if (pageId) headers['X-Goog-PageId'] = String(pageId);
    const visitor = safe(() => context.client.visitorData);
    if (visitor) headers['X-Goog-Visitor-Id'] = visitor;
    const sapisid = cookie('SAPISID') || cookie('__Secure-3PAPISID');
    if (sapisid) {
      const time = Math.floor(Date.now() / 1000);
      headers.Authorization = `SAPISIDHASH ${time}_${await sha1Hex(`${time} ${sapisid} ${location.origin}`)}`;
    }
    const key = ytConfig('INNERTUBE_API_KEY');
    const url = `/youtubei/v1/${path}?prettyPrint=false${key ? `&key=${encodeURIComponent(key)}` : ''}`;
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ context, ...body }),
    });
    if (!response.ok) throw new Error('request_failed');
    return response.json();
  }

  async function playlistsFromLibrary() {
    const data = await innertube('browse', { browseId: 'FEmusic_liked_playlists' });
    const out = [];
    for (const r of deepFind(data, 'musicTwoRowItemRenderer', 300)) {
      const browseId = safe(() => r.navigationEndpoint.browseEndpoint.browseId);
      if (typeof browseId !== 'string' || !browseId.startsWith('VL')) continue;
      out.push({
        id: browseId.slice(2),
        title: text(r.title),
        subtitle: text(r.subtitle),
        thumbnail: pickThumb(safe(() => r.thumbnailRenderer.musicThumbnailRenderer.thumbnail.thumbnails), 96),
      });
    }
    return out;
  }

  async function playlistsFromAddMenu() {
    const api = findPlayerApi();
    const videoId = safe(() => api.getPlayerResponse().videoDetails.videoId);
    if (!videoId) return [];
    const returnValue = serviceRequest({ addToPlaylistEndpoint: { videoId } });
    const promise = safe(() => returnValue[0].ajaxPromise);
    if (!promise) return [];
    const response = await promise;
    const raw = safe(() => response.data.contents[0].addToPlaylistRenderer.playlists, []) || [];
    const out = [];
    for (const entry of raw) {
      const p = entry.playlistAddToOptionRenderer;
      if (p && p.playlistId) out.push({ id: p.playlistId, title: text(p.title), subtitle: '', thumbnail: null });
    }
    return out;
  }

  async function getPlaylists() {
    let list = [];
    let failure = null;
    try {
      list = await playlistsFromLibrary();
    } catch (error) {
      failure = error;
    }
    if (list.length === 0) {
      try {
        list = await playlistsFromAddMenu();
      } catch (error) {
        failure = failure || error;
      }
    }
    if (list.length === 0 && failure) throw failure;
    const seen = new Set();
    return list.filter((p) => p.id && !seen.has(p.id) && seen.add(p.id));
  }

  function listItemVideoId(r) {
    return (
      safe(() => r.playlistItemData.videoId) ||
      safe(
        () =>
          r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint
            .watchEndpoint.videoId,
      )
    );
  }

  function listItemColumns(r) {
    return (r.flexColumns || []).map((c) => text(safe(() => c.musicResponsiveListItemFlexColumnRenderer.text)));
  }

  function listItemThumb(r) {
    return pickThumb(safe(() => r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails), 96);
  }

  /**
   * Searches, optionally with one of YouTube Music's own filters.
   *
   * `params` is the opaque filter value YouTube Music itself puts on a filter
   * chip. The filters offered for this search (their label in the user's
   * language, and that value) are read from the response and returned, so the
   * list is always the one YouTube Music really has.
   *
   * Results are songs and videos (`videoId`) and things that play as a list:
   * albums, playlists, artists (`playlistId`).
   */
  async function find(query, params) {
    const body = { query: String(query) };
    if (typeof params === 'string' && params) body.params = params;
    const data = await innertube('search', body);

    const filters = [];
    const seenFilters = new Set();
    for (const chip of deepFind(data, 'chipCloudChipRenderer', 30)) {
      const value = safe(() => chip.navigationEndpoint.searchEndpoint.params);
      const label = text(chip.text);
      if (typeof value !== 'string' || !value || !label || seenFilters.has(value)) continue;
      seenFilters.add(value);
      filters.push({ label, params: value, selected: !!chip.isSelected });
    }

    const items = [];
    const seen = new Set();
    for (const r of deepFind(data, 'musicResponsiveListItemRenderer', 200)) {
      const videoId = listItemVideoId(r) || null;
      const play = safe(() => r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint);
      const browseId = safe(() => r.navigationEndpoint.browseEndpoint.browseId);
      let playlistId = null;
      if (!videoId) {
        playlistId =
          safe(() => play.watchPlaylistEndpoint.playlistId) ||
          safe(() => play.watchEndpoint.playlistId) ||
          (typeof browseId === 'string' && browseId.startsWith('VL') ? browseId.slice(2) : null);
      }
      const key = videoId || playlistId;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const columns = listItemColumns(r);
      items.push({
        videoId,
        playlistId,
        // A playlist's songs can be listed; an album's or artist's "play" list cannot be browsed this way.
        browsable: !videoId && typeof browseId === 'string' && browseId.startsWith('VL'),
        title: columns[0] || '',
        subtitle: columns.slice(1).filter(Boolean).join(' • '),
        thumbnail: listItemThumb(r),
      });
      if (items.length >= 40) break;
    }
    return { items, filters };
  }

  /** The older, songs-only answer; kept so an older B-Side can still search. */
  async function search(query) {
    const found = await find(query, null);
    return found.items
      .filter((item) => item.videoId)
      .slice(0, 30)
      .map(({ videoId, title, subtitle, thumbnail }) => ({ videoId, title, subtitle, thumbnail }));
  }

  /** The songs of a playlist (the first page YouTube Music returns, about a hundred). */
  async function getPlaylistTracks(playlistId) {
    const data = await innertube('browse', { browseId: 'VL' + playlistId });
    const tracks = [];
    for (const r of deepFind(data, 'musicResponsiveListItemRenderer', 300)) {
      const videoId = listItemVideoId(r);
      if (!videoId) continue; // unavailable songs have no id
      const columns = listItemColumns(r);
      tracks.push({
        videoId,
        title: columns[0] || '',
        artist: columns[1] || '',
        duration: text(safe(() => r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer.text)),
        thumbnail: listItemThumb(r),
      });
      if (tracks.length >= 200) break;
    }
    const hasMore =
      deepFind(data, 'continuationItemRenderer', 1).length > 0 || deepFind(data, 'nextContinuationData', 1).length > 0;
    return { tracks, hasMore };
  }

  /**
   * The lyrics of a song, fetched the way YouTube Music's own "Lyrics" tab
   * does: the song's page names its lyrics, and a second request gets the
   * text. `lyrics` is null when YouTube Music has none for the song.
   */
  async function getLyrics(videoId) {
    const none = { videoId, lyrics: null, source: '' };
    const watch = await innertube('next', { videoId, isAudioOnly: true });
    let browseId = null;
    for (const tab of deepFind(watch, 'tabRenderer', 12)) {
      const endpoint = safe(() => tab.endpoint.browseEndpoint);
      const type = safe(() => endpoint.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig.pageType);
      if (type !== 'MUSIC_PAGE_TYPE_TRACK_LYRICS') continue;
      // YouTube Music greys the tab out when there is nothing behind it.
      if (!tab.unselectable) browseId = endpoint.browseId;
      break;
    }
    if (typeof browseId !== 'string' || !/^[A-Za-z0-9_-]{2,128}$/.test(browseId)) return none;
    const data = await innertube('browse', { browseId });
    const shelf = deepFind(data, 'musicDescriptionShelfRenderer', 1)[0];
    const lyrics = shelf ? text(shelf.description).replace(/\r\n?/g, '\n').trim() : '';
    if (!lyrics) return none;
    return { videoId, lyrics: lyrics.slice(0, 20000), source: text(shelf.footer).slice(0, 200) };
  }

  // ------------------------------------------------------ command table

  async function run(name, args) {
    const a = args || {};
    const api = findPlayerApi();
    const store = findStore();
    const needsPlayer = () => {
      if (!api) throw new Error('player_not_ready');
      return api;
    };

    switch (name) {
      case 'playPause':
        if (needsPlayer().getPlayerState() === 1) api.pauseVideo();
        else api.playVideo();
        return null;
      case 'play':
        needsPlayer().playVideo();
        return null;
      case 'pause':
        needsPlayer().pauseVideo();
        return null;
      case 'next':
        needsPlayer().nextVideo();
        return null;
      case 'previous':
        needsPlayer().previousVideo();
        return null;
      case 'seek': {
        const seconds = Number(a.positionSec);
        if (!Number.isFinite(seconds) || seconds < 0) throw new Error('invalid_position');
        needsPlayer().seekTo(seconds, true);
        return null;
      }
      case 'setVolume':
        setVolume(needsPlayer(), store, a.volume);
        return null;
      case 'volumeBy': {
        const current = safe(() => needsPlayer().getVolume(), 0) || 0;
        setVolume(api, store, current + Number(a.delta || 0));
        return null;
      }
      case 'toggleMute':
        setMuted(needsPlayer(), store, !safe(() => api.isMuted(), false));
        return null;
      case 'toggleLike':
        toggleRating('LIKE');
        return null;
      case 'toggleDislike':
        toggleRating('DISLIKE');
        return null;
      case 'cycleRepeat': {
        if (store) {
          const current = safe(() => store.getState().queue.repeatMode) || 'NONE';
          const next = REPEAT_ORDER[(REPEAT_ORDER.indexOf(current) + 1) % REPEAT_ORDER.length];
          store.dispatch({ type: 'SET_REPEAT', payload: next });
        } else {
          const button = document.querySelector('ytmusic-player-bar .repeat');
          if (!button) throw new Error('repeat_unavailable');
          button.click();
        }
        return null;
      }
      case 'shuffle': {
        const queue = safe(() => hooked.controller.queue);
        if (queue && typeof queue.shuffle === 'function') {
          queue.shuffle();
        } else {
          const button = document.querySelector('ytmusic-player-bar .shuffle');
          if (!button) throw new Error('shuffle_unavailable');
          button.click();
        }
        return null;
      }
      case 'playQueueIndex': {
        const index = Number(a.index);
        if (!Number.isInteger(index) || index < 0) throw new Error('invalid_queue_index');
        const state = store ? safe(() => store.getState()) : null;
        const target = state ? queueTarget(state, index) : null;
        const endpoint = safe(() => target.navigationEndpoint.watchEndpoint);
        if (endpoint) {
          navigate(endpoint);
          return null;
        }
        const element = document.querySelectorAll('ytmusic-player-queue ytmusic-player-queue-item')[index];
        const button = element && element.querySelector('ytmusic-play-button-renderer');
        if (!button) throw new Error('queue_item_not_found');
        button.click();
        return null;
      }
      case 'queueRemove': {
        const index = Number(a.index);
        if (!store) throw new Error('queue_edit_unavailable');
        const count = (safe(() => store.getState().queue.items, []) || []).length;
        if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error('invalid_queue_index');
        store.dispatch({ type: 'REMOVE_ITEM', payload: index });
        return null;
      }
      case 'queueAdd': {
        if (typeof a.videoId !== 'string' || !a.videoId) throw new Error('missing_song');
        await queueAdd(store, { videoId: a.videoId }, a.where === 'next' ? 'next' : 'end');
        return null;
      }
      case 'playVideo': {
        const endpoint = {};
        if (typeof a.videoId === 'string' && a.videoId) endpoint.videoId = a.videoId;
        if (typeof a.playlistId === 'string' && a.playlistId) endpoint.playlistId = a.playlistId;
        if (!endpoint.videoId && !endpoint.playlistId) throw new Error('nothing_to_play');
        navigate(endpoint);
        return null;
      }
      case 'getPlaylists':
        return getPlaylists();
      case 'search':
        if (typeof a.query !== 'string' || !a.query.trim()) return [];
        return search(a.query.trim());
      case 'find':
        if (typeof a.query !== 'string' || !a.query.trim()) return { items: [], filters: [] };
        return find(a.query.trim(), a.params);
      case 'getPlaylistTracks':
        if (typeof a.playlistId !== 'string' || !/^[A-Za-z0-9_-]{2,128}$/.test(a.playlistId)) throw new Error('nothing_to_play');
        return getPlaylistTracks(a.playlistId);
      case 'getLyrics':
        if (typeof a.videoId !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(a.videoId)) throw new Error('missing_song');
        return getLyrics(a.videoId);
      default:
        throw new Error('unknown_command');
    }
  }

  // Errors are reported as short codes (see the Error(...) calls above); VS Code
  // shows them in the user's language. Anything unexpected is a generic failure.
  function errorCode(error) {
    const message = String((error && error.message) || error);
    if (!/^[a-z][a-z_]{0,40}$/.test(message)) console.warn('[B-Side]', error);
    return /^[a-z][a-z_]{0,40}$/.test(message) ? message : 'command_failed';
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.__ytms !== TO_PAGE) return;
    if (data.type === 'resync') {
      sendState(true);
      return;
    }
    if (data.type === 'cmd') {
      const id = data.id;
      Promise.resolve()
        .then(() => run(data.name, data.args))
        .then(
          (result) => post({ type: 'result', id, ok: true, data: result ?? null }),
          (error) => post({ type: 'result', id, ok: false, error: errorCode(error) }),
        )
        .finally(scheduleState);
    }
  });

  // ------------------------------------------------------------ startup

  let listeningApi = null;
  let subscribedStore = null;

  function attach() {
    const api = findPlayerApi();
    if (api && api !== listeningApi && safe(() => (typeof api.isReady === 'function' ? api.isReady() : true), true)) {
      listeningApi = api;
      for (const eventName of ['onStateChange', 'onVideoDataChange']) {
        safe(() =>
          api.addEventListener(eventName, () => {
            scheduleState();
            sendProgress();
          }),
        );
      }
      scheduleState();
    }
    const store = findStore();
    if (store && store !== subscribedStore) {
      subscribedStore = store;
      safe(() => store.subscribe(scheduleState));
      scheduleState();
    }
  }

  setInterval(() => {
    safe(attach);
    safe(sendProgress);
  }, 1000);
  // Safety net for changes no event told us about. Unchanged state is not re-sent.
  setInterval(() => safe(() => sendState(false)), 3000);
})();

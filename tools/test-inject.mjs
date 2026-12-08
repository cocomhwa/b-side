// Runs chrome-extension/inject.js against a simulated YouTube Music page.
//
// The simulated page has the same shapes inject.js relies on (the provider
// map, the state store, the player API). This checks our logic; it cannot
// tell us whether YouTube Music itself has changed.
//
//   node tools/test-inject.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'chrome-extension', 'inject.js'), 'utf8');

// ----------------------------------------------------------- fake browser

const posted = [];
const listeners = { window: {}, document: {} };
const timers = [];
const documentEvents = [];
const appEvents = [];
const fetchCalls = [];
let fetchResponse = {};

const appElement = {
  dispatchEvent(event) {
    appEvents.push(event);
    const endpoint = event.detail.args[1];
    if (endpoint.queueAddEndpoint) {
      event.detail.returnValue.push({
        ajaxPromise: Promise.resolve({ data: { queueDatas: [{ content: queueItem('new111', 'Added song', 'Someone', '2:00', false) }] } }),
      });
    } else if (endpoint.addToPlaylistEndpoint) {
      event.detail.returnValue.push({
        ajaxPromise: Promise.resolve({
          data: {
            contents: [
              {
                addToPlaylistRenderer: {
                  playlists: [{ playlistAddToOptionRenderer: { playlistId: 'PLfallback', title: { runs: [{ text: 'Fallback list' }] } } }],
                },
              },
            ],
          },
        }),
      });
    }
    return true;
  },
};

const sandbox = {
  console,
  TextEncoder,
  crypto: webcrypto,
  performance,
  Promise,
  location: { origin: 'https://music.youtube.com' },
  navigator: { mediaSession: { metadata: null } },
  CustomEvent: class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  },
  setTimeout: (fn, ms) => timers.push({ fn, ms, repeat: false }),
  setInterval: (fn, ms) => timers.push({ fn, ms, repeat: true }),
  clearTimeout: () => undefined,
  document: {
    cookie: 'SAPISID=secret-cookie-value; other=1',
    querySelector: (selector) => (selector === 'ytmusic-app' ? appElement : null),
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: (type, fn) => ((listeners.document[type] ||= []).push(fn)),
    dispatchEvent: (event) => documentEvents.push(event),
  },
  fetch: async (url, init) => {
    fetchCalls.push({ url, init });
    // A test may answer each request differently by making `fetchResponse` a function.
    return { ok: true, status: 200, json: async () => (typeof fetchResponse === 'function' ? fetchResponse(url, JSON.parse(init.body)) : fetchResponse) };
  },
  ytcfg: {
    get: (key) => ({ INNERTUBE_CONTEXT: { client: { visitorData: 'visitor' } }, INNERTUBE_API_KEY: 'key', SESSION_INDEX: 0 })[key],
  },
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => ((listeners.window[type] ||= []).push(fn));
sandbox.postMessage = (data, origin) => {
  assert.equal(origin, 'https://music.youtube.com');
  // Copy into this realm so deepEqual compares plain objects.
  posted.push(JSON.parse(JSON.stringify(data)));
};
vm.createContext(sandbox);
// Inside the context, `window` is the context's own global object.
const pageWindow = vm.runInContext('globalThis', sandbox);

function runTimers() {
  // One pass over everything scheduled so far (debounces and intervals).
  const due = timers.splice(0, timers.length);
  for (const timer of due) {
    timer.fn();
    if (timer.repeat) timers.push(timer);
  }
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    runTimers();
  }
}

function toPage(message) {
  const event = { source: pageWindow, origin: 'https://music.youtube.com', data: { __ytms: 'to-page', ...message } };
  for (const fn of listeners.window.message || []) fn(event);
}

let nextId = 1;
async function command(name, args) {
  const id = nextId++;
  toPage({ type: 'cmd', id, name, args });
  let result;
  for (let i = 0; i < 200 && !result; i++) {
    await settle();
    result = posted.find((m) => m.type === 'result' && m.id === id);
  }
  await settle();
  assert.ok(result, `no result for ${name}`);
  return result;
}

// Objects created inside the sandbox belong to another realm; copy before comparing.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function lastState() {
  return posted.filter((m) => m.type === 'state').at(-1).state;
}

// ----------------------------------------------- fake YouTube Music internals

function queueItem(videoId, title, artist, length, selected, wrapped = false) {
  const renderer = {
    videoId,
    selected,
    title: { runs: [{ text: title }] },
    shortBylineText: { runs: [{ text: artist }] },
    longBylineText: {
      runs: [
        { text: artist },
        { text: ' • ' },
        {
          text: `${title} (Album)`,
          navigationEndpoint: {
            browseEndpoint: {
              browseId: 'MPREb',
              browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } },
            },
          },
        },
      ],
    },
    lengthText: { runs: [{ text: length }] },
    thumbnail: {
      thumbnails: [
        { url: 'https://lh3.googleusercontent.com/art=w60-h60-l90-rj', width: 60, height: 60 },
        { url: 'https://lh3.googleusercontent.com/art=w226-h226-l90-rj', width: 226, height: 226 },
      ],
    },
    navigationEndpoint: { watchEndpoint: { videoId, playlistId: 'PLqueue', index: 0 } },
  };
  return wrapped ? { playlistPanelVideoWrapperRenderer: { primaryRenderer: { playlistPanelVideoRenderer: renderer } } } : { playlistPanelVideoRenderer: renderer };
}

const likeSet = { likeEndpoint: { status: 'LIKE' } };
const likeClear = { likeEndpoint: { status: 'INDIFFERENT' } };

const state = {
  queue: {
    items: [queueItem('aaa111', 'First', 'Alpha', '3:00', false), queueItem('bbb222', 'Second (feat. X)', 'Beta', '3:41', true, true)],
    automixItems: [queueItem('ccc333', 'Third', 'Gamma', '2:30', false)],
    repeatMode: 'ALL',
    shuffleEnabled: false,
    nextQueueItemId: 7,
  },
  player: { volume: 65, muted: false, adPlaying: false },
  likeStatus: { videos: { bbb222: 'LIKE' } },
  playerPage: {
    playerOverlay: {
      playerOverlayRenderer: {
        actions: [{ likeButtonRenderer: { likeStatus: 'INDIFFERENT', serviceEndpoints: [likeSet, { likeEndpoint: { status: 'DISLIKE' } }, likeClear] } }],
      },
    },
  },
};

const dispatched = [];
const subscribers = [];
const store = {
  getState: () => state,
  dispatch: (action) => {
    dispatched.push(plain(action));
    if (action.type === 'SET_REPEAT') state.queue.repeatMode = action.payload;
    if (action.type === 'SET_VOLUME') state.player.volume = action.payload;
    if (action.type === 'SET_MUTED') state.player.muted = action.payload;
    subscribers.forEach((fn) => fn());
  },
  subscribe: (fn) => subscribers.push(fn),
};

const calls = [];
let playerState = 1;
const playerApi = {
  isReady: () => true,
  getPlayerState: () => playerState,
  getPlayerResponse: () => ({
    videoDetails: { videoId: 'bbb222', title: 'Second', author: 'Beta - Topic', lengthSeconds: '221', thumbnail: { thumbnails: [] } },
  }),
  getVideoData: () => ({ video_id: 'bbb222', title: 'Second', author: 'Beta' }),
  getProgressState: () => ({ current: 84.26 }),
  getCurrentTime: () => 84.26,
  getDuration: () => 221,
  getVolume: () => state.player.volume,
  isMuted: () => state.player.muted,
  getPlaylistId: () => 'PLqueue',
  addEventListener: (name) => calls.push(['addEventListener', name]),
  playVideo: () => {
    calls.push(['playVideo']);
    playerState = 1;
  },
  pauseVideo: () => {
    calls.push(['pauseVideo']);
    playerState = 2;
  },
  nextVideo: () => calls.push(['nextVideo']),
  previousVideo: () => calls.push(['previousVideo']),
  seekTo: (seconds, allowSeekAhead) => calls.push(['seekTo', seconds, allowSeekAhead]),
  setVolume: (value) => calls.push(['setVolume', value]),
  mute: () => calls.push(['mute']),
  unMute: () => calls.push(['unMute']),
};
let shuffles = 0;

// ------------------------------------------------------------------ tests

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

const originalSet = vm.runInContext('Map.prototype.set', sandbox);
vm.runInContext(source, sandbox, { filename: 'inject.js' });

await step('watches Map.set during page start-up', () => {
  assert.notEqual(vm.runInContext('Map.prototype.set', sandbox), originalSet);
});

await step('ordinary Map use still works while watching', () => {
  assert.equal(vm.runInContext('const m = new Map(); m.set(null, 1).set("a", 2).set({ name: "x" }, 3); m.size', sandbox), 3);
});

await step('captures the controller and the store, then restores Map.set', () => {
  sandbox.__fake = { playerApi, store, shuffle: () => shuffles++ };
  vm.runInContext(
    `
    (() => {
      const providers = new Map();
      class Controller { constructor() { this.playerApi = window.__fake.playerApi; this.queue = { shuffle: window.__fake.shuffle }; } }
      const controllerKey = { name: 'PLAYER_CONTROLLER_TOKEN' };
      const storeKey = { name: 'STATE_STORE_TOKEN' };
      providers.set(controllerKey, { useClass: Controller });
      providers.set(storeKey, { useFactory: () => ({ store: window.__fake.store }) });
      window.__controller = new (providers.get(controllerKey).useClass)();
      window.__isController = window.__controller instanceof Controller;
      providers.get(storeKey).useFactory();
    })();
  `,
    sandbox,
  );
  assert.equal(sandbox.__isController, true);
  assert.equal(vm.runInContext('Map.prototype.set', sandbox), originalSet);
});

await step('reports the full player state', async () => {
  await settle();
  const s = lastState();
  assert.deepEqual(s.track, {
    videoId: 'bbb222',
    title: 'Second (feat. X)',
    artist: 'Beta',
    album: 'Second (feat. X) (Album)',
    thumbnail: 'https://lh3.googleusercontent.com/art=w256-h256-l90-rj',
    durationSec: 221,
    likeStatus: 'LIKE',
  });
  assert.equal(s.playing, true);
  assert.equal(s.volume, 65);
  assert.equal(s.repeat, 'ALL');
  assert.equal(s.playlistId, 'PLqueue');
  assert.deepEqual(s.source, { hook: true, store: true });
  assert.deepEqual(
    s.queue.map((q) => [q.index, q.videoId, q.title, q.artist, q.duration, q.selected, q.automix]),
    [
      [0, 'aaa111', 'First', 'Alpha', '3:00', false, false],
      [1, 'bbb222', 'Second (feat. X)', 'Beta', '3:41', true, false],
      [2, 'ccc333', 'Third', 'Gamma', '2:30', false, true],
    ],
  );
  assert.equal(s.queue[0].thumbnail, 'https://lh3.googleusercontent.com/art=w96-h96-l90-rj');
  assert.ok(subscribers.length >= 1, 'subscribed to the store');
});

await step('reports progress', () => {
  const progress = posted.filter((m) => m.type === 'progress').at(-1);
  assert.deepEqual({ ...progress }, { __ytms: 'from-page', type: 'progress', positionSec: 84.3, playing: true, buffering: false });
});

await step('does not resend unchanged state; resync forces it', async () => {
  const before = posted.filter((m) => m.type === 'state').length;
  await settle();
  assert.equal(posted.filter((m) => m.type === 'state').length, before);
  toPage({ type: 'resync' });
  assert.equal(posted.filter((m) => m.type === 'state').length, before + 1);
});

await step('ignores messages that are not ours', () => {
  const before = posted.length;
  for (const fn of listeners.window.message) {
    fn({ source: {}, origin: 'https://music.youtube.com', data: { __ytms: 'to-page', type: 'resync' } });
    fn({ source: pageWindow, origin: 'https://evil.example', data: { __ytms: 'to-page', type: 'resync' } });
    fn({ source: pageWindow, origin: 'https://music.youtube.com', data: { type: 'resync' } });
  }
  assert.equal(posted.length, before);
});

await step('playPause pauses when playing, and the new state is sent', async () => {
  assert.equal((await command('playPause')).ok, true);
  assert.deepEqual(calls.at(-1), ['pauseVideo']);
  assert.equal(lastState().playing, false);
  await command('playPause');
  assert.deepEqual(calls.at(-1), ['playVideo']);
});

await step('next, previous, seek', async () => {
  await command('next');
  assert.deepEqual(calls.at(-1), ['nextVideo']);
  await command('previous');
  assert.deepEqual(calls.at(-1), ['previousVideo']);
  await command('seek', { positionSec: 30.5 });
  assert.deepEqual(calls.at(-1), ['seekTo', 30.5, true]);
  assert.equal((await command('seek', { positionSec: -1 })).ok, false);
});

await step('volume is clamped and mirrored into the store', async () => {
  await command('setVolume', { volume: 140 });
  assert.deepEqual(calls.at(-1), ['setVolume', 100]);
  assert.deepEqual(dispatched.at(-1), { type: 'SET_VOLUME', payload: 100 });
  await command('volumeBy', { delta: -30 });
  assert.deepEqual(dispatched.at(-1), { type: 'SET_VOLUME', payload: 70 });
  await command('toggleMute');
  assert.deepEqual(dispatched.at(-1), { type: 'SET_MUTED', payload: true });
  assert.equal(lastState().muted, true);
});

await step('repeat cycles ALL -> ONE -> NONE', async () => {
  await command('cycleRepeat');
  assert.equal(state.queue.repeatMode, 'ONE');
  await command('cycleRepeat');
  assert.equal(state.queue.repeatMode, 'NONE');
  assert.equal(lastState().repeat, 'NONE');
});

await step('shuffle uses the controller queue', async () => {
  await command('shuffle');
  assert.equal(shuffles, 1);
});

await step('like toggles using the page-provided commands', async () => {
  await command('toggleLike'); // currently LIKE -> clear
  assert.equal(appEvents.at(-1).detail.args[1], likeClear);
  state.likeStatus.videos.bbb222 = 'INDIFFERENT';
  await command('toggleLike');
  assert.equal(appEvents.at(-1).detail.args[1], likeSet);
  assert.equal(appEvents.at(-1).detail.actionName, 'yt-service-request');
});

await step('playing a queue item navigates to it (including autoplay items)', async () => {
  await command('playQueueIndex', { index: 0 });
  assert.deepEqual(plain(documentEvents.at(-1).detail.endpoint.watchEndpoint), { videoId: 'aaa111', playlistId: 'PLqueue', index: 0 });
  await command('playQueueIndex', { index: 2 });
  assert.equal(documentEvents.at(-1).detail.endpoint.watchEndpoint.videoId, 'ccc333');
  assert.equal(documentEvents.at(-1).type, 'yt-navigate');
});

await step('playVideo accepts a song, a playlist, or both', async () => {
  await command('playVideo', { playlistId: 'PL123' });
  assert.deepEqual(plain(documentEvents.at(-1).detail.endpoint.watchEndpoint), { playlistId: 'PL123' });
  await command('playVideo', { videoId: 'vid', playlistId: 'PL9' });
  assert.deepEqual(plain(documentEvents.at(-1).detail.endpoint.watchEndpoint), { videoId: 'vid', playlistId: 'PL9' });
  assert.equal((await command('playVideo', {})).ok, false);
});

await step('queue remove and add', async () => {
  await command('queueRemove', { index: 0 });
  assert.deepEqual(dispatched.at(-1), { type: 'REMOVE_ITEM', payload: 0 });
  assert.equal((await command('queueRemove', { index: 2 })).ok, false); // autoplay items cannot be removed
  const added = await command('queueAdd', { videoId: 'new111', where: 'next' });
  assert.equal(added.ok, true, added.error);
  const action = dispatched.at(-1);
  assert.equal(action.type, 'ADD_ITEMS');
  assert.equal(action.payload.index, 2); // right after the selected item (index 1)
  assert.equal(action.payload.nextQueueItemId, 7);
  assert.equal(action.payload.items.length, 1);
  await command('queueAdd', { videoId: 'new111', where: 'end' });
  assert.equal(dispatched.at(-1).payload.index, 2); // end of the two real items
});

await step('search calls the page API with the session header and parses songs', async () => {
  fetchResponse = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'srch01' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Found song' }] } } },
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: '노래' }, { text: ' • ' }, { text: 'Artist' }] } } },
                              ],
                              thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/s=w60-h60', width: 60 }] } } },
                            },
                          },
                          { musicResponsiveListItemRenderer: { flexColumns: [] } }, // an artist row: no videoId
                          { musicResponsiveListItemRenderer: { playlistItemData: { videoId: 'srch01' }, flexColumns: [] } }, // duplicate
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
  const result = await command('search', { query: '  hello  ' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.data, [
    { videoId: 'srch01', title: 'Found song', subtitle: '노래 • Artist', thumbnail: 'https://lh3.googleusercontent.com/s=w96-h96' },
  ]);
  const call = fetchCalls.at(-1);
  assert.equal(call.url, '/youtubei/v1/search?prettyPrint=false&key=key');
  assert.equal(JSON.parse(call.init.body).query, 'hello');
  assert.match(call.init.headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}$/);
  assert.ok(!call.init.headers.Authorization.includes('secret-cookie-value'));
  assert.equal(call.init.headers['X-Origin'], 'https://music.youtube.com');
});

await step('playlists come from the library, with the add-menu as a fallback', async () => {
  fetchResponse = {
    contents: {
      grid: {
        items: [
          { musicTwoRowItemRenderer: { title: { runs: [{ text: '새 재생목록' }] }, navigationEndpoint: { createPlaylistEndpoint: {} } } },
          {
            musicTwoRowItemRenderer: {
              title: { runs: [{ text: '코딩할 때' }] },
              subtitle: { runs: [{ text: '곡 42개' }] },
              navigationEndpoint: { browseEndpoint: { browseId: 'VLPLabc' } },
              thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/p', width: 226 }] } } },
            },
          },
        ],
      },
    },
  };
  const fromLibrary = await command('getPlaylists');
  assert.deepEqual(fromLibrary.data, [{ id: 'PLabc', title: '코딩할 때', subtitle: '곡 42개', thumbnail: 'https://yt3.ggpht.com/p' }]);
  assert.equal(JSON.parse(fetchCalls.at(-1).init.body).browseId, 'FEmusic_liked_playlists');

  fetchResponse = {};
  const fallback = await command('getPlaylists');
  assert.deepEqual(fallback.data, [{ id: 'PLfallback', title: 'Fallback list', subtitle: '', thumbnail: null }]);
});

await step("search with filters: YouTube Music's own filter chips are returned, and a chosen one is sent back", async () => {
  const listItem = (extra, columns) => ({
    musicResponsiveListItemRenderer: {
      flexColumns: columns.map((textValue) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: textValue }] } } })),
      ...extra,
    },
  });
  const playButton = (endpoint) => ({ musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: endpoint } } } });
  const chip = (label, params, isSelected = false) => ({ chipCloudChipRenderer: { text: { runs: [{ text: label }] }, navigationEndpoint: { searchEndpoint: { query: 'x', params } }, isSelected } });
  fetchResponse = {
    header: { chipCloudRenderer: { chips: [chip('노래', 'EgWKAQIIAWoKEAkQBRAK', true), chip('동영상', 'EgWKAQIQAWoKEAkQBRAK'), chip('노래 (again)', 'EgWKAQIIAWoKEAkQBRAK'), { chipCloudChipRenderer: { text: { runs: [{ text: 'No params' }] } } }] } },
    contents: [
      listItem({ playlistItemData: { videoId: 'song_1' } }, ['A song', '노래 • 가수']),
      listItem({ navigationEndpoint: { browseEndpoint: { browseId: 'VLPLcommunity' } }, overlay: playButton({ watchPlaylistEndpoint: { playlistId: 'PLcommunity' } }) }, ['A playlist', '재생목록 • 누군가']),
      listItem({ navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_album' } }, overlay: playButton({ watchPlaylistEndpoint: { playlistId: 'OLAK5uy_album' } }) }, ['An album', '앨범 • 밴드']),
      listItem({ navigationEndpoint: { browseEndpoint: { browseId: 'VLPLnoplay' } } }, ['A playlist with no play button', '']),
      listItem({ navigationEndpoint: { browseEndpoint: { browseId: 'UCartist' } } }, ['An artist with nothing to play', '']),
      listItem({ playlistItemData: { videoId: 'song_1' } }, ['Duplicate', '']),
    ],
  };
  const all = await command('find', { query: ' lofi ', params: null });
  assert.equal(all.ok, true, all.error);
  assert.equal(JSON.parse(fetchCalls.at(-1).init.body).params, undefined, 'no filter must mean no params');
  assert.equal(JSON.parse(fetchCalls.at(-1).init.body).query, 'lofi');
  assert.deepEqual(all.data.filters, [
    { label: '노래', params: 'EgWKAQIIAWoKEAkQBRAK', selected: true },
    { label: '동영상', params: 'EgWKAQIQAWoKEAkQBRAK', selected: false },
  ]);
  assert.deepEqual(
    all.data.items.map((item) => [item.videoId, item.playlistId, item.browsable, item.title]),
    [
      ['song_1', null, false, 'A song'],
      [null, 'PLcommunity', true, 'A playlist'],
      [null, 'OLAK5uy_album', false, 'An album'],
      [null, 'PLnoplay', true, 'A playlist with no play button'],
    ],
  );
  await command('find', { query: 'lofi', params: 'EgWKAQIQAWoKEAkQBRAK' });
  assert.equal(JSON.parse(fetchCalls.at(-1).init.body).params, 'EgWKAQIQAWoKEAkQBRAK');
  assert.deepEqual((await command('find', { query: '   ' })).data, { items: [], filters: [] });

  // The older command still answers with songs only, in its old shape.
  const old = await command('search', { query: 'lofi' });
  assert.deepEqual(old.data, [{ videoId: 'song_1', title: 'A song', subtitle: '노래 • 가수', thumbnail: null }]);
});

await step('the songs of a playlist are listed; unavailable songs are left out', async () => {
  const track = (videoId, title, artist, length) => ({
    musicResponsiveListItemRenderer: {
      ...(videoId ? { playlistItemData: { videoId } } : {}),
      flexColumns: [title, artist, 'Album'].map((value) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: value }] } } })),
      fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: length }] } } }],
    },
  });
  fetchResponse = {
    contents: { twoColumnBrowseResultsRenderer: { secondaryContents: { sectionListRenderer: { contents: [{ musicPlaylistShelfRenderer: { contents: [track('trk_1', '첫 곡', '가수', '3:01'), track(null, 'Unavailable', '', ''), track('trk_2', 'Second', 'Singer', '4:10'), { continuationItemRenderer: {} }] } }] } } } },
  };
  const result = await command('getPlaylistTracks', { playlistId: 'PLabc-_1' });
  assert.equal(result.ok, true, result.error);
  assert.equal(JSON.parse(fetchCalls.at(-1).init.body).browseId, 'VLPLabc-_1');
  assert.deepEqual(result.data, {
    tracks: [
      { videoId: 'trk_1', title: '첫 곡', artist: '가수', duration: '3:01', thumbnail: null },
      { videoId: 'trk_2', title: 'Second', artist: 'Singer', duration: '4:10', thumbnail: null },
    ],
    hasMore: true,
  });
  fetchResponse = { contents: [track('only', 'Only', 'One', '1:00')] };
  assert.equal((await command('getPlaylistTracks', { playlistId: 'LM' })).data.hasMore, false);

  const before = fetchCalls.length;
  for (const bad of ['', 'x', 'PL1&x=1', '../VL', 'a b', 5, null]) {
    const refused = await command('getPlaylistTracks', { playlistId: bad });
    assert.equal(refused.ok, false, `accepted ${JSON.stringify(bad)}`);
  }
  assert.equal(fetchCalls.length, before, 'a malformed playlist id must not reach YouTube Music');
});

await step('lyrics come from the song\'s own lyrics page; a song without any answers with none', async () => {
  const tabs = (lyricsTab) => ({
    contents: { singleColumnMusicWatchNextResultsRenderer: { tabbedRenderer: { watchNextTabbedResultsRenderer: { tabs: [
      { tabRenderer: { title: 'Up next', content: {} } },
      { tabRenderer: lyricsTab },
      { tabRenderer: { title: 'Related', endpoint: { browseEndpoint: { browseId: 'MPTRt_related', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_RELATED' } } } } } },
    ] } } } },
  });
  const lyricsTab = (browseId, extra) => ({
    title: 'Lyrics',
    endpoint: { browseEndpoint: { browseId, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_LYRICS' } } } },
    ...extra,
  });
  const shelf = { contents: { sectionListRenderer: { contents: [{ musicDescriptionShelfRenderer: { description: { runs: [{ text: '첫 줄\r\nSecond line\r\n\r\nThird line\n' }] }, footer: { runs: [{ text: 'Source: LyricFind' }] } } }] } } };

  fetchResponse = (url) => (url.startsWith('/youtubei/v1/next') ? tabs(lyricsTab('MPLYt_abc-1')) : shelf);
  const before = fetchCalls.length;
  const found = await command('getLyrics', { videoId: 'song_abc-12' });
  assert.equal(found.ok, true, found.error);
  assert.deepEqual(found.data, { videoId: 'song_abc-12', lyrics: '첫 줄\nSecond line\n\nThird line', source: 'Source: LyricFind' });
  const [first, second] = fetchCalls.slice(before);
  assert.equal(fetchCalls.length, before + 2);
  assert.ok(first.url.startsWith('/youtubei/v1/next'));
  assert.equal(JSON.parse(first.init.body).videoId, 'song_abc-12');
  assert.ok(second.url.startsWith('/youtubei/v1/browse'));
  assert.equal(JSON.parse(second.init.body).browseId, 'MPLYt_abc-1');

  // The lyrics page answers with a message instead of text.
  fetchResponse = (url) => (url.startsWith('/youtubei/v1/next') ? tabs(lyricsTab('MPLYt_abc-1')) : { contents: { messageRenderer: { text: { runs: [{ text: 'Lyrics not available' }] } } } });
  assert.deepEqual((await command('getLyrics', { videoId: 'song_abc-12' })).data, { videoId: 'song_abc-12', lyrics: null, source: '' });

  // A greyed-out tab, no lyrics tab at all, or an odd id: the second request is never made.
  for (const answer of [tabs(lyricsTab('MPLYt_abc-1', { unselectable: true })), { contents: {} }, tabs(lyricsTab('../evil?x=1'))]) {
    fetchResponse = () => answer;
    const calls = fetchCalls.length;
    assert.deepEqual((await command('getLyrics', { videoId: 'song_abc-12' })).data, { videoId: 'song_abc-12', lyrics: null, source: '' });
    assert.equal(fetchCalls.length, calls + 1);
  }

  const untouched = fetchCalls.length;
  for (const bad of ['', 'abc', 'a b c d e f', 'song&x=1', 7, null]) {
    const refused = await command('getLyrics', { videoId: bad });
    assert.equal(refused.ok, false, `accepted ${JSON.stringify(bad)}`);
  }
  assert.equal(fetchCalls.length, untouched, 'a malformed song id must not reach YouTube Music');
  fetchResponse = {};
});

await step('unknown commands fail without throwing into the page', async () => {
  const result = await command('eval', { code: 'alert(1)' });
  assert.equal(result.ok, false);
});

console.log(results.join('\n'));

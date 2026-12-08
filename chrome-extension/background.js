// Service worker: holds the WebSocket to VS Code on this computer and relays
// messages between it and the YouTube Music tab(s).
//
// It only ever connects to 127.0.0.1. The first connection has to be approved
// in VS Code (matching 4-digit code); after that a saved token is used.

const DEFAULT_PORT = 47821;
const VERSION = chrome.runtime.getManifest().version;

/** @type {WebSocket | null} */
let socket = null;
/** 'idle' | 'connecting' | 'pairing' | 'connected' | 'denied' */
let link = 'idle';
let pairCode = null;
let retryTimer = null;
let keepAliveTimer = null;
let lastError = null;

/** port -> { state } for every open YouTube Music tab */
const pages = new Map();
let activePage = null;

// ------------------------------------------------------------------ pages

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ytm-page') return;
  pages.set(port, { state: null });
  if (!activePage) activePage = port;
  port.onMessage.addListener((message) => onPageMessage(port, message));
  port.onDisconnect.addListener(() => onPageClosed(port));
  connect();
});

function onPageMessage(port, message) {
  const page = pages.get(port);
  if (!page || !message) return;
  switch (message.type) {
    case 'state': {
      page.state = message.state;
      // The tab that is actually playing is the one VS Code controls.
      if (port !== activePage && message.state && message.state.playing) activePage = port;
      if (port === activePage) send({ type: 'state', state: message.state });
      break;
    }
    case 'progress':
      if (port !== activePage && message.playing) {
        activePage = port;
        send({ type: 'state', state: page.state });
      }
      if (port === activePage) send(message);
      break;
    case 'result':
      send(message);
      break;
    default:
      break; // heartbeat
  }
}

function onPageClosed(port) {
  pages.delete(port);
  if (port !== activePage) return;
  activePage = null;
  for (const [candidate, page] of pages) {
    if (!activePage || (page.state && page.state.playing)) activePage = candidate;
  }
  if (activePage) {
    send({ type: 'state', state: pages.get(activePage).state });
  } else {
    // No YouTube Music tab left: drop the connection so VS Code shows "waiting".
    clearTimeout(retryTimer);
    retryTimer = null;
    if (socket) socket.close(1000, 'no player');
  }
}

// ----------------------------------------------------------------- socket

function send(message) {
  if (socket && socket.readyState === WebSocket.OPEN && link === 'connected') {
    socket.send(JSON.stringify(message));
  }
}

async function connect() {
  if (socket || pages.size === 0) return;
  const stored = await chrome.storage.local.get(['port', 'token']);
  if (socket || pages.size === 0) return;

  const port = Number(stored.port) || DEFAULT_PORT;
  link = 'connecting';
  updateBadge();

  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch (error) {
    lastError = String(error);
    link = 'idle';
    scheduleRetry(5000);
    return;
  }
  socket = ws;

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'hello', role: 'bridge', token: stored.token || null, version: VERSION }));
    clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
    }, 20000);
  };

  ws.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    onHubMessage(ws, message);
  };

  ws.onerror = () => {
    lastError = 'connect_failed';
  };

  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    clearInterval(keepAliveTimer);
    pairCode = null;
    const wasDenied = link === 'denied';
    if (!wasDenied) link = 'idle';
    updateBadge();
    scheduleRetry(wasDenied ? 30000 : 3000);
  };
}

function scheduleRetry(delay) {
  clearTimeout(retryTimer);
  if (pages.size === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (link === 'denied') link = 'idle';
    connect();
  }, delay);
}

function onHubMessage(ws, message) {
  if (!message || ws !== socket) return;
  switch (message.type) {
    case 'pair':
      link = 'pairing';
      pairCode = String(message.code);
      updateBadge();
      break;
    case 'paired':
      if (typeof message.token === 'string') chrome.storage.local.set({ token: message.token });
      break;
    case 'welcome':
      link = 'connected';
      pairCode = null;
      lastError = null;
      updateBadge();
      if (activePage) {
        send({ type: 'state', state: pages.get(activePage).state });
        try {
          activePage.postMessage({ type: 'resync' });
        } catch {
          /* the tab went away; onDisconnect will handle it */
        }
      }
      break;
    case 'reload':
      // B-Side updated this extension's files on disk (bside update) and asks it to
      // load them. Only an approved connection can ask, and all it causes is that
      // Chrome reads this extension's own folder again.
      chrome.storage.local.set({ reloadPages: true }).then(() => chrome.runtime.reload());
      break;
    case 'denied':
      link = 'denied';
      pairCode = null;
      updateBadge();
      break;
    case 'cmd':
      if (!activePage) {
        send({ type: 'result', id: message.id, ok: false, error: 'no_window' });
        return;
      }
      try {
        activePage.postMessage({ type: 'cmd', id: message.id, name: message.name, args: message.args });
      } catch {
        send({ type: 'result', id: message.id, ok: false, error: 'page_unreachable' });
      }
      break;
    default:
      break;
  }
}

// --------------------------------------------------- after an update of itself

// Open YouTube Music windows still run the previous version's page script, and
// a new one can only start with the page. So right after this extension was
// reloaded for an update, those windows are reloaded once.
chrome.storage.local.get(['reloadPages']).then(async (stored) => {
  if (!stored.reloadPages) return;
  await chrome.storage.local.remove('reloadPages');
  const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
  for (const tab of tabs) {
    if (tab.id !== undefined) chrome.tabs.reload(tab.id);
  }
});

// ------------------------------------------------------------ popup, badge

function updateBadge() {
  const badge = link === 'pairing' && pairCode ? pairCode : '';
  chrome.action.setBadgeText({ text: badge });
  if (badge) chrome.action.setBadgeBackgroundColor({ color: '#1a73e8' });
}

function status() {
  const active = activePage ? pages.get(activePage) : null;
  return {
    link,
    pairCode,
    pages: pages.size,
    lastError,
    hasPlayer: !!(active && active.state),
    hook: !!(active && active.state && active.state.source && active.state.source.hook),
    store: !!(active && active.state && active.state.source && active.state.source.store),
    title: active && active.state && active.state.track ? active.state.track.title : null,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only this extension's own pages (the popup) may ask.
  if (sender.id !== chrome.runtime.id || sender.tab) return undefined;
  if (message && message.type === 'status') {
    sendResponse(status());
  } else if (message && message.type === 'reconnect') {
    clearTimeout(retryTimer);
    retryTimer = null;
    link = 'idle';
    if (socket) {
      const old = socket;
      socket = null;
      clearInterval(keepAliveTimer);
      old.close(1000, 'reconnect');
    }
    connect().then(() => sendResponse(status()));
    return true;
  }
  return undefined;
});

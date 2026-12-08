// Runs in the extension's isolated world on music.youtube.com.
// Its only job is to relay messages between the page script (inject.js) and
// the extension's service worker (background.js).

(() => {
  'use strict';

  const TO_PAGE = 'to-page';
  const FROM_PAGE = 'from-page';

  let port = null;
  let stopped = false;

  function toPage(message) {
    window.postMessage({ __ytms: TO_PAGE, ...message }, location.origin);
  }

  function connect() {
    if (stopped) return;
    try {
      port = chrome.runtime.connect({ name: 'ytm-page' });
    } catch {
      // The extension was reloaded or removed; this copy of the script is dead.
      stopped = true;
      return;
    }
    port.onMessage.addListener((message) => toPage(message));
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connect, 1000);
    });
    // Ask the page for a full snapshot for the freshly connected worker.
    toPage({ type: 'resync' });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.__ytms !== FROM_PAGE) return;
    const { __ytms, ...message } = data;
    try {
      port?.postMessage(message);
    } catch {
      port = null;
    }
  });

  // Messages on the port keep the service worker (and its socket) alive.
  setInterval(() => {
    try {
      port?.postMessage({ type: 'heartbeat' });
    } catch {
      port = null;
    }
  }, 20000);

  connect();
})();

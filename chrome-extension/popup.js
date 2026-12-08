const DEFAULT_PORT = 47821;

// Text comes from _locales/<language>/messages.json, following Chrome's language.
const t = (key, ...args) => chrome.i18n.getMessage(key, args);

const dot = document.getElementById('dot');
const headline = document.getElementById('headline');
const detail = document.getElementById('detail');
const code = document.getElementById('code');
const warning = document.getElementById('warning');
const portInput = document.getElementById('port');

document.documentElement.lang = chrome.i18n.getUILanguage();
headline.textContent = t('checking');
document.getElementById('port-label').textContent = t('portLabel');
document.getElementById('save').textContent = t('saveButton');
document.getElementById('port-hint').textContent = t('portHint');

function render(status) {
  dot.className = 'dot';
  code.hidden = true;
  warning.hidden = true;

  if (!status) {
    headline.textContent = t('noResponseTitle');
    detail.textContent = t('noResponseBody');
    return;
  }

  if (status.pages === 0) {
    headline.textContent = t('noPlayerTitle');
    detail.textContent = t('noPlayerBody');
    return;
  }

  switch (status.link) {
    case 'connected':
      dot.classList.add('ok');
      headline.textContent = t('connectedTitle');
      detail.textContent = status.title ? t('nowPlaying', status.title) : t('nothingPlaying');
      break;
    case 'pairing':
      dot.classList.add('wait');
      headline.textContent = t('pairingTitle');
      detail.textContent = t('pairingBody');
      code.textContent = status.pairCode || '';
      code.hidden = false;
      break;
    case 'denied':
      headline.textContent = t('deniedTitle');
      detail.textContent = t('deniedBody');
      break;
    default:
      dot.classList.add('wait');
      headline.textContent = t('searchingTitle');
      detail.textContent = t('searchingBody');
      break;
  }

  if (status.link === 'connected' && status.hasPlayer && !status.hook) {
    warning.textContent = status.store ? t('limitedShuffle') : t('limitedMode');
    warning.hidden = false;
  }
}

async function refresh() {
  try {
    render(await chrome.runtime.sendMessage({ type: 'status' }));
  } catch {
    render(null);
  }
}

document.getElementById('save').addEventListener('click', async () => {
  const port = Number(portInput.value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    portInput.focus();
    return;
  }
  await chrome.storage.local.set({ port });
  try {
    render(await chrome.runtime.sendMessage({ type: 'reconnect' }));
  } catch {
    render(null);
  }
});

chrome.storage.local.get(['port']).then((stored) => {
  portInput.value = String(Number(stored.port) || DEFAULT_PORT);
});

refresh();
setInterval(refresh, 1000);

const DEFAULT_PORT = 47821;

const dot = document.getElementById('dot');
const headline = document.getElementById('headline');
const detail = document.getElementById('detail');
const code = document.getElementById('code');
const warning = document.getElementById('warning');
const portInput = document.getElementById('port');
const languageSelect = document.getElementById('language');

// ------------------------------------------------------------------- text
//
// Text lives in _locales/<language>/messages.json. chrome.i18n can only follow
// Chrome's own language, so to let the language be chosen here the popup reads
// those same files itself.

let messages = {};
let lastStatus;

function resolveLanguage(choice) {
  if (choice === 'en' || choice === 'ko') return choice;
  return chrome.i18n.getUILanguage().toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

async function loadLanguage(choice) {
  const language = resolveLanguage(choice);
  const response = await fetch(chrome.runtime.getURL(`_locales/${language}/messages.json`));
  messages = await response.json();
  document.documentElement.lang = language;
}

/** Looks up a message and fills in $1, $2, … */
function t(key, ...args) {
  const entry = messages[key];
  if (!entry) return key;
  return entry.message.replace(/\$(\d)/g, (match, index) => (args[index - 1] !== undefined ? String(args[index - 1]) : match));
}

function renderStaticText() {
  document.getElementById('port-label').textContent = t('portLabel');
  document.getElementById('save').textContent = t('saveButton');
  document.getElementById('port-hint').textContent = t('portHint');
  document.getElementById('language-label').textContent = t('languageLabel');
  document.getElementById('language-auto').textContent = t('languageAuto');
}

// ----------------------------------------------------------------- status

function render(status) {
  lastStatus = status;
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

// --------------------------------------------------------------- controls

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

languageSelect.addEventListener('change', async () => {
  const choice = languageSelect.value;
  await chrome.storage.local.set({ language: choice });
  await loadLanguage(choice);
  renderStaticText();
  if (lastStatus !== undefined) render(lastStatus);
});

async function start() {
  const stored = await chrome.storage.local.get(['port', 'language']);
  portInput.value = String(Number(stored.port) || DEFAULT_PORT);
  const choice = stored.language === 'en' || stored.language === 'ko' ? stored.language : 'auto';
  languageSelect.value = choice;
  await loadLanguage(choice);
  headline.textContent = t('checking');
  renderStaticText();
  await refresh();
  setInterval(refresh, 1000);
}

start();

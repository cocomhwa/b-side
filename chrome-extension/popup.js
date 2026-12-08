const DEFAULT_PORT = 47821;

const dot = document.getElementById('dot');
const headline = document.getElementById('headline');
const detail = document.getElementById('detail');
const code = document.getElementById('code');
const warning = document.getElementById('warning');
const portInput = document.getElementById('port');

function render(status) {
  dot.className = 'dot';
  code.hidden = true;
  warning.hidden = true;

  if (!status) {
    headline.textContent = '확장 프로그램이 응답하지 않습니다';
    detail.textContent = 'chrome://extensions 에서 확장 프로그램을 다시 로드해 주세요.';
    return;
  }

  if (status.pages === 0) {
    headline.textContent = 'YouTube Music이 열려 있지 않습니다';
    detail.textContent = 'YouTube Music 앱을 열면 VS Code에 자동으로 연결합니다. 이미 열려 있다면 그 창을 새로고침해 주세요.';
    return;
  }

  switch (status.link) {
    case 'connected':
      dot.classList.add('ok');
      headline.textContent = 'VS Code에 연결됨';
      detail.textContent = status.title ? `재생 중인 곡: ${status.title}` : '재생 중인 곡이 없습니다.';
      break;
    case 'pairing':
      dot.classList.add('wait');
      headline.textContent = 'VS Code에서 승인을 기다리는 중';
      detail.textContent = 'VS Code 사이드바에 같은 코드가 보이면 허용을 누르세요.';
      code.textContent = status.pairCode || '';
      code.hidden = false;
      break;
    case 'denied':
      headline.textContent = '연결이 거부되었습니다';
      detail.textContent = '다시 시도하려면 아래 버튼을 누르세요.';
      break;
    default:
      dot.classList.add('wait');
      headline.textContent = 'VS Code를 찾는 중';
      detail.textContent = 'VS Code가 실행 중이고 YouTube Music Sidebar 익스텐션이 켜져 있는지 확인해 주세요.';
      break;
  }

  if (status.link === 'connected' && status.hasPlayer && !status.hook) {
    warning.textContent = status.store
      ? '일부 기능(셔플)이 제한된 상태입니다. YouTube Music 창을 새로고침하면 해결됩니다.'
      : '제한된 모드로 동작 중입니다. YouTube Music 창을 새로고침하면 큐, 좋아요 등 모든 기능을 쓸 수 있습니다.';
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

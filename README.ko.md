# B-Side

[English](README.md) | **한국어**

**YouTube Music in your sidebar.** Chrome에서 실행 중인 YouTube Music(웹 앱)을 VS Code 사이드바에서 조작합니다.
음악은 Chrome이 재생하고, VS Code는 리모컨 역할을 합니다.

> 이 프로젝트는 Google 또는 YouTube와 관련이 없는 개인 프로젝트입니다. YouTube Music은 Google LLC의 상표입니다.

<img src="docs/screenshot.ko.png" alt="VS Code 사이드바에 표시된 플레이어, 다음 곡, 재생목록" width="300">

한국어와 영어를 지원합니다. [언어](#언어) 항목을 참고하세요.

## 기능

- 지금 재생 중: 앨범아트, 제목/아티스트/앨범, 좋아요, 탐색, 이전/재생/다음, 셔플, 반복, 볼륨
- 다음 곡: 큐와 자동재생 곡 표시, 클릭해서 이동, 우클릭으로 큐에서 삭제
- 재생목록: 내 라이브러리의 재생목록을 클릭해서 재생
- 검색: 노래를 찾아 바로 재생하거나 "다음에 재생"으로 큐에 추가
- 상태바: 사이드바를 닫아도 현재 곡과 재생 버튼 표시
- 명령 팔레트: `B-Side:` 로 시작하는 명령 (단축키는 직접 지정)
- VS Code 창을 여러 개 열어도 모든 창이 같은 플레이어를 보여줍니다.

## 언어

B-Side는 한국어와 영어를 지원합니다. 기본값은 VS Code의 표시 언어를 따르고, 직접 고르려면:

- 명령 팔레트에서 **B-Side: 언어 변경**을 실행하거나, 사이드바 위쪽 `…` 메뉴에서 선택하거나,
- 설정에서 `bside.language` 를 `auto`, `en`, `ko` 중 하나로 지정합니다.

바꾸면 바로 적용됩니다. 사이드바, 알림, 상태바, 설치 안내에 적용됩니다. 명령 팔레트의 명령 이름과 설정 설명은 항상 VS Code 자체의 표시 언어를 따릅니다. 이 부분은 익스텐션이 바꿀 수 없습니다.

Chrome 확장 프로그램의 팝업에는 맨 아래에 별도의 **언어** 선택이 있습니다(기본값은 Chrome의 언어).

## 구조

```
YouTube Music (Chrome 웹 앱)
   │  chrome-extension/   페이지 안에서 상태를 읽고 명령을 실행
   │
   │  WebSocket, 127.0.0.1 전용, 최초 1회 승인
   ▼
VS Code
      vscode-extension/   사이드바, 상태바, 명령
```

## 설치

두 가지를 설치해야 합니다. [Releases](https://github.com/cocomhwa/b-side/releases) 페이지에서 최신 버전의 파일 두 개를 내려받으세요.

- `b-side-<버전>.vsix`: VS Code 익스텐션
- `chrome-extension-<버전>.zip`: Chrome 확장 프로그램

### 1. YouTube Music을 Chrome 앱으로 설치

Chrome에서 <https://music.youtube.com> 을 열고 로그인한 뒤, 주소창의 설치 아이콘(또는 메뉴 → 전송, 저장, 공유 → 페이지를 앱으로 설치)을 누릅니다. 일반 Chrome 탭에서 써도 동작합니다.

### 2. Chrome 확장 프로그램 로드

1. `chrome-extension-<버전>.zip` 의 압축을 풉니다.
2. Chrome에서 `chrome://extensions` 를 열고 오른쪽 위 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 누르고 압축을 푼 폴더를 선택합니다.
4. YouTube Music이 이미 열려 있었다면 창을 새로고침합니다.

### 3. VS Code 익스텐션 설치

```bash
code --install-extension b-side-<버전>.vsix
```

또는 VS Code의 확장 보기에서 `…` → **VSIX에서 설치**를 선택합니다.

### 4. 연결 승인 (최초 1회)

YouTube Music을 연 상태에서 VS Code 사이드바의 B-Side 아이콘을 누르면 4자리 코드가 보입니다. Chrome의 확장 프로그램 아이콘에 같은 숫자가 표시되어 있으면 **허용**을 누릅니다.

<img src="docs/screenshot-pairing.ko.png" alt="연결 승인 화면" width="300">

## 보안

- 통신은 이 컴퓨터 안(`127.0.0.1`)에서만 이루어집니다. 외부 서버로 보내는 데이터는 없습니다.
- Google 로그인 정보는 Chrome 밖으로 나가지 않습니다. VS Code가 받는 것은 곡 정보와 재생 상태뿐입니다.
- 재생목록과 검색은 YouTube Music 페이지 안에서 페이지 자신의 세션으로 요청합니다. 쿠키를 꺼내 저장하거나 전달하지 않습니다.
- 다른 웹 페이지나 프로그램이 연결하지 못하도록, 연결 요청의 출처를 확인하고 최초 연결 때 사용자의 승인을 받습니다. 승인 후에는 OS 키체인(VS Code SecretStorage)에 저장된 토큰으로 확인합니다.
- 사이드바는 곡 제목 같은 외부 문자열을 HTML로 해석하지 않으며, 스크립트는 익스텐션 자신의 것만, 이미지는 Google 썸네일 서버의 것만 불러옵니다.

## 알아둘 점

- YouTube Music의 공식 API가 아니라 웹 페이지 내부 구조에 의존합니다. YouTube Music이 개편되면 일부 기능이 동작하지 않을 수 있고, 그때는 `chrome-extension/inject.js` 를 고쳐야 합니다.
- 페이지 내부에 접근하지 못하면 "제한 모드"로 떨어져 재생/정지/이동/볼륨만 동작합니다. YouTube Music 창을 새로고침하면 대부분 해결됩니다.
- 큐 순서 변경(드래그)은 아직 없습니다.
- macOS에서 개발했습니다. "앱 열기" 버튼은 macOS에서만 Chrome 웹 앱을 직접 찾아 열고, 다른 OS에서는 기본 브라우저로 엽니다.

## 개발

```bash
cd vscode-extension && npm install && npm test
```

테스트는 네 가지입니다.

- `vscode-extension/test/hub.test.mjs`: 연결 계층. 가짜 Chrome 확장 프로그램으로 승인, 명령 왕복, 여러 창, 창 종료 시 인계를 확인합니다.
- `vscode-extension/test/activate.test.mjs`: `vscode` 모듈 대역으로 익스텐션 전체를 구동합니다.
- `vscode-extension/test/i18n.test.mjs`: 한쪽 언어에만 있는 문구가 생기면 실패합니다.
- `tools/test-inject.mjs`: 페이지 스크립트를 모의 YouTube Music 페이지에서 실행합니다. 실제 YouTube Music의 변경은 잡아내지 못합니다.

설치 파일을 직접 만들려면:

```bash
cd vscode-extension && npm run package
```

화면만 브라우저에서 보려면 저장소 루트를 정적 서버로 띄우고 아래 주소를 엽니다.

- 사이드바: `/vscode-extension/test/preview.html?state=playing` (`playing`, `empty`, `waiting`, `pairing`, `search`, `limited`, `error`, 추가로 `&lang=ko`, `&theme=light`)
- Chrome 팝업: `/tools/popup-preview.html?state=connected` (`connected`, `pairing`, `none`, `searching`, `limited`, 추가로 `&lang=ko`)

VS Code에서 `vscode-extension` 폴더를 열고 F5를 누르면 개발용 창에서 바로 실행할 수 있습니다.

### 릴리스

`vscode-extension/package.json` 과 `chrome-extension/manifest.json` 의 버전을 같은 값으로 올리고, 그 버전의 태그(`v0.1.0` 형식)를 푸시하면 GitHub Actions가 두 파일을 빌드해 릴리스에 첨부합니다.

## 라이선스와 감사의 말

[GPL-3.0](LICENSE)으로 배포합니다.

- YouTube Music 페이지의 플레이어에 접근하는 방식은 [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop)(GPL-3.0)의 접근 방식을 따랐습니다.
- 아이콘 모양은 Google의 [Material Icons](https://github.com/google/material-design-icons)(Apache License 2.0)를 사용했습니다.

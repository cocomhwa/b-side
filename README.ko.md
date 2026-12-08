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
- 재생목록: 재생목록을 누르면 곡 목록이 펼쳐지고, 그 안에서 한 곡을 재생하거나 오른쪽 버튼으로 재생목록 전체를 재생
- 검색: 노래, 동영상, 앨범, 재생목록, 아티스트를 찾고 YouTube Music의 필터로 범위를 좁히기. 결과는 바로 재생하거나 "다음에 재생"으로 큐에 추가
- 호버: 모든 버튼에 설명이 뜨고, 줄임표로 잘린 제목은 전체가 표시됨
- 상태바: 사이드바를 닫아도 현재 곡과 재생 버튼 표시
- 명령 팔레트: `B-Side:` 로 시작하는 명령 (단축키는 직접 지정)
- 터미널: 같은 조작을 `bside` 명령과 전체 화면 플레이어로 ([터미널](#터미널) 참고)
- VS Code 창을 여러 개 열어도 모든 창이 같은 플레이어를 보여줍니다.

## 언어

B-Side는 한국어와 영어를 지원합니다. 기본값은 VS Code의 표시 언어를 따르고, 직접 고르려면:

- 명령 팔레트에서 **B-Side: 언어 변경**을 실행하거나, 사이드바 위쪽 `…` 메뉴에서 선택하거나,
- 설정에서 `bside.language` 를 `auto`, `en`, `ko` 중 하나로 지정합니다.

바꾸면 바로 적용됩니다. 사이드바, 알림, 상태바, 설치 안내에 적용됩니다. 명령 팔레트의 명령 이름과 설정 설명은 항상 VS Code 자체의 표시 언어를 따릅니다. 이 부분은 익스텐션이 바꿀 수 없습니다.

Chrome 확장 프로그램의 팝업에는 맨 아래에 별도의 **언어** 선택이 있습니다(기본값은 Chrome의 언어).

## 터미널

`bside`는 같은 리모컨의 터미널판입니다. 단독으로도, VS Code와 함께도 쓸 수 있습니다(연결 하나를 같이 씁니다).

```
$ bside status
▶ 새벽 코딩 — 파란 고양이 밴드   1:24 / 3:41   볼륨 65
$ bside next
▶ 세미콜론의 밤 — 루프 앤 브레이크   0:00 / 4:02   볼륨 65
$ bside search --filter 노래 머지 컨플릭트
1  머지 컨플릭트 블루스   노래 • 리베이스 • 2:58
$ bside play 1
$ bside playlists
1  좋아요 표시한 음악
2  코딩할 때 듣는 로파이   곡 42개
$ bside playlist 2          # 곡 목록. "bside playlist 2 play"는 전체 재생, "bside playlist 2 5"는 다섯 번째 곡
```

인자 없이 `bside`만 실행하면 전체 화면 플레이어가 뜹니다(`?`를 누르면 단축키 목록).

```
 B-Side                                                             ● 연결됨

 ▶ 새벽 코딩                                                               ♥
   파란 고양이 밴드 · 야간 작업
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━──────────────────────────────────────────────
   1:24                                                                3:41
   전체 반복 · 볼륨 65

 다음 곡 (5)
 ▸ 세미콜론의 밤                            루프 앤 브레이크          4:02
   머지 컨플릭트 블루스                     리베이스                  2:58

 재생목록
   ▸ 좋아요 표시한 음악
   ▾ 코딩할 때 듣는 로파이                  곡 42개
       첫 번째 곡                           밴드 하나                 3:01
       두 번째 곡                           밴드 둘                   4:10

 space 재생/정지   n 다음   p 이전   / 검색   tab 목록 이동   ? 단축키   q 종료
```

재생목록에서 Enter는 재생목록을 열고, `P`는 전체를 재생합니다. 검색 결과에서 `f`를 누르면 필터가 차례로 바뀝니다.

`bside help`에 모든 명령이 나옵니다. 놓치기 쉬운 것 몇 가지:

- `bside search --filter <이름> <검색어>`: YouTube Music의 필터를 적용합니다. 이름은 YouTube Music에 표시되는 그대로이고, 필터 없이 검색하면 쓸 수 있는 이름을 알려 줍니다.
- `bside status --format "{icon} {title} — {artist}"`: 원하는 형식의 한 줄을 출력합니다. tmux 상태줄이나 셸 프롬프트에 쓰기 좋습니다. `--json`은 전체 정보를 출력합니다.
- `bside serve`: 연결을 계속 열어 둡니다. 이것이 없고 VS Code도 꺼져 있으면, 명령마다 Chrome이 연결될 때까지 몇 초를 기다립니다.
- `bside lang ko` (또는 `en`, `auto`): 언어를 정합니다.

## 구조

```
YouTube Music (Chrome 웹 앱)
   │  chrome-extension/   페이지 안에서 상태를 읽고 명령을 실행
   │
   │  WebSocket, 127.0.0.1 전용, 최초 1회 승인
   ▼
VS Code                   vscode-extension/   사이드바, 상태바, 명령
터미널                    cli/                `bside` 명령과 전체 화면 플레이어
      둘 다 core/ (연결, 공용 문구, 토큰)를 사용
```

## 설치

[Releases](https://github.com/cocomhwa/b-side/releases) 페이지에서 최신 버전의 파일을 내려받으세요. Chrome 확장 프로그램은 항상 필요하고, VS Code 익스텐션과 터미널 프로그램은 쓰고 싶은 쪽(또는 둘 다)을 받으면 됩니다.

- `chrome-extension-<버전>.zip`: Chrome 확장 프로그램
- `b-side-<버전>.vsix`: VS Code 익스텐션
- `bside-<버전>.js`: 터미널 프로그램 (Node.js 18 이상 필요)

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

### 4. 터미널 프로그램 설치 (선택)

파일 하나입니다. 실행 권한을 주고 `PATH`에 있는 폴더에 `bside`라는 이름으로 옮기세요.

```bash
chmod +x bside-<버전>.js && mv bside-<버전>.js ~/.local/bin/bside
```

### 5. 연결 승인 (최초 1회)

YouTube Music을 연 상태에서 VS Code 사이드바의 B-Side 아이콘을 누르면 4자리 코드가 보입니다. Chrome의 확장 프로그램 아이콘에 같은 숫자가 표시되어 있으면 **허용**을 누릅니다. 터미널에서는 `bside`를 실행하고 `y`를 누르면 됩니다. 한 번 승인하면 VS Code와 터미널 모두에 적용됩니다.

<img src="docs/screenshot-pairing.ko.png" alt="연결 승인 화면" width="300">

## 보안

- 통신은 이 컴퓨터 안(`127.0.0.1`)에서만 이루어집니다. 외부 서버로 보내는 데이터는 없습니다.
- Google 로그인 정보는 Chrome 밖으로 나가지 않습니다. B-Side가 받는 것은 곡 정보와 재생 상태뿐입니다.
- 재생목록과 검색은 YouTube Music 페이지 안에서 페이지 자신의 세션으로 요청합니다. 쿠키를 꺼내 저장하거나 전달하지 않습니다.
- 다른 웹 페이지나 프로그램이 연결하지 못하도록 연결 요청의 출처를 확인하고, 최초 연결은 4자리 코드를 비교해 사용자가 직접 승인해야 합니다. 자동으로 승인되는 경우는 없습니다. 터미널에서는 `y`를 눌러야만 승인되고, 터미널 없이 실행된 명령(스크립트, 파이프)은 승인 자체를 할 수 없습니다.
- 승인 후에는 무작위 토큰을 씁니다. 토큰은 `~/.config/b-side/token`에 본인만 읽을 수 있게(파일 권한 `0600`, 폴더 권한 `0700`) 저장되고, VS Code와 터미널이 승인 하나를 같이 씁니다. 토큰 파일이 링크이거나, 다른 사용자 소유이거나, 다른 사용자가 읽을 수 있는 상태였다면 B-Side는 그 파일을 버리고 승인을 다시 요청합니다. 토큰으로 할 수 있는 일은 재생 조작과 재생 정보 읽기뿐입니다. 이미 본인 계정으로 실행 중인 프로그램은 이 파일을 읽을 수 있지만, 그런 프로그램은 브라우저도 직접 조작할 수 있습니다.
- YouTube Music에서 온 글자(제목, 아티스트, 검색 결과)는 제어 문자와 보이지 않는 방향 전환 문자를 제거한 뒤에 표시합니다. 곡 제목으로 터미널에 제어 명령을 보낼 수 없습니다. ID는 YouTube ID 형식일 때만 받아들입니다.
- 사이드바는 외부 문자열을 HTML로 해석하지 않으며, 스크립트는 익스텐션 자신의 것만, 이미지는 Google 썸네일 서버의 것만 불러옵니다.
- 터미널 프로그램은 다른 프로그램이나 셸 명령을 실행하지 않습니다.

## 알아둘 점

- YouTube Music의 공식 API가 아니라 웹 페이지 내부 구조에 의존합니다. YouTube Music이 개편되면 일부 기능이 동작하지 않을 수 있고, 그때는 `chrome-extension/inject.js` 를 고쳐야 합니다.
- 페이지 내부에 접근하지 못하면 "제한 모드"로 떨어져 재생/정지/이동/볼륨만 동작합니다. YouTube Music 창을 새로고침하면 대부분 해결됩니다.
- 큐 순서 변경(드래그)은 아직 없습니다.
- 펼친 재생목록에는 YouTube Music이 처음 돌려주는 곡(약 100곡)까지만 표시됩니다. 재생목록 전체 재생은 모든 곡을 재생합니다.
- VS Code 익스텐션, Chrome 확장 프로그램, `bside`는 같은 버전으로 맞추는 것이 좋습니다. Chrome 확장 프로그램이 예전 버전이면 검색은 노래만 찾고 재생목록은 펼칠 수 없습니다.
- 터미널 프로그램은 macOS와 Linux에서 테스트했고, Windows에서는 확인하지 못했습니다.
- macOS에서 개발했습니다. "앱 열기" 버튼은 macOS에서만 Chrome 웹 앱을 직접 찾아 열고, 다른 OS에서는 기본 브라우저로 엽니다.

## 개발

```bash
npm install && npm test
```

저장소는 npm 워크스페이스입니다. `core/`(공용 코드), `vscode-extension/`, `cli/`, 그리고 빌드가 필요 없는 `chrome-extension/`으로 이루어져 있습니다. 테스트는 다음과 같습니다.

- `vscode-extension/test/hub.test.mjs`: 연결 계층. 가짜 Chrome 확장 프로그램으로 승인, 명령 왕복, 여러 창, 창 종료 시 인계를 확인합니다.
- `vscode-extension/test/activate.test.mjs`: `vscode` 모듈 대역으로 익스텐션 전체를 구동합니다.
- `vscode-extension/test/i18n.test.mjs`: 한쪽 언어에만 있는 문구가 생기면 실패합니다.
- `tools/test-inject.mjs`: 페이지 스크립트를 모의 YouTube Music 페이지에서 실행합니다. 실제 YouTube Music의 변경은 잡아내지 못합니다.
- `cli/test/render.test.mjs`: 모든 크기에서의 터미널 배치, 키 해석, 토큰 파일 안전 검사, 외부 글자 정리.
- `cli/test/cli.test.mjs`: 실제 `bside` 프로그램을 가짜 Chrome 확장 프로그램에 붙여 실행합니다. 전체 화면 플레이어는 가상 터미널 안에서 돌립니다.

설치 파일을 직접 만들려면:

```bash
npm run package --workspace vscode-extension   # b-side-<버전>.vsix
npm run build --workspace cli                  # cli/dist/bside.js
```

화면만 브라우저에서 보려면 저장소 루트를 정적 서버로 띄우고 아래 주소를 엽니다.

- 사이드바: `/vscode-extension/test/preview.html?state=playing` (`playing`, `empty`, `waiting`, `pairing`, `search`, `limited`, `error`, 추가로 `&lang=ko`, `&theme=light`)
- Chrome 팝업: `/tools/popup-preview.html?state=connected` (`connected`, `pairing`, `none`, `searching`, `limited`, 추가로 `&lang=ko`)

VS Code에서 `vscode-extension` 폴더를 열고 F5를 누르면 개발용 창에서 바로 실행할 수 있습니다.

### 릴리스

`vscode-extension/package.json`, `cli/package.json`, `chrome-extension/manifest.json` 의 버전을 같은 값으로 올리고, 그 버전의 태그(`v0.3.0` 형식)를 푸시하면 GitHub Actions가 세 파일을 빌드해 릴리스에 첨부합니다.

## 라이선스와 감사의 말

[GPL-3.0](LICENSE)으로 배포합니다.

- YouTube Music 페이지의 플레이어에 접근하는 방식은 [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop)(GPL-3.0)의 접근 방식을 따랐습니다.
- 아이콘 모양은 Google의 [Material Icons](https://github.com/google/material-design-icons)(Apache License 2.0)를 사용했습니다.

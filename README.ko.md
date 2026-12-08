# B-Side

[English](README.md) | **한국어**

**작업하는 곳 바로 옆에 두는 YouTube Music.**

B-Side는 작업 화면 옆에 플레이어를 띄웁니다. 곡을 넘기거나, 다음 곡을 확인하거나, 들을 것을 찾으려고 창을 옮겨 다닐 필요가 없습니다. 음악은 Chrome의 YouTube Music이 그대로 재생하고, B-Side는 지금 일하고 있는 자리에서 쓰는 리모컨입니다.

> 이 프로젝트는 Google 또는 YouTube와 관련이 없는 개인 프로젝트입니다. YouTube Music은 Google LLC의 상표입니다.

| 에디터에서 | 터미널에서 |
| --- | --- |
| <img src="docs/sidebar.ko.png" alt="에디터 사이드바의 B-Side: 재생 중인 곡, 가사, 다음 곡, 펼쳐진 재생목록" width="300"> | <img src="docs/terminal.ko.png" alt="터미널 전체 화면 플레이어의 B-Side: 앨범 자켓, 큐, 재생목록" width="520"> |

## 쓸 수 있는 곳

| 곳 | 제공하는 것 | 상태 |
| --- | --- | --- |
| VS Code (Cursor처럼 VS Code 기반 에디터 포함) | 사이드바, 상태바 조작 버튼, 명령 | 사용 가능 |
| 터미널 | `bside`: 마우스를 지원하는 전체 화면 플레이어와 한 줄 명령 | 사용 가능 |

어디서 보든 같은 플레이어가 동시에 보이고, Chrome 확장 프로그램 승인은 한 번이면 모든 곳에 적용됩니다.

## 할 수 있는 것

- **지금 재생 중**: 앨범 자켓, 제목, 아티스트, 앨범, 좋아요, 탐색, 이전 / 재생 / 다음, 셔플, 반복, 볼륨
- **다음 곡**: 큐와 YouTube Music이 이어 붙인 곡. 원하는 곡으로 건너뛰거나 큐에서 삭제
- **재생목록**: 재생목록을 펼쳐 곡을 보고, 그 안의 곡 하나를 재생하거나 재생목록 전체를 재생
- **검색**: 노래, 동영상, 앨범, 재생목록, 아티스트를 찾고 YouTube Music의 필터로 범위를 좁히기. 결과는 바로 재생하거나 큐의 다음 순서에 넣기
- **가사**: YouTube Music에 가사가 있는 곡이면 현재 곡의 가사 보기. 열기 전에는 닫혀 있음
- **한국어와 영어**. 언제든 바꿀 수 있습니다([언어](#언어) 참고)

<img src="docs/search.ko.png" alt="YouTube Music의 필터가 칩으로 표시된 검색 결과" width="300">

## 설치

B-Side는 세 부분으로 이루어져 있습니다. Chrome 확장 프로그램은 항상 필요하고, 에디터 익스텐션과 터미널 프로그램은 쓰고 싶은 쪽(또는 둘 다)을 설치하면 됩니다.

### 간단한 방법

1. [Releases](https://github.com/cocomhwa/b-side/releases) 페이지에서 `bside-<버전>.js`를 내려받아(Node.js 18 이상 필요) `PATH`에 있는 폴더에 `bside`라는 이름으로 둡니다.

   ```bash
   chmod +x bside-<버전>.js && mv bside-<버전>.js ~/.local/bin/bside
   ```

2. 나머지는 `bside`가 받아 오게 합니다.

   ```bash
   bside update --with-vscode
   ```

   VS Code 익스텐션을 설치하고(터미널만 쓸 거라면 `--with-vscode`를 빼세요), Chrome 확장 프로그램 파일을 한 폴더에 넣은 뒤 그 폴더 경로를 알려 줍니다.

3. Chrome에서 `chrome://extensions`를 열고 **개발자 모드**를 켠 다음, **압축해제된 확장 프로그램을 로드합니다**를 눌러 그 폴더를 선택합니다. Mac의 파일 선택 창에서는 Cmd+Shift+G를 누르면 경로를 붙여넣을 수 있습니다.

4. Chrome에서 YouTube Music을 열고(탭으로 열거나, 주소창의 설치 아이콘으로 앱으로 설치해도 됩니다) [연결을 승인](#연결-승인-최초-1회)합니다.

### 직접 설치

[Releases](https://github.com/cocomhwa/b-side/releases) 페이지에서 받습니다.

- `chrome-extension-<버전>.zip`: 압축을 풀고 위 3번처럼 Chrome에 폴더를 로드
- `b-side-<버전>.vsix`: `code --install-extension b-side-<버전>.vsix`, 또는 확장 보기에서 **VSIX에서 설치**
- `bside-<버전>.js`: 터미널 프로그램. 위 1번과 같음

### 연결 승인 (최초 1회)

YouTube Music을 연 상태에서 B-Side가 4자리 코드를 보여 줍니다. 에디터에서는 사이드바에, 터미널에서는 `bside`를 실행하면 나옵니다. Chrome 확장 프로그램 아이콘에 같은 숫자가 표시되어 있으면 **허용**을 누릅니다(터미널에서는 `y`).

<img src="docs/pairing.ko.png" alt="4자리 코드가 표시된 승인 화면" width="300">

## 업데이트

```bash
bside update
```

터미널 프로그램, 에디터 익스텐션, Chrome 확장 프로그램 파일을 모두 최신 릴리스로 바꿉니다. 열려 있는 에디터 창에는 다시 불러오라는 안내가 뜨고, Chrome 확장 프로그램은 스스로 다시 로드됩니다(YouTube Music도 함께 새로고침되어 재생이 잠깐 멈춥니다. `--keep-playing`을 붙이면 나중으로 미룹니다). `bside update --check`는 새 버전이 있는지만 알려 줍니다.

Chrome 확장 프로그램까지 업데이트되려면 Chrome이 `bside update`가 관리하는 폴더("간단한 방법"의 그 폴더)에서 확장 프로그램을 불러오고 있어야 합니다. 다른 곳에서 불러오고 있다면 `bside update`가 그 사실과 바꿔야 할 폴더를 알려 줍니다.

## 에디터에서

액티비티 바의 B-Side 아이콘을 누릅니다. 모든 것을 클릭할 수 있고, 버튼에 마우스를 올리면 설명이, 줄임표로 잘린 제목에 올리면 전체 제목이 나옵니다. 곡을 우클릭하면 다음에 재생, 큐에서 삭제, 링크 복사 같은 메뉴가 나옵니다.

- **가사** 구역은 플레이어 바로 아래에 있고 처음에는 닫혀 있습니다. 열면 현재 곡의 가사가 나옵니다. 가사 아래의 막대를 끌어 구역의 높이를 조절할 수 있고, 높이와 열림 상태는 기억됩니다. 제목 옆 버튼으로 가사를 복사합니다.

- 사이드바를 닫아도 상태바에 현재 곡과 이전 / 재생 / 다음 버튼이 보입니다.
- 명령 팔레트에서 `B-Side:`로 시작하는 명령으로 모든 동작을 쓸 수 있고, 단축키를 직접 지정할 수 있습니다.
- 창을 여러 개 열어도 모든 창이 같은 플레이어를 보여 줍니다.

## 터미널에서

`bside`를 실행하면 전체 화면 플레이어가 뜹니다.

- **마우스**: 곡, 재생목록, 조작 버튼, 진행 막대를 클릭할 수 있고 휠로 목록을 움직입니다. 재생목록 오른쪽 끝의 표시를 누르면 전체가 재생됩니다. (`--no-mouse`로 끌 수 있습니다. 켜져 있는 동안 글자를 선택하려면 터미널의 보조 키, 보통 Option이나 Shift를 누른 채로 드래그합니다.)
- **키**: `space` 재생/정지, `n` / `p` 다음 / 이전, `←` `→` 탐색, `+` `-` 볼륨, `l` 좋아요, `tab` 목록 이동, `enter` 재생목록 열기 또는 곡 재생, `P` 재생목록 전체 재생, `/` 검색, `f` 검색 필터 전환, `L` 가사, `?` 전체 단축키, `q` 종료.
- **가사**: `L`로 켜고 끄며, 그 상태는 기억됩니다. 너비가 100칸 이상인 터미널에서는 목록 옆에 가사 칸이 생기고, 그보다 좁으면 `L`을 다시 누를 때까지 목록 자리에 가사가 나옵니다. `tab`으로 가사 칸으로 이동하고 `↑` `↓`와 휠로 넘깁니다.
- **앨범 자켓**: iTerm2 방식으로 그림을 그릴 수 있는 터미널(iTerm2, WezTerm)에서 표시됩니다. `--art off`로 숨기고, `--art on`으로 다른 터미널에서 시도해 볼 수 있습니다.

한 줄 명령으로도 같은 일을 할 수 있어서 스크립트나 프롬프트에 쓰기 좋습니다.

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
$ bside lyrics              # 재생 중인 곡의 가사
```

`bside help`에 모든 명령이 나옵니다. 놓치기 쉬운 것 몇 가지:

- `bside search --filter <이름> <검색어>`: YouTube Music의 필터를 적용합니다. 이름은 YouTube Music에 표시되는 그대로이고, 필터 없이 검색하면 쓸 수 있는 이름을 알려 줍니다.
- `bside status --format "{icon} {title} — {artist}"`: 원하는 형식의 한 줄을 출력합니다. tmux 상태줄이나 셸 프롬프트에 쓰기 좋습니다. `--json`은 전체 정보를 출력합니다.
- `bside serve`: 연결을 계속 열어 둡니다. 이것이 없고 에디터도 꺼져 있으면, 명령마다 Chrome이 연결될 때까지 몇 초를 기다립니다.

## 언어

B-Side는 한국어와 영어를 지원합니다.

- **에디터**: 에디터의 표시 언어를 따릅니다. 직접 고르려면 명령 팔레트에서 **B-Side: 언어 변경**을 실행하거나(사이드바 위쪽 `…` 메뉴에도 있습니다), `bside.language`를 `auto`, `en`, `ko` 중 하나로 지정합니다. 바꾸면 바로 적용됩니다. 명령 팔레트의 명령 이름과 설정 설명은 항상 에디터 자체의 언어를 따릅니다. 이 부분은 익스텐션이 바꿀 수 없습니다.
- **터미널**: 터미널의 언어를 따릅니다. `bside lang ko`(또는 `en`, `auto`)로 정하고, `--lang`으로 한 번만 바꿀 수 있습니다.
- **Chrome 확장 프로그램 팝업**: 맨 아래에 별도의 **언어** 선택이 있습니다(기본값은 Chrome의 언어).

## 구조

```
YouTube Music (Chrome)
   │  chrome-extension/   페이지 안에서 상태를 읽고 명령을 실행
   │
   │  WebSocket, 127.0.0.1 전용, 최초 1회 승인
   ▼
에디터                    vscode-extension/   사이드바, 상태바, 명령
터미널                    cli/                `bside`: 전체 화면 플레이어와 명령
      둘 다 core/ (연결, 공용 문구, 토큰)를 사용
```

## 보안

- **이 컴퓨터 안에서만 통신합니다.** Chrome 확장 프로그램과 B-Side는 `127.0.0.1`로만 통신합니다. B-Side가 스스로 외부 서버에 접속하는 경우는 두 가지뿐이고, 둘 다 사용자가 통제할 수 있습니다. 직접 실행하는 `bside update`가 이 GitHub 저장소에서 릴리스를 내려받는 것, 그리고 앨범 자켓 이미지를 Google의 이미지 서버에서 불러오는 것입니다(에디터 사이드바, 그리고 자켓 표시가 켜진 터미널).
- **Google 로그인 정보는 Chrome 밖으로 나가지 않습니다.** B-Side가 받는 것은 곡 정보와 재생 상태뿐입니다. 재생목록, 검색, 가사는 YouTube Music 페이지 안에서 페이지 자신의 세션으로 요청하며, 쿠키를 꺼내 저장하거나 전달하지 않습니다.
- **승인 없이는 아무것도 연결되지 않습니다.** 연결 요청의 출처를 확인하고, 최초 연결은 4자리 코드를 비교해 사용자가 직접 승인해야 합니다. 자동으로 승인되는 경우는 없습니다. 터미널에서는 `y`를 눌러야만 승인되고, 터미널 없이 실행된 명령(스크립트, 파이프)은 승인 자체를 할 수 없습니다.
- **토큰.** 승인 후에는 무작위 토큰을 씁니다. 토큰은 `~/.config/b-side/token`에 본인만 읽을 수 있게(파일 권한 `0600`, 폴더 권한 `0700`) 저장되고, 모든 곳이 승인 하나를 같이 씁니다. 토큰 파일이 링크이거나, 다른 사용자 소유이거나, 다른 사용자가 읽을 수 있는 상태였다면 B-Side는 그 파일을 버리고 승인을 다시 요청합니다. 토큰으로 할 수 있는 일은 재생 조작과 재생 정보 읽기뿐입니다. 이미 본인 계정으로 실행 중인 프로그램은 이 파일을 읽을 수 있지만, 그런 프로그램은 브라우저도 직접 조작할 수 있습니다.
- **업데이트는 검증합니다.** `bside update`는 GitHub에만, HTTPS로만 접속하고 주소가 이동될 때마다 다시 확인합니다. 내려받은 파일은 릴리스와 함께 공개된 SHA-256 목록과 비교한 뒤에만 설치하고, 하나라도 다르면 업데이트 전체를 멈춥니다. Chrome 확장 프로그램의 파일은 그 폴더 밖에 쓸 수 없습니다. 실행하는 프로그램은 에디터의 명령줄 도구(`code` 등)뿐이고, 셸을 거치지 않고 이름으로 실행합니다. 이 검증은 손상되거나 바꿔치기된 다운로드를 막아 줍니다. 다만 다른 업데이터와 마찬가지로, 저장소 자체가 탈취된 경우까지 막지는 못합니다.
- **외부에서 온 글자는 정리합니다.** 제목, 아티스트, 검색 결과, 가사는 제어 문자와 보이지 않는 방향 전환 문자를 제거한 뒤에 표시합니다. 곡 제목으로 터미널에 제어 명령을 보낼 수 없습니다. ID는 YouTube ID 형식일 때만 받아들입니다. 사이드바는 외부 문자열을 HTML로 해석하지 않고 스크립트는 익스텐션 자신의 것만 불러옵니다. 앨범 자켓은 이미지 서버에서 온 실제 이미지일 때만 터미널에 넘깁니다.

## 알아둘 점

- YouTube Music의 공식 API가 아니라 웹 페이지 내부 구조에 의존합니다. YouTube Music이 개편되면 일부 기능이 동작하지 않을 수 있고, 그때는 `chrome-extension/inject.js`를 고쳐야 합니다.
- 페이지 내부에 접근하지 못하면 "제한 모드"로 떨어져 재생/정지/이동/볼륨만 동작합니다. YouTube Music 창을 새로고침하면 대부분 해결됩니다.
- 큐 순서 변경(드래그)은 아직 없습니다.
- 가사는 일반 글로만 나옵니다. 곡의 진행에 맞춰 따라가는 가사는 지원하지 않습니다. YouTube Music이 그 정보를 웹 페이지에는 주지 않기 때문입니다.
- 펼친 재생목록에는 YouTube Music이 처음 돌려주는 곡(약 100곡)까지만 표시됩니다. 재생목록 전체 재생은 모든 곡을 재생합니다.
- 모든 부분은 같은 버전이어야 하고, `bside update`가 그렇게 맞춰 줍니다. Chrome 확장 프로그램이 예전 버전이면 검색은 노래만 찾고 재생목록은 펼칠 수 없으며 가사도 나오지 않습니다.
- 터미널 프로그램은 macOS와 Linux에서 테스트했고, Windows에서는 확인하지 못했습니다. 에디터의 "앱 열기"는 macOS에서만 Chrome 웹 앱을 직접 찾아 엽니다.

## 개발

```bash
npm install && npm test
```

저장소는 npm 워크스페이스입니다. `core/`(공용 코드), `vscode-extension/`, `cli/`, 그리고 빌드가 필요 없는 `chrome-extension/`으로 이루어져 있습니다. 테스트는 다음과 같습니다.

- `vscode-extension/test/hub.test.mjs`: 연결 계층. 가짜 Chrome 확장 프로그램으로 승인, 명령 왕복, 여러 창, 창 종료 시 인계를 확인합니다.
- `vscode-extension/test/activate.test.mjs`: `vscode` 모듈 대역으로 익스텐션 전체를 구동합니다.
- `vscode-extension/test/i18n.test.mjs`: 한쪽 언어에만 있는 문구가 생기면 실패합니다.
- `tools/test-inject.mjs`: 페이지 스크립트를 모의 YouTube Music 페이지에서 실행합니다. 실제 YouTube Music의 변경은 잡아내지 못합니다.
- `cli/test/render.test.mjs`: 모든 크기에서의 터미널 배치, 각 클릭의 의미, 키와 마우스 해석, 토큰 파일 안전 검사, 외부 글자 정리.
- `cli/test/update.test.mjs`: 가짜 GitHub를 상대로 한 업데이터. 무엇을 설치하고 무엇을 거부하는지 확인합니다.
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

1. `vscode-extension/package.json`, `cli/package.json`, `chrome-extension/manifest.json`의 버전을 같은 값으로 올립니다.
2. 화면에 보이는 것(사이드바, 검색, 승인 화면, 터미널 플레이어)이 바뀌었다면 `npm run screenshots`로 README의 그림을 다시 찍고(Chrome 필요) 달라진 그림만 커밋합니다. UI가 그대로면 건너뜁니다.
3. 그 버전의 태그(`v0.5.0` 형식)를 푸시합니다. GitHub Actions가 파일들과 `bside update`가 쓰는 체크섬 목록을 만들어 릴리스에 첨부합니다.

## 라이선스와 감사의 말

[GPL-3.0](LICENSE)으로 배포합니다.

- YouTube Music 페이지의 플레이어에 접근하는 방식은 [YouTube Music Desktop App](https://github.com/ytmdesktop/ytmdesktop)(GPL-3.0)의 접근 방식을 따랐습니다.
- 아이콘 모양은 Google의 [Material Icons](https://github.com/google/material-design-icons)(Apache License 2.0)를 사용했습니다.

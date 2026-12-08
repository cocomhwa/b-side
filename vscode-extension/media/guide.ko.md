# B-Side 설치 안내

이 익스텐션은 Chrome에서 실행 중인 YouTube Music을 VS Code에서 조작합니다. 음악은 Chrome이 재생하고, VS Code는 리모컨 역할을 합니다. 두 프로그램은 이 컴퓨터 안(127.0.0.1)에서만 통신합니다.

## 1. YouTube Music을 Chrome 앱으로 설치

1. Chrome에서 <https://music.youtube.com> 을 열고 로그인합니다.
2. 주소창 오른쪽의 설치 아이콘을 누르거나, 메뉴(⋮)에서 **전송, 저장, 공유 → 페이지를 앱으로 설치**를 선택합니다.

## 2. Chrome 확장 프로그램 로드

1. <https://github.com/cocomhwa/b-side/releases> 에서 `chrome-extension-<버전>.zip` 을 내려받아 압축을 풉니다.
2. Chrome 주소창에 `chrome://extensions` 를 입력합니다.
3. 오른쪽 위 **개발자 모드**를 켭니다.
4. **압축해제된 확장 프로그램을 로드합니다**를 누르고 압축을 푼 폴더를 선택합니다.
5. YouTube Music 앱이 이미 열려 있었다면 창을 한 번 새로고침합니다.

## 3. 연결 승인

1. YouTube Music 앱을 열어 둔 채로 VS Code의 B-Side 사이드바를 엽니다.
2. 사이드바에 4자리 코드가 표시됩니다. Chrome의 확장 프로그램 아이콘에 같은 숫자가 보이면 **허용**을 누릅니다.
3. 승인은 한 번만 하면 됩니다.

## 문제가 생겼을 때

- **사이드바에 "YouTube Music 앱을 켜 주세요"만 보일 때**: YouTube Music 창을 새로고침하고, Chrome 확장 프로그램 팝업의 상태를 확인하세요.
- **"제한 모드" 안내가 보일 때**: YouTube Music 창을 새로고침하세요. 확장 프로그램을 로드하기 전에 열린 창에서는 일부 기능이 동작하지 않습니다.
- **포트 충돌**: VS Code 설정 `bside.port` 와 Chrome 확장 프로그램 팝업의 포트를 같은 값으로 바꾸세요.
- **언어를 바꾸고 싶을 때**: 명령 팔레트에서 **B-Side: 언어 변경**을 실행하세요.
- **연결을 처음부터 다시 하고 싶을 때**: 명령 팔레트에서 **B-Side: Chrome 확장 프로그램 연결 초기화**를 실행하세요.

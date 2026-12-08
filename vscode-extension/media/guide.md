# B-Side setup guide

B-Side controls YouTube Music running in Chrome from VS Code. Chrome plays the music and VS Code is the remote. The two talk only on this computer (127.0.0.1).

## 1. Install YouTube Music as a Chrome app

1. Open <https://music.youtube.com> in Chrome and sign in.
2. Click the install icon at the right of the address bar, or choose **Cast, save, and share → Install page as app** from the menu (⋮).

## 2. Load the Chrome extension

1. Download `chrome-extension-<version>.zip` from <https://github.com/cocomhwa/b-side/releases> and unzip it.
2. Type `chrome://extensions` in Chrome's address bar.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. If YouTube Music was already open, reload its window once.

## 3. Approve the connection

1. Keep YouTube Music open and open the B-Side sidebar in VS Code.
2. The sidebar shows a 4-digit code. If the Chrome extension icon shows the same number, click **Allow**.
3. You only need to do this once.

## If something goes wrong

- **The sidebar only says "Open YouTube Music"**: reload the YouTube Music window and check the status in the Chrome extension's popup.
- **You see a "limited mode" notice**: reload the YouTube Music window. Windows that were open before the extension was loaded cannot use every feature.
- **Port conflict**: change the VS Code setting `bside.port` and the port in the Chrome extension's popup to the same new value.
- **To change the language**: run **B-Side: Change Language** from the Command Palette.
- **To start the connection over**: run **B-Side: Reset Chrome Extension Connection** from the Command Palette.

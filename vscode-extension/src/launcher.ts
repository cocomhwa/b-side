// Opens the YouTube Music web app that Chrome installed.

import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const MUSIC_URL = 'https://music.youtube.com/';

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** Finds the Chrome-installed web app whose start page is YouTube Music. */
async function findChromeApp(): Promise<string | null> {
  const folders = ['Chrome Apps.localized', 'Chrome Canary Apps.localized', 'Chromium Apps.localized'].map((name) =>
    path.join(os.homedir(), 'Applications', name),
  );
  for (const folder of folders) {
    let entries: string[];
    try {
      entries = await fs.readdir(folder);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.app')) continue;
      const app = path.join(folder, entry);
      try {
        const url = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CrAppModeShortcutURL', path.join(app, 'Contents', 'Info.plist')]);
        if (url.includes('music.youtube.com')) return app;
      } catch {
        /* not a Chrome web app */
      }
    }
  }
  return null;
}

export async function openMusicApp(): Promise<void> {
  if (process.platform === 'darwin') {
    try {
      const app = await findChromeApp();
      if (app) {
        await run('open', [app]);
        return;
      }
      await run('open', ['-a', 'Google Chrome', MUSIC_URL]);
      return;
    } catch {
      /* fall through to the default browser */
    }
  }
  await vscode.env.openExternal(vscode.Uri.parse(MUSIC_URL));
}

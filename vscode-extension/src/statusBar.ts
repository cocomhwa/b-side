// Previous / play-pause / next and the current song in the status bar.

import * as vscode from 'vscode';
import { t } from './i18n';
import { Session } from '../../core/protocol';

const MAX_LABEL = 44;

export class StatusBar implements vscode.Disposable {
  private readonly previous: vscode.StatusBarItem;
  private readonly toggle: vscode.StatusBarItem;
  private readonly next: vscode.StatusBarItem;
  private readonly title: vscode.StatusBarItem;
  private enabled = true;
  private session: Session | null = null;
  private playing = false;

  constructor() {
    const item = (priority: number, command: string, text: string, tooltip: string) => {
      const created = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority);
      created.command = command;
      created.text = text;
      created.tooltip = tooltip;
      return created;
    };
    this.previous = item(-1000, 'bside.previous', '$(chevron-left)', '');
    this.toggle = item(-1001, 'bside.playPause', '$(play)', '');
    this.next = item(-1002, 'bside.next', '$(chevron-right)', '');
    this.title = item(-1003, 'bside.player.focus', '', '');
    this.relocalize();
  }

  /** Sets the tooltips in the current language. Called again when the language changes. */
  relocalize(): void {
    this.previous.tooltip = t('Previous song');
    this.next.tooltip = t('Next song');
    this.setPlaying(this.playing);
    this.render();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.render();
  }

  update(session: Session): void {
    this.session = session;
    this.render();
  }

  /** Called on every progress tick; only the play/pause icon can change. */
  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.toggle.text = playing ? '$(debug-pause)' : '$(play)';
    this.toggle.tooltip = playing ? t('Pause') : t('Play');
  }

  private render(): void {
    const items = [this.previous, this.toggle, this.next, this.title];
    const player = this.session?.link === 'connected' ? this.session.player : null;
    const track = player?.track ?? null;
    if (!this.enabled || !player || !track) {
      for (const item of items) item.hide();
      return;
    }
    this.setPlaying(player.playing);
    const label = track.artist ? `${track.title} — ${track.artist}` : track.title;
    // "$(" would be read as an icon; song titles must stay plain text.
    const plain = label.replace(/\$\(/g, '$ (');
    this.title.text = `$(music) ${plain.length > MAX_LABEL ? plain.slice(0, MAX_LABEL - 1) + '…' : plain}`;
    const lines = [track.title, track.artist, track.album].filter(Boolean);
    this.title.tooltip = `${lines.join('\n')}\n\n${t('Open the B-Side sidebar')}`;
    for (const item of items) item.show();
  }

  dispose(): void {
    for (const item of [this.previous, this.toggle, this.next, this.title]) item.dispose();
  }
}

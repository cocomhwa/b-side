// Text shown by the extension follows VS Code's display language.
// English is the source; Korean lives in l10n/bundle.l10n.ko.json.

import * as vscode from 'vscode';

/** The two languages the sidebar itself ships with. */
export function uiLanguage(): 'en' | 'ko' {
  return vscode.env.language.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

/**
 * Turns an error code from the connection layer or the Chrome extension into a
 * sentence. Codes are documented where they are thrown (link.ts, inject.js).
 */
export function errorText(code: string): string {
  const t = vscode.l10n.t;
  switch (code) {
    case 'not_connected':
      return t('Not connected to YouTube Music.');
    case 'timeout':
      return t('YouTube Music did not respond.');
    case 'no_window':
      return t('No YouTube Music window is open.');
    case 'page_unreachable':
      return t('Could not reach the YouTube Music window.');
    case 'player_not_ready':
      return t('The player is not ready yet.');
    case 'app_not_found':
      return t('Could not find the YouTube Music page.');
    case 'config_unavailable':
      return t('Could not read the YouTube Music page settings.');
    case 'request_failed':
      return t('The request to YouTube Music failed.');
    case 'like_unavailable':
      return t('Could not find the like button.');
    case 'repeat_unavailable':
      return t('Could not find the repeat button.');
    case 'shuffle_unavailable':
      return t('Could not find the shuffle button.');
    case 'invalid_volume':
      return t('That volume is not valid.');
    case 'invalid_position':
      return t('That position is not valid.');
    case 'invalid_queue_index':
      return t('That queue position is not valid.');
    case 'queue_item_not_found':
      return t('Could not find that song in the queue.');
    case 'queue_edit_unavailable':
      return t('Queue editing is unavailable. Reload the YouTube Music window.');
    case 'queue_add_failed':
      return t('Could not add the song to the queue.');
    case 'missing_song':
      return t('No song was given.');
    case 'nothing_to_play':
      return t('Nothing to play.');
    case 'unknown_command':
      return t('The Chrome extension does not know this command. Update it to the same version as B-Side.');
    default:
      return t('The command failed.');
  }
}

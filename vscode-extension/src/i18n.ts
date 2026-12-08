// Text shown by the extension. English is the source; Korean translations are
// in locales/ko.json, keyed by the English sentence.
//
// The language is the `bside.language` setting. On "auto" it follows VS Code's
// display language. (Command names and setting descriptions come from
// package.nls*.json and always follow VS Code's display language; an extension
// cannot change those.)

import * as vscode from 'vscode';
import korean from './locales/ko.json';

export type Language = 'en' | 'ko';
export type LanguageChoice = 'auto' | Language;

const KOREAN: Record<string, string> = korean;

/** What the user picked: a language, or "auto". */
export function languageChoice(): LanguageChoice {
  const value = vscode.workspace.getConfiguration('bside').get<string>('language', 'auto');
  return value === 'en' || value === 'ko' ? value : 'auto';
}

/** The language VS Code itself is displayed in, narrowed to the two we ship. */
export function editorLanguage(): Language {
  return vscode.env.language.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

/** The language B-Side is shown in right now. */
export function uiLanguage(): Language {
  const choice = languageChoice();
  return choice === 'auto' ? editorLanguage() : choice;
}

/** Translates an English sentence into the current language and fills in {0}, {1}, … */
export function t(message: string, ...args: Array<string | number>): string {
  const template = uiLanguage() === 'ko' ? (KOREAN[message] ?? message) : message;
  return template.replace(/\{(\d+)\}/g, (match, index) => (index in args ? String(args[Number(index)]) : match));
}

/**
 * Turns an error code from the connection layer or the Chrome extension into a
 * sentence. Codes are documented where they are thrown (link.ts, inject.js).
 */
export function errorText(code: string): string {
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

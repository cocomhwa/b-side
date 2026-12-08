// Text shared by every B-Side front end (the VS Code extension and the
// terminal app). English is the source; Korean translations are in
// locales/ko.json, keyed by the English sentence.
//
// Each front end decides which language is current and wraps `translate`
// in its own `t`.

import korean from './locales/ko.json';

export type Language = 'en' | 'ko';
export type LanguageChoice = 'auto' | Language;

/** Translates an English sentence, and fills in {0}, {1}, … */
export type Translate = (message: string, ...args: Array<string | number>) => string;

const KOREAN: Record<string, string> = korean;

export function translate(language: Language, message: string, ...args: Array<string | number>): string {
  const template = language === 'ko' ? (KOREAN[message] ?? message) : message;
  return template.replace(/\{(\d+)\}/g, (match, index) => (index in args ? String(args[Number(index)]) : match));
}

/** Narrows a locale name such as "ko-KR" or "en_US.UTF-8" to a language we ship. */
export function languageFromLocale(locale: string | undefined): Language {
  return (locale ?? '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

/**
 * Turns an error code from the connection layer or the Chrome extension into a
 * sentence. Codes are documented where they are thrown (link.ts, inject.js).
 */
export function errorText(code: string, t: Translate): string {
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
    case 'unknown_page':
      return t('That page cannot be opened.');
    case 'playlist_not_offered':
      return t('YouTube Music does not offer that playlist for this song.');
    case 'playlist_add_failed':
      return t('Could not add the song to the playlist.');
    case 'unknown_command':
      return t('The Chrome extension does not know this command. Update it to the same version as B-Side.');
    default:
      return t('The command failed.');
  }
}

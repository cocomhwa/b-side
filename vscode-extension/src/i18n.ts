// The language of the VS Code extension's own text.
//
// It is the `bside.language` setting. On "auto" it follows VS Code's display
// language. (Command names and setting descriptions come from
// package.nls*.json and always follow VS Code's display language; an extension
// cannot change those.) The sentences themselves live in core/.

import * as vscode from 'vscode';
import { errorText as coreErrorText, Language, LanguageChoice, languageFromLocale, translate } from '../../core/i18n';

export type { Language, LanguageChoice };

/** What the user picked: a language, or "auto". */
export function languageChoice(): LanguageChoice {
  const value = vscode.workspace.getConfiguration('bside').get<string>('language', 'auto');
  return value === 'en' || value === 'ko' ? value : 'auto';
}

/** The language VS Code itself is displayed in, narrowed to the two we ship. */
export function editorLanguage(): Language {
  return languageFromLocale(vscode.env.language);
}

/** The language B-Side is shown in right now. */
export function uiLanguage(): Language {
  const choice = languageChoice();
  return choice === 'auto' ? editorLanguage() : choice;
}

/** Translates an English sentence into the current language and fills in {0}, {1}, … */
export function t(message: string, ...args: Array<string | number>): string {
  return translate(uiLanguage(), message, ...args);
}

/** Turns an error code into a sentence in the current language. */
export function errorText(code: string): string {
  return coreErrorText(code, t);
}

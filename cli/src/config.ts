// The terminal app's own settings and the small cache that lets
// `bside play 2` refer to the last `bside search` list.
//
// Both are JSON files next to the token, in B-Side's config folder.

import * as fs from 'fs';
import * as path from 'path';
import { Language, LanguageChoice, languageFromLocale } from '../../core/i18n';
import { toPlaylists, toSearchResults } from '../../core/parse';
import { Playlist, SearchResult } from '../../core/protocol';
import { configDir } from '../../core/token';

export const DEFAULT_PORT = 47821;

export interface Config {
  language?: LanguageChoice;
  port?: number;
  /** Whether the full-screen player shows the lyrics. */
  lyrics?: boolean;
  /** Whether the full-screen player shows a small cover on every line, where the terminal can. Left out: yes. */
  covers?: boolean;
}

export interface Cache {
  search?: SearchResult[];
  playlists?: Playlist[];
}

function readJson<T>(name: string): T | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(path.join(configDir(), name), 'utf8'));
    return value && typeof value === 'object' ? (value as T) : null;
  } catch {
    return null;
  }
}

/** Written like the token: a fresh private file moved into place, in a private folder. */
function writeJson(name: string, value: unknown): void {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
  const file = path.join(dir, name);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'w' });
  fs.renameSync(temporary, file);
}

export function loadConfig(): Config {
  const raw = readJson<Config>('config.json') ?? {};
  const config: Config = {};
  if (raw.language === 'en' || raw.language === 'ko' || raw.language === 'auto') config.language = raw.language;
  if (isPort(raw.port)) config.port = raw.port;
  if (typeof raw.lyrics === 'boolean') config.lyrics = raw.lyrics;
  if (typeof raw.covers === 'boolean') config.covers = raw.covers;
  return config;
}

export function saveConfig(patch: Config): void {
  writeJson('config.json', { ...loadConfig(), ...patch });
}

/** The cache is re-checked like any other outside data before it is used or shown. */
export function loadCache(): Cache {
  const raw = readJson<Cache>('cache.json') ?? {};
  return { search: toSearchResults(raw.search), playlists: toPlaylists(raw.playlists, '') };
}

export function saveCache(patch: Cache): void {
  writeJson('cache.json', { ...loadCache(), ...patch });
}

export function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/** The language the terminal itself is set to (LC_ALL, LC_MESSAGES, LANG). */
export function terminalLanguage(): Language {
  return languageFromLocale(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG);
}

/** --lang, then BSIDE_LANG, then the saved choice, then the terminal's language. */
export function resolveLanguage(flag: string | undefined): Language {
  for (const choice of [flag, process.env.BSIDE_LANG, loadConfig().language]) {
    if (choice === 'en' || choice === 'ko') return choice;
  }
  return terminalLanguage();
}

/** --port, then BSIDE_PORT, then the saved port, then the default. */
export function resolvePort(flag: string | undefined): number {
  for (const candidate of [flag, process.env.BSIDE_PORT]) {
    const value = Number(candidate);
    if (candidate !== undefined && isPort(value)) return value;
  }
  return loadConfig().port ?? DEFAULT_PORT;
}

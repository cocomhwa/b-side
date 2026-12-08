// Checks that nothing is left untranslated: every English string has a Korean
// counterpart in each of the four places text lives.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
// The language's own name ("한국어") is shown as-is in language pickers.
const hasKorean = (text) => /[가-힣]/.test(text.replaceAll('한국어', ''));

const results = [];
function step(name, fn) {
  try {
    fn();
    results.push(`ok    ${name}`);
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${error.message}`);
    process.exitCode = 1;
  }
}

function sameKeys(a, b, label) {
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `${label}: the two languages have different keys`);
}

function placeholders(text) {
  return (text.match(/\{\d+\}|\$\d/g) || []).sort().join(',');
}

function samePlaceholders(english, korean, label) {
  for (const key of Object.keys(english)) {
    assert.equal(placeholders(korean[key]), placeholders(english[key]), `${label}: placeholders differ for "${key}"`);
  }
}

step('package.json: every %key% exists in both languages', () => {
  const english = json('../package.nls.json');
  const korean = json('../package.nls.ko.json');
  sameKeys(english, korean, 'package.nls');
  const used = [...read('../package.json').matchAll(/"%([^%"]+)%"/g)].map((m) => m[1]);
  assert.ok(used.length > 20);
  for (const key of used) assert.ok(key in english, `package.json uses %${key}% but package.nls.json does not define it`);
  for (const key of Object.keys(english)) assert.ok(used.includes(key), `package.nls.json defines unused key ${key}`);
  assert.ok(!hasKorean(read('../package.json')) && !hasKorean(read('../package.nls.json')));
  for (const value of Object.values(korean)) assert.ok(hasKorean(value) || /^[\w/ -]+$/.test(value));
});

step('messages: every t(...) sentence in the extension, the terminal app and core has a Korean translation', () => {
  const bundle = json('../../core/locales/ko.json');
  const used = new Set();
  for (const folder of ['../src/', '../../core/', '../../cli/src/']) {
    for (const file of readdirSync(new URL(folder, import.meta.url)).filter((name) => name.endsWith('.ts'))) {
      const source = read(`${folder}${file}`);
      assert.ok(!hasKorean(source), `${folder}${file} still contains Korean text`);
      for (const match of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1].replace(/\\'/g, "'"));
    }
  }
  assert.ok(used.size > 30, `found only ${used.size} strings`);
  for (const message of used) assert.ok(message in bundle, `no Korean translation for: ${message}`);
  for (const message of Object.keys(bundle)) assert.ok(used.has(message), `translation is no longer used: ${message}`);
  samePlaceholders(Object.fromEntries([...used].map((m) => [m, m])), bundle, 'locales/ko.json');
});

step('sidebar: both languages define the same strings, and every one used exists', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(read('../media/strings.js'), sandbox);
  const { en, ko } = JSON.parse(JSON.stringify(sandbox.window.BSIDE_STRINGS));
  sameKeys(en, ko, 'strings.js');
  samePlaceholders(en, ko, 'strings.js');
  const ui = read('../media/main.js');
  assert.ok(!hasKorean(ui), 'main.js still contains Korean text');
  const used = new Set([...ui.matchAll(/\bt\('([A-Za-z]+)'/g)].map((m) => m[1]));
  for (const key of used) assert.ok(key in en, `main.js uses a string that does not exist: ${key}`);
  for (const key of Object.keys(en)) assert.ok(used.has(key), `strings.js defines an unused string: ${key}`);
  for (const value of Object.values(en)) assert.ok(!hasKorean(value));
});

step('Chrome extension: both languages define the same messages, and every one used exists', () => {
  const english = json('../../chrome-extension/_locales/en/messages.json');
  const korean = json('../../chrome-extension/_locales/ko/messages.json');
  sameKeys(english, korean, '_locales');
  samePlaceholders(
    Object.fromEntries(Object.entries(english).map(([k, v]) => [k, v.message])),
    Object.fromEntries(Object.entries(korean).map(([k, v]) => [k, v.message])),
    '_locales',
  );
  const manifest = json('../../chrome-extension/manifest.json');
  assert.equal(manifest.default_locale, 'en');
  const used = new Set([...read('../../chrome-extension/popup.js').matchAll(/\bt\('([A-Za-z]+)'/g)].map((m) => m[1]));
  for (const match of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z]+)__/g)) used.add(match[1]);
  for (const key of used) assert.ok(key in english, `the Chrome extension uses a message that does not exist: ${key}`);
  for (const key of Object.keys(english)) assert.ok(used.has(key), `_locales defines an unused message: ${key}`);
  for (const file of ['popup.js', 'popup.html', 'background.js', 'content.js', 'inject.js']) {
    assert.ok(!hasKorean(read(`../../chrome-extension/${file}`)), `${file} still contains Korean text`);
  }
});

step('every error code the Chrome extension can send has a sentence', () => {
  const known = new Set([...read('../../core/i18n.ts').matchAll(/case '([a-z_]+)':/g)].map((m) => m[1]));
  const sent = new Set();
  for (const file of ['inject.js', 'background.js']) {
    const source = read(`../../chrome-extension/${file}`);
    for (const match of source.matchAll(/new Error\('([a-z_]+)'\)|error: '([a-z_]+)'/g)) sent.add(match[1] || match[2]);
  }
  for (const match of read('../../core/link.ts').matchAll(/const (?:NOT_CONNECTED|TIMEOUT) = '([a-z_]+)'/g)) sent.add(match[1]);
  assert.ok(sent.size >= 15, `found only ${sent.size} codes`);
  for (const code of sent) assert.ok(known.has(code), `no sentence for error code: ${code}`);
});

step('setup guide exists in both languages', () => {
  assert.ok(!hasKorean(read('../media/guide.md')));
  assert.ok(hasKorean(read('../media/guide.ko.md')));
});

console.log(results.join('\n'));

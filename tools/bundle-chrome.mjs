// Packs the Chrome extension into the single JSON file `bside update` installs
// from: { version, files: { "<path>": "<base64>" } }.
//
//   node tools/bundle-chrome.mjs <output file>

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'chrome-extension');
const output = process.argv[2];
if (!output) {
  console.error('usage: node tools/bundle-chrome.mjs <output file>');
  process.exit(2);
}

function walk(dir) {
  return readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .sort()
    .flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

const files = {};
for (const file of walk(root)) {
  files[relative(root, file).split('\\').join('/')] = readFileSync(file).toString('base64');
}
const { version } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
writeFileSync(output, JSON.stringify({ version, files }));
console.log(`${output}: ${Object.keys(files).length} files, version ${version}`);

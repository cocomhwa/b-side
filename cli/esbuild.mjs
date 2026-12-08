import * as esbuild from 'esbuild';
import { chmodSync } from 'node:fs';

// One self-contained file that runs with plain Node, so it can be copied
// anywhere on the PATH.
await esbuild.build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/bside.js',
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'info',
});
chmodSync('dist/bside.js', 0o755);

// The pure parts on their own, for the tests.
await esbuild.build({
  entryPoints: ['src/testable.ts'],
  outfile: 'dist/testable.js',
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  logLevel: 'warning',
});

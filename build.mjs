// Bundles the CLI and the GitHub Action into single dependency-free files in dist/.
// dist/ is committed so the Action can run straight from a tag.
import { build } from 'esbuild';
import { readFileSync, chmodSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  define: { __VERSION__: JSON.stringify(version) },
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/cli.ts'], outfile: 'dist/cli.cjs', banner: { js: '#!/usr/bin/env node' } });
await build({ ...common, entryPoints: ['src/action.ts'], outfile: 'dist/action.cjs' });
chmodSync('dist/cli.cjs', 0o755);

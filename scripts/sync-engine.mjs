// Copies the audit engine from the AI SEO Audits web app into src/engine, so the CLI and the
// website always run the same checks. In the standalone open-source repo (no web app next to it)
// this is a no-op and the committed src/engine is used as is.
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const app = join(pkg, '..', '..', 'src', 'lib');
const out = join(pkg, 'src', 'engine');

if (!existsSync(join(app, 'checks', 'analyze.ts'))) {
  console.log('sync-engine: web app not found next to this package, using the committed src/engine');
  process.exit(0);
}

const HEADER = '// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.\n';
const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, HEADER + readFileSync(from, 'utf8').replace(HEADER, ''));
};
for (const f of readdirSync(join(app, 'checks'))) if (f.endsWith('.ts')) copy(join(app, 'checks', f), join(out, 'checks', f));
copy(join(app, 'safe-fetch.ts'), join(out, 'safe-fetch.ts'));
console.log('sync-engine: engine copied into src/engine');

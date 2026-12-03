import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseTarget, runAudit, toJson } from './audit';
import { terminalReport, markdownReport, c } from './format';

declare const __VERSION__: string;

const HELP = `Usage: aiseoaudits <domain or URL> [options]

Audit a website for AI search: AI crawler access (robots.txt and live requests
as GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot), sitemaps, llms.txt,
content structure, structured data, meta tags and performance.

Options
  --json                 Print the result as JSON
  --markdown             Print the result as Markdown
  --all                  Also list low-priority suggestions
  --fail-under <score>   Exit with code 1 when the score is below <score> (0-100)
  --allow-private        Allow localhost, private IPs and non-standard ports
                         (audit a dev server or staging behind a VPN)
  --no-live              Skip the live AI crawler requests
  --write-fixes <dir>    Write a recommended robots.txt (and the JSON report) to <dir>
  -v, --version          Show the version
  -h, --help             Show this help

Examples
  npx aiseoaudits example.com
  npx aiseoaudits https://example.com/pricing --all
  npx aiseoaudits http://localhost:4321 --allow-private
  npx aiseoaudits example.com --json --fail-under 70

Exit codes: 0 done · 1 score below --fail-under · 2 site unreachable or bad input
Docs: https://aiseoaudits.com/docs/cli`;

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        json: { type: 'boolean' }, markdown: { type: 'boolean' }, all: { type: 'boolean' },
        'fail-under': { type: 'string' }, 'allow-private': { type: 'boolean' }, 'no-live': { type: 'boolean' },
        'write-fixes': { type: 'string' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e: any) {
    console.error(`${e.message}\n\nRun aiseoaudits --help for usage.`);
    return 2;
  }
  const { values: o, positionals } = args;
  if (o.version) { console.log(__VERSION__); return 0; }
  if (o.help || !positionals.length) { console.log(HELP); return positionals.length || o.help ? 0 : 2; }

  let failUnder: number | null = null;
  if (o['fail-under'] !== undefined) {
    failUnder = Number(o['fail-under']);
    if (!Number.isFinite(failUnder) || failUnder < 0 || failUnder > 100) { console.error('--fail-under must be a number from 0 to 100'); return 2; }
  }

  let target;
  try { target = parseTarget(positionals[0]); } catch (e: any) { console.error(e.message); return 2; }
  if (!target.isPublic && !o['allow-private']) {
    console.error(`${target.url} is a local or private address. Add --allow-private to audit it.`);
    return 2;
  }

  const quiet = o.json || o.markdown || !process.stderr.isTTY;
  const started = Date.now();
  if (!quiet) process.stderr.write(c.dim(`Auditing ${target.url} …\n`));
  const result = await runAudit(target, {
    live: !o['no-live'], allowPrivate: o['allow-private'],
    onProgress: quiet ? undefined : (stage, detail) => process.stderr.write(c.dim(`  ${stage.padEnd(8)} ${detail || ''}\n`)),
  });
  if (!quiet) process.stderr.write(c.dim(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s\n`));

  if (o.json) console.log(JSON.stringify(toJson(result), null, 2));
  else if (o.markdown) console.log(markdownReport(result));
  else console.log(terminalReport(result, { all: o.all }));

  if (o['write-fixes'] && result.analysis.ok) {
    const dir = resolve(o['write-fixes']);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'robots.txt'), result.robotsTxt!);
    writeFileSync(join(dir, 'aiseoaudits-report.json'), JSON.stringify(toJson(result), null, 2));
    console.error(`Wrote ${join(dir, 'robots.txt')} (merge it with your current robots.txt; keep Disallow rules you rely on) and aiseoaudits-report.json`);
  }

  if (!result.analysis.ok) return 2;
  if (failUnder !== null && result.analysis.score < failUnder) {
    console.error(`Score ${result.analysis.score} is below --fail-under ${failUnder}`);
    return 1;
  }
  return 0;
}

// Exit explicitly once stdout is flushed: keep-alive sockets would otherwise hold the process open.
const finish = (code: number) => process.stdout.write('', () => process.exit(code));
main().then(finish, (e) => { console.error(e?.stack || e); finish(2); });

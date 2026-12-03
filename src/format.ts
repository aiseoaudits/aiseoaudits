import type { AuditResult } from './audit';
import { SITE } from './audit';

// ---------- terminal ----------

const useColor = !process.env.NO_COLOR && (process.env.FORCE_COLOR ? true : !!process.stdout.isTTY);
const paint = (code: string) => (s: string | number) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const c = { bold: paint('1'), dim: paint('2'), red: paint('31'), green: paint('32'), yellow: paint('33'), cyan: paint('36') };

const tone = (score: number) => (score >= 75 ? c.green : score >= 50 ? c.yellow : c.red);
const bar = (score: number, width = 20) => {
  const full = Math.round((score / 100) * width);
  return tone(score)('█'.repeat(full)) + c.dim('░'.repeat(width - full));
};
const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));
const wrap = (text: string, width: number, indent: string) => {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.map((l, i) => (i ? indent : '') + l).join('\n');
};

export function terminalReport(r: AuditResult, opts: { all?: boolean } = {}): string {
  const a = r.analysis;
  const out: string[] = [];
  const width = Math.min(process.stdout.columns || 100, 100);
  out.push('', `${c.bold('AI SEO Audit')} ${c.dim('·')} ${c.bold(r.target.domain)}`);
  if (!a.ok) {
    out.push('', c.red(`✗ Could not reach ${r.target.url}: ${a.error || 'no response'}`), '');
    return out.join('\n');
  }
  out.push(c.dim(`${a.finalUrl} · checked ${a.checkedAt.replace('T', ' ').slice(0, 16)} UTC`), '');
  out.push(`  Score  ${tone(a.score)(c.bold(`${a.score}/100`))}  ${tone(a.score)(c.bold(a.grade))}`, '');
  for (const cat of a.categories) out.push(`  ${pad(cat.label, 28)} ${bar(cat.score)} ${pad(String(cat.score), 3)}`);

  if (a.liveAccess.length) {
    out.push('', c.bold('Live AI crawler tests'));
    for (const l of a.liveAccess) {
      const s = l.status === null ? `no response${l.error ? ` (${l.error})` : ''}` : `HTTP ${l.status}`;
      out.push(`  ${l.blocked || l.status === null ? c.red('✗') : c.green('✓')} ${pad(l.token, 16)} ${l.blocked ? c.red(`${s} — blocked`) : s}`);
    }
  }
  const blocked = a.botAccess.filter((b) => !b.allowed);
  out.push('', `${c.bold('robots.txt')}  ${a.robots.found ? '' : c.yellow('not found · ')}${a.botAccess.length - blocked.length} of ${a.botAccess.length} AI crawlers allowed${blocked.length ? c.dim(` · blocked: ${blocked.map((b) => b.token).join(', ')}`) : ''}`);

  const n = (p: string) => r.issues.filter((i) => i.priority === p).length;
  out.push('', `${c.bold('Issues')}  ${c.red(`${n('high')} high`)} · ${c.yellow(`${n('medium')} medium`)} · ${c.dim(`${n('low')} low`)}`);
  const shown = opts.all ? r.issues : r.issues.filter((i) => i.priority !== 'low');
  if (!r.issues.length) out.push(`  ${c.green('✓')} Nothing to fix.`);
  for (const i of shown) {
    const tag = i.priority === 'high' ? c.red('HIGH  ') : i.priority === 'medium' ? c.yellow('MEDIUM') : c.dim('LOW   ');
    out.push(`  ${tag} ${c.bold(i.check)}${i.value ? c.dim(` (${i.value})`) : ''}`);
    if (i.fix) out.push(`         ${c.dim('Fix:')} ${wrap(i.fix, width - 14, '              ')}`);
  }
  if (!opts.all && n('low')) out.push(c.dim(`  + ${n('low')} low-priority suggestions (show them with --all)`));

  out.push('');
  if (r.reportUrl) out.push(`${c.dim('Shareable report, history and AI answer tracking:')} ${c.cyan(r.reportUrl)}`);
  out.push(c.dim('Score = technical readiness for search engines and AI assistants. It does not measure how often AI mentions you.'), '');
  return out.join('\n');
}

// ---------- markdown (GitHub job summary / PR comment / --markdown) ----------

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const emoji = (score: number) => (score >= 75 ? '🟢' : score >= 50 ? '🟡' : '🔴');

export const COMMENT_MARKER = '<!-- aiseoaudits-report -->';

export function markdownReport(r: AuditResult, opts: { source?: string; previous?: number | null } = {}): string {
  const a = r.analysis;
  const out: string[] = [COMMENT_MARKER];
  if (!a.ok) {
    out.push(`### AI SEO Audit · ${r.target.domain}`, '', `🔴 Could not reach ${r.target.url}: ${esc(a.error || 'no response')}`);
    return out.join('\n');
  }
  const delta = opts.previous != null && opts.previous !== a.score ? ` (${a.score > opts.previous ? '+' : ''}${a.score - opts.previous})` : '';
  out.push(`### ${emoji(a.score)} AI SEO Audit · ${r.target.domain}: ${a.score}/100 (${a.grade})${delta}`, '');
  out.push('| Category | Score |', '|---|---:|');
  for (const cat of a.categories) out.push(`| ${cat.label} | ${emoji(cat.score)} ${cat.score} |`);

  if (a.liveAccess.length) {
    out.push('', '**Live AI crawler tests**', '', '| Crawler | Result |', '|---|---|');
    for (const l of a.liveAccess) out.push(`| ${l.token} | ${l.status === null ? `❌ no response` : l.blocked ? `❌ HTTP ${l.status}, blocked` : `✅ HTTP ${l.status}`} |`);
  }
  const blocked = a.botAccess.filter((b) => !b.allowed);
  out.push('', `**robots.txt:** ${a.robots.found ? '' : 'not found · '}${a.botAccess.length - blocked.length} of ${a.botAccess.length} AI crawlers allowed${blocked.length ? ` · blocked: ${blocked.map((b) => `\`${b.token}\``).join(', ')}` : ''}`);

  const groups = (['high', 'medium', 'low'] as const).map((p) => ({ p, list: r.issues.filter((i) => i.priority === p) }));
  out.push('', `**Issues:** ${groups.map((g) => `${g.list.length} ${g.p}`).join(' · ')}`);
  for (const g of groups) {
    if (!g.list.length) continue;
    out.push('', `<details${g.p === 'high' ? ' open' : ''}><summary>${g.p[0].toUpperCase() + g.p.slice(1)} priority (${g.list.length})</summary>`, '');
    for (const i of g.list) out.push(`- **${esc(i.check)}**${i.value ? ` (${esc(i.value)})` : ''}${i.fix ? `<br>Fix: ${esc(i.fix)}` : ''}`);
    out.push('', '</details>');
  }
  out.push('');
  const link = r.reportUrl ? `[Full report](${r.reportUrl.replace(/utm_source=[^&]+/, `utm_source=${opts.source || 'cli'}`)}) · ` : '';
  out.push(`<sub>${link}Audited with [AI SEO Audits](${SITE}/?utm_source=${opts.source || 'cli'}). The score is technical readiness for search and AI crawlers, not a measure of AI mentions.</sub>`);
  return out.join('\n');
}

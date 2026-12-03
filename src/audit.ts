import { analyzeSite, type SiteAnalysis, type ScanStage } from './engine/checks/analyze';
import { issuesOf, recommendedRobots, type Issue } from './engine/checks/report';
import { configureSafeFetch } from './engine/safe-fetch';

export const SITE = 'https://aiseoaudits.com';

export interface Target { domain: string; url: string; isPublic: boolean }

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|0\.0\.0\.0)|\.(localhost|local|internal|test)$/i;

/** Accepts "example.com", "https://example.com/page" or "http://localhost:4321". */
export function parseTarget(input: string): Target {
  const raw = input.trim();
  if (!raw) throw new Error('Give a domain or URL, for example: aiseoaudits example.com');
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error(`Not a valid domain or URL: ${raw}`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https URLs can be audited');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!host.includes('.') && host !== 'localhost') throw new Error(`Not a valid domain: ${raw}`);
  const isPublic = !PRIVATE_HOST.test(u.hostname) && !u.port;
  return { domain: host, url: u.toString(), isPublic };
}

export interface AuditResult { analysis: SiteAnalysis; issues: Issue[]; target: Target; reportUrl: string | null; robotsTxt: string | null }

export async function runAudit(target: Target, opts: { live?: boolean; allowPrivate?: boolean; source?: string; onProgress?: (stage: ScanStage, detail?: string) => void } = {}): Promise<AuditResult> {
  configureSafeFetch({ allowPrivate: !!opts.allowPrivate });
  const analysis = await analyzeSite(target.domain, target.url, { liveTests: opts.live !== false, onProgress: opts.onProgress });
  const reportUrl = target.isPublic ? `${SITE}/analyze?domain=${encodeURIComponent(target.domain)}&utm_source=${opts.source || 'cli'}` : null;
  return {
    analysis,
    issues: analysis.ok ? issuesOf(analysis) : [],
    target,
    reportUrl,
    robotsTxt: analysis.ok ? recommendedRobots(analysis.finalUrl || target.url, analysis.robots.sitemaps) : null,
  };
}

/** Stable, documented JSON shape for --json and the Action's report file. */
export function toJson(r: AuditResult) {
  const a = r.analysis;
  if (!a.ok) return { schema: 1, domain: r.target.domain, url: r.target.url, ok: false, error: a.error || 'The site could not be reached.' };
  const count = (p: string) => r.issues.filter((i) => i.priority === p).length;
  return {
    schema: 1,
    domain: r.target.domain,
    url: a.finalUrl || a.requestedUrl,
    ok: true,
    checked_at: a.checkedAt,
    score: a.score,
    grade: a.grade,
    categories: a.categories,
    issue_counts: { high: count('high'), medium: count('medium'), low: count('low'), passed: a.checks.filter((c) => c.status === 'pass').length },
    issues: r.issues,
    ai_crawlers_robots_txt: a.botAccess.map((b) => ({ bot: b.token, company: b.company, purpose: b.purpose, allowed: b.allowed, rule: b.rule })),
    live_crawler_tests: a.liveAccess.map((l) => ({ bot: l.token, http_status: l.status, blocked: l.blocked, error: l.error })),
    checks: a.checks,
    report_url: r.reportUrl,
  };
}

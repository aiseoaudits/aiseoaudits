// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
/**
 * Shared helpers that turn a SiteAnalysis into an ordered issue list and fix files.
 * Used by the website, the MCP server and the open-source CLI / GitHub Action, so all of them agree.
 */
import type { Check, SiteAnalysis } from './analyze';

export type Priority = 'high' | 'medium' | 'low';
export const priorityOf = (c: Check): Priority => (c.status === 'fail' ? (c.weight >= 4 ? 'high' : 'medium') : c.weight >= 3 ? 'medium' : 'low');
export const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export interface Issue { priority: Priority; category: Check['category']; check: string; status: Check['status']; value?: string; detail?: string; fix?: string }

/** Failed and warning checks, highest priority first. */
export function issuesOf(a: SiteAnalysis): Issue[] {
  return a.checks.filter((c) => c.status === 'fail' || c.status === 'warn')
    .map((c) => ({ priority: priorityOf(c), category: c.category, check: c.label, status: c.status, value: c.value, detail: c.detail, fix: c.fix }))
    .sort((x, y) => PRIORITY_RANK[x.priority] - PRIORITY_RANK[y.priority]);
}

export function recommendedRobots(finalUrl: string, sitemaps: string[]) {
  const origin = new URL(finalUrl).origin;
  return `# AI search & answer engines — allow so your pages can be cited
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: DuckAssistBot
Allow: /

# AI training crawlers — your choice (change to Disallow: / to opt out)
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: CCBot
Allow: /

User-agent: *
Allow: /

${(sitemaps.length ? sitemaps : [`${origin}/sitemap.xml`]).map((s) => `Sitemap: ${s}`).join('\n')}
`;
}

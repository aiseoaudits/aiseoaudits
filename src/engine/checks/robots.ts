// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
/** robots.txt parser implementing RFC 9309 matching (longest match wins, Allow wins ties, * and $ wildcards). */
export interface RobotsRule { allow: boolean; path: string }
export interface RobotsGroup { agents: string[]; rules: RobotsRule[]; crawlDelay?: number }
export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
  errors: { line: number; text: string; message: string }[];
  lineCount: number;
}

const KNOWN = new Set(['user-agent', 'allow', 'disallow', 'sitemap', 'crawl-delay', 'host', 'clean-param', 'noindex', 'request-rate', 'visit-time', 'content-signal']);

export function parseRobots(txt: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const errors: ParsedRobots['errors'] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  const lines = txt.replace(/^﻿/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const idx = line.indexOf(':');
    if (idx < 0) { errors.push({ line: i + 1, text: raw, message: 'Missing ":" separator' }); return; }
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!KNOWN.has(key)) errors.push({ line: i + 1, text: raw, message: `Unknown directive "${key}"` });
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      return;
    }
    lastWasAgent = false;
    if (key === 'sitemap') { if (value) sitemaps.push(value); return; }
    if (key === 'allow' || key === 'disallow') {
      if (!current) { errors.push({ line: i + 1, text: raw, message: `"${key}" before any User-agent line` }); return; }
      if (key === 'disallow' && value === '') return; // empty disallow = allow all
      current.rules.push({ allow: key === 'allow', path: value });
      return;
    }
    if (key === 'crawl-delay' && current) {
      const n = Number(value);
      if (!Number.isNaN(n)) current.crawlDelay = n; else errors.push({ line: i + 1, text: raw, message: 'Crawl-delay is not a number' });
    }
  });
  return { groups, sitemaps, errors, lineCount: lines.length };
}

function patternToRegex(path: string) {
  const anchored = path.endsWith('$');
  const body = (anchored ? path.slice(0, -1) : path).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Find the group that applies to a user-agent token (most specific match, else "*"). */
export function groupFor(robots: ParsedRobots, token: string): { group: RobotsGroup | null; matchedAgent: string | null } {
  const t = token.toLowerCase();
  let best: { group: RobotsGroup; agent: string } | null = null;
  for (const g of robots.groups) {
    for (const a of g.agents) {
      if (a !== '*' && (t === a || t.startsWith(a))) {
        if (!best || a.length > best.agent.length) best = { group: g, agent: a };
      }
    }
  }
  if (best) {
    // merge all groups naming the same agent (RFC 9309 §2.2.1)
    const merged: RobotsGroup = { agents: [best.agent], rules: robots.groups.filter((g) => g.agents.includes(best!.agent)).flatMap((g) => g.rules) };
    return { group: merged, matchedAgent: best.agent };
  }
  const stars = robots.groups.filter((g) => g.agents.includes('*'));
  if (stars.length) return { group: { agents: ['*'], rules: stars.flatMap((g) => g.rules) }, matchedAgent: '*' };
  return { group: null, matchedAgent: null };
}

export function isAllowed(robots: ParsedRobots, token: string, path = '/'): { allowed: boolean; matchedAgent: string | null; rule: RobotsRule | null } {
  const { group, matchedAgent } = groupFor(robots, token);
  if (!group) return { allowed: true, matchedAgent: null, rule: null };
  let best: RobotsRule | null = null;
  for (const r of group.rules) {
    if (!r.path) continue;
    if (patternToRegex(r.path).test(path)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow && !best.allow)) best = r;
    }
  }
  return { allowed: best ? best.allow : true, matchedAgent, rule: best };
}

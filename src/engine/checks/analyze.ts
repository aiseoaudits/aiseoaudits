// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
/**
 * AI SEO Audits Technical Readiness analysis.
 * The score is AI SEO Audits' own technical readiness score: how easy it is for search engines and AI assistants
 * to reach, read and understand the site. It is NOT an AI mention rate and does not guarantee rankings.
 */
import { tryFetch, BOT_UA, type SafeResponse } from '../safe-fetch';
import { parsePage, type PageInfo } from './html';
import { parseRobots, isAllowed, type ParsedRobots } from './robots';
import { checkSitemaps, type SitemapReport } from './sitemap';
import { checkLlms, type LlmsValidation } from './llms';
import { AI_BOTS, LIVE_TEST_BOTS } from './bots';

export type Status = 'pass' | 'warn' | 'fail' | 'info';
export type CategoryId = 'access' | 'indexing' | 'content' | 'structured' | 'meta' | 'performance';

export interface Check {
  id: string;
  category: CategoryId;
  label: string;
  status: Status;
  value?: string;
  detail?: string;
  fix?: string;
  weight: number;
}

export const CATEGORIES: { id: CategoryId; label: string; weight: number; description: string }[] = [
  { id: 'access', label: 'AI & Search Crawler Access', weight: 30, description: 'Can search engines and AI crawlers reach your pages?' },
  { id: 'indexing', label: 'Discoverability', weight: 18, description: 'Sitemaps, canonical URLs and indexing directives.' },
  { id: 'content', label: 'Content Structure', weight: 25, description: 'Is your content easy for AI systems to extract and quote?' },
  { id: 'structured', label: 'Structured Data', weight: 12, description: 'Schema.org markup that describes entities on your site.' },
  { id: 'meta', label: 'Meta & Previews', weight: 9, description: 'Titles, descriptions and social previews.' },
  { id: 'performance', label: 'Performance', weight: 6, description: 'Fast, lightweight responses that crawlers can fetch.' },
];

export interface BotAccess { token: string; company: string; label: string; purpose: string; allowed: boolean; matchedAgent: string | null; rule: string | null }
export interface LiveAccess { token: string; status: number | null; blocked: boolean; error?: string }

export interface SiteAnalysis {
  version: 2;
  domain: string;
  requestedUrl: string;
  finalUrl: string | null;
  checkedAt: string;
  ok: boolean;
  error?: string;
  score: number;
  grade: string;
  categories: { id: CategoryId; label: string; score: number }[];
  checks: Check[];
  http: { status: number | null; timeMs: number | null; https: boolean; redirects: { url: string; status: number }[]; server?: string; xRobotsTag?: string; contentEncoding?: string; htmlBytes: number; blockedUnknownBots?: boolean };
  page: Omit<PageInfo, 'links' | 'textSample'> | null;
  robots: { found: boolean; status: number | null; sitemaps: string[]; errors: ParsedRobots['errors']; groups: number; raw: string };
  botAccess: BotAccess[];
  liveAccess: LiveAccess[];
  sitemap: SitemapReport | null;
  llms: LlmsValidation | null;
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export function gradeFor(score: number) {
  return score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
}

export function computeScore(checks: Check[]) {
  const categories = CATEGORIES.map((c) => {
    const cs = checks.filter((k) => k.category === c.id && k.status !== 'info' && k.weight > 0);
    const total = cs.reduce((a, k) => a + k.weight, 0);
    const got = cs.reduce((a, k) => a + k.weight * (k.status === 'pass' ? 1 : k.status === 'warn' ? 0.5 : 0), 0);
    return { id: c.id, label: c.label, score: total ? Math.round((got / total) * 100) : 100, weight: c.weight };
  });
  const score = Math.round(categories.reduce((a, c) => a + c.score * c.weight, 0) / categories.reduce((a, c) => a + c.weight, 0));
  return { score, categories: categories.map(({ weight, ...c }) => c) };
}

/** Progress stages reported while a scan runs (used by the live progress page). */
export type ScanStage = 'home' | 'robots' | 'bots' | 'sitemap' | 'llms' | 'content' | 'score';
export type ProgressFn = (stage: ScanStage, detail?: string) => void;

export async function analyzeSite(domain: string, startUrl?: string, opts: { liveTests?: boolean; onProgress?: ProgressFn } = {}): Promise<SiteAnalysis> {
  const emit: ProgressFn = (stage, detail) => { try { opts.onProgress?.(stage, detail); } catch { /* listener errors never break a scan */ } };
  const requestedUrl = startUrl || `https://${domain}/`;
  const checkedAt = new Date().toISOString();
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  // 1. Homepage (try https, then http; retry with a browser UA if our bot UA is refused)
  let home = await tryFetch(requestedUrl);
  let httpsFailed = false;
  let blockedUnknownBots = false;
  if (!home.res && home.error && !/resolve|private|Invalid URL|not allowed/i.test(home.error)) {
    // Some servers reset the connection for unknown bots: retry like a browser.
    const retry = await tryFetch(requestedUrl, { userAgent: BROWSER_UA });
    if (retry.res) { home = retry; blockedUnknownBots = true; }
  }
  if (!home.res && requestedUrl.startsWith('https://')) {
    httpsFailed = true;
    const alt = await tryFetch(requestedUrl.replace(/^https:/, 'http:'));
    if (alt.res) home = alt;
  }
  if (home.res && [401, 403, 429, 503].includes(home.res.status)) {
    const retry = await tryFetch(home.res.url, { userAgent: BROWSER_UA });
    if (retry.res && retry.res.ok) { blockedUnknownBots = true; home = retry; }
  }
  const res: SafeResponse | null = home.res;
  if (!res) {
    return emptyResult(domain, requestedUrl, checkedAt, home.error || 'Unreachable');
  }
  const final = new URL(res.url);
  const origin = final.origin;
  const isHtml = /html/i.test(res.headers['content-type'] || 'text/html');
  const page = isHtml && res.body ? parsePage(res.body, res.url) : null;
  emit('home', `HTTP ${res.status}${res.timeMs != null ? ` · ${res.timeMs} ms` : ''}${final.protocol === 'https:' ? ' · HTTPS' : ''}`);

  // 2. robots.txt, sitemap, llms.txt and live bot tests in parallel
  const robotsP = tryFetch(`${origin}/robots.txt`, { accept: 'text/plain,*/*;q=0.5', maxBytes: 500_000 });
  const llmsP = checkLlms(origin);
  const liveP: Promise<LiveAccess[]> = opts.liveTests === false ? Promise.resolve([]) : Promise.all(
    LIVE_TEST_BOTS.filter((t) => t !== 'Googlebot').map(async (token) => {
      const bot = AI_BOTS.find((b) => b.token === token)!;
      const r = await tryFetch(res.url, { userAgent: bot.uaSample, method: 'GET', maxBytes: 200_000, timeoutMs: 8000, maxRedirects: 3 });
      const status = r.res?.status ?? null;
      return { token, status, blocked: status !== null ? [401, 403, 406, 429, 451, 503].includes(status) || (status >= 500) : false, error: r.error || undefined };
    }),
  );
  llmsP.then((l) => emit('llms', l.found ? `Found · ${l.links} links` : 'Not found (optional)'), () => {});
  liveP.then((l) => emit('bots', l.length ? `${l.filter((x) => !x.blocked).length}/${l.length} crawlers got through` : 'Skipped'), () => {});
  const robotsRes = await robotsP;
  const robotsFound = !!robotsRes.res && robotsRes.res.ok && !/<html/i.test(robotsRes.res.body.slice(0, 300));
  const robots = robotsFound ? parseRobots(robotsRes.res!.body) : parseRobots('');
  {
    const blocked = AI_BOTS.filter((b) => !isAllowed(robots, b.token, final.pathname || '/').allowed).length;
    emit('robots', robotsFound ? `Found · ${blocked ? `${blocked} of ${AI_BOTS.length} AI crawlers blocked` : `all ${AI_BOTS.length} AI crawlers allowed`}` : 'No robots.txt');
  }
  const sitemapP = checkSitemaps(origin, domain, robots.sitemaps);
  sitemapP.then((m) => emit('sitemap', m.found ? `${m.totalUrls.toLocaleString('en-US')} URLs` : 'No sitemap found'), () => {});
  const [sitemap, llms, liveAccess] = await Promise.all([sitemapP, llmsP, liveP]);

  // ---------- ACCESS ----------
  const https = final.protocol === 'https:';
  add({ id: 'https', category: 'access', label: 'HTTPS', weight: 3,
    status: https ? 'pass' : 'fail', value: https ? 'Secure' : httpsFailed ? 'HTTPS failed' : 'Not using HTTPS',
    detail: https ? `Served over HTTPS${res.redirects.length ? ` after ${res.redirects.length} redirect(s)` : ''}.` : 'The site does not load over HTTPS.',
    fix: https ? undefined : 'Install a TLS certificate (free via Let’s Encrypt or Cloudflare) and redirect all HTTP traffic to HTTPS.' });
  add({ id: 'status', category: 'access', label: 'Homepage status', weight: 4,
    status: res.ok ? 'pass' : 'fail', value: `HTTP ${res.status}`,
    detail: res.ok ? 'The homepage returns a successful response.' : `The homepage returned HTTP ${res.status}.`,
    fix: res.ok ? undefined : 'Make sure the homepage returns HTTP 200 to crawlers.' });
  if (blockedUnknownBots) add({ id: 'bot-firewall', category: 'access', label: 'Firewall vs. unknown bots', weight: 2, status: 'warn', value: 'Bots challenged',
    detail: 'Your server refused our crawler but allowed a browser. Strict bot protection can also block AI crawlers.',
    fix: 'Review your CDN / WAF bot rules (e.g. Cloudflare "Block AI bots", Bot Fight Mode) and allow verified AI search crawlers.' });

  const robotsStatus = robotsRes.res?.status ?? null;
  add({ id: 'robots', category: 'access', label: 'robots.txt', weight: 2,
    status: robotsFound ? (robots.errors.length ? 'warn' : 'pass') : robotsStatus && robotsStatus >= 500 ? 'fail' : 'warn',
    value: robotsFound ? `Found${robots.errors.length ? ` · ${robots.errors.length} issue(s)` : ''}` : robotsStatus ? `HTTP ${robotsStatus}` : 'Not reachable',
    detail: robotsFound ? `${robots.groups.length} user-agent group(s), ${robots.sitemaps.length} sitemap reference(s).`
      : robotsStatus && robotsStatus >= 500 ? 'A 5xx error on robots.txt makes many crawlers treat the whole site as disallowed.' : 'No robots.txt: all crawlers are allowed by default, but you cannot point them to your sitemap.',
    fix: robotsFound && !robots.errors.length ? undefined : 'Publish a valid /robots.txt that allows AI search crawlers and lists your sitemap.' });

  const botAccess: BotAccess[] = AI_BOTS.map((b) => {
    const r = isAllowed(robots, b.token, final.pathname || '/');
    return { token: b.token, company: b.company, label: b.label, purpose: b.purpose, allowed: r.allowed, matchedAgent: r.matchedAgent, rule: r.rule ? `${r.rule.allow ? 'Allow' : 'Disallow'}: ${r.rule.path}` : null };
  });
  const acc = (t: string) => botAccess.find((b) => b.token === t)!;
  for (const t of ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'PerplexityBot']) {
    const b = acc(t);
    add({ id: `bot-${t.toLowerCase()}`, category: 'access', label: `${t} access`, weight: t === 'OAI-SearchBot' || t === 'PerplexityBot' ? 3 : 2,
      status: b.allowed ? 'pass' : 'fail', value: b.allowed ? 'Allowed' : 'Blocked',
      detail: b.allowed ? `${b.company}'s ${b.label.toLowerCase()} crawler can fetch your homepage.` : `robots.txt blocks ${t} (${b.rule}, group "${b.matchedAgent}"). Your pages cannot appear as sources in ${b.label}.`,
      fix: b.allowed ? undefined : `Add "User-agent: ${t}\\nAllow: /" to robots.txt.` });
  }
  for (const t of ['Googlebot', 'Bingbot']) {
    const b = acc(t);
    add({ id: `bot-${t.toLowerCase()}`, category: 'access', label: `${t} access`, weight: 4,
      status: b.allowed ? 'pass' : 'fail', value: b.allowed ? 'Allowed' : 'Blocked',
      detail: b.allowed ? `${b.label} can crawl your homepage.` : `${t} is blocked (${b.rule}). This removes you from ${b.label}.`,
      fix: b.allowed ? undefined : `Remove the Disallow rule affecting ${t}.` });
  }
  for (const t of ['GPTBot', 'ClaudeBot', 'Google-Extended']) {
    const b = acc(t);
    add({ id: `bot-${t.toLowerCase()}`, category: 'access', label: `${t} access`, weight: b.allowed ? 1 : 0,
      status: b.allowed ? 'pass' : 'info', value: b.allowed ? 'Allowed' : 'Blocked (training opt-out)',
      detail: b.allowed ? `${b.label}: your content may be used for model training.` : `You opted out of ${b.label}. This is a valid business choice and does not block AI search citations by itself.` });
  }
  const liveBlocked = liveAccess.filter((l) => l.blocked);
  if (liveAccess.length) add({ id: 'live-bots', category: 'access', label: 'Live AI crawler test', weight: 3,
    status: liveBlocked.length === 0 ? 'pass' : liveBlocked.length === liveAccess.length ? 'fail' : 'warn',
    value: liveBlocked.length ? `${liveBlocked.length}/${liveAccess.length} refused` : 'All responded',
    detail: liveBlocked.length ? `Requests using ${liveBlocked.map((l) => `${l.token} (HTTP ${l.status})`).join(', ')} user-agents were refused. A CDN or firewall may block AI crawlers even though robots.txt allows them. (Some CDNs only block impersonated bots, so confirm in your CDN logs.)` : 'Requests sent with AI crawler user-agents received normal responses.',
    fix: liveBlocked.length ? 'Check your CDN/WAF settings (Cloudflare: Security → Bots → AI Crawl Control) and allow the AI search crawlers you want.' : undefined });

  const xrt = res.headers['x-robots-tag'] || '';
  const robotsMeta = page?.robotsMeta || '';
  const noindex = /noindex|none/i.test(xrt) || /noindex|none/i.test(robotsMeta);
  add({ id: 'noindex', category: 'access', label: 'Indexing directives', weight: 4,
    status: noindex ? 'fail' : 'pass', value: noindex ? 'noindex' : 'Indexable',
    detail: noindex ? `The homepage has "noindex" (${xrt ? `X-Robots-Tag: ${xrt}` : `meta robots: ${robotsMeta}`}).` : 'No noindex directive in meta robots or X-Robots-Tag.',
    fix: noindex ? 'Remove noindex from the homepage unless you intentionally hide the site.' : undefined });
  if (page) add({ id: 'js-render', category: 'access', label: 'Content without JavaScript', weight: 3,
    status: page.jsHeavy ? 'fail' : 'pass', value: page.jsHeavy ? 'Client-rendered' : 'Server-rendered',
    detail: page.jsHeavy ? 'Most visible content appears only after JavaScript runs. Most AI crawlers do not execute JavaScript and will see an empty page.' : `${page.wordCount} words are present in the raw HTML.`,
    fix: page.jsHeavy ? 'Use server-side rendering or static generation (Next.js SSR/SSG, Astro, Nuxt) so content is in the initial HTML.' : undefined });

  // ---------- INDEXING ----------
  add({ id: 'sitemap', category: 'indexing', label: 'XML sitemap', weight: 4,
    status: sitemap.found ? 'pass' : 'fail', value: sitemap.found ? `${sitemap.totalUrls.toLocaleString('en-US')} URLs` : 'Not found',
    detail: sitemap.found ? `Found ${sitemap.files.filter((f) => f.ok).length} sitemap file(s)${sitemap.discoveredFrom === 'robots' ? ' via robots.txt' : ' at the default location'}.` : 'No valid sitemap at robots.txt references, /sitemap.xml or /sitemap_index.xml.',
    fix: sitemap.found ? undefined : 'Generate an XML sitemap listing your canonical URLs and submit it in Google Search Console and Bing Webmaster Tools.' });
  add({ id: 'sitemap-robots', category: 'indexing', label: 'Sitemap in robots.txt', weight: 2,
    status: robots.sitemaps.length ? 'pass' : 'warn', value: robots.sitemaps.length ? 'Declared' : 'Not declared',
    detail: robots.sitemaps.length ? robots.sitemaps.slice(0, 3).join(', ') : 'robots.txt does not list a Sitemap: line, so crawlers that never visit Search Console cannot find it.',
    fix: robots.sitemaps.length ? undefined : `Add "Sitemap: ${origin}/sitemap.xml" to robots.txt.` });
  if (sitemap.found) {
    const age = sitemap.newestLastmod ? (Date.now() - Date.parse(sitemap.newestLastmod)) / 86400_000 : null;
    add({ id: 'sitemap-fresh', category: 'indexing', label: 'Sitemap freshness', weight: 1,
      status: age === null ? 'warn' : age <= 90 ? 'pass' : 'warn', value: age === null ? 'No lastmod' : `${Math.round(age)} days old`,
      detail: age === null ? 'Sitemap entries have no <lastmod>. Accurate lastmod dates help crawlers find fresh content.' : `Most recent <lastmod>: ${sitemap.newestLastmod!.slice(0, 10)}.`,
      fix: age === null || age > 90 ? 'Include accurate <lastmod> dates that change when content changes.' : undefined });
  }
  if (page) {
    let cStatus: Status = 'pass'; let cValue = 'Valid'; let cDetail = `Canonical: ${page.canonical}`; let cFix: string | undefined;
    if (page.canonicalCount > 1) { cStatus = 'fail'; cValue = `${page.canonicalCount} tags`; cDetail = 'Multiple canonical tags: search engines may ignore all of them.'; cFix = 'Keep exactly one rel="canonical" link.'; }
    else if (!page.canonical) { cStatus = 'warn'; cValue = 'Missing'; cDetail = 'No rel="canonical" link on the homepage.'; cFix = `Add <link rel="canonical" href="${res.url}">.`; }
    else {
      const cu = new URL(page.canonical);
      if (cu.hostname.replace(/^www\./, '') !== final.hostname.replace(/^www\./, '')) { cStatus = 'warn'; cValue = 'Other domain'; cDetail = `Canonical points to another domain: ${page.canonical}`; cFix = 'Point the canonical to this site unless the content is syndicated.'; }
      else if (cu.protocol !== final.protocol) { cStatus = 'warn'; cValue = 'Protocol mismatch'; cDetail = `Canonical uses ${cu.protocol} but the page is served over ${final.protocol}.`; cFix = 'Use the HTTPS URL as canonical.'; }
      else if (cu.pathname.replace(/\/$/, '') !== final.pathname.replace(/\/$/, '')) { cStatus = 'warn'; cValue = 'Different URL'; cDetail = `The homepage canonicalises to ${page.canonical}.`; cFix = 'Check this is intentional; the homepage normally canonicalises to itself.'; }
    }
    add({ id: 'canonical', category: 'indexing', label: 'Canonical URL', weight: 3, status: cStatus, value: cValue, detail: cDetail, fix: cFix });
    add({ id: 'lang', category: 'indexing', label: 'Language declared', weight: 1,
      status: page.lang ? 'pass' : 'warn', value: page.lang || 'Missing',
      detail: page.lang ? `<html lang="${page.lang}">` : 'The <html> element has no lang attribute.', fix: page.lang ? undefined : 'Add <html lang="en"> (or your language).' });
  }

  // ---------- CONTENT ----------
  if (page) {
    const tl = page.title?.length || 0;
    add({ id: 'title', category: 'content', label: 'Title tag', weight: 3,
      status: !tl ? 'fail' : tl < 10 || tl > 65 ? 'warn' : 'pass', value: tl ? `${tl} chars` : 'Missing', detail: page.title || 'No <title> element.',
      fix: !tl ? 'Add a descriptive <title> (30–60 characters) naming what you offer.' : tl > 65 ? 'Shorten the title to about 60 characters.' : tl < 10 ? 'Make the title more descriptive.' : undefined });
    const dl = page.description?.length || 0;
    add({ id: 'description', category: 'content', label: 'Meta description', weight: 2,
      status: !dl ? 'fail' : dl < 50 || dl > 165 ? 'warn' : 'pass', value: dl ? `${dl} chars` : 'Missing', detail: page.description || 'No meta description.',
      fix: !dl ? 'Add a 120–160 character summary of the page; AI assistants often reuse it.' : dl > 165 ? 'Trim to about 155 characters.' : dl < 50 ? 'Expand to a full sentence or two.' : undefined });
    add({ id: 'h1', category: 'content', label: 'H1 heading', weight: 2,
      status: page.h1.length === 1 ? 'pass' : page.h1.length === 0 ? 'fail' : 'warn', value: `${page.h1.length} found`,
      detail: page.h1.length ? page.h1.slice(0, 3).map((h) => `“${h}”`).join(', ') : 'No <h1> heading.',
      fix: page.h1.length === 1 ? undefined : 'Use exactly one H1 that states the main topic of the page.' });
    const h2 = page.headings.filter((h) => h.level === 2).length;
    add({ id: 'headings', category: 'content', label: 'Heading structure', weight: 2,
      status: h2 >= 3 ? 'pass' : h2 >= 1 ? 'warn' : 'fail', value: `${h2} H2 / ${page.headings.filter((h) => h.level === 3).length} H3`,
      detail: 'Clear H2/H3 sections let AI systems extract self-contained answers.', fix: h2 >= 3 ? undefined : 'Break content into descriptive H2 sections.' });
    add({ id: 'words', category: 'content', label: 'Text content', weight: 3,
      status: page.wordCount >= 300 ? 'pass' : page.wordCount >= 100 ? 'warn' : 'fail', value: `${page.wordCount.toLocaleString('en-US')} words`,
      detail: 'Pages with substantive text give AI systems something to quote.', fix: page.wordCount >= 300 ? undefined : 'Add explanatory text: what you do, for whom, how it works, pricing, FAQs.' });
    const qa = page.hasFaq || page.questionHeadings >= 2;
    add({ id: 'qa', category: 'content', label: 'Question-and-answer content', weight: 2,
      status: qa ? 'pass' : 'warn', value: qa ? (page.hasFaq ? 'FAQ found' : `${page.questionHeadings} question headings`) : 'None',
      detail: 'AI assistants answer questions; content phrased as questions with direct answers is easier to cite.', fix: qa ? undefined : 'Add an FAQ section answering the questions your customers ask.' });
    const structure = page.lists + page.tables;
    add({ id: 'lists', category: 'content', label: 'Lists & tables', weight: 1,
      status: structure >= 2 ? 'pass' : 'warn', value: `${page.lists} lists / ${page.tables} tables`,
      detail: 'Lists, steps and comparison tables are frequently extracted into AI answers.', fix: structure >= 2 ? undefined : 'Present features, steps or comparisons as lists or tables.' });
    add({ id: 'eeat', category: 'content', label: 'Author & date signals', weight: 1,
      status: page.hasAuthor && page.hasDate ? 'pass' : 'warn', value: [page.hasAuthor ? 'Author' : null, page.hasDate ? 'Date' : null].filter(Boolean).join(' + ') || 'None',
      detail: 'Visible authorship and publish/update dates help systems judge trust and freshness.', fix: page.hasAuthor && page.hasDate ? undefined : 'Show who wrote content and when it was last updated (also in Article schema).' });
    add({ id: 'trust', category: 'content', label: 'About & contact pages', weight: 1,
      status: page.aboutLink && page.contactLink ? 'pass' : 'warn', value: [page.aboutLink ? 'About' : null, page.contactLink ? 'Contact' : null].filter(Boolean).join(' + ') || 'Not linked',
      detail: 'Linking an About and a Contact page from the homepage helps establish who is behind the site.', fix: page.aboutLink && page.contactLink ? undefined : 'Link About and Contact pages in your navigation or footer.' });
    const altPct = page.images ? page.imagesWithoutAlt / page.images : 0;
    add({ id: 'alt', category: 'content', label: 'Image alt text', weight: 1,
      status: altPct <= 0.1 ? 'pass' : 'warn', value: page.images ? `${page.images - page.imagesWithoutAlt}/${page.images} with alt` : 'No images',
      detail: 'Alt text describes images to crawlers that cannot see them.', fix: altPct <= 0.1 ? undefined : 'Add descriptive alt attributes to meaningful images.' });
  }

  // ---------- STRUCTURED DATA ----------
  if (page) {
    const invalid = page.jsonLd.filter((j) => j.error);
    const types = page.schemaTypes;
    add({ id: 'jsonld', category: 'structured', label: 'Structured data (JSON-LD)', weight: 4,
      status: invalid.length ? 'fail' : page.jsonLd.length ? 'pass' : page.microdataTypes.length ? 'warn' : 'fail',
      value: invalid.length ? `${invalid.length} invalid block(s)` : page.jsonLd.length ? `${page.jsonLd.length} block(s)` : page.microdataTypes.length ? 'Microdata only' : 'None',
      detail: invalid.length ? invalid[0].error : types.length ? `Types: ${types.slice(0, 12).join(', ')}` : 'No schema.org JSON-LD found on the homepage.',
      fix: invalid.length ? 'Fix the JSON syntax in your ld+json script.' : page.jsonLd.length ? undefined : 'Add JSON-LD for Organization and WebSite (see our Schema generator).' });
    const hasOrg = types.some((t) => /Organization|LocalBusiness|Corporation|Person|Store|Restaurant/.test(t));
    add({ id: 'schema-org', category: 'structured', label: 'Organization / entity schema', weight: 3,
      status: hasOrg ? 'pass' : 'warn', value: hasOrg ? 'Present' : 'Missing',
      detail: 'Organization (or LocalBusiness / Person) schema with name, logo and sameAs links helps AI systems identify your brand as an entity.',
      fix: hasOrg ? undefined : 'Add Organization schema with name, url, logo and sameAs (social profiles, Wikipedia, Crunchbase).' });
    const hasWebsite = types.includes('WebSite');
    add({ id: 'schema-website', category: 'structured', label: 'WebSite schema', weight: 1,
      status: hasWebsite ? 'pass' : 'warn', value: hasWebsite ? 'Present' : 'Missing', detail: 'WebSite schema declares your site name to search engines.', fix: hasWebsite ? undefined : 'Add WebSite schema with name and url.' });
    const rich = types.filter((t) => /Article|BlogPosting|Product|FAQPage|HowTo|SoftwareApplication|BreadcrumbList|Service|Review|AggregateRating|Event|Recipe|Course|Offer/.test(t));
    add({ id: 'schema-rich', category: 'structured', label: 'Content schema types', weight: 2,
      status: rich.length ? 'pass' : 'warn', value: rich.length ? rich.slice(0, 4).join(', ') : 'None',
      detail: 'Content-specific types (Product, Article, FAQPage, SoftwareApplication, BreadcrumbList…) describe what each page is about.', fix: rich.length ? undefined : 'Add schema matching your page type.' });
  }

  // ---------- META ----------
  if (page) {
    const ogOk = !!(page.og['og:title'] && page.og['og:description'] && page.og['og:image']);
    add({ id: 'og', category: 'meta', label: 'Open Graph tags', weight: 2,
      status: ogOk ? 'pass' : Object.keys(page.og).length ? 'warn' : 'fail', value: ogOk ? 'Complete' : `${Object.keys(page.og).length} tags`,
      detail: 'og:title, og:description and og:image control how links look when shared, including in chat apps.', fix: ogOk ? undefined : 'Add og:title, og:description, og:image and og:url.' });
    add({ id: 'twitter', category: 'meta', label: 'Twitter / X card', weight: 1,
      status: page.twitter['twitter:card'] ? 'pass' : 'warn', value: page.twitter['twitter:card'] || 'Missing', detail: 'twitter:card enables large link previews on X.', fix: page.twitter['twitter:card'] ? undefined : 'Add <meta name="twitter:card" content="summary_large_image">.' });
    add({ id: 'viewport', category: 'meta', label: 'Mobile viewport', weight: 2,
      status: page.viewport ? 'pass' : 'fail', value: page.viewport ? 'Set' : 'Missing', detail: page.viewport || 'No viewport meta tag; pages will not be mobile-friendly.', fix: page.viewport ? undefined : 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' });
    add({ id: 'favicon', category: 'meta', label: 'Favicon', weight: 1,
      status: page.favicon ? 'pass' : 'warn', value: page.favicon ? 'Found' : 'Missing', detail: 'Favicons appear next to your site in Google results and in AI citations.', fix: page.favicon ? undefined : 'Add <link rel="icon" href="/favicon.ico">.' });
  }
  add({ id: 'llms', category: 'meta', label: 'llms.txt (optional)', weight: llms.found ? 1 : 0,
    status: llms.found ? (llms.issues.some((i) => i.level === 'fail') ? 'warn' : 'pass') : 'info',
    value: llms.found ? `${llms.links} links` : 'Not found',
    detail: llms.found ? `Found at ${llms.url}.` : 'llms.txt is an emerging, optional convention. It is not required by Google AI Overviews or ChatGPT search and does not guarantee citations.',
    fix: llms.found ? undefined : 'Optional: create one with our llms.txt generator.' });

  // ---------- PERFORMANCE ----------
  add({ id: 'ttfb', category: 'performance', label: 'Response time', weight: 3,
    status: res.timeMs <= 1500 ? 'pass' : res.timeMs <= 3500 ? 'warn' : 'fail', value: `${(res.timeMs / 1000).toFixed(2)} s`,
    detail: 'Time to download the homepage HTML from our crawler. Slow responses can cause crawlers to give up.', fix: res.timeMs <= 1500 ? undefined : 'Use a CDN and server-side caching for HTML.' });
  const enc = res.headers['content-encoding'];
  add({ id: 'compression', category: 'performance', label: 'Compression', weight: 1,
    status: enc ? 'pass' : 'warn', value: enc || 'None', detail: 'gzip / brotli compression reduces transfer size.', fix: enc ? undefined : 'Enable gzip or brotli on your server or CDN.' });
  const bytes = Buffer.byteLength(res.body || '');
  add({ id: 'html-size', category: 'performance', label: 'HTML size', weight: 1,
    status: bytes <= 1_000_000 ? 'pass' : 'warn', value: `${Math.round(bytes / 1024)} KB`, detail: 'Very large HTML documents may be truncated by crawlers.', fix: bytes <= 1_000_000 ? undefined : 'Reduce inline scripts/styles and split very long pages.' });
  if (res.redirects.length > 1) add({ id: 'redirects', category: 'performance', label: 'Redirect chain', weight: 1, status: 'warn', value: `${res.redirects.length} hops`, detail: res.redirects.map((r) => `${r.status} ${r.url}`).join(' → '), fix: 'Redirect directly to the final URL in one hop.' });

  emit('content', `${checks.length} checks run`);
  const { score, categories } = computeScore(checks);
  emit('score', `${score}/100 · grade ${gradeFor(score)}`);
  const { links, textSample, ...pageSummary } = page || ({} as PageInfo);
  return {
    version: 2, domain, requestedUrl, finalUrl: res.url, checkedAt, ok: true, score, grade: gradeFor(score), categories, checks,
    http: { status: res.status, timeMs: res.timeMs, https, redirects: res.redirects, server: res.headers['server'], xRobotsTag: xrt || undefined, contentEncoding: enc, htmlBytes: bytes, blockedUnknownBots },
    page: page ? pageSummary as SiteAnalysis['page'] : null,
    robots: { found: robotsFound, status: robotsStatus, sitemaps: robots.sitemaps, errors: robots.errors.slice(0, 50), groups: robots.groups.length, raw: robotsFound ? robotsRes.res!.body.slice(0, 20000) : '' },
    botAccess, liveAccess, sitemap, llms: llms ? { ...llms, content: llms.content.slice(0, 5000) } : null,
  };
}

function emptyResult(domain: string, requestedUrl: string, checkedAt: string, error: string): SiteAnalysis {
  return {
    version: 2, domain, requestedUrl, finalUrl: null, checkedAt, ok: false, error, score: 0, grade: 'F',
    categories: CATEGORIES.map((c) => ({ id: c.id, label: c.label, score: 0 })),
    checks: [{ id: 'reachable', category: 'access', label: 'Website reachable', status: 'fail', value: 'Unreachable', detail: error, fix: 'Check that the domain resolves and the server responds over HTTPS.', weight: 10 }],
    http: { status: null, timeMs: null, https: false, redirects: [], htmlBytes: 0 },
    page: null, robots: { found: false, status: null, sitemaps: [], errors: [], groups: 0, raw: '' }, botAccess: [], liveAccess: [], sitemap: null, llms: null,
  };
}

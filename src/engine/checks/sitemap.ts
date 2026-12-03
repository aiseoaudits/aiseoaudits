// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
import { XMLParser } from 'fast-xml-parser';
import { tryFetch } from '../safe-fetch';

export interface SitemapFile {
  url: string;
  status: number | null;
  ok: boolean;
  type: 'urlset' | 'sitemapindex' | 'invalid' | 'missing';
  urlCount: number;
  children: string[];
  lastmodNewest: string | null;
  lastmodCount: number;
  sampleUrls: string[];
  error?: string;
  contentType?: string;
  gzip?: boolean;
  offDomain: number;
}

export interface SitemapReport {
  discoveredFrom: 'robots' | 'default' | 'none';
  files: SitemapFile[];
  totalUrls: number;
  newestLastmod: string | null;
  found: boolean;
}

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, isArray: (name) => name === 'url' || name === 'sitemap' });

async function fetchSitemap(url: string, domain: string): Promise<SitemapFile> {
  const base: SitemapFile = { url, status: null, ok: false, type: 'missing', urlCount: 0, children: [], lastmodNewest: null, lastmodCount: 0, sampleUrls: [], offDomain: 0 };
  if (/\.gz$/i.test(url)) return { ...base, gzip: true, error: 'Gzipped sitemaps are valid but are not expanded by this checker' };
  const { res, error } = await tryFetch(url, { maxBytes: 8_000_000, timeoutMs: 15000, accept: 'application/xml,text/xml,*/*;q=0.5' });
  if (!res) return { ...base, error: error! };
  base.status = res.status;
  base.contentType = res.headers['content-type'];
  if (!res.ok) return { ...base, error: `HTTP ${res.status}` };
  const body = res.body.trim();
  if (!body.startsWith('<')) {
    // plain-text sitemap: one URL per line
    const lines = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l));
    if (lines.length) return { ...base, ok: true, type: 'urlset', urlCount: lines.length, sampleUrls: lines.slice(0, 10), offDomain: lines.filter((l) => !l.includes(domain)).length };
    return { ...base, type: 'invalid', error: /<html/i.test(body) ? 'Returned an HTML page, not XML' : 'Not a valid XML sitemap' };
  }
  let doc: any;
  try { doc = parser.parse(body); } catch (e: any) { return { ...base, type: 'invalid', error: `XML parse error: ${e.message}` }; }
  const pickLastmod = (items: any[]) => {
    const dates = items.map((i) => i?.lastmod).filter(Boolean).map(String);
    const newest = dates.map((d) => Date.parse(d)).filter((n) => !Number.isNaN(n)).sort((a, b) => b - a)[0];
    return { newest: newest ? new Date(newest).toISOString() : null, count: dates.length };
  };
  if (doc?.urlset) {
    const urls: any[] = doc.urlset.url || [];
    const locs = urls.map((u) => String(u?.loc ?? '').trim()).filter(Boolean);
    const lm = pickLastmod(urls);
    return { ...base, ok: true, type: 'urlset', urlCount: locs.length, sampleUrls: locs.slice(0, 10), lastmodNewest: lm.newest, lastmodCount: lm.count, offDomain: locs.filter((l) => { try { return !new URL(l).hostname.endsWith(domain.replace(/^www\./, '')); } catch { return true; } }).length };
  }
  if (doc?.sitemapindex) {
    const items: any[] = doc.sitemapindex.sitemap || [];
    const lm = pickLastmod(items);
    return { ...base, ok: true, type: 'sitemapindex', children: items.map((s) => String(s?.loc ?? '').trim()).filter(Boolean), lastmodNewest: lm.newest, lastmodCount: lm.count };
  }
  return { ...base, type: 'invalid', error: 'Root element must be <urlset> or <sitemapindex>' };
}

export async function checkSitemaps(origin: string, domain: string, robotsSitemaps: string[], maxChildren = 5): Promise<SitemapReport> {
  let candidates = robotsSitemaps.slice(0, 5);
  let discoveredFrom: SitemapReport['discoveredFrom'] = 'robots';
  if (!candidates.length) { candidates = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]; discoveredFrom = 'default'; }
  const files: SitemapFile[] = [];
  for (const c of candidates) {
    const f = await fetchSitemap(c, domain);
    files.push(f);
    if (discoveredFrom === 'default' && f.ok) break;
  }
  const indexChildren = files.filter((f) => f.type === 'sitemapindex').flatMap((f) => f.children).slice(0, maxChildren);
  const childFiles = await Promise.all(indexChildren.map((c) => fetchSitemap(c, domain)));
  const all = [...files, ...childFiles];
  const totalUrls = all.reduce((a, f) => a + f.urlCount, 0);
  const newest = all.map((f) => f.lastmodNewest).filter(Boolean).sort().reverse()[0] || null;
  const found = all.some((f) => f.ok);
  return { discoveredFrom: found ? discoveredFrom : 'none', files: all, totalUrls, newestLastmod: newest, found };
}

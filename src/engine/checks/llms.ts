// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
/** llms.txt (https://llmstxt.org) validation and generation. */
import * as cheerio from 'cheerio';
import { tryFetch } from '../safe-fetch';
import { parsePage } from './html';
import { checkSitemaps } from './sitemap';
import { parseRobots } from './robots';

export interface LlmsValidation {
  found: boolean;
  url: string;
  status: number | null;
  size: number;
  title: string | null;
  summary: string | null;
  sections: { title: string; links: number }[];
  links: number;
  issues: { level: 'fail' | 'warn' | 'info'; message: string }[];
  fullFound: boolean;
  content: string;
  contentType?: string;
}

export function validateLlms(content: string): Omit<LlmsValidation, 'found' | 'url' | 'status' | 'fullFound'> {
  const issues: LlmsValidation['issues'] = [];
  const lines = content.replace(/^﻿/, '').split(/\r?\n/);
  const firstContent = lines.find((l) => l.trim());
  let title: string | null = null;
  if (firstContent?.startsWith('# ')) title = firstContent.slice(2).trim();
  else issues.push({ level: 'fail', message: 'The file must start with an H1 title ("# Project name").' });
  if (lines.filter((l) => /^# /.test(l)).length > 1) issues.push({ level: 'warn', message: 'Only one H1 heading is expected.' });
  const bq = lines.find((l) => l.startsWith('> '));
  const summary = bq ? bq.slice(2).trim() : null;
  if (!summary) issues.push({ level: 'warn', message: 'Add a one-line summary as a blockquote ("> ...") under the title.' });
  const sections: { title: string; links: number }[] = [];
  let links = 0;
  let cur: { title: string; links: number } | null = null;
  const linkRe = /^\s*[-*]\s*\[([^\]]+)\]\(([^)\s]+)\)(?::\s*(.*))?/;
  for (const l of lines) {
    if (/^## /.test(l)) { cur = { title: l.slice(3).trim(), links: 0 }; sections.push(cur); continue; }
    const m = l.match(linkRe);
    if (m) {
      links++;
      if (cur) cur.links++;
      if (!/^https?:\/\//.test(m[2]) && !m[2].startsWith('/')) issues.push({ level: 'warn', message: `Link "${m[1]}" should be an absolute URL.` });
    }
  }
  if (!sections.length) issues.push({ level: 'warn', message: 'No "## Section" headings with link lists were found.' });
  if (!links) issues.push({ level: 'warn', message: 'No Markdown link lists ("- [Title](url): notes") were found.' });
  if (content.length > 200_000) issues.push({ level: 'warn', message: 'File is very large; keep llms.txt concise and put full text in llms-full.txt.' });
  if (/<html|<body/i.test(content)) issues.push({ level: 'fail', message: 'The file contains HTML. It must be plain Markdown.' });
  return { size: content.length, title, summary, sections, links, issues, content: content.slice(0, 20000) };
}

export async function checkLlms(origin: string): Promise<LlmsValidation> {
  const url = `${origin}/llms.txt`;
  const [{ res }, full] = await Promise.all([
    tryFetch(url, { maxBytes: 1_000_000, accept: 'text/plain,text/markdown,*/*;q=0.5' }),
    tryFetch(`${origin}/llms-full.txt`, { method: 'HEAD', timeoutMs: 6000 }),
  ]);
  const fullFound = !!full.res?.ok;
  if (!res || !res.ok || /<html/i.test(res.body.slice(0, 500))) {
    return { found: false, url, status: res?.status ?? null, size: 0, title: null, summary: null, sections: [], links: 0, issues: [], fullFound, content: '' };
  }
  const v = validateLlms(res.body);
  const ct = res.headers['content-type'] || '';
  if (ct && !/text\/(plain|markdown)/.test(ct)) v.issues.push({ level: 'info', message: `Served as "${ct}"; text/plain or text/markdown is recommended.` });
  return { found: true, url, status: res.status, fullFound, contentType: ct, ...v };
}

/** Build a draft llms.txt from the homepage, its navigation and the sitemap. */
export async function generateLlms(origin: string, domain: string, opts: { name?: string; summary?: string; maxLinks?: number } = {}) {
  const max = opts.maxLinks ?? 40;
  const home = await tryFetch(`${origin}/`);
  if (!home.res || !home.res.ok) throw new Error(`Could not load ${origin}/ (${home.error || `HTTP ${home.res?.status}`})`);
  const page = parsePage(home.res.body, home.res.url);
  const $ = cheerio.load(home.res.body);
  const name = opts.name || page.og['og:site_name'] || page.title?.split(/[|\-–—:]/)[0].trim() || domain;
  const summary = opts.summary || page.description || page.og['og:description'] || '';

  // Prefer navigation / header / footer links, then sitemap URLs.
  const seen = new Set<string>();
  const navLinks: { url: string; title: string }[] = [];
  $('nav a[href], header a[href], footer a[href], main a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    let u: URL; try { u = new URL(href, home.res!.url); } catch { return; }
    if (u.hostname.replace(/^www\./, '') !== domain.replace(/^www\./, '')) return;
    u.hash = ''; u.search = '';
    const key = u.toString().replace(/\/$/, '');
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text || text.length > 60 || seen.has(key) || u.pathname === '/') return;
    if (/login|sign-?in|sign-?up|register|cart|account|wp-admin|\.(png|jpe?g|gif|svg|pdf|zip)$/i.test(u.pathname)) return;
    seen.add(key);
    navLinks.push({ url: u.toString(), title: text });
  });
  const robots = await tryFetch(`${origin}/robots.txt`);
  const sm = await checkSitemaps(origin, domain, robots.res?.ok ? parseRobots(robots.res.body).sitemaps : [], 2);
  const smUrls = sm.files.flatMap((f) => f.sampleUrls).filter((u) => { const k = u.replace(/\/$/, ''); if (seen.has(k)) return false; seen.add(k); return true; });

  const groups: Record<string, { url: string; title: string }[]> = { Docs: [], Product: [], Blog: [], Company: [], Optional: [] };
  const classify = (url: string) => {
    const p = new URL(url).pathname.toLowerCase();
    if (/doc|guide|help|faq|api|learn|tutorial/.test(p)) return 'Docs';
    if (/blog|news|article|post/.test(p)) return 'Blog';
    if (/about|team|contact|careers|press|company/.test(p)) return 'Company';
    if (/privacy|terms|legal|cookie/.test(p)) return 'Optional';
    return 'Product';
  };
  const titleFromUrl = (u: string) => decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || 'Home').replace(/[-_]/g, ' ').replace(/\.\w+$/, '').replace(/\b\w/g, (c) => c.toUpperCase());
  for (const l of navLinks) groups[classify(l.url)].push(l);
  for (const u of smUrls) groups[classify(u)].push({ url: u, title: titleFromUrl(u) });

  let count = 0;
  const out: string[] = [`# ${name}`, ''];
  if (summary) out.push(`> ${summary.replace(/\s+/g, ' ').trim()}`, '');
  out.push(`This file helps AI assistants understand ${name} (${origin}). Generated by AI SEO Audits — review and edit before publishing.`, '');
  for (const [g, items] of Object.entries(groups)) {
    if (!items.length || count >= max) continue;
    out.push(`## ${g}`, '');
    for (const it of items) {
      if (count >= max) break;
      out.push(`- [${it.title}](${it.url})`);
      count++;
    }
    out.push('');
  }
  return { content: out.join('\n').trim() + '\n', name, summary, linkCount: count };
}

// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
import * as cheerio from 'cheerio';

export interface JsonLdItem { types: string[]; raw: any; error?: string }

export interface PageInfo {
  url: string;
  lang: string | null;
  title: string | null;
  description: string | null;
  canonical: string | null;
  canonicalCount: number;
  robotsMeta: string | null;
  viewport: string | null;
  charset: string | null;
  og: Record<string, string>;
  twitter: Record<string, string>;
  h1: string[];
  headings: { level: number; text: string }[];
  wordCount: number;
  paragraphs: number;
  lists: number;
  tables: number;
  images: number;
  imagesWithoutAlt: number;
  internalLinks: number;
  externalLinks: number;
  nofollowLinks: number;
  hreflang: { lang: string; href: string }[];
  favicon: string | null;
  jsonLd: JsonLdItem[];
  schemaTypes: string[];
  microdataTypes: string[];
  hasFaq: boolean;
  hasAuthor: boolean;
  hasDate: boolean;
  questionHeadings: number;
  aboutLink: boolean;
  contactLink: boolean;
  privacyLink: boolean;
  textRatio: number; // visible text / html size
  jsHeavy: boolean; // looks like a client-rendered app shell
  llmsLink: boolean;
  textSample: string;
  links: { href: string; text: string; internal: boolean }[];
}

function collectTypes(node: any, out: Set<string>) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => collectTypes(n, out)); return; }
  const t = node['@type'];
  if (typeof t === 'string') out.add(t);
  else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && out.add(x));
  for (const k of Object.keys(node)) if (k !== '@context') collectTypes(node[k], out);
}

export function parsePage(html: string, pageUrl: string): PageInfo {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);
  const meta = (sel: string) => $(sel).first().attr('content')?.trim() || null;

  const og: Record<string, string> = {};
  $('meta[property^="og:"]').each((_, el) => { const p = $(el).attr('property')!; const c = $(el).attr('content'); if (c) og[p] = c.trim(); });
  const twitter: Record<string, string> = {};
  $('meta[name^="twitter:"]').each((_, el) => { const p = $(el).attr('name')!; const c = $(el).attr('content'); if (c) twitter[p] = c.trim(); });

  const jsonLd: JsonLdItem[] = [];
  const allTypes = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).contents().text().trim();
    if (!txt) return;
    try {
      const data = JSON.parse(txt);
      const types = new Set<string>();
      collectTypes(data, types);
      types.forEach((t) => allTypes.add(t));
      jsonLd.push({ types: [...types], raw: data });
    } catch (e: any) {
      jsonLd.push({ types: [], raw: txt.slice(0, 500), error: `Invalid JSON: ${e.message}` });
    }
  });
  const microdataTypes = new Set<string>();
  $('[itemtype]').each((_, el) => { const t = $(el).attr('itemtype') || ''; const name = t.split('/').pop(); if (name) microdataTypes.add(name); });

  const headings: { level: number; text: string }[] = [];
  $('h1,h2,h3,h4').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) headings.push({ level: Number(el.tagName.slice(1)), text: text.slice(0, 160) });
  });
  const h1 = headings.filter((h) => h.level === 1).map((h) => h.text);
  const questionHeadings = headings.filter((h) => h.level >= 2 && /\?$|^(how|what|why|when|where|which|who|can|does|is|are|should)\b/i.test(h.text)).length;

  let internalLinks = 0, externalLinks = 0, nofollowLinks = 0;
  const links: PageInfo['links'] = [];
  let aboutLink = false, contactLink = false, privacyLink = false, llmsLink = false;
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) { if (/^mailto:/i.test(href)) contactLink = true; return; }
    let u: URL;
    try { u = new URL(href, base); } catch { return; }
    const internal = u.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, '');
    if (internal) internalLinks++; else externalLinks++;
    if (/nofollow/i.test($(el).attr('rel') || '')) nofollowLinks++;
    const text = $(el).text().replace(/\s+/g, ' ').trim().slice(0, 80);
    const p = u.pathname.toLowerCase();
    if (internal && /about|team|company|who-we-are/.test(p + text.toLowerCase())) aboutLink = true;
    if (internal && /contact|support/.test(p + text.toLowerCase())) contactLink = true;
    if (/privacy/.test(p + text.toLowerCase())) privacyLink = true;
    if (/llms(-full)?\.txt$/.test(p)) llmsLink = true;
    if (links.length < 400) links.push({ href: u.toString(), text, internal });
  });

  const images = $('img');
  let imagesWithoutAlt = 0;
  images.each((_, el) => { if (!($(el).attr('alt') ?? '').trim() && $(el).attr('role') !== 'presentation') imagesWithoutAlt++; });

  const hreflang: PageInfo['hreflang'] = [];
  $('link[rel="alternate"][hreflang]').each((_, el) => { hreflang.push({ lang: $(el).attr('hreflang')!, href: $(el).attr('href') || '' }); });

  const fav = $('link[rel~="icon"]').first().attr('href');
  const canonicals = $('link[rel="canonical"]');
  const canonicalHref = canonicals.first().attr('href');

  const bodyClone = $('body').clone();
  bodyClone.find('script,style,noscript,svg,template,iframe').remove();
  const text = bodyClone.text().replace(/\s+/g, ' ').trim();
  const wordCount = text ? text.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;
  // CJK text has no spaces: approximate words by characters / 2
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) || []).length;
  const words = cjk > wordCount ? Math.round(cjk / 2) + wordCount : wordCount;

  const scripts = $('script[src]').length;
  const rootEmpty = $('#root,#app,#__next,#__nuxt').filter((_, el) => $(el).text().trim().length < 20).length > 0;
  const jsHeavy = (words < 80 && scripts >= 2) || (rootEmpty && words < 150);

  const allText = text.toLowerCase();
  const hasAuthor = !!meta('meta[name="author"]') || $('[rel="author"],[itemprop="author"],.author,.byline').length > 0 || /"author"\s*:/.test(html);
  const hasDate = !!meta('meta[property="article:published_time"]') || !!meta('meta[property="article:modified_time"]') || $('time[datetime]').length > 0 || /"date(Published|Modified)"\s*:/.test(html);

  return {
    url: pageUrl,
    lang: $('html').attr('lang')?.trim() || null,
    title: $('head title').first().text().replace(/\s+/g, ' ').trim() || null,
    description: meta('meta[name="description" i]'),
    canonical: canonicalHref ? new URL(canonicalHref, base).toString() : null,
    canonicalCount: canonicals.length,
    robotsMeta: meta('meta[name="robots" i]'),
    viewport: meta('meta[name="viewport" i]'),
    charset: $('meta[charset]').attr('charset') || null,
    og, twitter, h1, headings, wordCount: words,
    paragraphs: $('p').length, lists: $('ul,ol').length, tables: $('table').length,
    images: images.length, imagesWithoutAlt,
    internalLinks, externalLinks, nofollowLinks, hreflang,
    favicon: fav ? new URL(fav, base).toString() : null,
    jsonLd, schemaTypes: [...allTypes], microdataTypes: [...microdataTypes],
    hasFaq: allTypes.has('FAQPage') || /frequently asked|faq/i.test(headings.map((h) => h.text).join(' ')),
    hasAuthor, hasDate, questionHeadings,
    aboutLink, contactLink: contactLink || /contact us/.test(allText), privacyLink,
    textRatio: html.length ? Math.round((text.length / html.length) * 100) / 100 : 0,
    jsHeavy, llmsLink,
    textSample: text.slice(0, 2000),
    links,
  };
}

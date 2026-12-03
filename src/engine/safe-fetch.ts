// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
/**
 * SSRF-hardened HTTP client used by every crawler / checker.
 *  - only http(s) on ports 80/443
 *  - DNS is resolved by us at connect time and private / reserved addresses are refused
 *    (checked inside the socket lookup, so DNS-rebinding between check and connect is not possible)
 *  - redirects are followed manually (max 5), each hop re-validated
 *  - hard timeout and response size cap
 */
import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as ufetch } from 'undici';

export const BOT_UA = 'Mozilla/5.0 (compatible; AISEOAuditsBot/1.0; +https://aiseoaudits.com/docs/bot)';

/**
 * Process-wide settings. The web server never changes them. The CLI sets allowPrivate when the user
 * audits their own localhost / staging server (--allow-private), which also lifts the 80/443 port rule.
 */
const settings = { allowPrivate: false };
export function configureSafeFetch(opts: { allowPrivate?: boolean }) {
  if (opts.allowPrivate !== undefined) settings.allowPrivate = opts.allowPrivate;
}

export class FetchError extends Error {
  constructor(message: string, public code: string) { super(message); }
}

function ipv4ToInt(ip: string) {
  return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}
const V4_BLOCKS: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (/^::ffff:/.test(v)) return true; // hex-form mapped addresses: refuse
    if (/^f[cd]/.test(v)) return true; // unique local fc00::/7
    if (/^fe[89ab]/.test(v)) return true; // link-local fe80::/10
    if (/^ff/.test(v)) return true; // multicast
    if (/^2001:db8/.test(v)) return true; // documentation
    if (/^64:ff9b:/.test(v)) return true; // NAT64 can reach v4-private
    if (/^2002:/.test(v)) return true; // 6to4
    return false;
  }
  return true;
}

function safeLookup(hostname: string, options: any, callback: any) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = (addresses as dns.LookupAddress[]) || [];
    if (!list.length) return callback(new FetchError(`Could not resolve ${hostname}`, 'DNS'));
    const bad = settings.allowPrivate ? undefined : list.find((a) => isPrivateIp(a.address));
    if (bad) return callback(new FetchError(`Refusing to connect to a private address (${hostname})`, 'PRIVATE_IP'));
    if (options && options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

const g = globalThis as any;
const agent: Agent = g.__aiseoauditsAgent || (g.__aiseoauditsAgent = new Agent({
  connect: { lookup: safeLookup as any, timeout: 8000 },
  headersTimeout: 10000,
  bodyTimeout: 10000,
  connections: 64,
}));

export interface SafeResponse {
  url: string; // final URL
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: string;
  redirects: { url: string; status: number }[];
  timeMs: number;
  truncated: boolean;
}

export interface SafeFetchOptions {
  userAgent?: string;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  method?: 'GET' | 'HEAD';
  accept?: string;
}

function validateUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new FetchError(`Invalid URL: ${raw}`, 'BAD_URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new FetchError('Only http(s) URLs are allowed', 'BAD_URL');
  if (settings.allowPrivate) return u;
  if (u.port && u.port !== '80' && u.port !== '443') throw new FetchError('Only standard ports (80/443) are allowed', 'BAD_URL');
  if (u.username || u.password) throw new FetchError('URLs with credentials are not allowed', 'BAD_URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new FetchError('Private addresses are not allowed', 'PRIVATE_IP'); }
  else if (/(^|\.)(localhost|local|internal)$/i.test(host)) throw new FetchError('Local hostnames are not allowed', 'PRIVATE_IP');
  return u;
}

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeResponse> {
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const maxRedirects = opts.maxRedirects ?? 5;
  const started = Date.now();
  const redirects: { url: string; status: number }[] = [];
  let current = validateUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; ; hop++) {
      let res;
      try {
        res = await ufetch(current.toString(), {
          method: opts.method || 'GET',
          redirect: 'manual',
          dispatcher: agent,
          signal: controller.signal,
          headers: {
            'user-agent': opts.userAgent || BOT_UA,
            accept: opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
            'accept-language': 'en-US,en;q=0.8',
          },
        });
      } catch (e: any) {
        const cause = e?.cause || e;
        if (cause instanceof FetchError) throw cause;
        if (controller.signal.aborted) throw new FetchError(`Timed out after ${timeoutMs / 1000}s`, 'TIMEOUT');
        const code = cause?.code || 'NETWORK';
        const msg = code === 'ENOTFOUND' ? `Domain ${current.hostname} does not resolve (DNS)`
          : code === 'ECONNREFUSED' ? 'Connection refused'
          : code === 'UND_ERR_SOCKET' || code === 'ECONNRESET' ? 'The server closed the connection (it may block automated requests or crawlers)'
          : code === 'CERT_HAS_EXPIRED' ? 'TLS certificate has expired'
          : String(code).includes('CERT') || String(code).includes('TLS') ? `TLS error (${code})`
          : `Network error (${code})`;
        throw new FetchError(msg, code);
      }
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        redirects.push({ url: current.toString(), status: res.status });
        await res.body?.cancel().catch(() => {});
        if (hop >= maxRedirects) throw new FetchError('Too many redirects', 'REDIRECT_LOOP');
        current = validateUrl(new URL(location, current).toString());
        continue;
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });
      let body = '';
      let truncated = false;
      if (opts.method !== 'HEAD' && res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) { truncated = true; await reader.cancel().catch(() => {}); break; }
          chunks.push(value);
        }
        body = new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
      }
      return { url: current.toString(), status: res.status, ok: res.status >= 200 && res.status < 300, headers, body, redirects, timeMs: Date.now() - started, truncated };
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch that never throws: returns null + error message instead. */
export async function tryFetch(url: string, opts: SafeFetchOptions = {}): Promise<{ res: SafeResponse | null; error: string | null }> {
  try { return { res: await safeFetch(url, opts), error: null }; }
  catch (e: any) { return { res: null, error: e?.message || String(e) }; }
}

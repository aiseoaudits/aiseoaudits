// Synced from the AI SEO Audits web app by scripts/sync-engine.mjs. Edit it there, not here.
export interface Bot {
  token: string; // robots.txt user-agent token
  company: string;
  purpose: 'search' | 'training' | 'user' | 'classic';
  label: string;
  uaSample: string; // used for live access tests
  important?: boolean; // shown in summary / weighted in score
}

/**
 * AI crawlers & user agents as documented by each vendor.
 * "search" bots power answers with citations (blocking them hides you from AI search);
 * "training" bots collect model training data (blocking is a business choice);
 * "user" agents fetch a page when a user asks the assistant to.
 */
export const AI_BOTS: Bot[] = [
  { token: 'OAI-SearchBot', company: 'OpenAI', purpose: 'search', label: 'ChatGPT search', important: true, uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot' },
  { token: 'ChatGPT-User', company: 'OpenAI', purpose: 'user', label: 'ChatGPT user browsing', important: true, uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot' },
  { token: 'GPTBot', company: 'OpenAI', purpose: 'training', label: 'OpenAI training', important: true, uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot' },
  { token: 'Claude-SearchBot', company: 'Anthropic', purpose: 'search', label: 'Claude search', important: true, uaSample: 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)' },
  { token: 'Claude-User', company: 'Anthropic', purpose: 'user', label: 'Claude user fetch', uaSample: 'Mozilla/5.0 (compatible; Claude-User/1.0; +https://www.anthropic.com)' },
  { token: 'ClaudeBot', company: 'Anthropic', purpose: 'training', label: 'Anthropic training', important: true, uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +claudebot@anthropic.com' },
  { token: 'PerplexityBot', company: 'Perplexity', purpose: 'search', label: 'Perplexity search', important: true, uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)' },
  { token: 'Perplexity-User', company: 'Perplexity', purpose: 'user', label: 'Perplexity user fetch', uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)' },
  { token: 'Googlebot', company: 'Google', purpose: 'classic', label: 'Google Search & AI Overviews', important: true, uaSample: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
  { token: 'Google-Extended', company: 'Google', purpose: 'training', label: 'Gemini training (control token)', important: true, uaSample: '' },
  { token: 'Bingbot', company: 'Microsoft', purpose: 'classic', label: 'Bing & Copilot', important: true, uaSample: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' },
  { token: 'Applebot', company: 'Apple', purpose: 'classic', label: 'Siri & Spotlight', uaSample: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)' },
  { token: 'Applebot-Extended', company: 'Apple', purpose: 'training', label: 'Apple AI training (control token)', uaSample: '' },
  { token: 'Amazonbot', company: 'Amazon', purpose: 'search', label: 'Alexa / Amazon', uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)' },
  { token: 'DuckAssistBot', company: 'DuckDuckGo', purpose: 'search', label: 'DuckDuckGo AI answers', uaSample: 'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)' },
  { token: 'MistralAI-User', company: 'Mistral', purpose: 'user', label: 'Le Chat user fetch', uaSample: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)' },
  { token: 'meta-externalagent', company: 'Meta', purpose: 'training', label: 'Meta AI training', uaSample: 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)' },
  { token: 'CCBot', company: 'Common Crawl', purpose: 'training', label: 'Common Crawl (used by many LLMs)', uaSample: 'CCBot/2.0 (https://commoncrawl.org/faq/)' },
  { token: 'Bytespider', company: 'ByteDance', purpose: 'training', label: 'ByteDance / Doubao', uaSample: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)' },
  { token: 'cohere-ai', company: 'Cohere', purpose: 'training', label: 'Cohere', uaSample: '' },
];

/** Bots used for live HTTP access tests (WAF / CDN blocks that robots.txt does not show). */
export const LIVE_TEST_BOTS = ['OAI-SearchBot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Googlebot'];

/** Map a raw user-agent string (server logs) to a known bot token. */
export function detectBot(ua: string): Bot | null {
  const s = ua.toLowerCase();
  // check longer tokens first so "Claude-SearchBot" is not reported as "ClaudeBot"
  const sorted = [...AI_BOTS].sort((a, b) => b.token.length - a.token.length);
  return sorted.find((b) => s.includes(b.token.toLowerCase())) || null;
}

/** AI assistants that send referral traffic, matched on referrer host or utm_source. */
export const AI_REFERRERS: { source: string; label: string; hosts: string[] }[] = [
  { source: 'chatgpt', label: 'ChatGPT', hosts: ['chatgpt.com', 'chat.openai.com'] },
  { source: 'perplexity', label: 'Perplexity', hosts: ['perplexity.ai', 'www.perplexity.ai'] },
  { source: 'gemini', label: 'Gemini', hosts: ['gemini.google.com', 'bard.google.com'] },
  { source: 'copilot', label: 'Copilot', hosts: ['copilot.microsoft.com', 'edgeservices.bing.com'] },
  { source: 'claude', label: 'Claude', hosts: ['claude.ai'] },
  { source: 'deepseek', label: 'DeepSeek', hosts: ['chat.deepseek.com'] },
  { source: 'grok', label: 'Grok', hosts: ['grok.com'] },
  { source: 'meta', label: 'Meta AI', hosts: ['meta.ai', 'www.meta.ai'] },
  { source: 'mistral', label: 'Le Chat', hosts: ['chat.mistral.ai'] },
  { source: 'you', label: 'You.com', hosts: ['you.com'] },
];

export function classifyReferrer(referrer: string | null | undefined, utmSource?: string | null) {
  const utm = (utmSource || '').toLowerCase();
  let host = '';
  try { host = referrer ? new URL(referrer).hostname.toLowerCase() : ''; } catch { /* ignore */ }
  for (const r of AI_REFERRERS) {
    if (r.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return r;
    if (utm && r.hosts.some((h) => utm.includes(h.replace(/^www\./, '')))) return r;
  }
  return null;
}

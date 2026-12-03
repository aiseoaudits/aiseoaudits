/**
 * GitHub Action entry point. No dependencies: inputs come from INPUT_* env vars, outputs go to
 * $GITHUB_OUTPUT, the report goes to $GITHUB_STEP_SUMMARY and (optionally) one PR comment that is
 * updated in place on every run.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseTarget, runAudit, toJson } from './audit';
import { markdownReport, terminalReport, COMMENT_MARKER } from './format';

const input = (name: string, fallback = '') => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim() || fallback;
const bool = (name: string, fallback: boolean) => { const v = input(name).toLowerCase(); return v ? v === 'true' : fallback; };
const setOutput = (name: string, value: string | number) => {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}=${String(value).replace(/\r?\n/g, ' ')}\n`);
};
const warn = (msg: string) => console.log(`::warning::${msg}`);
const fail = (msg: string) => { console.log(`::error::${msg}`); process.exitCode = 1; };

async function github(path: string, token: string, init: RequestInit = {}) {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const res = await fetch(`${api}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'aiseoaudits-action' },
  });
  if (!res.ok) throw new Error(`GitHub API ${init.method || 'GET'} ${path}: HTTP ${res.status}`);
  return res.json() as Promise<any>;
}

/** Creates or updates the single audit comment on the pull request. Returns the previous score if there was one. */
async function upsertComment(body: (previous: number | null) => string, token: string) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, 'utf8'));
  const pr = event.pull_request?.number;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!pr || !repo) return;
  const comments: any[] = await github(`/repos/${repo}/issues/${pr}/comments?per_page=100`, token);
  const mine = comments.find((x) => typeof x.body === 'string' && x.body.includes(COMMENT_MARKER));
  const previous = mine ? Number(mine.body.match(/: (\d+)\/100/)?.[1] ?? NaN) : NaN;
  const text = body(Number.isFinite(previous) ? previous : null);
  if (mine) await github(`/repos/${repo}/issues/comments/${mine.id}`, token, { method: 'PATCH', body: JSON.stringify({ body: text }) });
  else await github(`/repos/${repo}/issues/${pr}/comments`, token, { method: 'POST', body: JSON.stringify({ body: text }) });
}

async function main() {
  const url = input('url');
  if (!url) return fail('The "url" input is required, e.g. url: https://example.com');
  let target;
  try { target = parseTarget(url); } catch (e: any) { return fail(e.message); }
  const allowPrivate = bool('allow-private', false);
  if (!target.isPublic && !allowPrivate) return fail(`${target.url} is a local or private address. Set allow-private: true to audit it.`);
  const failUnder = Number(input('fail-under', '0'));
  if (!Number.isFinite(failUnder) || failUnder < 0 || failUnder > 100) return fail('"fail-under" must be a number from 0 to 100');

  const result = await runAudit(target, { live: bool('live-tests', true), allowPrivate, source: 'github-action' });
  const a = result.analysis;
  console.log(terminalReport(result, { all: true }));

  const json = toJson(result);
  const reportPath = join(process.env.RUNNER_TEMP || tmpdir(), 'aiseoaudits-report.json');
  writeFileSync(reportPath, JSON.stringify(json, null, 2));
  setOutput('report-path', reportPath);
  setOutput('ok', String(a.ok));
  if (a.ok) {
    setOutput('score', a.score);
    setOutput('grade', a.grade);
    setOutput('issues-high', result.issues.filter((i) => i.priority === 'high').length);
  }
  if (result.reportUrl) setOutput('report-url', result.reportUrl.replace('utm_source=cli', 'utm_source=github-action'));

  let md = markdownReport(result, { source: 'github-action' });
  if (bool('comment', true) && process.env.GITHUB_EVENT_NAME?.startsWith('pull_request')) {
    const token = input('github-token');
    if (!token) warn('No github-token, so no PR comment was posted.');
    else {
      try {
        await upsertComment((previous) => (md = markdownReport(result, { source: 'github-action', previous })), token);
      } catch (e: any) {
        warn(`Could not post the PR comment (${e.message}). Give the job "permissions: pull-requests: write", or set comment: false.`);
      }
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');

  if (!a.ok) return fail(`Could not reach ${target.url}: ${a.error || 'no response'}`);
  if (failUnder > 0 && a.score < failUnder) return fail(`AI SEO score ${a.score} is below fail-under ${failUnder}`);
  if (bool('fail-on-blocked-crawlers', false)) {
    const blocked = a.liveAccess.filter((l) => l.blocked).map((l) => l.token);
    if (blocked.length) return fail(`AI crawlers blocked by the server: ${blocked.join(', ')}`);
  }
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (e) => { console.log(`::error::${e?.message || e}`); process.exit(1); },
);

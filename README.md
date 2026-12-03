# AI SEO Audits — CLI and GitHub Action

Check whether AI search engines and assistants can reach, read and quote your website — from your terminal or on every pull request.

```bash
npx aiseoaudits example.com
```

```
AI SEO Audit · example.com

  Score  60/100  C

  AI & Search Crawler Access   ████████████████████ 98
  Discoverability              ███████░░░░░░░░░░░░░ 35
  Content Structure            ███████░░░░░░░░░░░░░ 36
  ...

Live AI crawler tests
  ✓ OAI-SearchBot    HTTP 200
  ✓ GPTBot           HTTP 200
  ✓ ClaudeBot        HTTP 200
  ✓ PerplexityBot    HTTP 200

Issues  2 high · 7 medium · 9 low
  HIGH   XML sitemap (Not found)
         Fix: Generate an XML sitemap listing your canonical URLs and submit it ...
```

## What it checks

40+ checks in six categories, the same engine as [aiseoaudits.com](https://aiseoaudits.com/?utm_source=github):

- **AI & search crawler access** — robots.txt rules for 20 AI and search crawlers (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot, PerplexityBot, Google-Extended, Applebot-Extended, CCBot…), plus **live requests** as GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot. robots.txt only shows what you meant to allow; a CDN, firewall or bot-protection rule can still return 403 to AI crawlers. The live test shows what they actually get.
- **Discoverability** — XML sitemaps, canonical URLs, noindex and X-Robots-Tag, llms.txt.
- **Content structure** — headings, text that can be quoted, lists and tables, content that needs JavaScript.
- **Structured data** — JSON-LD, Organization / WebSite / FAQ schema.
- **Meta & previews** — title, description, Open Graph.
- **Performance** — response time, page weight, compression.

Every failed check comes with a concrete fix. The score is a technical readiness score: it measures what you control, not how often AI engines mention you, and no fix guarantees AI citations.

## CLI

```
aiseoaudits <domain or URL> [options]

  --json                 Print the result as JSON
  --markdown             Print the result as Markdown
  --all                  Also list low-priority suggestions
  --fail-under <score>   Exit with code 1 when the score is below <score>
  --allow-private        Allow localhost, private IPs and non-standard ports
  --no-live              Skip the live AI crawler requests
  --write-fixes <dir>    Write a recommended robots.txt and the JSON report to <dir>
```

Audit a local dev server or a staging site behind a VPN:

```bash
npx aiseoaudits http://localhost:4321 --allow-private
```

Exit codes: `0` done, `1` score below `--fail-under`, `2` site unreachable or bad input. Requires Node.js 20 or later.

## GitHub Action

Audit your production site or a preview deployment on every pull request. The report goes to the job summary and to one PR comment that is updated on each push.

```yaml
name: AI SEO audit
on: pull_request

permissions:
  contents: read
  pull-requests: write   # for the PR comment

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: aiseoaudits/aiseoaudits@v1
        with:
          url: https://example.com
          fail-under: 70
```

Audit the site built in the same job:

```yaml
      - run: npm ci && npm run build && (npm run preview -- --port 4321 &) && sleep 5
      - uses: aiseoaudits/aiseoaudits@v1
        with:
          url: http://localhost:4321
          allow-private: true
          live-tests: false   # a local server has no CDN in front of it
```

| Input | Default | |
|---|---|---|
| `url` | — | Domain or URL to audit (required) |
| `fail-under` | `0` | Fail when the score is below this number |
| `fail-on-blocked-crawlers` | `false` | Fail when the server refuses any live AI crawler request |
| `comment` | `true` | Post or update a PR comment |
| `live-tests` | `true` | Request the page as AI crawlers |
| `allow-private` | `false` | Allow localhost, private IPs and non-standard ports |
| `github-token` | `${{ github.token }}` | Token for the PR comment |

Outputs: `ok`, `score`, `grade`, `issues-high`, `report-url`, `report-path` (JSON report).

## Requests it makes

A handful per run: the page, `/robots.txt`, sitemaps, `/llms.txt`, and one request per live-tested AI crawler. It uses the `AISEOAuditsBot` user-agent (see [aiseoaudits.com/docs/bot](https://aiseoaudits.com/docs/bot)) and the real AI crawler user-agents for the live test. It does not crawl your site, submit forms or run JavaScript. Nothing is sent to aiseoaudits.com.

## More

Monitoring, alerts and tracking of whether ChatGPT, Gemini, Perplexity and Google AI Overviews mention your brand are on [aiseoaudits.com](https://aiseoaudits.com/?utm_source=github). Your AI coding assistant can also run audits and apply fixes over [MCP](https://aiseoaudits.com/docs/mcp).

## License

MIT

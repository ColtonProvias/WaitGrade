# Cloudflare Rulesets GitOps Runbook

Declarative edge rules for `waitgrade.org` live in `infra/cloudflare/rulesets.json`
and are synced through `scripts/sync-cloudflare-rules.ts`.

## Managed Phases

- `http_request_dynamic_redirect`: Redirects `www.waitgrade.org` to
  `https://waitgrade.org` with status `301`, preserving URI path and query
  string.
- `http_request_cache_settings`:
  - Caches immutable `/_astro/*` build assets for one year.
  - Caches `/brand/*` and discovery files (`/robots.txt`, `/sitemap.xml`,
    `/changes.xml`) honoring origin headers.
  - Bypasses cache for `/api/v1/health`.
  - Caches eligible `/trip/*`, `/api/v1/*`, `/og/*`, and `/badge/*` responses
    honoring origin `Cache-Control` and `CDN-Cache-Control` headers.
- `http_ratelimit`: Protects dynamic routes (`/trip/*`, `/api/v1/*`, `/og/*`,
  `/badge/*`) while explicitly excluding static assets (`/_astro/*`, `/brand/*`,
  `/data/*`, `/robots.txt`, `/sitemap.xml`, `/changes.xml`, `/favicon*`).
- `http_request_firewall_custom`: Allows verified search and answer bots
  (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`, `Bingbot`)
  and blocks AI training scrapers (`GPTBot`, `CCBot`, `ClaudeBot`,
  `Google-Extended`, `Bytespider`, `Amazonbot`, `Applebot-Extended`,
  `meta-externalagent`, `anthropic-ai`), matching `public/robots.txt`.

## Required API Token Permissions

Scope a zone-level API token to `waitgrade.org` with:

- Zone > Zone > Read (used when resolving `CLOUDFLARE_ZONE_ID` automatically)
- Zone > Dynamic URL Redirects > Edit
- Zone > Cache Rules > Edit
- Zone > Zone WAF > Edit
- Zone > Config Settings > Read (optional for inspecting zone state)

Store the token in GitHub Actions as `CLOUDFLARE_RULES_API_TOKEN` (falling back
to `CLOUDFLARE_API_TOKEN`). Optionally set `CLOUDFLARE_ZONE_ID` as a secret or
repository variable to skip the zone lookup call.

## Usage

Validate offline (and diff against live rules when credentials are present):

```bash
npm run cf:rules:plan
```

Apply all four phase entrypoints to the zone:

```bash
npm run cf:rules:apply
```

Flags supported by `scripts/sync-cloudflare-rules.ts`:

- `--plan`: Validates the JSON file and optionally compares against live rules.
- `--apply`: Upserts each managed phase entrypoint via the Cloudflare API.
- `--config <path>`: Uses an alternate ruleset config file.
- `--strict`: Fails non-zero when credentials or zone permissions are missing.

## CI Workflow

`.github/workflows/cloudflare-rules.yml` runs `npm run cf:rules:plan` on pull
requests touching `infra/cloudflare/**` or `scripts/sync-cloudflare-rules.ts`.
Use `workflow_dispatch` with `apply=true` to push approved changes.

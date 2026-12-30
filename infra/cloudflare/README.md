# Cloudflare Rulesets GitOps Runbook

Declarative edge rules for `waitgrade.org` live in `infra/cloudflare/rulesets.json`
and are synced through `scripts/sync-cloudflare-rules.ts`.

## Managed Phases

- `http_request_dynamic_redirect`: Redirects `www.waitgrade.org` to
  `https://waitgrade.org` with status `301`, preserving URI path and query
  string.
- `http_request_cache_settings`:
  - Caches immutable `/_astro/*` build assets honoring origin headers (1 year
    via `public/_headers`).
  - Caches `/brand/*`, `/data/*`, and discovery files (`/robots.txt`,
    `/sitemap.xml`, `/changes.xml`) honoring origin headers.
  - Caches prerendered editorial and directory HTML pages (`/`, `/about`,
    `/methodology`, `/terms`, `/spec`, `/explore`, `/agencies`, `/design`,
    `/near`, `/near/`) for 24h at the edge while honoring origin browser TTL.
  - Bypasses cache for `/api/v1/health`.
  - Caches SSR entity and trip pages (`/station/*`, `/agency/*`, `/line/*`,
    `/location/*`, `/trip/*`, `/changes`) honoring origin headers.
  - Caches eligible `/api/v1/*` (excluding `/api/v1/health`), `/og/*`, and
    `/badge/*` responses honoring origin `Cache-Control` and
    `CDN-Cache-Control` headers.
- `http_ratelimit`: Protects dynamic routes (`/trip/*`, `/api/v1/*`, `/og/*`,
  `/badge/*`, `/station/*`, `/agency/*`, `/line/*`, `/location/*`, `/changes`)
  at 20 requests per 10 seconds per `(cf.colo.id, ip.src)` while explicitly
  excluding static assets (`/_astro/*`, `/brand/*`, `/data/*`, `/robots.txt`,
  `/sitemap.xml`, `/changes.xml`, `/favicon*`).
- `http_request_firewall_custom`:
  - `block-ai-training-scrapers`: Blocks AI training scrapers (`GPTBot`,
    `CCBot`, `ClaudeBot`, `Google-Extended`, `Bytespider`, `Amazonbot`,
    `Applebot-Extended`, `meta-externalagent`, `anthropic-ai`, `Reflectionbot`,
    `ElevenlabsCrawler`), matching `public/robots.txt`.
  - `block-seo-and-aggressive-crawlers`: Blocks SEO/backlink and aggressive
    third-party crawlers (`Epochal-Search`, `AhrefsBot`, `SemrushBot`,
    `SERankingBacklinksBot`), matching `public/robots.txt`.
  - `protect-og-image-generation`: Blocks automated bots and empty user agents
    on `/og/*` except allowlisted social and messaging link-preview unfurlers.

## Declarative Zone Settings & Bot Management

Optional top-level blocks in `infra/cloudflare/rulesets.json` manage zone-level
settings via the same plan/apply workflow:

- `zone_settings`:
  - `smart_tiered_cache`: `"on"` via
    `cache/tiered_cache_smart_topology_enable`.
  - `ssl`: `"strict"`.
  - `early_hints`: `"on"`.
  - `0rtt`: `"on"`.
  - `email_obfuscation`: `"off"`.
  - `security_header`: Enables HSTS (`max_age: 31536000`,
    `include_subdomains: true`, `preload: false`, `nosniff: true`).
- `bot_management`:
  - `ai_bots_protection`: `"disabled"`, `ai_training`: `"block"`,
    `ai_search`: `"disabled"`, `ai_user`: `"disabled"`, `fight_mode`: `false`,
    `enable_js`: `true`, `is_robots_txt_managed`: `false` (Cloudflare normalizes
    the legacy blanket `ai_bots_protection` flag to `"disabled"` when granular
    preferences block AI training while allowing AI search and assistant bots,
    matching `public/robots.txt`).

## Required API Token Permissions

Scope a zone-level API token to `waitgrade.org` with:

- Zone > Zone > Read (used when resolving `CLOUDFLARE_ZONE_ID` automatically)
- Zone > Dynamic URL Redirects > Edit
- Zone > Cache Rules > Edit
- Zone > Zone WAF > Edit
- Zone > Zone Settings > Edit (optional; required to sync `zone_settings`)
- Zone > Bot Management > Edit (optional; required to sync `bot_management`)

In non-strict mode, `401`/`403` responses on `zone_settings` or
`bot_management` log a warning naming the missing permission and continue
syncing remaining items. Pass `--strict` to fail on missing permissions.

Store the token in GitHub Actions as `CLOUDFLARE_RULES_API_TOKEN` (falling back
to `CLOUDFLARE_API_TOKEN`). Optionally set `CLOUDFLARE_ZONE_ID` as a secret or
repository variable to skip the zone lookup call.

## Usage

Validate offline (and diff against live rules and zone config when credentials
are present):

```bash
npm run cf:rules:plan
```

Apply all four phase entrypoints and any declared zone config blocks:

```bash
npm run cf:rules:apply
```

Flags supported by `scripts/sync-cloudflare-rules.ts`:

- `--plan`: Validates the JSON file and optionally compares against live rules.
- `--apply`: Upserts each managed phase entrypoint and declared zone settings
  via the Cloudflare API.
- `--config <path>`: Uses an alternate ruleset config file.
- `--strict`: Fails non-zero when credentials or zone permissions are missing.

## CI Workflow

`.github/workflows/cloudflare-rules.yml` runs `npm run cf:rules:plan` on pull
requests touching `infra/cloudflare/**`, `scripts/sync-cloudflare-rules.ts`, or
`scripts/lib/cloudflare-zone-sync.ts`. Use `workflow_dispatch` with `apply=true`
to push approved changes.

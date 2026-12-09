# WaitGrade

An honest `A–F` (plus hatched `—` no service) grade for how convenient transit
really is across weekdays, weekends, and all-day schedules.

## Architecture & Low-Cost Hosting

WaitGrade runs on **Cloudflare Workers + Static Assets + R2** with an
asset-first routing budget designed for **\$0/mo at launch**:

- **Static-first pages (`$0` unlimited traffic):** `/`, `/about`, `/spec`,
  `/design`, `/explore`, featured `/data/v1/*.json` snapshots, fonts, and
  compact GTFS schedule shards (`/data/v1/feeds/*.schedule.json`) are served
  directly via Cloudflare Workers Static Assets with zero Worker invocations.
- **Full-network edge-cached SSR & API:** `/station/[stationSlug]`,
  `/location/[locationSlug]`, `/trip/[originSlug]/[destSlug]`, `/badge/*.svg`,
  and `/api/v1/*` resolve precompiled featured hub snapshots or evaluate ANY
  reachable corridor/station across NYC, Chicago, the Bay Area, Amtrak, and
  Japan on demand from 13 compact GTFS schedule shards (`< 15 ms` CPU) stored
  in R2 (`DATA_BUCKET`) and cached aggressively at the edge (`s-maxage=86400`,
  `ETag` `304`), with permanent `301` redirects from legacy station/trip URLs
  to canonical UN/LOCODE-style station codes.
- **Validated CUE configuration (`config/`):** Feeds (`config/feeds/*.cue`),
  regions (`config/regions/*.cue`), and curated hubs (`config/curated/*.cue`)
  are validated with `cue vet` and compile cleanly via
  `npm run compile:shards` (using local schedule shards) or
  `npm run refresh:gtfs` (fetching fresh upstream GTFS `.zip` archives on
  weekly cron and auto-selecting weekday/Saturday/Sunday service dates).

## Routes

- `/` — Tabbed **Trip** (`From → To`) and **Station** search across all
  indexed stations in NYC, Chicago, the Bay Area, US National & Japan, plus the
  horizontal grade strip
- `/explore` — Search-first station directory (top 10 busiest by default) with
  region filters (`NYC`, `Chicago`, `Bay Area`, `US National`, `Japan`)
- `/station/[stationSlug]` — Canonical UN/LOCODE station board (e.g.,
  `/station/ussfo-mlbr`, `/station/usnyc-tsq`, `/station/uschi-cus`,
  `/station/jpkyo-kyo`) with through-line direction spines
- `/location/[locationSlug]` — City station index (e.g.,
  `/location/oakland-ca`, `/location/new-york-ny`) listing all local hubs
- `/trip/[originSlug]/[destSlug]` — Corridor convenience lookup with linked
  stations, `Best route` + per-service trip options, and wait-colored 24h bar
- `/about`, `/spec`, `/design` — Worked 5-step methodology, formal v0.1 spec,
  and live multi-surface SVG badge tester
- `/badge/*.svg` & `/api/v1/*` — Edge-cached vector SVG badges (`WD|WE` /
  `DAILY` / `—`) and CORS-enabled JSON endpoints

## Commands

```bash
npm install                     # Install dependencies
npm run cf-typegen              # Regenerate worker-configuration.d.ts
npm run lint                    # Run ESLint, Stylelint, Markdownlint, Prettier
npm run lint:py                 # Run Ruff lint and format checks on Python
npm run format                  # Format TS/JS/Astro/CSS files with Prettier
npm run config:vet              # Validate CUE config schemas & foreign keys
npm run compile:shards          # Compile config/ + shards -> v1/
npm run compile:gtfs            # Compile local GTFS feeds + config/ -> v1/
npm run refresh:gtfs            # Fetch upstream .zips, compile, verify, R2
npm run publish:r2 -- --dry-run # Generate manifest.json & check R2 payload
npm test                        # Run Vitest unit, shard, and SVG tests
npm run typecheck               # Run astro check && tsc --noEmit
npm run build                   # Build static assets + Worker bundle into dist/
npm run preview                 # Build and preview locally
npm run verify:e2e              # Run Chromium Playwright & Worker E2E suite
npm run deploy                  # Build & deploy to Cloudflare Workers
```

## Deployment (GitHub Actions → Cloudflare Workers)

Pushing to `main` triggers [`.github/workflows/ci.yml`](./.github/workflows/ci.yml),
which runs linting, typechecking, Vitest suites, production build, and
Cloudflare asset/domain guardrails before automatically deploying to
`waitgrade-web`:

- **Custom domains & redirects:** [`wrangler.jsonc`](./wrangler.jsonc) binds
  `waitgrade.org` and `www.waitgrade.org` as Workers Custom Domains, and
  `waitgrade.com` / `www.waitgrade.com` permanently redirect (`301`, preserving
  path and query string) to `https://waitgrade.org`.
- **Snapshot storage (`DATA_BUCKET`):** Precompiled JSON snapshots and GTFS
  schedule shards sync incrementally (`--remote`) via SHA-256 manifest diffing
  to the `waitgrade-snapshots` R2 bucket (`--force` uploads all files).
- **Required GitHub Actions secrets:** `CLOUDFLARE_ACCOUNT_ID` and a scoped
  `CLOUDFLARE_API_TOKEN` (`Workers Scripts:Edit`, `Workers R2 Storage:Edit`,
  `Account Settings:Read`, and `Workers Routes:Edit` + `Zone:Read` on
  `waitgrade.org`).
- **Scheduled refresh:**
  [`.github/workflows/refresh-gtfs.yml`](./.github/workflows/refresh-gtfs.yml)
  refreshes upstream feeds weekly (`cron: 0 9 * * 1`) and re-deploys using the
  shared `waitgrade-production-deploy` concurrency group.

## Documentation & Spec

- [WaitGrade Transit Frequency Spec v0.1](./docs/transit_frequency_spec_v0.1.md)
- [Website Architecture & Design Doc v1](./docs/architecture_design_v1.md)

## License

- Source code (`src/`, `scripts/`, `tests/`): **MIT License**
- Specification, documentation, and visual assets (`docs/`, `public/brand/`):
  **CC BY 4.0**

# WaitGrade

An honest `A–F` (plus hatched `—` no service) grade for how convenient transit
really is across weekdays, weekends, and all-day schedules.

## Architecture & Low-Cost Hosting

WaitGrade runs on **Cloudflare Workers + Static Assets + R2** with an
asset-first routing budget designed for **\$0/mo at launch**:

- **Static-first pages (`$0` unlimited traffic):** `/`, `/about`, `/spec`,
  `/design`, `/explore`, `/studio`, `/calculator`, `/line/*`, featured
  `/data/v1/*.json` snapshots, fonts, and compact GTFS schedule shards
  (`/data/v1/feeds/*.schedule.json`) are served directly via Cloudflare Workers
  Static Assets with zero Worker invocations.
- **Full-network edge-cached SSR & API:** `/station/[stationSlug]`,
  `/trip/[originSlug]/[destSlug]`, `/badge/*.svg`, and `/api/v1/*` resolve
  precompiled featured hub snapshots or evaluate ANY reachable corridor/station
  across NYC, Chicago, the Bay Area, and Amtrak on demand from 13 compact GTFS
  schedule shards (`< 15 ms` CPU) stored in R2 (`DATA_BUCKET`) and cached
  aggressively at the edge (`s-maxage=86400`, `ETag` `304`).
- **Automated periodic schedule refresh (`refresh:gtfs`):** `npm run
  refresh:gtfs` (also scheduled weekly via GitHub Actions) fetches fresh
  upstream NYC (MTA Subway, LIRR, Metro-North, NJ Transit Rail, PATH), Chicago
  (CTA, Metra), Bay Area (BART, Caltrain, VTA Rail, SFMTA Muni Metro, SMART),
  and Amtrak GTFS `.zip` archives, auto-selects current weekday/Saturday/Sunday
  representative dates (`--auto-date`), compiles all indexed stations + 13
  compact schedule shards, and syncs to Cloudflare R2 (`DATA_BUCKET`).
- **100% browser-local heavy compute:** Client-side BYO GTFS `.zip` analysis
  (`fflate` Web Worker) and printable station signage (`CSS @page` PDF + SVG
  export) execute locally in the user's browser.

## Routes

- `/` — Searchable `From → To` combobox across all indexed stations in NYC,
  Chicago, the Bay Area, Amtrak & Shinkansen and horizontal grade strip
- `/explore` — Filterable directory by metro region (`NYC`, `Chicago`,
  `Bay Area`, `National & HSR`) for stations, hubs, and lines
- `/station/[stationSlug]` — Unified station convenience board for any indexed
  hub or stop (e.g., Times Sq–42 St, Grand Central, Chicago Union Station,
  Clark/Lake, Millbrae, Powell Street, Newark)
- `/trip/[originSlug]/[destSlug]` — Corridor convenience lookup for any
  reachable station pair with Combined + per-tier scores (e.g., Times Sq →
  14 St–Union Sq, Clark/Lake → O'Hare, Redwood City → Mountain View, Tokyo →
  Shin-Osaka) and 24h bar
- `/line/[agency]/[lineId]` — Full line strip map (e.g., Caltrain SF ↔ Gilroy)
- `/about`, `/spec`, `/design` — Worked 5-step methodology, formal v0.1 spec,
  and live multi-surface SVG badge tester
- `/studio` — Print Signage Studio (`01A` Per-Service, `01B` Per-Track, `02`
  Station Board, `03` Slim Strip / 6-Up, `04` Dark LED) with `@page` PDF & SVG
  download
- `/calculator` — 100% browser-local Web Worker GTFS `.zip` grader + custom
  timetable What-If simulator
- `/badge/*.svg` & `/api/v1/*` — Edge-cached vector SVG badges (`WD|WE` /
  `DAILY` / `—`) and CORS-enabled JSON endpoints

## Commands

```bash
npm install                     # Install dependencies
npm run cf-typegen              # Regenerate worker-configuration.d.ts from wrangler.jsonc
npm run lint                    # Run ESLint, Stylelint, Markdownlint, and Prettier check
npm run lint:py                 # Run Ruff lint and format checks on Python scripts
npm run format                  # Format TS/JS/Astro/CSS files with Prettier
npm run compile:gtfs            # Compile local GTFS feeds + hubs.config.json -> public/data/v1/
npm run refresh:gtfs            # Fetch upstream GTFS .zips, compile with --auto-date, verify, & stage R2
npm run publish:r2 -- --dry-run # Generate public/data/v1/manifest.json & check R2 payload (--local / --remote to upload)
npm test                        # Run Vitest unit + golden GTFS + shard evaluation + SVG tests
npm run typecheck               # Run astro check && tsc --noEmit
npm run build                   # Build static assets + Worker bundle into dist/
npm run preview                 # Build and preview locally
npm run verify:e2e              # Run headless Chromium Playwright & live Wrangler Workers E2E suite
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

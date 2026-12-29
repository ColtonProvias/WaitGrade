# WaitGrade — Architecture & Guardrails (Design Doc)

## TL;DR

- Astro + Preact on Cloudflare Workers, zero-KV R2 snapshots, Rust/WASM grading
  core; P0 paths stay `0 ms` WASM.An offline GTFS compiler emits a full server
  index and a small browser index, plus coarse regional geo bundles.Guardrails
  cover R2 pruning, the `v2` shard schema, the WASM memory budget, CSS/print
  order, and lint/E2E gates.

- **Scope:** design only; problem, goals, and user flows live in the PRD.
- **Locked decisions:** [ADR 0001](../adr/0001-advocacy-links.md)–0012 in
  `docs/adr/`, cited by number.
- **Memory:** `repository docs`, `repository docs`, `repository docs`.
- **Code-adjacent references:** `docs/transit_frequency_spec_v0.1.md`,
  `docs/architecture_design_v1.md`.
- **Line refs:** checked against repo HEAD `3f1b827`; *(new)* = file does not
  exist yet.

## Architecture

### Frontend & Edge

- Astro + Preact islands on Cloudflare Workers.
- Zero-KV, asset-first R2 snapshots under `r2://waitgrade-snapshots/v1/`.
- Live at waitgrade.org; `refresh-gtfs.yml` runs the daily unified release
  (`0 9 * * *`) with selective edge cache purge on code changes only, and
  `ci.yml` supports manual `workflow_dispatch` hotfix deploys.
- Static assets are served first; `ci.yml:157` forbids `run_worker_first ===
  true`.
- Headers:
  - Static `.cloudflare/output/v1/workers/default/assets/*` gets
    `X-Frame-Options: DENY` from `public/_headers:4`.
  - SSR routes (`prerender = false`) get `X-Frame-Options: DENY` +
    `Referrer-Policy` from `src/middleware.ts`.
  - P1-3 `/embed/*` is `prerender = false` (bypasses `_headers`); middleware
    sets `Content-Security-Policy: frame-ancestors *`.
  - `/location/*` stays `prerender = true` (`ci.yml:182`).
- `/design` hosts only the interactive Badge Generator.
- Design archive: `docs/concepts/` (exploratory signage, print, station-hub
  mockups, `waitgrade_studio.html`) and `docs/plates/`.

### Core & Data Pipeline

- Rust core in `crates/waitgrade-core` (pure Rust, no WASM/network assumptions,
  reusable by P2 CLI and RT audits).
- WASM evaluator in `crates/waitgrade-wasm`; offline GTFS compiler in
  `tools/gtfs-compiler`.
- CUE config in `config/`: schema in `config/schema/`, human-authored metro and
  agency identities in pure CUE under `config/registry/`, and cross-checks in
  `config/validate.cue` ([ADR
  0012](../adr/0012-split-cue-and-r2-capnp-entity-registry.md)).
- Cap'n Proto schedule shards (`schemas/schedule_shard.capnp`) and compiler-owned
  line/station entity registry (`schemas/registry.capnp` ->
  `v1/registry.capnp.bin`).
- Incremental SHA-256 R2 sync (`scripts/publish-r2.ts` + `scripts/r2-diff.ts`).
- TS parity copies: `src/core/headway.ts` (`computeHEff`) and
  `src/core/tiers.ts`, verified bit-for-bit by `tests/core.parity.test.ts`.

### Grading Methodology Invariants

- Urban thresholds are `4 / 7 / 10 / 15 min` for every mode ([ADR
  0003](../adr/0003-urban-c-cutoff-10-min.md); `repository docs`).
- The headline WaitGrade covers the whole day: an 18h active window with
  quiet-time excision.
- Weekday diagnostic cards:
  - Two 2h peaks: `07:00–09:00` and `16:30–18:30`.
  - Midday: `10:00–15:00`.
- Transfer modeling:
  - Hub-size station transfer penalties (4–9m) and walkable-transfer discomfort
    penalties (`config/transfers/transfers.cue`).
  - UTC-normalized multi-agency Range-RAPTOR
    (`crates/waitgrade-core/src/raptor.rs`).
  - Spec `v0.4` routing/scoring updates (`edge.ts:508`, `transfer_type = 1`,
    `10m` Urban slack, `spec.astro` sync): [ADR
    0008](../adr/0008-spec-v0-4-multi-hop-routing-and-transfers.md).
- Access walks are added only once verified offline OSM walk-sheds ship in P1-3
  ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md)).
- Station pages group destinations by service line, drawn as continuous
  through-line spines.
- On `/line/*`, Spec §7.1 skip-stop spines use dashed `4.5,4.5`; part-week stops
  use dashed `#475569` hollow rings.

### Grade Framing ([ADR 0006](../adr/0006-anti-weaponization-constructive-framing.md)\)

- `GRADE_META` in `src/design-system/tokens.ts`: `Great / Good / Solid / Limited
  / Infrequent / No service`.
- `—` (`No service`) sorts strictly below `F` in every sort, rollup, and floor
  calculation.
- `D`/`F` trips show `.trip-improvement-cue`, pointing to the What-If levers.
- An interpretation-boundary sentence appears on:
  - `/about`, `/spec`, Testimony quotes, Print Brief footers, and `/agency/*`
    footnotes.
  - It says WaitGrade measures scheduled frequency convenience, not ridership
    demand or route viability.
- Advocacy links appear only in the "Use This Evidence" drawer and on
  `/agency/*` ([ADR 0001](../adr/0001-advocacy-links.md)).
  - Grade cards, badges, the simulator, and `/embed/*` stay neutral.

## Data Flow

### GTFS Compile → R2

- A daily refresh runs from `.github/workflows/refresh-gtfs.yml:5`
  (`cron: '0 9 * * *'`).
- `scripts/refresh-feeds.ts` checks `ETag`, `Last-Modified`, and SHA-256, and
  skips repacks that change nothing.
- The compiler (`tools/gtfs-compiler/src/assemble.rs`) emits:
  - `v1/index.json` with full `feedStops`, for Worker SSR/SSG, diffs, and
    parity.
  - `client-index.json` + `regions/<region>.search.json` for browser search.
  - `geo/index.json` + `geo/<region>.{stops,places}.json` for `/near`.
  - `agencies/<feedId>.json` + `lines/<feedId>/<lineSlug>.json` for Spec §2
    Level 3.
  - `*.schedule.capnp.bin` shards + `transfers.capnp.bin` +
    `registry.capnp.bin` (monotonic Cap'n Proto line/station entity registry).
- `scripts/changelog-diff.ts` writes `changelog.json`;
  `scripts/changelog-rss.ts` writes `/changes.xml`.

### R2 Sync & Pruning

- The sync deletes every non-protected remote `v1/` object that has no local
  copy.
  - Code: `scripts/publish-r2.ts` and `scripts/r2-diff.ts`.
  - It aborts if more than 30% would be deleted (`MAX_SAFE_DELETE_RATIO`,
    `r2-diff.ts:44`).
  - It spawns one `npx wrangler r2 object put` per file.
  - Phase 3 pruning never deletes keys under `v1/registry-history/`.
- Consequences:
  - Immutable monthly/pick drift archives live outside `v1/`, at
    `archive/YYYY-MM/summary.json`.
  - The same goes for `archive/index.json` and
    `archive/YYYY-MM/agencies/<feedId>.json`.
  - Immutable registry backups are written to
    `v1/registry-history/<YYYY-MM-DD>-<sha12>.capnp.bin` before Phase 2 updates
    `v1/registry.capnp.bin` on remote publishes.
  - `/near` uses coarse regional spatial JSON bundles.
  - `v1/geo/index.json` (`<= 50 KB`) + `<region>.{stops,places}.json`.
  - `client-index.json`, `entity-index.json`, `geo/index.json`, and
    `registry.capnp.bin` live in `POINTER_FILE_PATHS` (`scripts/publish-r2.ts`).
- P1-2 `changelog-diff.ts` emits **Service Loss / Downgrade** events for removed
  routes/stops and `F → —` drops.
  - These events never improve agency medians.

### Dual Index Split (Server vs Browser)

- The server keeps full `feedStops` in `v1/index.json` for Worker SSR/SSG and
  parity (`edge.ts`, `edge-storage.ts:187`, `local.ts:41`).
- The browser loads `v1/client-index.json` (`< 500 KB`) and lazy-loads
  `v1/regions/<region>.search.json` (query >= 2 chars or region change).
- Shared type: `ClientSiteStation = Omit<SiteIndex['stations'][number],
  'feedStops'>`.
- Loaders in `src/islands/client-index.ts`: `loadClientSiteIndex`,
  `loadRegionSearchStations`, `loadGeoIndex`, `loadGeoPlaces`.
- Pre-P1 migrates server slug lookup to `v1/meta.json` + 64-bucket
  `v1/slugs/<00..3f>.json` + batch S3 R2 sync over D1 ([ADR
  0009](../adr/0009-station-index-partitioned-r2-json.md)).

### Lean R2 Emission (eng-verifier cuts)

- `/location/*` City Scorecards are computed statically in pure TS
  (`src/core/scorecard.ts` *(new)*).
  - No `v1/locations.json` is emitted.
- One `v1/geo/index.json` replaces `regions-bbox.json` + `places-meta.json`.
- `v1/agencies/<feedId>.json` is emitted only for the 47 GTFS feeds; there is no
  synthetic `tokaido-shinkansen.json`.
- Civic URLs are stored once in `feedMeta`, not copied into the ~220
  `lines/*/*.json` files.

### Request-Time Paths

- `/api/v1/near` (`src/pages/api/v1/near.ts` *(new)*):
  - Matches the request to a region bbox.
  - Loads one `geo/<region>.stops.json`, cached in the isolate for 5m.
  - Sorts by straight-line `distanceM`.
- `/agency/*` and `/line/*` read precompiled R2 JSON through `edge-storage.ts`:
  `0 ms` WASM, `< 5 ms` CPU.
- The `?sim=` simulator runs only in browser TS (`src/core/what-if.ts` *(new)*).
- The Watchlist is `localStorage` + `fetch('/api/v1/changes')`.
- Only unfeatured multi-hop `/trip/*` runs WASM Range-RAPTOR.

## File/Interface Contracts

### CUE Config

- `#FeedConfig` (`config/schema/schema.cue:83`) gains four optional fields:
  - `publicCommentUrl` and `riderAdvocacyUrl`, both required to be `https://`.
  - `publicCommentLabel` and `riderAdvocacyLabel`.
- `config/validate.cue:38` binds `allFeeds` (not `_feeds`).
  - `_feedCivicChecks` iterates `allFeeds`, like `_stopCityChecks`
    (`validate.cue:238`).
- `computeFeedConfigSha256` (`scripts/refresh-feeds.ts:64–95`) excludes the
  civic URLs.
  - Editing them never invalidates cached shards.
- Rust: `FeedDataConfig` (`tools/gtfs-compiler/src/config.rs`) feeds
  `FeedMetaEntry` and `AgencyDirectoryEntryOut`.

### Schedule Shard Format

- `schemas/schedule_shard.capnp` stays `v2` (`SHARD_SCHEMA_VERSION = 2`,
  `shard_io.rs:15`) through P0 (CI `compile:shards` runs without GTFS zips).
- [ADR 0007](../adr/0007-schedule-shard-schema-v3-uint32.md) bumps `v2` → `v3`
  in Pre-P1 (`routeIdx`, `patternIdx`, `patternStops` widened to `UInt32` plus
  feed telemetry).
- `CompactTrip` (`schedule_shard.capnp:62–68`) has no `direction_id`;
  `line_eval.rs` *(new)* infers `Dir A` and `Dir B` from stop topology.
- The `< 5%` exclusion counts the distinct trips calling at each stop for Major
  Hubs (75th pct) and All-Stops Floor (10th pct).
- `StationSummaryMetrics` exposes `wdHEff`/`weHEff` at zero extra compile cost
  (anchors: `shard_eval.rs:2983`, `assemble.rs:363`).
- P1-1 caps shards `<= 3 MB` (warning at `2.5 MB`) and splits transfers into
  `v1/transfers/<region>.capnp.bin` (`edge.ts:189`).

### R2 JSON Snapshots (Byte Budgets)

- `v1/index.json`: `<= 5 MB` (`assemble.rs:2735`); about 1.5 MB; cached in the
  isolate for 5m.
- `v1/client-index.json`: `<= 500 KB`, about 245 KB (55 KB gzipped); no
  `feedStops`.
- `v1/entity-index.json`: `<= 150 KB`, canonical agency/line UUID & alias lookup
  pointer (Phase 2 R2 rollout).
- `v1/registry.capnp.bin`: append-only Cap'n Proto line/station entity registry
  pointer (Phase 2 R2 rollout; immutable backups under `v1/registry-history/`).
- `v1/regions/<region>.search.json`: 12 files, `<= 400 KB` each.
- `v1/geo/index.json`: `<= 50 KB`.
  - Fields: `regions{bbox, stopCount, stopsFile, placesFile}`, `zip3ToRegion`,
    `fsa1ToRegions`.
- `v1/geo/<region>.stops.json`: 12 files, `<= 350 KB` each.
  - Contents: `GeoStopEntry[]`, including `wdHEff?` and `weHEff?`.
- `v1/geo/<region>.places.json`: 12 files, `<= 150 KB` each.
  - Built from `config/geo/places.tsv` *(new)*.
- `v1/agencies/<feedId>.json`: 47 files, `<= 150 KB` each; type
  `AgencyReportSnapshot`.
- `v1/lines/<feedId>/<lineSlug>.json`: about 220 files, `<= 80 KB` each (120 KB
  for mega lines).
  - Type: `LineReportSnapshot`.
- Shared TS types live in `src/core/types.ts`.

### `/near` API ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md)\)

- `GET /api/v1/near?lat=&lon=&radius_m=`, `prerender = false`.
  - Budget: `< 3 ms` CPU, `0 ms` WASM.
- `lat ∈ [-90, 90]`, `lon ∈ [-180, 180]`, else `400` + `no-store`.
  - Rounded to 3 decimals (about 110m), which becomes the CDN cache key.
- `radius_m` is snapped to `400..3200` in steps of 100; the default is 800.
- Outside covered metros the response is `200 { covered: false }`.
- Results are sorted only by straight-line `distanceM` (no `walkMin`): top 25 +
  `outsideRadiusNearest`.
  - `wdGrade`/`weGrade` are never altered.
- Headers: `CORS`, `X-WaitGrade-Spec`, `ETag`/`304`, `CDN-Cache-Control`.

### Service Loss Changes-Diff Event

- Producer: `scripts/changelog-diff.ts`, extended to `v1/agencies/*.json` in
  P1-2.
- Removed routes/stops and `F → —` drops are typed `Service Loss / Downgrade`.
  - They are never counted as median improvements.
- Spans under 14 days are flagged as Temporary Detour and kept out of downgrade
  alerts.
- Existing route-churn matching is kept: `diffFeedRoutes` on `(shortName,
  mode)`.
- Consumers: `/changes`, `src/pages/changes/[region].xml.ts` *(new)*,
  `src/pages/api/v1/archive/[ym].ts` *(new)*.

### SEO Lockstep ([ADR 0004](../adr/0004-search-indexing-curated-trips.md)\)

- These three changes ship in one PR:
  - Remove `Disallow: /trip/` at `public/robots.txt:5`.
  - Change `[destSlug].astro:120` from `noindex={!trip}` to `noindex={!trip ||
    !isFeaturedTrip}`.
  - Add `src/pages/sitemap.xml.ts` *(new)*, listing only `featuredTrips`.
- `BaseLayout.astro:30` builds the canonical URL from the pathname alone, so
  `?sim=`/`?service=` never reach it.

### UI Tokens, CSS & Lint Contracts

- Tokens and the C-contrast palette are defined in UX spec §1.1, including the C
  chart stroke `#b47800`.
- CSS load order: `islands.css` loads after `global.css`
  (`BaseLayout.astro:4,6`).
  - So consolidated `@media print` overrides go at the bottom of `islands.css`.
- Print rules:
  - `.svg-fluid` gets no `max-height`; use `width: 100%; height: auto`.
  - Add `.has-active-sim .trip-improvement-cue { display: none; }`.
- Scope the `.stamp` guard to `.line-zone-card .stamp, .agency-metric-stack
  .stamp`.
  - The UX spec adds `.agency-mobile-metric-box .stamp`.
  - This leaves `.mode-pill` (`icons.ts:95`) unaffected.
- Stylelint: alphabetical properties, 3-character hex, kebab-case classes,
  `max-width:` media queries.
  - No type-qualified selectors: write `[data-has-pins='1']`, never `html[...]`.
- ESLint: named exports only (`src/worker.ts` is the sole default); JSDoc
  without `{type}` tags.
  - No `any` or non-null `!`; `interface` for objects; TSX `style` sets only
    `--*` properties.
- UX spec §4.1–4.2 (44px targets, `aria-live`, `forced-colors`, degraded-states
  matrix) is binding.
- Visual references: artifact `mockups/*_{desktop,mobile320}.png` +
  `print_testimony_brief_page1.png`.

### Client Contracts

- `?sim=` grammar: `<wd|we>:<even|fill1|eve|match|c10|c15|c20|c30|c60>`;
  anything else fails closed to `null`.
- What-If `even` ("base edge tier Fleet") leaves excised owl trips inside
  `excisedWindow` untouched.
  - So `deltaTrips === 0` always holds.
- Weekend Cliff (`src/core/tiers.ts` + `line_eval.rs`) compares base-letter
  ranks:
  - `wdBase !== '—' && (weBase === '—' || gradeRank(wdBase) - gradeRank(weBase)
    >= 2)`.
  - This skips `B★ → C` and catches `C → D★`.
- Lifestyle Readout (`9–5 Commute`, `Midday & Errands`, `Weekends & Late Night`)
  replaces `TripTierView.tsx:550–645`.
  - The raw windows move under a collapsed `<details
    class="trip-periods-details">`.
- Watchlist: `wg_watchlist_v1`, max 12 items, all in `try/catch`; area pins
  store real `wdGrade`/`weGrade`.
- PNG export: `renderTripOgPng(trip, tier = trip.combined)` in
  `src/design-system/og-png.ts`.
  - Selected by `?service=`; a bogus value returns `404` with `no-store`.

## Trade-offs

### Cost ([ADR 0002](../adr/0002-edge-tier-capacity-guardrails.md)\)

- Static, precompiled, `/near`, and simulator paths stay at `0 ms` WASM, under
  the Free plan's `10 ms` CPU limit.
- higher edge compute tier (base edge tier, `30s` CPU) is triggered when
  uncached multi-hop or bus CPU nears `10 ms`.
  - The signal is `wasm_eval_ms` in `logEdgeEvent`.
- Range-RAPTOR is currently bounded at `< 250 ms`
  (`tests/wasm-evaluator.test.ts:152`).
  - So unfeatured `/trip/*` stays `noindex`.
- The R2 base edge tier is protected by `/near` quantization, a 95%+ CDN hit
  rate, and SHA-256 incremental sync.

### WASM Memory, Feed Cap & Bus Scaling (Wave 9 + Pre-P1/P1-1)

- Both Cloudflare plans enforce a `128 MB` isolate memory cap
  (`MAX_CACHED_SHARDS = 64` at `lib.rs:27` ignores byte weight).
- Wave 9 ships Brief 1C protections when `robots.txt` opens `/trip/`:
  - `48 MB` byte-budgeted LRU (`MAX_CACHED_BYTES`,
    `LoadedShard::estimated_ram_bytes()`), `selectReachableFeeds` (`12 → 4` at
    `edge.ts:221`), and snapshot-hashed `ETag` + `s-maxage` headers
    (`edge-http.ts`).
- Pre-P1 (`build_transfer_graph`) keeps 1–2 km `StreetWalk` only for
  Rail/BRT/Ferry hubs and high-frequency trunks, capping local bus-to-bus walks
  at 400–600 m with `.osm.pbf` extension hooks.
- P1-1 pairs opposite-side bus stops within `<= 75m` in `gtfs.rs` (9 feeds pull
  multimodal zips; NYC needs MTA Bus feeds); bus cutoff loosening stays rejected
  ([ADR 0003](../adr/0003-urban-c-cutoff-10-min.md)).

### Coarse Regional Geo Files vs Map Tiles

- Chosen: about 12 regional `geo/<region>.stops.json` files plus one
  `geo/index.json`.
  - Each lookup reads a single R2 file.
- Rejected: 30k `z14` tile files.
  - One `wrangler` call per file would stall the sync and risk the pruning
    guard.
- Deferred to P1-3: `PMTiles` byte-range maps + offline OSM walk-sheds
  (reverse-Dijkstra over `.osm.pbf`).
- Cost: until then, `/near` shows straight-line distance with a barrier caveat.

### Other Cuts

- Scorecards are computed in TS only, avoiding parallel Rust and TS code;
  `renderTripOgPng` is extended, not duplicated.

## Verification

### Lint & Test Commands

- Strict linters:
  - ESLint: JSDoc on exported TS symbols; `const` and a non-empty `catch` in
    `index.astro`.
  - Stylelint: alphabetical CSS properties and no type-qualified selectors in
    `src/styles/**/*.css`.
  - markdownlint-cli2 (80-character lines) and Prettier.
  - Ruff on `tests/e2e/verify_site.py` (80-character lines).
- Full gate:
  - `npm run config:vet`, `npm run schema:check`, `npm run fixture:check`,
    `cargo test --workspace`.
  - `npm run lint`, `npm run lint:py`, `npm run typecheck`, `npm test`, `npm run
    build`.
  - `npm run verify:e2e`, `npm run test:visual`; also `npm run cf-typegen` when
    bindings change.

### Contract Tests

- `tests/config.cue.test.ts`: civic URLs.
- `tests/incremental-sync.test.ts`: the config SHA is stable, and pointer files
  are placed correctly.
- `crates/waitgrade-core/tests/parity.rs` and `tests/core.parity.test.ts`:
  `line_eval` and Weekend Cliff.
- `tools/gtfs-compiler/tests/compiler_parity.rs` + `ci.yml`: every byte budget
  above; no `feedStops` in client files.
- `tests/edge-routes.test.ts` + `tests/edge-security.test.ts`: the `/near`
  contract and frame headers.

### Print & DOM-Layout Gates

- `npm run verify:e2e`: 0 `axe-core` violations, `scrollWidth <= 320`, no new
  targets under 44px.
  - `page.pdf({format: 'Letter'})` must produce exactly 1 page.
- Print SVG axis alignment is guarded by the `.svg-fluid` print rule above.
- Remove `/line/caltrain/mainline` from `verify_site.py:393` in Wave 8.
- Migrate all 6 `'Share, Cite & Embed Badge'` hits:
  - `verify_site.py:877,885,1380,1694–1702,2277,2382`.
  - `components.visual.spec.ts:68`.
- Visual/DOM sign-off lessons are in `repository docs`.

### README Deploy Note

- `.github/workflows/refresh-gtfs.yml:5` runs daily (`0 9 * * *`) as the
  unified release with selective edge cache purge on code changes only;
  `ci.yml` deploys on demand via `workflow_dispatch`.
- `README.md` reflects this workflow split; keep lines to 80 characters or
  fewer.

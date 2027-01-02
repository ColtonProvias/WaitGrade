# WaitGrade — Architecture & Guardrails (Design Doc)

## TL;DR

- Astro + Preact on Cloudflare Workers with zero-KV R2 snapshots and a Rust/WASM
  grading core using Cap'n Proto `v3` shards and lazy WASM + CDN caching.
- An offline GTFS compiler emits private R2 shards/registry plus bounded public
  JSON indexes, regional search/geo bundles, and agency/location reports.
- Guardrails enforce the `src/` layer DAG, SI-safe units, byte budgets, WASM
  memory caps, CSS/print order, drift checks, and `npm run verify` stages.

- **Scope:** design only; problem, goals, and user flows live in the PRD.
- **Locked decisions:** [ADR 0001](../adr/0001-advocacy-links.md)–0017 and
  [ADR 0020](../adr/0020-unified-frequency-metric-and-si-units.md) in
  `docs/adr/` (0018–0019 Proposed), cited by number.
- **Code-adjacent references:** `docs/transit_frequency_spec_v0.1.md`,
  `docs/architecture_design_v1.md`.

## Architecture

### Frontend & Edge

- Astro + Preact islands on Cloudflare Workers.
- Zero-KV, asset-first R2 snapshots under `r2://waitgrade-snapshots/v1/`.
- Live at waitgrade.org; `refresh-gtfs.yml` runs the daily unified release
  (`0 9 * * *`) with selective edge cache purge on code changes only, and
  `ci.yml` supports manual `workflow_dispatch` hotfix deploys.
- Static assets are served first; CI forbids `run_worker_first === true`.
- Headers:
  - Static `.cloudflare/output/v1/workers/default/assets/*` gets
    `X-Frame-Options: DENY` from `public/_headers`.
  - SSR routes (`prerender = false`) get `X-Frame-Options: DENY` +
    `Referrer-Policy` from `src/middleware.ts`.
  - `/location/[locationSlug]` is SSR (`prerender = false`,
    `src/pages/location/[locationSlug].astro:16`).
  - Planned: `/embed/*` will use `prerender = false` (bypassing `_headers`) so
    middleware can set `Content-Security-Policy: frame-ancestors *`.
- `/design` hosts only the interactive Badge Generator.
- Design archive: `docs/concepts/` (exploratory signage, print, station-hub
  mockups, `waitgrade_studio.html`) and `docs/plates/`.

### Core & Data Pipeline

- Rust core in `crates/waitgrade-core` (pure Rust, no WASM/network assumptions,
  reusable by CLI and RT audits).
- WASM evaluator in `crates/waitgrade-wasm`; compiled on demand to untracked
  `src/core/wasm/waitgrade_wasm.wasm` by `scripts/ensure-wasm.ts`
  ([ADR 0017](../adr/0017-build-time-wasm-binary-and-source-only-git.md)).
- Offline GTFS compiler in `tools/gtfs-compiler`; synthetic PR fixtures built by
  `scripts/build-synthetic-fixtures.ts`
  ([ADR 0016](../adr/0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)).
- CUE config in `config/`: schema in `config/schema/schema.cue` (fail-closed
  `redistributionPolicy` defaulting to `"derived_only"` at `:108`), 53 global
  feeds in `config/feeds/`, 15 regions in `config/regions/` (incl. FR/DE/JP/CH),
  human-authored metro and agency identities in
  `config/agencies/*.cue` (ADR 0021), and cross-checks in
  `config/validate.cue`
  ([ADR 0012](../adr/0012-split-cue-and-r2-capnp-entity-registry.md)).
- Cap'n Proto `v3` schedule shards (`schemas/schedule_shard.capnp`,
  [ADR 0007](../adr/0007-schedule-shard-schema-v3-uint32.md)) and compiler-owned
  line/station entity registry (`schemas/registry.capnp` ->
  `v1/registry.capnp.bin`).
- Generated `ts-rs` DTO bindings live under
  `src/core/generated/{core-types,wasm-requests,snapshot-types}.ts`
  ([ADR 0015](../adr/0015-anti-nih-and-drift-guardrails.md)).
- TS parity copies: `src/core/headway.ts` (`computeHEff`) and
  `src/core/tiers.ts`, verified bit-for-bit by `src/core/headway.test.ts`.
- Enforced `src/` layer DAG (`eslint.config.mjs`):
  - `src/core/` — Pure domain logic; no DOM globals, `node:*`,
    `cloudflare:workers`, `design-system`, `data`, `http`, `pages`, `islands`,
    `components`, or `layouts`.
  - `src/design-system/` — Tokens and SVG/PNG renderers (`node:zlib` allowed for
    `og-canvas.ts`); no `cloudflare:workers`, `data`, `http`, or UI layers.
  - `src/data/` — R2/WASM storage, loaders, and `edge-logging.ts`; no `http`,
    `design-system`, or UI layers.
  - `src/http/` — Responders, ETag/cache headers, and badge error SVGs
    (`edge-http.ts`); no `cloudflare:workers` or UI layers.
  - `src/pages/` & `src/islands/` — Route handlers and browser islands
    (`watchlist-storage.ts`, `file-download.ts`); islands cannot import `data/`,
    `http/`, `pages/`, `node:*`, or `cloudflare:workers`.

### Grading Methodology Invariants

- Urban thresholds are `4 / 7 / 10 / 15 min` for every mode
  ([ADR 0003](../adr/0003-urban-c-cutoff-10-min.md)).
- The headline WaitGrade covers the whole day: an 18h active window with
  quiet-time excision.
- Weekday diagnostic cards:
  - Two 2h peaks: `07:00–09:00` and `16:30–18:30`.
  - Midday: `10:00–15:00`.
- Transfer modeling:
  - Hub-size station transfer penalties (4–9 min) and walkable-transfer
    discomfort penalties (`config/transfers/transfers.cue`).
  - UTC-normalized multi-agency Range-RAPTOR
    (`crates/waitgrade-core/src/raptor.rs`).
  - Spec `v0.4` (`SPEC_VERSION = '0.4'`) routing/scoring updates:
    [ADR 0008](../adr/0008-spec-v0-4-multi-hop-routing-and-transfers.md),
    [ADR 0013](../adr/0013-transfer-realism-direct-dominance-and-reserved-rail.md),
    and [ADR 0020](../adr/0020-unified-frequency-metric-and-si-units.md).
- Access walks are added only once verified offline OSM walk-sheds ship
  ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md)).
- Station pages group destinations by service line, drawn as continuous
  through-line spines.
- On `/line/*`, Spec §7.1 skip-stop spines use dashed `4.5,4.5`; part-week stops
  use dashed `#475569` hollow rings.

### Grade Framing & Units

- Framing ([ADR 0006](../adr/0006-anti-weaponization-constructive-framing.md)):
  - `GRADE_META` in `src/design-system/tokens.ts`: `Great / Good / Solid /
    Limited / Infrequent / No service`.
  - `—` (`No service`) sorts strictly below `F` in every sort, rollup, and floor
    calculation.
  - `D`/`F` trips show `.trip-improvement-cue`, pointing to the What-If levers.
  - An interpretation-boundary sentence appears on `/about`, `/spec`, Testimony
    quotes, Print Brief footers, and `/agency/*` footnotes.
  - Advocacy links appear only in the "Use This Evidence" drawer and on
    `/agency/*` ([ADR 0001](../adr/0001-advocacy-links.md)).
- Unified metric, brand notation & SI-safe units
  ([ADR 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md),
  [ADR 0020](../adr/0020-unified-frequency-metric-and-si-units.md)):
  - All frequency labels use `H_eff` and SI-safe units (`min`, `hr`, `m`, `km`),
    enforced by `scripts/check-unit-conventions.ts`.
  - DaisyUI v5 theme architecture
    ([ADR 0011](../adr/0011-daisyui-v5-design-system-and-theme-architecture.md)).

## Data Flow

### GTFS Compile → R2

- A daily refresh runs from `.github/workflows/refresh-gtfs.yml`
  (`cron: '0 9 * * *'`).
- `scripts/refresh-feeds.ts` checks `ETag`, `Last-Modified`, and SHA-256, and
  skips repacks that change nothing.
- The compiler (`tools/gtfs-compiler/src/assemble.rs`) emits:
  - Private R2-only artifacts (pruned from Static Assets by
    `scripts/prune-private-static-assets.ts`): `feeds/*.schedule.capnp.bin`,
    `transfers/<region>.capnp.bin`, `transfers/cross-region.capnp.bin`,
    `registry.capnp.bin`, and `index.json`.
  - Public JSON artifacts: `meta.json`, `ids/<hex>.json` (power-of-two bucket
    count `64..4096`), `client-index.json`, `entity-index.json`,
    `feed-routes.json`, `regions/<region>.search.json`,
    `geo/index.json`, `geo/<region>.{stops,places}.json`,
    `agencies/<uuid>.json`, and `locations/<uuid>.json`.
  - Eager `stations/*.json`, `trips/*.json`, and `lines/*/*.json` are retired.
- `scripts/changelog-diff.ts` writes `changelog.json`;
  `scripts/changelog-rss.ts` writes `/changes.xml`.

### R2 Sync & Pruning

- 3-phase atomic publishing uses the S3-API keep-alive transport with Wrangler
  fallback (`scripts/publish-r2.ts`, `scripts/publish-r2-registry.ts`,
  `scripts/publish-r2-s3.ts`, and `scripts/r2-diff.ts`):
  - Phase 1: upload content and immutable backups under `v1/registry-history/`.
  - Phase 2: swap `POINTER_FILE_PATHS` (`client-index.json`,
    `entity-index.json`, `geo/index.json`, `registry.capnp.bin`, and
    `meta.json` in Phase 2b).
  - Phase 3: prune obsolete non-protected `v1/` keys; aborts if more than 30%
    would be deleted (`MAX_SAFE_DELETE_RATIO` in `r2-diff.ts`).
- Immutable monthly/pick drift archives live outside `v1/` at
  `archive/YYYY-MM/summary.json`, `archive/index.json`, and
  `archive/YYYY-MM/agencies/<feedId>.json`.
- `changelog-diff.ts` emits **Service Loss / Downgrade** events for removed
  routes/stops and `F → —` drops without improving agency medians.

### Dual Index Split (Server vs Browser)

- The server keeps `v1/index.json` privately in R2 for build-time SSG, diffs,
  and legacy fallback while live lookups use `v1/meta.json` + power-of-two
  `v1/ids/<hex>.json` buckets with UUIDv4 primary keys
  ([ADR 0009](../adr/0009-station-index-partitioned-r2-json.md),
  [ADR 0010](../adr/0010-two-layer-transit-id-architecture.md)).
- The browser loads `v1/client-index.json` (`<= 500 KB`) and lazy-loads
  `v1/regions/<region>.search.json` (query >= 2 chars or region change).
- Shared type: `ClientSiteStation = Omit<SiteIndex['stations'][number],
  'feedStops'>`.
- Loaders in `src/islands/client-index.ts`: `loadClientSiteIndex`,
  `loadRegionSearchStations`, `loadGeoIndex`, `loadGeoPlaces`.

### Request-Time Paths

- **Pure JSON SSR / static:** `/agency/[feedId]`, `/location/[locationSlug]`
  (using `v1/locations/<uuid>.json` and `src/core/scorecard.ts`), `/near`, and
  `/api/v1/near` (`src/pages/api/v1/near.ts`, isolate-cached regional geo
  bundle).
- **Lazy WASM + CDN caching:** `/station/[stationSlug]`,
  `/trip/[originSlug]/[destSlug]`, `/line/[lineId]`, `/line/[feedId]/[lineSlug]`,
  `/badge/*.svg`, and `/og/*.png` evaluate directly from private R2 Cap'n Proto
  shards and regional transfer graphs inside `waitgrade-wasm`.
- The `?sim=` simulator runs in browser TS (`src/core/grade-explain.ts`).
- The Watchlist uses `localStorage` (`src/islands/watchlist-storage.ts`) +
  `fetch('/api/v1/changes')`.

## File/Interface Contracts

### CUE Config

- `#FeedConfig` (`config/schema/schema.cue`) defines optional civic URLs
  (`publicCommentUrl`, `riderAdvocacyUrl`, requiring `https://`, plus labels)
  and `redistributionPolicy` (`:108`, default `"derived_only"`).
- `config/validate.cue` binds `allFeeds` for cross-file civic and stop-city
  checks.
- `computeFeedConfigSha256` (`scripts/refresh-feeds.ts`) excludes civic URLs so
  editing them never invalidates cached shards.
- Rust: `FeedDataConfig` (`tools/gtfs-compiler/src/config.rs`) feeds
  `FeedMetaEntry` and `AgencyDirectoryEntryOut`.

### Schedule Shard Format

- `schemas/schedule_shard.capnp` uses `v3` (`SHARD_SCHEMA_VERSION = 3`,
  `crates/waitgrade-core/src/shard_io.rs:20`,
  [ADR 0007](../adr/0007-schedule-shard-schema-v3-uint32.md)), widening
  `routeIdx`, `patternIdx`, and `patternStops` to `UInt32` plus feed telemetry.
- `CompactTrip` has no `direction_id`; `line_eval.rs` infers `Dir A` and `Dir B`
  from stop topology.
- The `< 5%` exclusion counts distinct trips calling at each stop for Major
  Hubs (75th pct) and All-Stops Floor (10th pct).
- `StationSummaryMetrics` exposes `wdHEff`/`weHEff` at zero extra compile cost.
- Transfer graphs are partitioned into `v1/transfers/<region>.capnp.bin` plus
  `v1/transfers/cross-region.capnp.bin`.

### R2 JSON Snapshots (Byte Budgets)

Budgets are enforced in `tools/gtfs-compiler/src/snapshot_caps.rs`,
`id_buckets.rs`, and `location_pages.rs`:

- `v1/index.json`: `<= 64 MiB` (private R2 only, pruned from Static Assets).
- `v1/meta.json`: `<= 50 KiB` (`META_MAX_BYTES = 51_200`).
- `v1/ids/<hex>.json`: `<= 512 KiB` each (`ID_BUCKET_MAX_BYTES`).
- `v1/station-importance.json` & `v1/featured-trips.json`: `<= 256 KiB` each.
- `v1/client-index.json`: `<= 500 KiB`; no `feedStops`.
- `v1/entity-index.json`: `<= 2 MiB`; canonical UUID & alias lookup fallback.
- `v1/feed-routes.json`: `<= 1 MiB`; offline route map for `changelog-diff.ts`.
- `v1/agencies.json`: `<= 250 KiB`; directory summary.
- `v1/agencies/<uuid>.json`: 53 feeds, `<= 1 MiB` each (`AgencyReportSnapshot`).
- `v1/locations/<uuid>.json`: `<= 8 MiB` each (`LOCATION_PAGE_MAX_BYTES`).
- `v1/regions/<region>.search.json`: 15 regions, `<= 8 MiB` each.
- `v1/geo/index.json`: `<= 50 KiB`.
- `v1/geo/<region>.stops.json`: 15 regions, `<= 4 MiB` each (`GeoStopEntry[]`).
- `v1/geo/<region>.places.json`: 15 regions, `<= 150 KiB` each (from
  `config/geo/places.tsv`).
- `v1/registry.capnp.bin`: append-only private Cap'n Proto registry pointer.
- Shared TS types are re-exported from `src/core/types.ts` and
  `src/core/generated/`.

### `/near` API ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md))

- `GET /api/v1/near?lat=&lon=&radius_m=`, `prerender = false`.
- `lat ∈ [-90, 90]`, `lon ∈ [-180, 180]`, else `400` + `no-store`; rounded to 3
  decimals (about 110 m) for the CDN cache key.
- `radius_m` snaps to `400..3200` in steps of 100 (default 800).
- Outside covered metros returns `200 { covered: false }`.
- Results sort by straight-line `distanceM` (top 25 + `outsideRadiusNearest`);
  `wdGrade`/`weGrade` are never altered.
- Headers: `CORS`, `X-WaitGrade-Spec`, `ETag`/`304`, `CDN-Cache-Control`.

### Service Loss Changes-Diff Event

- Producer: `scripts/changelog-diff.ts` across `v1/agencies/*.json`.
- Removed routes/stops and `F → —` drops are typed `Service Loss / Downgrade`
  and never counted as median improvements.
- Spans under 14 days are flagged as Temporary Detour and kept out of downgrade
  alerts.
- Route-churn matching keeps `diffFeedRoutes` on `(shortName, mode)`.
- Consumers: `/changes`, `/changes.xml`, and `/api/v1/changes`.

### SEO Lockstep ([ADR 0004](../adr/0004-search-indexing-curated-trips.md))

- `public/robots.txt` allows `/trip/`; `[destSlug].astro` sets `noindex={!trip
  || !isFeaturedTrip}`; `src/pages/sitemap.xml.ts` lists only `featuredTrips`.
- `BaseLayout.astro` builds the canonical URL from pathname alone so `?sim=` and
  `?service=` never pollute canonicals.

### UI Tokens, CSS & Lint Contracts

- Tokens, C-contrast palette (`#b47800` chart stroke), and DaisyUI v5 theming
  ([ADR 0011](../adr/0011-daisyui-v5-design-system-and-theme-architecture.md),
  [ADR 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md)).
- CSS load order: `islands.css` loads after `global.css`, so consolidated
  `@media print` overrides sit at the bottom of `islands.css`.
- Mutually exclusive responsive queries: `@media (min-width: 769px)`,
  `@media (max-width: 768px)`, and `@media (min-width: 769px) and (pointer:
  fine)`.
- Print rules: `.svg-fluid` uses `width: 100%; height: auto` (no `max-height`);
  `.has-active-sim .trip-improvement-cue { display: none; }`.
- Scope `.stamp` guards to `.line-zone-card .stamp, .agency-metric-stack .stamp`
  (and mobile metric box) to leave `.mode-pill` unaffected.
- Stylelint: alphabetical properties, 3-char hex, kebab-case classes, no
  type-qualified selectors.
- ESLint: named exports only (`src/worker.ts` is the sole default); JSDoc
  without `{type}` tags; no `any` or `!`; `interface` for objects; TSX `style`
  sets only `--*` properties; enforced `src/` layer DAG and `no-cycle`.

### Client Contracts

- `?sim=` grammar: `<wd|we>:<even|fill1|eve|match|c10|c15|c20|c30|c60>`; invalid
  values fail closed to `null`.
- What-If `even` leaves excised owl trips untouched so `deltaTrips === 0`.
- Weekend Cliff (`src/core/tiers.ts` + `line_eval.rs`) compares base-letter
  ranks: `wdBase !== '—' && (weBase === '—' || gradeRank(wdBase) -
  gradeRank(weBase) >= 2)`.
- Lifestyle Readout (`9–5 Commute`, `Midday & Errands`, `Weekends & Late Night`)
  with raw windows inside `<details class="trip-periods-details">`.
- Watchlist: `wg_watchlist_v1`, max 12 items, wrapped in `try/catch`
  (`src/islands/watchlist-storage.ts`).
- PNG export: `renderTripOgPng(trip, tier = trip.combined)` in
  `src/design-system/og-png.ts` (invalid `?service=` returns `404` +
  `no-store`).

## Trade-offs

### Edge Capacity ([ADR 0002](../adr/0002-edge-tier-capacity-guardrails.md))

- Static assets, `/agency/*`, `/location/*`, `/near`, and the simulator avoid
  WASM entirely.
- Uncached `/station/*`, `/trip/*`, and `/line/*` evaluate lazily in WASM from
  private R2 shards and rely on snapshot-hashed `ETag` + `CDN-Cache-Control`
  headers for high cache hit rates.
- Latency is tracked via `wasm_eval_ms` in `logEdgeEvent`
  (`src/data/edge-logging.ts`).
- Unfeatured `/trip/*` remains `noindex` while multi-hop Range-RAPTOR evaluation
  stays bounded.

### WASM Memory & Regional Partitioning

- `crates/waitgrade-wasm/src/shard_cache.rs:10-13` enforces byte-budgeted LRU
  caches: `MAX_SHARD_CACHE_BYTES = 48 * 1024 * 1024` (48 MiB) and
  `MAX_TRANSFER_GRAPH_CACHE_BYTES = 16 * 1024 * 1024` (16 MiB).
- Regional transfer graphs (`v1/transfers/<region>.capnp.bin` +
  `v1/transfers/cross-region.capnp.bin`) avoid loading a single global graph.
- `selectReachableFeeds` trims candidate feeds before loading shards.
- `build_transfer_graph` bounds local bus-to-bus street walks to avoid graph
  blowup; bus cutoff loosening remains rejected
  ([ADR 0003](../adr/0003-urban-c-cutoff-10-min.md)).

### Coarse Regional Geo Files vs Map Tiles

- Chosen: 15 regional `geo/<region>.stops.json` files plus `geo/index.json` so
  each `/near` lookup reads one file.
- Rejected: tens of thousands of `z14` tile files, which would stall sync and
  risk pruning guards.
- Trade-off: `/near` reports straight-line distance with a barrier caveat until
  offline walk-sheds ship.

## Verification

### Standard Commands

- Fast inner loop: `npm run verify:fast` (or `just check`).
- Full CI-parity gate: `npm run verify` (or `just verify`), covering `lint-web`,
  `lint-py`, `schemas`, `wasm-drift`, `fixture`, `rust`, `unit`, `build-check`,
  `e2e`, `a11y`, and `rendering`.
- Focused checks:
  - `npm run lint:ts` (includes `src/` layer DAG and `import-x/no-cycle`).
  - `npm run lint:units` (`scripts/check-unit-conventions.ts`, SI-safe units).
  - `npm run lint:md` (`markdownlint-cli2`, 80-character lines).
  - `npm run lint:sizes` (enforces `file-size-caps.json`).
  - `npm run build:fixtures` (synthetic PR fixtures via
    `scripts/build-synthetic-fixtures.ts`).
  - `npm run ts:gen` (regenerates `src/core/generated/` `ts-rs` bindings).
  - `npm run build:wasm` (manual WASM rebuild; automatic via
    `scripts/ensure-wasm.ts`).

### Contract & E2E Tests

- `tests/config.cue.test.ts`: CUE schema, civic URLs, and registry invariants.
- `tests/incremental-sync.test.ts`: stable config SHA and pointer-file ordering.
- `crates/waitgrade-core/tests/parity.rs` and `src/core/headway.test.ts`:
  scoring, `line_eval`, and Weekend Cliff parity.
- `tools/gtfs-compiler/tests/compiler_parity.rs`: byte budgets and no
  `feedStops` in client files.
- `tests/edge-routes.test.ts` and `tests/edge-security.test.ts`: `/near`
  contract, caching, and security headers.
- `npm run verify:e2e`: 0 `axe-core` violations, `scrollWidth <= 320`, target
  sizes, and 1-page Letter print brief.

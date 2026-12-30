# WaitGrade — Production Architecture & Design Overview

> **Deployment Target:** Cloudflare Workers (Static Assets + Edge SSR) +
> Cloudflare R2 (`DATA_BUCKET`) \
> **Primary Framework:** Astro + TypeScript + Preact Islands
> (`@astrojs/cloudflare`) \
> **Schedule Evaluator:** Rust + WASM (`crates/waitgrade-core`,
> `crates/waitgrade-wasm`) + Cap'n Proto v3 (`schemas/schedule_shard.capnp`) +
> entity registry (`schemas/registry.capnp`) \
> **Configuration:** CUE schemas & FK checks (`config/`) + Rust GTFS compiler
> (`tools/gtfs-compiler`)

---

## 1. Architecture Summary

WaitGrade is built around a single source-of-truth Rust grading engine and an
asset-first Cloudflare Workers deployment:

1. **Declarative CUE Config (`config/`):** Defines 53 global GTFS feeds across
   15 regions (including France, Germany, Japan, and Switzerland), human-owned
   agency metadata under `config/agencies/*.cue` (unified runtime identities in
   `v1/registry.capnp.bin`, ADR 0021; previously
   [ADR 0012](./adr/0012-split-cue-and-r2-capnp-entity-registry.md)), regional
   intermodal station crosswalks and legacy aliases (`config/regions/`),
   walkable transfer overrides (`config/transfers/`), city UN/LOCODE mappings,
   curated non-GTFS corridors (`config/curated/`), and fail-closed
   `redistributionPolicy` defaulting to `"derived_only"`
   (`config/schema/schema.cue:108`). Schema completeness and referential
   integrity are enforced via `./config/vet_test.sh` (`cue vet -c ./config/...`).
2. **Offline Rust GTFS Compiler (`tools/gtfs-compiler`):** Parses upstream GTFS
   `.zip` archives in parallel (`rayon`), resolves GTFS `route_color` and
   `route_text_color` with WCAG `>= 4.5:1` contrast normalization (plus optional
   declarative CUE `branding` overrides), and outputs:
   - Compact Cap'n Proto v3 binary feed shards (`feeds/<id>.schedule.capnp.bin`,
     `SHARD_SCHEMA_VERSION = 3`,
     [ADR 0007](./adr/0007-schedule-shard-schema-v3-uint32.md))
   - Partitioned regional transfer graphs (`transfers/<region>.capnp.bin` +
     `transfers/cross-region.capnp.bin`)
   - Compiler-owned monotonic Cap'n Proto entity registry (`registry.capnp.bin`,
     `schemas/registry.capnp`) with immutable backups in `v1/registry-history/`
   - Edge-ready JSON artifacts: `meta.json`, `ids/<hex>.json`,
     `client-index.json`, `entity-index.json`, `feed-routes.json`,
     `regions/*.search.json`, `geo/*`, `agencies/<uuid>.json`, and
     `locations/<uuid>.json` (eager `stations/*.json`, `trips/*.json`, and
     `lines/*/*.json` are retired)
   - Private R2-only artifacts (`feeds/`, `transfers/`, `registry.capnp.bin`,
     and `index.json`) are pruned from public Static Assets post-build by
     `scripts/prune-private-static-assets.ts`
   All snapshot artifacts are synced incrementally to Cloudflare R2
   (`DATA_BUCKET`) via 3-phase atomic publishing using the S3 API keep-alive
   transport (`scripts/publish-r2.ts`, `scripts/publish-r2-registry.ts`,
   `scripts/publish-r2-s3.ts`, with Wrangler fallback).
3. **Unified Rust/WASM Evaluator (`waitgrade-core` + `waitgrade-wasm`):** Both
   build-time snapshot assembly and live Cloudflare Worker requests run the
   identical Rust Spec `v0.4` evaluator (`SPEC_VERSION = '0.4'`,
   [ADR 0008](./adr/0008-spec-v0-4-multi-hop-routing-and-transfers.md),
   [ADR 0013](./adr/0013-transfer-realism-direct-dominance-and-reserved-rail.md),
   [ADR 0020](./adr/0020-unified-frequency-metric-and-si-units.md)):
   - Direct & generalized Pareto overtake filtering
   - Multi-hop cross-agency UTC Range-RAPTOR with hub-size & walk penalties
   - 18h-minus-ride quiet-window excision, squared-gap `H_eff`, `24/7`
     `1C-Underline` flag ([ADR 0022](./adr/0022-retire-star-notation-from-schemas.md)),
     and time-of-day weekday (`AM Peak`, `Midday`, `PM Peak`, `Evening`) and
     weekend (`Daytime`, `Evening`) breakdowns
   - Byte-budgeted LRU caches in `crates/waitgrade-wasm/src/shard_cache.rs`
     (`48 MiB` shard cache, `16 MiB` transfer-graph cache)
   - SI-safe units (`min`/`hr`/`m`/`km`) enforced by
     `scripts/check-unit-conventions.ts`
4. **Cloudflare Workers Hybrid Rendering (`src/`):**
   - **Prerendered static routes (`prerender = true`):** `/`, `/404`, `/about`,
     `/agencies`, `/design`, `/explore`, `/methodology`, `/near`,
     `/sitemap.xml`, `/spec`, and `/terms` (plus static fonts and brand marks
     under `public/brand/`).
   - **Edge SSR & API routes (`prerender = false`):**
     - Lazy WASM + CDN caching: `/station/[stationSlug]`,
       `/trip/[originSlug]/[destSlug]`, `/line/[lineId]`,
       `/line/[feedId]/[lineSlug]`, `/badge/*.svg`, `/og/*.png` (PNG
       rasterization via `node:zlib` and bundled Atkinson Hyperlegible bitmap
       atlas), and evaluation endpoints under `/api/v1/*`.
     - Pure JSON SSR: `/agency/[feedId]`, `/location/[locationSlug]`,
       `/changes`, `/changes.xml`, `/api/v1/sources`, `/api/v1/agencies`,
       `/api/v1/agency/[feedId]`, `/api/v1/changes`, `/api/v1/near`,
       `/api/v1/stations`, and `/api/v1/health`.

Historical Phase 0 design mockups and visual system reference plates remain
archived under [`docs/plates/`](./plates/) and [`docs/concepts/`](./concepts/).

---

## 2. Core Data Flow

```text
config/*.cue ──(cue vet / export)──▶ gtfs-compiler (Rust)
                                           │
        ┌──────────────────────────────────┴──────────────────────────────────┐
        ▼                                                                     ▼
Private R2 only:                                                   Public JSON + CDN:
  feeds/*.schedule.capnp.bin                                         meta.json + ids/<hex>.json
  transfers/<region>.capnp.bin                                       client-index.json + entity-index.json
  transfers/cross-region.capnp.bin                                   regions/*.search.json + geo/*
  registry.capnp.bin + index.json                                    agencies/<uuid>.json + locations/<uuid>.json
        │                                                                     │
        └──────────────▶ S3-API 3-Phase Atomic Publish (`v1/`) ◀──────────────┘
                                           │
                                           ▼
                     Cloudflare Worker + waitgrade_wasm.wasm
       (lazy WASM: /station/*, /trip/*, /line/*, /badge/*.svg, /og/*.png)
       (pure JSON: /agency/*, /location/*, /api/v1/near, /api/v1/sources)
```

## 3. Repository Layout

- `config/` — CUE schemas (`schema/schema.cue`), cross-file invariants
  (`validate.cue`, `validate_feeds.cue`), 53 feed configs (`feeds/`), 15
  regional bundles (`regions/`), human-owned identities
  (`registry/{metros,agencies}.cue`), transfers (`transfers/`), and curated data
  (`curated/`)
- `schemas/` — Cap'n Proto binary schemas: `schedule_shard.capnp` (v3 schedule
  shards and transfer graphs) and `registry.capnp` (monotonic entity registry)
- `crates/waitgrade-core/` — Shared pure-Rust Spec `v0.4` evaluator,
  Range-RAPTOR, WCAG contrast/branding resolver, and Cap'n Proto reader/writer
- `crates/waitgrade-wasm/` — Thin `wasm32-unknown-unknown` FFI adapter and LRU
  caches (`shard_cache.rs`); compiled on demand to untracked
  `src/core/wasm/waitgrade_wasm.wasm` via `scripts/ensure-wasm.ts`
  ([ADR 0017](./adr/0017-build-time-wasm-binary-and-source-only-git.md))
- `tools/gtfs-compiler/` — Multi-threaded Rust GTFS importer and v1 JSON +
  Cap'n Proto v3 snapshot builder
- `src/` — Enforced layer DAG (`eslint.config.mjs`):
  - `core/` — Pure runtime-agnostic domain logic and `ts-rs` generated DTOs
    under `src/core/generated/{core-types,wasm-requests,snapshot-types}.ts`
    ([ADR 0015](./adr/0015-anti-nih-and-drift-guardrails.md))
  - `design-system/` — Shared tokens, SVG/PNG renderers, and components
  - `data/` — R2/WASM storage, lookup loaders, and `edge-logging.ts`
  - `http/` — Responders, ETags, headers, and badge error SVGs (`edge-http.ts`)
  - `pages/` & `islands/` — Astro routes and Preact islands
    (`watchlist-storage.ts`, `file-download.ts`)
- `scripts/` — R2 pull (`pull-data.ts`), conditional refresh
  (`refresh-feeds.ts`), compilation (`compile-gtfs.ts`), synthetic PR fixtures
  (`build-synthetic-fixtures.ts`,
  [ADR 0016](./adr/0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)),
  Static Assets pruning (`prune-private-static-assets.ts`), unit linting
  (`check-unit-conventions.ts`), and 3-phase S3-API atomic publishing
  (`publish-r2.ts`, `publish-r2-registry.ts`, `publish-r2-s3.ts`)
- `tests/` — Vitest unit/CUE/WASM/parity suites and Python Playwright E2E
  verification (`tests/e2e/verify_site.py`)

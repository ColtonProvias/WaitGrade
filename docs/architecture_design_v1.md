# WaitGrade — Production Architecture & Design Overview

> **Deployment Target:** Cloudflare Workers (Static Assets + Edge SSR) +
> Cloudflare R2 (`DATA_BUCKET`) \
> **Primary Framework:** Astro + TypeScript + Preact Islands
> (`@astrojs/cloudflare`) \
> **Schedule Evaluator:** Rust + WASM (`crates/waitgrade-core`,
> `crates/waitgrade-wasm`) + Cap'n Proto v2 (`schemas/schedule_shard.capnp`) \
> **Configuration:** CUE schemas & FK checks (`config/`) + Rust GTFS compiler
> (`tools/gtfs-compiler`)

---

## 1. Architecture Summary

WaitGrade is built around a single source-of-truth Rust grading engine and an
asset-first Cloudflare Workers deployment:

1. **Declarative CUE Config (`config/`):** Defines 47 North American GTFS feeds,
   regional intermodal station crosswalks and legacy aliases, walkable transfer
   overrides, city UN/LOCODE mappings, and curated non-GTFS corridors. Schema
   completeness and referential integrity are enforced via
   `./config/vet_test.sh` (`cue vet -c ./config/...`).
2. **Offline Rust GTFS Compiler (`tools/gtfs-compiler`):** Parses upstream GTFS
   `.zip` archives in parallel (`rayon`), resolves GTFS `route_color` and
   `route_text_color` with WCAG `>= 4.5:1` contrast normalization (plus optional
   declarative CUE `branding` overrides), and outputs:
   - Compact Cap'n Proto v2 binary feed shards (`feeds/<id>.schedule.capnp.bin`)
   - Spatial + curated walkable transfer graph (`transfers.capnp.bin`)
   - Directory index (`index.json`) and pre-rendered featured hub/trip JSON
     snapshots (`stations/*.json`, `trips/*.json`)
   All generated snapshot artifacts live in Cloudflare R2 (`DATA_BUCKET`) and are
   synced incrementally via SHA-256 manifest diffing (`scripts/publish-r2.ts`).
3. **Unified Rust/WASM Evaluator (`waitgrade-core` + `waitgrade-wasm`):** Both
   build-time snapshot assembly and live Cloudflare Worker requests run the
   identical Rust v0.3 evaluator:
   - Direct & generalized Pareto overtake filtering
   - Multi-hop cross-agency UTC Range-RAPTOR with hub-size & walk penalties
   - 18h-minus-ride quiet-window excision, squared-gap `H_eff`, `24/7` `★`,
     and time-of-day weekday (`AM Peak`, `Midday`, `PM Peak`, `Evening`) and
     weekend (`Daytime`, `Evening`) breakdowns
4. **Cloudflare Workers Hybrid Rendering (`src/`):**
   - **Prerendered static routes (`$0` Worker CPU):** `/`, `/about`, `/spec`,
     `/design` (plus static fonts and brand marks under `public/brand/`).
   - **Edge SSR & API routes:** `/explore`, `/station/[slug]`,
     `/location/[slug]`, `/trip/[origin]/[dest]`, `/sources`, `/api/v1/*`,
     `/badge/*.svg`, and `/og/*.png` (PNG rasterization via built-in `node:zlib`
     and bundled Atkinson Hyperlegible bitmap atlas). Unfeatured stations and
     unfeatured multi-hop O-D corridors evaluate directly at the edge from R2
     Cap'n Proto shards in `waitgrade-wasm`.

Historical Phase 0 design mockups and visual system reference plates remain
archived under [`docs/plates/`](./plates/) and [`docs/concepts/`](./concepts/).

---

## 2. Core Data Flow

```text
config/*.cue ──(cue vet / export)──▶ gtfs-compiler (Rust)
                                           │
        ┌──────────────────────────────────┴──────────────────────────────────┐
        ▼                                                                     ▼
feeds/*.schedule.capnp.bin + transfers.capnp.bin                 index.json + featured JSON
        │                                                                     │
        └──────────────────────▶ Cloudflare R2 (`v1/`) ◀──────────────────────┘
                                           │
                                           ▼
                     Cloudflare Worker + waitgrade_wasm.wasm
             (/station/*, /trip/*, /badge/*.svg, /og/*.png, /api/v1/*)
```

## 3. Repository Layout

- `config/` — CUE schemas (`schema/schema.cue`), cross-file invariants
  (`validate.cue`), 47 feed configs, 10 regional crosswalk bundles, transfers,
  and curated data
- `schemas/schedule_shard.capnp` — Cap'n Proto v2 binary schema for schedule
  shards and walkable transfer graphs
- `crates/waitgrade-core/` — Shared pure-Rust v0.3 evaluator, Range-RAPTOR,
  WCAG contrast/branding resolver, and Cap'n Proto reader/writer
- `crates/waitgrade-wasm/` — Thin `wasm32-unknown-unknown` FFI adapter compiled
  to `src/core/wasm/waitgrade_wasm.wasm`
- `tools/gtfs-compiler/` — Multi-threaded Rust GTFS importer and v1 JSON +
  Cap'n Proto v2 snapshot builder
- `src/` — Astro pages (`pages/`), Cloudflare Worker entrypoint (`worker.ts`),
  Preact islands (`islands/`), shared SVG/PNG design system (`design-system/`),
  and UI helpers (`core/`)
- `scripts/` — CLI workflows for R2 pull (`pull-data.ts`), conditional ETag/SHA
  refresh (`refresh-feeds.ts`), compilation (`compile-gtfs.ts`), and manifest
  diff publishing (`publish-r2.ts`)
- `tests/` — Vitest unit/CUE/WASM/parity suites and Python Playwright E2E
  verification (`tests/e2e/verify_site.py`)

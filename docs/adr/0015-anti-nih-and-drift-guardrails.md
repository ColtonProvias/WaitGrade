# ADR 0015: Anti-NIH, DRY, and Drift Guardrails

- **Status:** Accepted
- **Date:** 2026-12-25
- **TL;DR:** Adopt focused, zero-bloat libraries and CI drift gates (`sha2`,
  feature-gated `ts-rs`, `insta`, workspace clippy, `jscpd`, reproducible WASM
  builds, pinned `rust-toolchain.toml`, and `justfile`); keep small domain-fit
  helpers and skip heavy or overlapping tools (`jiff`, `gtfs-validator`, `geo`,
  `wasm-bindgen`, Biome, `minisearch`, `ufuzzy`, `p-limit`, `p-retry`).

## Context

WaitGrade maintains strict license allowlists (`deny.toml`,
`scripts/check-licenses.ts`), tight WASM/Worker bundle budgets, and parity
between Rust (`waitgrade-core`, `waitgrade-wasm`, `gtfs-compiler`) and
TypeScript. Issues #75 and #73 audited hand-rolled infrastructure, code
duplication, and artifact drift.

## Decision

- **Adopt:**
  - `sha2` in `tools/gtfs-compiler` (replaces 79L hand-rolled SHA-256).
  - Optional, non-default `ts-rs` feature (`ts = ["dep:ts-rs"]`) exporting
    wire DTOs into `src/core/generated/` with zero WASM release bloat.
  - `insta` as a Rust dev-dependency for deterministic golden GTFS snapshots.
  - Workspace `[workspace.lints.clippy]` denying `unwrap_used`/`expect_used`
    outside tests across all 3 crates.
  - `jscpd` (`npm run lint:dup`) for copy-paste regression gating.
  - Root `justfile` delegating to existing `npm`/`cargo` scripts.
  - Pinned `rust-toolchain.toml` (`1.100.0`), path-remapped
    `scripts/build-wasm.sh`, and CI drift checks on `waitgrade_wasm.wasm` and
    `src/core/generated/`.
  - Shared edge cache loaders in `src/data/edge-resource-io.ts` (breaking the
    `edge-storage.ts` ↔ `edge-lookup-context.ts` cycle).
  - Unicode-aware `normalizeSearchText` (`/[^\p{L}\p{N}]+/gu`) in
    `src/core/search.ts` for Japanese/CJK and EU feeds.
- **Keep / Defer / Reject:**
  - **Keep:** `calendar.rs` (99L), `tzdb`/`tz-search`, `rstar`, `zod/mini`
    shallow envelopes, `takeArg`, `runWithConcurrency`, `withR2Retry`,
    `haversineDistanceM`, `export.ts` CSV, `sitemap.xml.ts`, `icons.ts`, and
    the raw WASM linear-memory ABI (protects bundle budgets).
  - **Defer:** `clap`/`anyhow` in `gtfs-compiler` (no bug justifies churn),
    OG font atlas / PNG replacement (tracked in Issue #59 / satori), and
    `StationCombobox`/`UnifiedPlaceCombobox` coupling.
  - **Reject:** Biome (3-tool drift with ESLint + Prettier), `jiff`,
    `gtfs-validator` in PR CI (JVM weight/noise), `geo` (heavy dep tree for
    ~40L trig), `minisearch`, `ufuzzy`, `p-limit`, and `p-retry`.

## Consequences

- Zero WASM or Worker runtime bundle regressions; all new npm/Cargo deps pass
  license checks.
- CI fails on stale `waitgrade_wasm.wasm`, stale `src/core/generated/`,
  non-test `unwrap`/`expect` in `gtfs-compiler`, or duplication above gate.

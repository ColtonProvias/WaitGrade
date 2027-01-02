# WaitGrade Agent Rules

This file documents WaitGrade's repository layout, engineering standards,
authoritative sources, and verification workflow for contributors and agents.

## Doc root

- Durable project documentation lives under `docs/`:
  - `docs/adr/` — Architecture Decision Records (`NNNN-<title>.md`)
  - `docs/prd/` — Product Requirements Documents
  - `docs/design/` — Design docs and technical guardrails
  - `docs/proposals/` — Technical and product proposals
  - Code-adjacent references: `docs/transit_frequency_spec_v0.1.md`,
    `docs/architecture_design_v1.md`
- Do not commit execution plans under `docs/`. Track actionable tasks and
  dependencies in GitHub Issues.

## Authoritative sources

- Locked decisions: `docs/adr/` (index: `docs/adr/README.md`). To change an
  accepted ADR, write a superseding ADR; never edit an old one.
- Architecture and guardrails: `docs/design/architecture-and-guardrails.md`.
- Normalized config design (ADR 0021): `docs/design/config-normalization.md`.
- Formal scoring spec: `docs/transit_frequency_spec_v0.1.md`.
- Link to these sources instead of duplicating their contents.

## Repo map

| Path | Purpose |
| --- | --- |
| `src/` | Astro + Preact app on Cloudflare Workers (`cloudflare.config.ts`) |
| `crates/waitgrade-core` | Pure Rust frequency grading and RAPTOR routing |
| `crates/waitgrade-wasm` | WASM schedule evaluator (`waitgrade_wasm.wasm`) |
| `tools/gtfs-compiler` | Offline GTFS to Cap'n Proto v3 shards and R2 JSON |
| `config/` | Normalized CUE (`agencies/`, `feeds/`, `regions/`, `transfers/`, `geo/`) |
| `schemas/` | Cap'n Proto schemas (`schedule_shard.capnp` v3, `registry.capnp`) |
| `scripts/` | Verification, linting, fixture build, and publish scripts |
| `infra/cloudflare/` | Cloudflare infrastructure and Worker edge config |

- Retired config paths (ADR 0021): `config/registry/`, `config/curated/`,
  `config/geo/places.tsv`, and `cityLocodeMap`.
- Private R2-only artifacts (`feeds/`, `transfers/`, `registry.capnp.bin`,
  `index.json`) are pruned from Static Assets at build time
  (`scripts/prune-private-static-assets.ts`) and evaluated server-side via WASM;
  never expose raw or compiled timetables publicly.
- The unified R2 Cap'n Proto registry (`v1/registry.capnp.bin`, ADR 0021) owns
  canonical Crockford Base32 UUIDv4 IDs across all entity kinds with monotonic
  `mergedInto` tombstones.

## Engineering & code style

- **Google Style Guides (tool-first):** The Google style guides are the
  standard for each language; linters and formatters are a quick automated
  check, not a substitute. Review still focuses on what tools can't catch —
  naming, why-comments, and idioms.
  - [TypeScript](https://google.github.io/styleguide/tsguide.html) ·
    [JavaScript](https://google.github.io/styleguide/jsguide.html) ·
    [HTML/CSS](https://google.github.io/styleguide/htmlcssguide.html) ·
    [Python](https://google.github.io/styleguide/pyguide.html) ·
    [Shell](https://google.github.io/styleguide/shellguide.html) ·
    [Rust](https://google.github.io/styleguide/rustguide.html) ·
    [Markdown](https://google.github.io/styleguide/docguide/style.html) ·
    [JSON](https://google.github.io/styleguide/jsoncguide.html)
  - Astro uses the TypeScript and HTML/CSS style guides. CUE, YAML, and TOML
    have no Google style guide; repo linters and formatters govern those.
- **Subtractive-first simplicity:** Follow `Delete → Update → Extend → Replace
  → Add`. Check Chesterton's Fence before deleting, prefer explicit code over
  speculative single-caller abstractions, and back claims with tests,
  benchmarks, or data.
- **Test hygiene:** Use single-pass `Arrange → Act → Assert` (plus cleanup).
  Test public behavior and API contracts rather than brittle change-detector
  tests or line-coverage gaming. Follow the testing triangle (mostly unit,
  fewer integration, only a few E2E covering real user journeys). Target 90%
  absolute and 90% incremental coverage (80% minimum for both). Avoid shared
  mutable state and `sleep`. Never special-case production code for tests, and
  never invoke `cargo build` inside Vitest (gate compiler-spawning tests on a
  prebuilt binary).
- **Stay upgrade-ready:** Never add Dependabot ignore rules. Leave blocked
  dependency PRs open until their blockers clear.
- **Public neutrality & UX review:** Keep public UI, code, commits, and PR text
  neutral. Exclude internal operational details, pricing or plan tiers, compute
  internals, raw query params, and internal shorthand. During UX or cold-start
  reviews, judge rendered pages strictly from an end-user perspective.

## Architecture & lint guardrails

- **Enforced `src/` layer DAG and zero cycles** (`eslint.config.mjs`):
  `src/core` (pure: no DOM globals, `node:*`, `cloudflare:workers`, or upward
  imports) → `src/design-system` and `src/data` → `src/http` → `src/pages`,
  `src/islands`, and `src/components` (browser-only: no `node:*`,
  `cloudflare:workers`, `data/`, `http/`, or `pages/`).
- **Google TS, JSDoc, and JSX rules** (`eslint.config.mjs`): Named exports only
  (`src/worker.ts` and `.astro` are the sole default-export exemptions).
  Top-level named functions use `function` declarations unless explicitly
  typed. Every exported function, class, interface, type alias, and `const` in
  `src/` and `scripts/` requires JSDoc **without `{type}` tags**. Zero
  `eslint-disable` comments. Zero inline `style` in `.astro`, and only `--*`
  CSS custom properties in `src/islands/**/*.tsx` `style` objects.
- **SI units & metric terminology** (`npm run lint:units`, ADR 0020): Format
  durations, headways, and distances via `src/core/units.ts`. Bans `5m`, `18h`,
  `1h05m`, unspaced operators (`>15 min`), `eff.`, and `avg wait` outside
  allowlisted math and methodology files.
- **Static quality & security gates:** `npm run lint:knip` (unused exports and
  deps), `npm run lint:dup` (`jscpd` ≤ 1.25%), `scripts/check-bundle-sizes.ts`
  (WASM ≤ 760 KB, gzipped Worker ≤ 950 KB), `SPEC_VERSION` constant (never
  hardcode `'0.4'`), `src/design-system/tokens.ts` to
  `src/styles/theme-civic-slate.css` parity (no undefined `var(--*)`, no
  `box-shadow`, system-driven theme only), and GitHub Actions security tests
  (40-char SHA-pinned `uses:`, `permissions: { contents: read }`, bind
  `${{ ... }}` via `env:`).
- **Cloudflare Worker & Astro idioms:** Import `zod/mini` (never full `zod`).
  Never share live R2 or `ASSETS` I/O promises across Worker requests
  (`src/data/edge-resource-io.ts`). Explicitly declare `export const prerender =
  true;` or `export const prerender = false;` in every `src/pages/` file. Keep
  the zero-KV asset-first architecture (never enable `runWorkerFirst` or add KV
  bindings).
- **TS, Preact & script idioms:** Use `.js` extensions for local TS imports
  (`.tsx` or `.astro` for components), except `scripts/verify-workspace.ts`
  which runs directly under native `node`. Use Preact `class=` on native HTML
  elements in `src/islands/**/*.tsx`. Export pure functions from `scripts/` and
  guard `main()` with `import.meta.url`.
- **Rust & UI idioms:** Use `Result<T, String>` (no `anyhow`/`thiserror`) or
  small FFI enums, and `BTreeMap`/`IndexMap` for deterministic output. Keep
  shared spec thresholds in `src/core/spec-constants.ts` with parity tests.
  Verify both `shard_eval.rs` and `raptor.rs` on routing or transfer changes.
  `[workspace.lints.clippy]` in the root `Cargo.toml` denies `unwrap_used` and
  `expect_used` in all three crates, including integration-test helper functions
  in `tests/*.rs` (`clippy.toml` only exempts `#[test]` functions and
  `#[cfg(test)]` modules; files with plain helpers start with
  `#![allow(clippy::unwrap_used, clippy::expect_used)]`). Use stacked
  `renderGradePairHtml` on-site (`renderBadgeHtml` / `.wg-stamp` is strictly for
  `/design` and `/badge/*.svg`).

## Verification & local setup

- Inspect symbols first (`rg`) and run the relevant linters before editing.
- **Full & fast checks:** `npm run verify` (or `just verify`) runs all CI stages
  (`lint-web`, `lint-py`, `schemas`, `wasm-drift`, `fixture`, `rust`, `unit`,
  `build-check`, `e2e`, `a11y`, `rendering`) and supports `--only`, `--skip`,
  `-k`/`--keep-going`, `--list`, and `--dry-run`. `npm run verify:fast` (or
  `just check`) runs **only** `lint-web`, `lint-py`, `schemas`, and `unit` — it
  skips `lint:rs`, `rust`, `wasm-drift`, `fixture`, `build-check`, `e2e`,
  `a11y`, and `rendering`, and fails fast without `-k`. When editing `.rs` files,
  run `npm run lint:rs && npm run lint:sizes`. See `justfile` for individual
  recipes.
- **Generated types & WASM:** Run `npm run cf-typegen` before standalone
  `npm run typecheck` on a clean checkout. Run `npm run ts:gen` (`ts-rs` feature
  `ts`) after changing exported Rust wire DTOs (`src/core/generated/`; never
  hand-edit; CI checks zero drift). `src/core/wasm/waitgrade_wasm.wasm` is
  gitignored and built automatically by `scripts/ensure-wasm.ts` before `dev`,
  `build`, `preview`, and visual-site builds (set `WAITGRADE_SKIP_ENSURE_WASM=1`
  for a prebuilt artifact), **but `npm test` does not run `ensure-wasm.ts`** —
  run `npm run build:wasm` first on a cold clone.
- **Local CI tool prerequisites:** run `nix develop path:./nix` (or
  `direnv allow`); the toolchain is pinned in `nix/flake.nix` (decision in
  ADR 0023; `path:` is required because the repo is a sha256 Git repo).
  Without Nix, install `capnp`, CUE, `ruff`, `cargo-deny`, and
  `cargo-machete` manually. Playwright Chromium (`npx playwright install
  chromium`, including `chromium_headless_shell`) and Python
  `playwright==1.66.1` for `verify:e2e` are npm/pip-managed, not
  Nix-provided. Without `cue`, `config:vet`, `fixture`, and 7 CUE-backed
  Vitest suites fail (negative `cue vet` tests surface an opaque boolean
  assertion).
- **Runtime & process hygiene:** Run slow gates (`cargo test --workspace`,
  `npm run verify:e2e`) standalone instead of chaining into a timeout. On
  constrained VMs, run `npm test -- --maxWorkers=2` standalone from
  `cargo test`. Use `--release` or `--profile release-cli` for multi-shard
  `assemble` runs. Local Worker servers run on Miniflare (`workerd`) via
  `scripts/local-worker-server.ts` and `scripts/visual-site-server.ts` (deploys
  use `cf deploy --prebuilt`); clean up server process groups on exit and check
  stray processes with
  `pgrep -fa '(^|/)(workerd|local-worker-server|visual-site-server)\b'`.

## Testing, fixtures & rendering/E2E

- **Test placement & frozen `tests/`:**
  - Unit tests live next to and are named similarly to the file under test
    (`foo.ts` → `foo.test.ts`, `Foo.tsx` →
    `Foo.test.tsx`; under `src/pages/`, prefix with `_` or extract testable
    logic into `src/http/` or `src/data/` so Astro does not expose test files as
    routes).
  - Integration tests may live in the same directory as the files under test.
  - E2E and functional tests live under `e2e/` (`e2e/verify_site.py`,
    `e2e/a11y.spec.ts`, `e2e/rendering.spec.ts`) and should cover real user
    journeys rather than acting as site-wide change detectors.
  - Shared test helpers and fixtures live under `testing/`.
  - Legacy `tests/` is frozen (`npm run lint:test-placement`, enforced with
    `--base-ref FETCH_HEAD` in PR CI): adding or modifying files under `tests/`
    is a violation (only deleting/moving files out of `tests/` is allowed).
    When a legacy test in `tests/` breaks or needs edits, move it next to the
    file under test (or `testing/` for helpers).
- **Incremental TypeScript coverage:** Run `npm run test:coverage` to generate
  `coverage/lcov.info` and `npm run ci:check-coverage -- --base-ref FETCH_HEAD`
  to check changed `src/` and `scripts/` TS/TSX lines (`>= 80%` minimum enforced
  in PR CI, `90%` target warning). PRs touching no `src/` or `scripts/` TS/TSX
  source files (such as pure `infra/` or `config/` updates) skip V8 coverage
  automatically.
- **Worker module mocks:** Vitest tests importing modules that load
  `cloudflare:workers` (`src/data/edge-resource-io.ts`,
  `src/pages/api/v1/health.ts`) need
  `vi.mock('cloudflare:workers', () => ({env: {}}))` (or a mock `env` with the
  bindings they use).
- **Synthetic fixtures & `public/data/v1/`:** `npm run verify -- --only
  fixture` requires a prebuilt `gtfs-compiler` binary. `build-check` and
  `e2e/verify_site.py` validate compiled `public/data/v1/` (not
  `tests/visual/fixtures.ts`); for offline or synthetic runs, use
  `npm run build:fixtures` with `WAITGRADE_SNAPSHOT_MODE=synthetic`. Clean
  gitignored synthetic `public/data/v1/` before re-running full Vitest; note
  `/methodology` prerendering expects BART data rather than `syn-*` feeds, and
  `WAITGRADE_FIXTURE_SNAPSHOTS=1` is strictly for isolated visual/a11y fixture
  fallbacks.
- **Merge queue hard gate:** PR CI runs synthetic fixtures for fast iteration,
  but `main` is protected: merging requires the `verify` aggregate check to pass
  on the `merge_group` queue run, which re-validates against the latest `main`
  and live R2 snapshots — live multi-feed consolidation, `name:` station
  overrides, 1-page Letter PDF sizing, and 320px `/near` live layouts included.
  If CI tooling itself breaks and blocks its own fix PR, temporarily disable
  branch protection, merge, and re-enable. Golden GTFS compiler snapshots use
  `insta` in `tools/gtfs-compiler/tests/`.
- **Rendering checks:** `npm run test:rendering` (CI stage `rendering`) asserts
  structural rendering properties — key-element visibility, no horizontal
  overflow at 320/390/1440 widths, light/dark theme application, and distinct
  grade colors — against the deterministic fixture site built by
  `scripts/visual-site-server.ts`. No image baselines, Docker, or OS-specific
  regeneration.

## Code modularity

- **No God Files:** Keep files focused — `500` non-blank, non-comment lines max
  for TS/TSX/MJS/Astro (ESLint `max-lines`), Python, Shell, CSS, and
  schema/logic CUE (`config/*.cue`, `config/schema/*.cue`); `700` lines max for
  Rust production code (`*.rs`, excluding `#[cfg(test)]`). Only
  `*.{test,spec}.{ts,tsx,mjs}`, `*_test.py`, and Rust test crates/modules
  (`crates/*/tests/`, `tools/*/tests/`, `*_tests.rs`, plus inline `#[cfg(test)]`
  blocks) are exempt from file-size caps; all other files (including test
  fixtures, harnesses, and non-`*_test.py` Python files like
  `e2e/verify_site.py`) follow the 500-line cap (with existing oversized files
  ratcheted down via `file-size-caps.json`).
- Existing large files are capped at their recorded lengths in
  `file-size-caps.json` (no growth allowed). PR CI enforces
  `npm run lint:sizes -- --base-ref FETCH_HEAD`, blocking both cap increases and
  new entries in `file-size-caps.json` — split files near caps into cohesive
  sibling modules rather than compacting syntax.
- Run `npm run format`, `npm run typecheck`, and `npm run lint:ts` before
  `npm run lint:sizes:tighten` so ratcheted caps match final formatted code.
- Avoid catch-all basenames (`util`, `utils`, `helper`, `helpers`, `common`,
  `misc`, `shared` — enforced on tracked files in CI); use domain-specific
  names.

## Responsive & print CSS

- Write desktop/mobile layout switches as mutually exclusive media queries so
  they do not depend on stylesheet order in the bundle: desktop-only rules
  (including `display: none` that hides mobile-only UI) in
  `@media (min-width: 769px)`, mobile rules in `@media (max-width: 768px)`, and
  desktop `24×24px` target-size rules in
  `@media (min-width: 769px) and (pointer: fine)`. `.stylelintrc.json` enforces
  prefix notation (`min-width`/`max-width`), alphabetical declarations, and
  kebab-case/`--modifier` class names.
- Keep consolidated `@media print` overrides at the bottom of
  `src/styles/islands.css` with specificity that beats
  `:root:not([data-theme='light'])` (Stylelint does not catch print-vs-dark
  specificity inversions).

## Data & licensing

- Do not commit third-party datasets, transit feeds, archives, or generated
  binary artifacts to git unless the license explicitly permits public
  redistribution and attribution is recorded in `THIRD_PARTY_NOTICES.md`.
- Default to synthetic fixtures or runtime/private storage. Every tracked data,
  archive, or fixture file must be registered in `scripts/check-tracked-data.ts`
  (`npm run lint:data`, enforced in CI), which also hard-forbids `public/data/`,
  `*.schedule.capnp.bin`, `*.schedule.json`, `*.wasm`, and `registry.capnp.bin`.
- Dependency SPDX allowlists are enforced via `npm run lint:licenses` and
  `cargo deny check licenses`.

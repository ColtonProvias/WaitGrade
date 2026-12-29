# WaitGrade Agent Rules

This file names the WaitGrade documentation layout, authoritative sources, and
verification workflow for all contributors and agents.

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

- Locked decisions: `docs/adr/`. To change an accepted ADR, write a superseding
  ADR; never edit an old one.
- Product, architecture, and formal scoring specs: `docs/prd/`, `docs/design/`,
  and `docs/transit_frequency_spec_v0.1.md`.
- Link to these sources instead of duplicating their contents.

## Before editing code

- Inspect the codebase first: `rg` the symbols and run the relevant linters.
- Full checks: `npm run verify` (or `just verify`) runs the full workspace
  suite (`lint-web`, `lint-py`, `schemas`, `wasm-drift`, `fixture`, `rust`,
  `unit`, `build-check`, `e2e`, `a11y`, `visual`), matching CI's stage
  definitions. Supports `--only`, `--skip`, `-k`/`--keep-going`, `--list`, and
  `--dry-run`. For the fast inner loop, run `npm run verify:fast` (or
  `just check`). Individual recipes remain in `justfile` (`just lint`,
  `just build`, `just build-wasm`, `just test`, `just test-rs`,
  `just verify-e2e`).
- Wire types & drift gates: run `npm run ts:gen` (`ts-rs` feature `ts`) after
  changing exported Rust wire DTOs (`src/core/generated/`). CI verifies zero
  drift on `src/core/generated/`. `src/core/wasm/waitgrade_wasm.wasm` is
  untracked (gitignored) and built automatically by `scripts/ensure-wasm.ts`
  before `dev`, `build`, `preview`, and visual-site builds (or manually via
  `npm run build:wasm`, pinned `rust-toolchain.toml`). Set
  `WAITGRADE_SKIP_ENSURE_WASM=1` when using a prebuilt artifact. Golden GTFS
  output snapshots use `insta` in `tools/gtfs-compiler/tests/`.
- Rust lints: `[workspace.lints.clippy]` in the root `Cargo.toml` denies
  `unwrap_used` and `expect_used` in all three crates, for every target
  including integration tests. `clippy.toml`'s `allow-unwrap-in-tests` and
  `allow-expect-in-tests` only cover `#[test]` functions and `#[cfg(test)]`
  modules, not plain helper functions in `tests/*.rs`; files with such helpers
  start with `#![allow(clippy::unwrap_used, clippy::expect_used)]`.
- Local checks need CI's tools: `capnp`, CUE v0.18.0 (as `cue` on `PATH` or at
  `~/.local/bin/cue`), Rust's `wasm32-unknown-unknown` target, `cargo-deny` (CI
  runs `cargo deny check licenses`), and Playwright's Chromium for the installed
  `@playwright/test` (`npx playwright install chromium`, which includes
  `chromium_headless_shell`), so visual and a11y runs match CI. Without `cue`,
  `config.cue`, `config.registry`, `location-redirects`, and `schedule-shard`
  fail with assertions that don't mention CUE.
- Vitest tests that import edge modules need
  `vi.mock('cloudflare:workers', () => ({env: {}}))` (or a mock `env` with the
  bindings they use): `src/data/edge-resource-io.ts` imports
  `cloudflare:workers`, which only exists in the Worker runtime.
- Use `npm run test:visual:update:all` for copy/token changes (`< 0.2%` pixel
  diffs are skipped by bare `--update-snapshots`).
- Keep public code, commits, and PR text neutral (avoid internal shorthand);
  clean up local `wrangler dev` process groups on exit.
- Keep internal operational, pricing, or implementation details (dollar
  amounts, runtime/compute internals, raw query params) out of user-facing UI,
  code, commits, and PRs; run UX/cold-start reviews in fresh, isolated contexts
  (never forked) judging rendered pages strictly as end-user personas, not
  developers or mockup diffs.
- Run slow gates (`cargo test --workspace`, `npm run verify:e2e`) standalone
  instead of chaining into a 10m timeout; check stray processes with
  `pgrep -fa '(^|/)(wrangler|workerd)\b'`.
- Remember `tests/e2e/verify_site.py` validates compiled `public/data/v1` (not
  `tests/visual/fixtures.ts`), and inspect `git diff --name-only` after
  `npm run test:visual:update:all` to revert unrelated subpixel drift.

## Code modularity

- **No God Files**: Keep files focused—`500` non-blank, non-comment lines max
  for TS/TSX/MJS/Astro (ESLint `max-lines`), Python, Shell, CSS, and
  schema/logic CUE (`config/*.cue`, `config/schema/*.cue`); `700` lines max for
  Rust production code (`*.rs`, excluding `#[cfg(test)]`). Test files and
  fixtures (`tests/`, `crates/*/tests/`, `tools/*/tests/`, `*_tests.rs`) are
  exempt.
- Existing large files are capped at their recorded lengths in
  `file-size-caps.json` (no growth allowed). Run `npm run lint:sizes:tighten`
  periodically to ratchet caps down in `50`-line steps and remove files once
  they drop within the default limit, but only after the final
  `npm run typecheck` and `npm run lint:ts` pass, so the new caps match the
  final code.
- Avoid catch-all filenames (`utils`, `helpers`, `common`, `misc`, `shared`);
  use domain-specific names (enforced in CI).

## Responsive CSS

- Write desktop/mobile layout switches as mutually exclusive media queries so
  they don't depend on stylesheet order in the bundle: desktop-only rules
  (including `display: none` that hides mobile-only UI) in
  `@media (min-width: 769px)`, mobile rules in `@media (max-width: 768px)`, and
  desktop `24×24px` target-size rules in
  `@media (min-width: 769px) and (pointer: fine)`.

## Data & licensing

- Do not commit third-party datasets, transit feeds, archives, or generated
  binary artifacts to git unless the license explicitly permits public
  redistribution and attribution is recorded in `THIRD_PARTY_NOTICES.md`.
- Default to synthetic fixtures or runtime/private storage; every tracked
  data/archive/fixture file must be registered in
  `scripts/check-tracked-data.ts` (`npm run lint:data`, enforced in CI).


# 0017. Build-time WASM binary and source-only Git

Status: Accepted · Date: 2026-12-28

Supersedes the committed `waitgrade_wasm.wasm` drift-check clause of
[ADR 0015](0015-anti-nih-and-drift-guardrails.md).

## TL;DR

- Untrack and ignore `src/core/wasm/waitgrade_wasm.wasm` so Git stores source
  only.
- Auto-build missing or stale binaries locally via `scripts/ensure-wasm.ts`
  before `dev`, `build`, `preview`, and visual-site builds.
- Keep `src/core/generated/` `ts-rs` drift checks, `npm run wasm:check`, and
  `npm run bundle:check` enforced in CI.

## Context

- Committing `src/core/wasm/waitgrade_wasm.wasm` adds a large compiled binary to
  Git history on every Rust evaluator or Cap'n Proto schema change.
- [ADR 0015](0015-anti-nih-and-drift-guardrails.md) paired reproducible WASM
  builds with a CI `git diff --exit-code` check on both `waitgrade_wasm.wasm`
  and `src/core/generated/`.
- [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md) already
  moved schedule binaries out of Git; leaving the compiled WASM binary committed
  creates unnecessary merge conflicts and stale-binary PR noise.

## Decision

- Untrack and ignore the compiled WASM artifact:
  - Remove `src/core/wasm/waitgrade_wasm.wasm` from Git and list it in
    `.gitignore`.
  - Keep `src/core/generated/` tracked and verified with `git diff --exit-code`
    and `git status --porcelain` in the `wasm-drift` stage.
- Build on demand via `scripts/ensure-wasm.ts`:
  - Skip rebuilding when `WAITGRADE_SKIP_ENSURE_WASM=1` and the binary already
    exists; fail clearly if the flag is set and the binary is missing.
  - Otherwise run `./scripts/build-wasm.sh` when
    `src/core/wasm/waitgrade_wasm.wasm` is missing or older than the newest file
    under `crates/waitgrade-core/`, `crates/waitgrade-wasm/`, `schemas/*.capnp`,
    `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, or
    `scripts/build-wasm.sh`.
  - Invoke `ensure-wasm` automatically before `npm run dev`, `npm run build`,
    `npm run preview`, and `scripts/visual-site-server.ts`.
- Keep Rust-free static linting:
  - Add an `ignoreIssues` entry for `src/data/edge-wasm-loader.ts`
    (`["unresolved"]`) in `knip.json` so `npm run lint` passes with the binary
    absent from disk.
- Retain binary and size guardrails:
  - Keep `npm run wasm:check` (magic header and size floor) in `wasm-drift` and
    `npm run bundle:check` in `build-check`.

## Consequences

- Good: zero compiled `.wasm` binary diffs or merge conflicts in Git history.
- Good: local `dev`, `build`, `preview`, and visual-site runs automatically
  rebuild when Rust or Cap'n Proto inputs change.
- Good: CI passes prebuilt `waitgrade-wasm` artifacts between jobs with
  `WAITGRADE_SKIP_ENSURE_WASM=1` while keeping `lint` free of Rust.
- Bad: fresh local builds without a cached binary compile `waitgrade-wasm` via
  `rustup` and `cargo` on the first run.

## Links

- [ADR 0015](0015-anti-nih-and-drift-guardrails.md)
- [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)

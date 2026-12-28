# 0016. Synthetic PR fixtures and zero-schedule Git policy

Status: Accepted · Date: 2026-12-28

Supersedes the `tests/fixtures/ci-snapshots.tar.gz` offline fixture clause of
[ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md).

## TL;DR

- Remove all committed third-party schedule binaries
  (`tests/fixtures/ci-snapshots.tar.gz`, `tests/fixtures/ci-snapshots.lock.json`,
  and `tests/fixtures/caltrain.schedule.capnp.bin`) from Git.
- Generate deterministic fictional GTFS fixtures (`syn-rail`, `syn-metro`,
  `syn-bus` under `syn-region`) via `npm run build:fixtures` using a prebuilt
  `gtfs-compiler`.
- Require R2 or snapshot mirrors to supply `registry.capnp.bin` on live builds
  and refreshes, failing loudly when absent.

## Context

- Committing precompiled real-agency schedule archives in Git mixes third-party
  schedule artifacts into repository history and requires manual tarball repacking
  whenever schema or compiler invariants evolve.
- [ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md) previously allowed
  seeding offline PR CI with `registry.capnp.bin` inside
  `tests/fixtures/ci-snapshots.tar.gz`.
- Maintaining a separate tarball fallback in `scripts/pull-baseline-snapshots.ts`
  could mask misconfigured live snapshot mirrors or missing R2 registry state.

## Decision

- Zero real-agency schedule binaries in Git:
  - Delete `tests/fixtures/ci-snapshots.tar.gz`,
    `tests/fixtures/ci-snapshots.lock.json`, and
    `tests/fixtures/caltrain.schedule.capnp.bin`.
  - Delete `scripts/pull-pinned-fixtures.ts` and its unit tests.
- Deterministic synthetic fixtures for offline PR verification:
  - Add `scripts/synthetic-config.ts`, `scripts/synthetic-zip-archive.ts`,
    `scripts/synthetic-gtfs-data.ts`, and `scripts/build-synthetic-fixtures.ts`
    (`npm run build:fixtures` / `just build-fixtures`).
  - Model three fictional feeds in `syn-region` (`syn-rail`, `syn-metro`,
    `syn-bus`) covering local and skip-stop express service, weekend-only
    part-week stops, 24/7 rapid transit with a shared crosswalk hub and walkable
    transfer, frequent bus with a non-featured bus-only stop, and two locations
    (one with a legacy slug alias).
  - Write outputs under `.cache/synthetic-gtfs/exported-config.json`,
    `.cache/synthetic-fixtures/syn-rail.schedule.capnp.bin`, and (unless
    `--shard-only` is passed) `public/data/v1/`.
  - Reuse `resolveCompilerBinary()` with a prebuilt `gtfs-compiler` binary and
    never invoke `cargo build`.
- Strict live baseline pulls:
  - Remove the fixture tarball fallback from
    `scripts/pull-baseline-snapshots.ts`; fail loudly if `registry.capnp.bin` is
    absent after configured R2 or HTTP mirror pulls.
- Parameterize build checks and config loading:
  - Honor `WAITGRADE_CONFIG_JSON` in `scripts/verify-build-output.ts`, matching
    `scripts/compile-gtfs.ts`.
  - Validate the first canonical alias in `entity.locationAliases` inside
    `scripts/verify-build-data.ts` instead of hardcoding a live location slug.

## Consequences

- Good: repository history holds zero third-party schedule binaries or opaque
  fixture tarballs.
- Good: PR fixtures stay deterministic, transparent, and automatically aligned
  with the current Cap'n Proto schema and compiler logic.
- Good: live refreshes fail immediately if `registry.capnp.bin` is missing
  instead of silently seeding from a stale archive.
- Bad: running `npm run build:fixtures` requires a prebuilt `gtfs-compiler`
  binary (via `WAITGRADE_GTFS_COMPILER`, `target/release-cli/gtfs-compiler`, or
  `target/release/gtfs-compiler`).

## Links

- [ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md)
- [ADR 0015](0015-anti-nih-and-drift-guardrails.md)

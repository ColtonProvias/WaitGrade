# 0012. Split CUE and R2 Cap'n Proto entity registry

Status: Accepted · Date: 2026-12-22

## TL;DR

- Store human-authored metros and agencies in pure CUE under `config/registry/`
  with native `cue vet` cross-validation.
- Store compiler-owned lines and stations in Cap'n Proto on R2
  (`v1/registry.capnp.bin`) with monotonicity checks and immutable history
  backups.
- Keeps Git lean at 200k-500k bus/global stops and keeps daily GTFS refreshes
  autonomous without a Git commit bot.

## Context

- Committing line and station registries as NDJSON in Git causes severe
  repository bloat and merge churn once bus and global feeds reach 200k-500k
  stops.
- Daily refreshes (`.github/workflows/refresh-gtfs.yml`) mint new line/station
  IDs and reconcile upstream aliases automatically; persisting them in Git would
  require an automated commit bot.
- Metros and agencies change infrequently alongside `config/feeds/` and benefit
  from declarative CUE schema and cross-reference checks.

## Decision

- Split entity registry storage by ownership (building on
  [ADR 0010](0010-two-layer-transit-id-architecture.md)):
  - Human-authored metros and agencies live in pure CUE under
    `config/registry/` (`metros.cue`, `agencies.cue`), validated by
    `cue vet -c ./config/...` and exported via `exportedConfig`.
  - Compiler-owned lines and stations live in Cap'n Proto binary format
    (`schemas/registry.capnp` -> `v1/registry.capnp.bin` on R2), storing raw
    16-byte UUIDv4 IDs.
  - Offline PR CI seeds `registry.capnp.bin` inside
    `tests/fixtures/ci-snapshots.tar.gz` alongside pinned schedule shards.
- Enforce append-only monotonicity and auditability in `gtfs-compiler`:
  - `compile` and `assemble` verify strict append-only monotonicity against the
    prior `--registry-bin` before emitting `v1/registry.capnp.bin`: existing
    IDs, kinds, and `(namespace, value)` aliases cannot be dropped or
    reassigned.
  - CLI subcommands `inspect-registry` and `diff-registry` report registry
    counts/hashes and fail loudly if monotonicity is violated during refreshes.
- Publish atomically with immutable backups in `scripts/publish-r2.ts`:
  - Treat `registry.capnp.bin` as a Phase 2 pointer alongside `index.json` and
    `entity-index.json`.
  - Before Phase 2 updates `v1/registry.capnp.bin` on remote publishes, archive
    an immutable copy at `v1/registry-history/<YYYY-MM-DD>-<sha12>.capnp.bin`.
  - Protect the `registry-history/` prefix from Phase 3 stale-object pruning.
- Choose R2 Cap'n Proto over D1 (aligned with
  [ADR 0009](0009-station-index-partitioned-r2-json.md)):
  - Keeps R2 as the sole snapshot store, avoiding database write limits and
    R2-vs-D1 split-brain across daily refreshes.
  - Reuses the existing Cap'n Proto toolchain for compact binary storage at
    500k+ stops.

## Consequences

- Good: eliminates Git repository bloat and commit-bot complexity for daily
  refreshes.
- Good: native `cue vet` validates metro/agency coverage and uniqueness in
  under a second without Node NDJSON scripts.
- Good: immutable `v1/registry-history/` backups and monotonicity guards protect
  canonical IDs from silent regression.
- Bad: line and station changes are binary rather than plain-text Git diffs and
  require `gtfs-compiler inspect-registry` / `diff-registry` to inspect.
- Bad: updating offline PR fixture seeds requires repacking
  `tests/fixtures/ci-snapshots.tar.gz`.

## Links

- [ADR 0009](0009-station-index-partitioned-r2-json.md)
- [ADR 0010](0010-two-layer-transit-id-architecture.md)

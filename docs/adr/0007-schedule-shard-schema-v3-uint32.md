# 0007. Schedule shard schema v3: widen indices to UInt32

Status: Accepted · Date: 2026-12-14

## TL;DR

- Widen `routeIdx`, `patternIdx`, and `patternStops` from `UInt16` to `UInt32`
  (`SHARD_SCHEMA_VERSION = 3`) before frequent bus feeds turn on.
- Gate Worker reads on `schemaVersion` so cached isolates never fail during
  rollout.
- Cost: slightly larger shards and a coordinated R2 shard recompile.

## Context

- `schemas/schedule_shard.capnp` stores `routeIdx`, `patternIdx`, and
  `patternStops` as `UInt16`.
- `crates/waitgrade-core/src/shard_io.rs` fails with `u16::try_from` when a feed
  exceeds 65,535 stops or patterns.
- Rail and BRT feeds fit within 16 bits, but large municipal bus networks will
  overflow them.

## Decision

- Bump `SHARD_SCHEMA_VERSION` in `crates/waitgrade-core/src/shard_io.rs` to `3`
  and widen those three fields to `UInt32`.
- Gate reads in `WasmShardEvaluator` on `schemaVersion` (or snapshot prefix)
  for safe rollout across warm isolates.
- Emit per-feed byte-size, stop-count, and transfer-edge telemetry from
  `tools/gtfs-compiler`.

## Consequences

- Good: prevents `u16` overflow on large municipal bus networks.
- Good: surfaces shard size and graph telemetry before bus feeds launch.
- Bad: breaking wire format requiring a full R2 shard recompile and fixture
  refresh.
- Bad: marginally larger binary shards from 32-bit index fields.

## Links

- [ADR 0009](0009-station-index-partitioned-r2-json.md)

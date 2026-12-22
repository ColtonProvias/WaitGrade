# 0009. Station index scaling: partitioned R2 JSON over D1

Status: Accepted · Date: 2026-12-14

## TL;DR

- Scale station lookup with two-stage partitioned static R2 JSON (client
  regional split plus 64-bucket server lookup) instead of D1.
- Keeps Worker RAM bounded, scales reads via CDN, and avoids daily write limits
  and R2-vs-D1 split-brain.
- Trade-off: no unscoped global SQL or full-text search over 500k+ stops.

## Context

- Monolithic `v1/index.json` will exceed size caps and Worker isolate memory
  limits once bus feeds reach 50k-250k stops.
- Daily GTFS bus refreshes exceed base database write limits and introduce
  split-brain state between R2 shards and an external database.

## Decision

- Keep R2 as the sole snapshot store across two stages:
  - Stage 1: move browser search to `v1/client-index.json` (`<= 500 KB`),
    `v1/regions/<region>.search.json`, and `v1/geo/<region>.stops.json`.
  - Stage 2: split server lookup into `v1/meta.json` (`< 50 KB`: `feedMeta` and
    `feedGraph`) and 64 hash-sharded `v1/ids/<00..3f>.json` buckets (aligned
    with [ADR 0010](0010-two-layer-transit-id-architecture.md)) with batch
    S3-compatible R2 sync in `scripts/publish-r2.ts`, scoping
    `/api/v1/stations` by `?region=` and pagination.
  - Escape hatch: if future milestones require unscoped global fuzzy search
    over 500k+ stops, add D1 strictly as a derived read-only mirror off the
    `/trip/*` and `/station/*` critical paths.

## Consequences

- Good: keeps Worker RAM under 2 MB at 250k+ stops and scales reads via CDN.
- Good: stays atomic with Cap'n Proto shards via manifest-last R2 publishing.
- Bad: no ad-hoc SQL queries, and `/api/v1/stations` drops unscoped global
  dumps at bus scale.
- Bad: requires batch R2 sync in `scripts/publish-r2.ts` before publishing 64+
  lookup buckets.

## Links

- [ADR 0002](0002-edge-tier-capacity-guardrails.md)
- [ADR 0007](0007-schedule-shard-schema-v3-uint32.md)
- [ADR 0010](0010-two-layer-transit-id-architecture.md)

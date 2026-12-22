# 0010. Two-layer transit ID architecture

Status: Accepted · Date: 2026-12-21

## TL;DR

- Use opaque UUIDv4 IDs encoded in lowercase Crockford Base32 (26 chars) in an
  append-only registry for canonical internal IDs and public URLs.
- Store all human-readable names, operator/line codes, and UN/LOCODE short
  codes strictly as namespaced `(namespace, value)` lookup aliases.
- Mint IDs solely in the Rust compiler using pinned libraries; web and Worker
  runtimes only parse and validate.

## Context

- Current auto-generated station codes truncate GTFS `stop_id` values and sort
  collision suffixes by trip volume, causing live ID swaps across refreshes
  (for example, 53 STM Montreal stations).
- Upstream GTFS `stop_id` rotations break station URLs and flood `/changes`
  with false add/remove churn.
- Global coverage including APAC introduces CJK scripts, unstable
  romanization, homophones, and dense multi-operator station complexes.

## Decision

- Layer 1 (canonical internal ID & URL):
  - UUIDv4 encoded in lowercase Crockford Base32 (26 characters), stored in an
    append-only registry.
  - No ULID/UUIDv7 and no deterministic hashes of mutable GTFS fields.
  - Pinned libraries only (do not hand-roll):
    - Rust: `uuid` (v4) and `data-encoding`
    - TypeScript: `crypto.randomUUID()` and `@scure/base`
  - Minting lives strictly in the Rust compiler; web and Worker code only
    parses and validates.
  - Public entity URLs use canonical IDs with no slugs: `/station/<uuid>`,
    `/agency/<uuid>`, and `/line/<uuid>`.
- Layer 2 (namespaced lookup aliases):
  - Store human-readable names, operator/line codes (e.g., JR `JY01`), and
    UN/LOCODE / short codes (e.g., `USCASVL`, `USSNN-USNUQ`) strictly as
    namespaced `(namespace, value)` aliases pointing to canonical IDs.
  - Preserve legacy slug URLs as `301` redirects via alias lookup.

## Consequences

- Good: entity IDs and URLs never swap or collide across refreshes, scripts, or
  operators.
- Good: clean separation between immutable identity and mutable display metadata.
- Bad: URLs are opaque rather than human-readable slugs.
- Bad: requires migrating `v1/slugs/*` index bucketing to UUID-prefix buckets
  (`v1/ids/<00..3f>.json`) alongside legacy slug `301` redirect maps.

## Links

- [ADR 0004](0004-search-indexing-curated-trips.md)
- [ADR 0009](0009-station-index-partitioned-r2-json.md)

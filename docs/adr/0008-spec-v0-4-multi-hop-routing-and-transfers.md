# 0008. Spec v0.4: multi-hop routing and transfer scoring

Status: Accepted · Date: 2026-12-14

## TL;DR

- Refine multi-hop routing in Spec `v0.4` (narrow direct bypass, honor
  `transfer_type = 1`, 10m Urban slack, missed-connection risk, hop friction,
  and unified `spec.astro`).
- Fixes false transfer rejections on timed connections and low-frequency direct
  bypasses.
- Shifts some live multi-hop grades, so validate with corridor research before
  enabling.

## Context

- `src/data/edge.ts` skips multi-hop whenever `countRaw > 4`, even on `D`/`F`
  direct corridors.
- `tools/gtfs-compiler/src/gtfs.rs` ignores `transfers.txt`
  `transfer_type = 1` timed transfers.
- `crates/waitgrade-core/src/raptor.rs` sets Urban `max_slack_min` to 15m with
  flat hop friction.
- `src/pages/spec.astro` duplicates spec prose and constants from
  `docs/transit_frequency_spec_v0.1.md`.

## Decision

- Narrow the `src/data/edge.ts` direct-trip bypass to Grade `A`/`B` direct
  service only.
- Parse `transfer_type = 1` in `tools/gtfs-compiler/src/gtfs.rs` so guaranteed
  timed transfers skip false `board_buf` rejections and full `P_hub` penalties.
- Tighten Urban `max_slack_min` from `15m` to `10m`, add headway-scaled
  missed-connection risk for tight layovers onto low-frequency second legs, and
  add progressive hop-count friction (1-2 transfers max on Urban).
- Render `src/pages/spec.astro` from shared spec data /
  `docs/transit_frequency_spec_v0.1.md` with zero duplicated constants.

## Consequences

- Good: produces more realistic multi-hop grades and rewards true timed
  connections.
- Good: removes drift between the formal specification and `src/pages/spec.astro`.
- Bad: shifts live multi-hop grades, needing a `/changes` spec-bump note and
  parity re-baseline.
- Bad: penalty weights require empirical corridor tuning before shipping.

## Links

- [ADR 0003](0003-urban-c-cutoff-10-min.md)
- [Transit Frequency Spec](../transit_frequency_spec_v0.1.md)

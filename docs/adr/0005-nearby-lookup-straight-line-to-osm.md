# 0005. Nearby lookup: straight-line in P0, OSM walk-sheds in P1

Status: Accepted · Date: 2026-12-10

## TL;DR

- Sort `/near` by straight-line distance (`0.5 / 1 / 2` mi) with an explicit
  barrier caveat; never fabricate walking minutes.
- Ship precomputed offline OSM pedestrian walk-sheds in P1 alongside PMTiles.
- Address geocoding waits for P1 walk-sheds rather than shipping a half-baked
  stub.

## Context

- Freeways, rail corridors, and rivers turn `Haversine * 1.2` walk estimates
  into dishonest numbers.
- Network-based walk-sheds must scale with station and agency growth.

## Decision

- Sort `/near` results by straight-line distance only and omit `?walk=` access
  times on `/trip/*`.
- Add network-based walk-sheds only once precomputed and verified offline.

## Consequences

- Good: no fabricated walk times; barrier caveat remains honest.
- Good: keeps `/near` lightweight with no WASM evaluation required.
- Bad: straight-line sorting can rank an unreachable station first.
- Bad: P1 takes on an offline OSM pipeline and storage footprint.

## Links

- [ADR 0002](0002-edge-tier-capacity-guardrails.md)

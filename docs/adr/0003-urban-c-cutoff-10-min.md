# 0003. Urban C cutoff locked at 10 minutes for all modes

Status: Accepted · Date: 2026-12-10

## TL;DR

- Hold the `4 / 7 / 10 / 15` min Urban cutoffs strictly across all modes through
  spec v1.0.
- Transit research places the turn-up-and-go boundary at 10 minutes, not 12.
- Many bus routes will grade lower than a bus-only curve would allow.

## Context

- Allowing a looser 12-minute Urban C threshold for buses would undermine
  cross-mode comparability.
- A universal standard loses meaning if every mode gets its own curve.

## Decision

- Keep one global cutoff table with Urban C at `<= 10` min and no bus-only
  relaxation.

## Consequences

- Good: grades stay comparable across modes, cities, and countries.
- Good: defensible in public testimony with cited research.
- Bad: lower bus grades increase misuse risk, mitigated by
  [ADR 0006](0006-anti-weaponization-constructive-framing.md).
- Bad: changing the cutoff later requires a superseding ADR and spec bump.

## Links

- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [Transit Frequency Spec](../transit_frequency_spec_v0.1.md)

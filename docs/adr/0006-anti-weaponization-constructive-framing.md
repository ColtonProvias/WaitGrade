# 0006. Anti-weaponization and constructive grade framing

Status: Accepted · Date: 2026-12-11

## TL;DR

- Low grades must read as "add service", never as "shut it down".
- Minimal relabel (`D` -> Limited, `F` -> Infrequent) plus four guardrails,
  leaving scoring math untouched.
- Copy and invariants stay consistent across every user-facing surface.

## Context

- A government could misread a `D` or `F` grade as proof a route failed and cut
  it.
- Grades measure scheduled frequency convenience, not demand or route viability.
- Cutting service must never improve a rollup metric.

## Decision

- In `src/design-system/tokens.ts` (`GRADE_META`), label `D` as Limited
  ("Check times") and `F` as Infrequent ("Plan ahead"). `A`, `B`, `C`, and
  `—` are unchanged.
- Rank `—` (No service) strictly below `F` everywhere; `.scale-key` and `/spec`
  state this explicitly.
- Show rollup medians alongside coverage counts and the `—` share.
- Log removed routes and `F -> —` drops as Service Loss / Downgrade events.
- Show a one-line improvement cue on `D`/`F` trips pointing toward quantified
  next-grade actions.
- Repeat one boundary sentence stating what grades measure (and do not measure)
  on `/about`, `/spec`, testimony quotes, print footers, and `/agency/*`
  footnotes.

## Consequences

- Good: honest math with framing that points toward improving service.
- Good: cutting routes cannot game a better rollup grade.
- Bad: framing copy must stay synchronized across roughly six surfaces.
- Bad: softer labels may read as less urgent to some advocates.

## Links

- [ADR 0001](0001-advocacy-links.md)
- [ADR 0003](0003-urban-c-cutoff-10-min.md)

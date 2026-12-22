# 0002. Edge tier capacity guardrails

Status: Accepted · Date: 2026-12-10

## TL;DR

- Keep static, precompiled, `/near`, and simulator paths lightweight on base
  edge compute limits (under 10 ms CPU per request).
- Move to higher edge compute tiers only when dynamic Range-RAPTOR or
  frequent-bus traffic requires additional headroom.
- Track CPU and memory budgets per route to keep the platform sustainable.

## Context

- WaitGrade runs as a public good designed for minimal operational overhead.
- Asset-first R2 snapshots keep most routes lightweight without external KV or
  database dependencies.
- Multi-hop routing and bus-scale shards can exceed base per-request CPU limits.

## Decision

- Design primary paths to stay under 10 ms CPU per request.
- Escalate edge compute tier capacity only when dynamic routing workloads
  genuinely require the headroom, not prematurely.

## Consequences

- Good: predictable resource posture with a clear upgrade trigger.
- Good: architecture stays static-first and cache-friendly by default.
- Bad: CPU regressions must be measured to detect when the trigger fires.
- Bad: base limits constrain where heavy dynamic features can run.

## Links

- [ADR 0009](0009-station-index-partitioned-r2-json.md)

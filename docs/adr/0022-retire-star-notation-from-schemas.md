# 0022. Retire `★` Notation from Schemas and Wire Contracts

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

[ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md) replaced the
visual `★` glyph on grade tiles with the `1C-Underline` bottom accent bar.
However, `★` remained embedded inside the `DisplayGrade` enum (`A★`–`F★`),
JSON snapshots, `/badge/custom.svg` query parameters, and the OG font atlas.
That forced callers to strip `★` strings to recover the base letter or infer
24/7 status.

## Decision

Retire `★` completely across data schemas, evaluators, badge routes, and UI
helpers as a clean break (zero compatibility parsing):

- **`DisplayGrade`** contains only `"A" | "B" | "C" | "D" | "F" | "—"`.
- **24/7 status is an explicit boolean** (`is247`, `wd247`, `we247`,
  `directIs247Weekday`, `directIs247Weekend`, `before247`, `after247`) on Rust
  DTOs, generated TypeScript types, JSON snapshots, and UI/rendering helpers.
- **`/badge/custom.svg`** accepts `?wd_247=1` and `?we_247=1` (also `true` /
  `yes`) instead of `A★` values.
- **UI and OG rendering** consume explicit booleans and render the
  `1C-Underline` bottom bar per
  [ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md); plain text
  uses `formatGradeText(grade, is247)` (`"A (24/7)"`).
- **OG font atlas** drops the five `★` glyph entries.
- **`normGrade` / `base_letter_rank_str`** reject `★` and `*` suffixes outright.

## Consequences

- Zero string parsing or regex stripping to separate grade letter from 24/7
  service eligibility.
- Existing `DisplayGrade` JSON values without explicit `*_247` booleans default
  to `false` under `serde(default)`.
- External callers embedding `/badge/custom.svg` with `wd=A★` must switch to
  `wd=A&wd_247=1`.
- Accepted [ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md)
  remains unchanged; this record completes its schema-level retirement.

# 0020. Unified frequency metric (`H_eff`) and SI-safe units

Status: Accepted · Date: 2026-12-29

## TL;DR

- Unify all public surfaces on **effective spacing (`H_eff`)** (Option B);
  restrict `E[wait] = H_eff / 2` (`avg wait`) to formula definitions only.
- Remove numeric `subCaption` from `56px` hero and `44px` Math modal `1:1`
  grade tiles (B2), keeping tiles pure letter + `1C-Underline`.
- Lock SI-safe units (`min`, `hr`, `m`, `km`), rounding rules (`#265`), bare
  linear scale ticks, and CI enforcement (`scripts/check-unit-conventions.ts`).

## Context

- [ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md) §5–§7 split
  surfaces between expected wait (`E[wait]`, e.g., `~4.2m avg`,
  `~12 min avg wait`) and effective headway (`H_eff`, e.g., `0–30m+`), forcing
  riders to mentally double or halve numbers across the same page.
- Using bare `m` for minutes collides with SI meters (`m`) used in distances
  (`330 m`, `walk_min` formulas) and breaks unit clarity alongside `km`.
- Mixed rounding (some surfaces printing `12.4 min` where others printed
  `12 min`) caused precision drift (`#265`), and inline `subCaption` text inside
  `56px`/`44px` grade tiles duplicated adjacent metrics (`#202`).
- This ADR amends and supersedes
  [ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md) §5 (tile
  `sub-caption`), §6 (scale header and bare ticks), and §7 (Trip OG PNG caption)
  without editing ADR 0014.

## Decision

### 1. Canonical Public Metric (`H_eff`, Option B)

- Report **effective spacing (`H_eff`)** on all public surfaces: web pages,
  tables, badges, OpenGraph PNGs, print briefs, and simulator deltas.
- Restrict `E[wait] = H_eff / 2` (`avg wait`) strictly to mathematical
  derivation surfaces: `TripMathDialog` Step 3, `/methodology` Step 4, and
  `/spec` formula definitions.

### 2. Defensible Plain-English Phrasing

- Never use cryptic `eff.` abbreviation in prose or unqualified
  `"Every ~X min"` on potentially uneven schedules.
- Full cue (prose, callouts, OG PNGs): `~10 min effective spacing`.
- Short cue (compact rows, deltas, cards): `~10 min effective`.
- Pre-labeled context (`headway-scale.ts` header, table headers
  `Weekday effective` / `Weekend effective`, SVG badge `wd_sub`/`we_sub`):
  `~10 min` or `10 min`.
- Explanatory legend / footnote copy: `"Effective spacing equals how often
  vehicles run when evenly spaced; uneven gaps raise it."`

### 3. Pure `1:1` Square Grade Tiles (B2)

- Remove numeric `subCaption` text from `56px` hero tiles and `44px` Math modal
  tiles so every `1:1` tile renders strictly the letter grade plus its optional
  `1C-Underline` 24/7 bar.
- Eliminates triple-repetition next to adjacent readout labels and resolves
  hero-tile clipping/alignment drift (`#202`).

### 4. Focused SI-Safe Units (`src/core/units.ts`)

- **Minutes (`min`):** Always use spaced lowercase `min` (e.g., `10 min`,
  `~4.2 min`); never use `m` for minutes.
- **Rounding (`#265`):** Display values `< 10` to 1 decimal place
  (e.g., `4.2 min`, `9.1 min`) and values `≥ 10` as integers (e.g., `10 min`,
  `31 min`). Exact unrounded `H_eff` still governs grade cutoffs.
- **Hours (`hr`):** Pair lowercase `hr` with `min` when formatting spans or
  durations (e.g., `1 hr 5 min`, `2 hr`, `18 hr`, `17.5 hr`).
- **Spaced operators:** Put a single space after comparison operators
  (`≤ 10 min`, `> 15 min`, `< 20 km`).
- **Length (`m`, `km`):** Reserve `m` strictly for meters (e.g., `330 m`); use
  lowercase spaced `km` for kilometers (e.g., `1.7 km`, `12 km`).
- **Linear scale track:** Declare the metric and unit once in the header (e.g.,
  `Urban scale · < 20 km · effective spacing (min)`) and plot bare numeric
  ticks (`0`, `4`, `7`, `10`, `15`, `30+`).
- **Scope boundary:** Keep this wave focused on SI-safe unit syntax; defer
  geo-locale `km (mi)` display switching and `/near` metric radii to `#267`.

### 5. Mechanical CI Enforcement

- Enforce unit formatting conventions via `scripts/check-unit-conventions.ts`
  (`npm run lint:units`), wired into `npm run lint`.

## Consequences

- Good: riders see one consistent metric (`H_eff`) across every page, table,
  badge, OG card, and print brief—no mental ×2/÷2 conversion.
- Good: unambiguous SI units eliminate `m` (minutes vs. meters) collisions and
  enforce uniform rounding (`#265`).
- Good: pure `1:1` tiles (`B2`) fix `#202` and keep hero/modal badges legible
  and aligned.
- Bad: visual snapshots, OG renderers, and unit-formatting call sites must
  migrate to `src/core/units.ts`.
- Bad: geo-locale `km (mi)` formatting and `/near` metric radii stay deferred to
  `#267`.

## Links

- [ADR 0003](0003-urban-c-cutoff-10-min.md)
- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [ADR 0014](0014-brand-theme-notation-and-grade-tile-standard.md)
- [UX and Visual Design Spec](../design/ux-and-visual-design-spec.md)
- [Transit Frequency Spec](../transit_frequency_spec_v0.1.md)

# 0014. Brand theme, notation, and grade-tile standard

Status: Accepted · Date: 2026-12-22

## TL;DR

- Lock the `AC-3 — Civic Slate` DaisyUI v5 light/dark theme, crisp architectural
  radii (`2px`/`2px`/`3px`), zero shadows, and `WaitGrade W + Datum` mark.
- Retire `★` from grade tiles in favor of `1C-Underline` (proportional bottom
  bar for 24/7 service) and adopt `2B · Context-Adaptive` day-type labels.
- Standardize on one reusable `1:1` square grade tile, a strictly linear headway
  scale track, `29/25/20/13/7` departure ticks, and `1200x630` OpenGraph cards.

## Context

- [ADR 0011](0011-daisyui-v5-design-system-and-theme-architecture.md) adopted
  DaisyUI v5 themes without locking the concrete palette, radii, or brand mark.
- Legacy `★` suffixes (`A★`–`F★`) read as praise or awards on low-grade
  (`D`/`F`) 24/7 owl services, conflicting with
  [ADR 0006](0006-anti-weaponization-constructive-framing.md).
- Mixed `WD`/`WE` shorthand on main pages forces casual riders to decode labels,
  while divergent HTML and SVG grade tiles caused vertical drift and uneven
  centering across `micro`–`hero` sizes.
- Implementation of these locked standards in code is tracked for Wave B2
  (`#25`).

## Decision

### 1. Theme (`AC-3 — Civic Slate`), Radii, and Grade-Decoupled Chrome

- Configure DaisyUI v5 with
  `@plugin "daisyui" { themes: light --default, dark --prefersdark; }`,
  `--depth: 0; --noise: 0;` (zero `box-shadow`), and crisp radii
  (`--radius-box: 2px; --radius-field: 2px; --radius-selector: 3px; --border:
  1px;`).
- Light theme (`default: true; color-scheme: light;`):
  - Surfaces and ink: `--color-base-100: #FDFDFC`, `--color-base-200: #F3F4F6`,
    `--color-base-300: #E5E7EB`, `--color-base-content: #111827`, muted
    `#4B5563`, hairline `#D8DCE2`, rule `#374151`.
  - Chrome: `--color-primary: #1F2937` (`#FFFFFF`),
    `--color-secondary: #374151` (`#FFFFFF`), `--color-accent: #4338CA`
    (`#FFFFFF`), `--color-neutral: #1F2937` (`#F9FAFB`).
- Dark theme (`prefersdark: true; color-scheme: dark;`):
  - Surfaces and ink: `--color-base-100: #101318`, `--color-base-200: #181D24`,
    `--color-base-300: #252C36`, `--color-base-content: #F3F4F6`, muted
    `#9CA3AF`, hairline `#2B3340`, rule `#4B5563`.
  - Chrome: `--color-primary: #334155` (`#F8FAFC`),
    `--color-secondary: #27303D` (`#F3F4F6`), `--color-accent: #A5B4FC`
    (`#101318`), `--color-neutral: #E5E7EB` (`#101318`).
- Reserve chromatic color strictly for A–F frequency grades; keep buttons,
  active tabs, and chrome within neutral slate/ink tokens.
- WCAG 2.2 AA grade palette (light / dark):
  - `A`: `#00723A`/`#FFFFFF` · `#34D399`/`#042116`
  - `B`: `#005EA5`/`#FFFFFF` · `#60A5FA`/`#06172B`
  - `C`: `#D99400`/`#111827` (tick `#B47800`) · `#F5B82E`/`#140E00`
  - `D`: `#B04500`/`#FFFFFF` · `#F08B43`/`#1C0B00`
  - `F`: `#B91C1C`/`#FFFFFF` · `#F26464`/`#1F0505`
  - `—`: diagonal hatch `#F3F4F6`/`#CFD4DC` + `#1F2937` ·
    `#181D24`/`#303946` + `#D1D5DB`, dashed border.
- Layout rhythm: borderless `--color-base-200` tonal wells with `1px` hairline
  dividers (no nested boxes), `12px` mobile outer gutter, single-row 6-cell Home
  scale strip so real corridor grades appear above the fold on `320px`, and
  `>= 44px` mobile touch targets.

### 2. Brand Mark (`WaitGrade W + Datum`)

- Wordmark `WaitGrade` stays unchanged.
- Canonical square mark (`viewBox="0 0 28 28"`, `rx="2"`), omitting any top
  headway ticks:
  - Centered symmetric geometric `W`:
    `M6.2 7.5L9.8 18L14 9.5L18.2 18L21.8 7.5`, `stroke-width="2.75"`,
    `stroke-linecap="square"`, `stroke-linejoin="miter"`.
  - Third-color datum baseline: `x="5.5" y="20.8" width="17" height="2.4"
    rx="0.5"`.
- Contrast-safe datum ink (`>= 3.0:1`): `#A5B4FC` on dark tiles (`#1F2937` /
  `#252C36`), `#4338CA` on light inverted badge tiles (`#E5E7EB` / `#FFFFFF`),
  and `datum = fg` in one-color monochrome print.

### 3. 24-Hour Service Indicator (`1C-Underline`)

- Retire `★` (`A★`–`F★`) from all visual grade tiles.
- Mark 24/7 services with `1C-Underline`: a bottom bar inside the `1:1` square
  tile footprint matching foreground ink, horizontal inset `~16–18%`, and
  proportional thickness (`~10%` of square side, min `2px`: `20px -> 2px`,
  `24px -> 2.5px`, `30px -> 3px`, `44px -> 4px`, `56px -> 5px`).
- Preserves `0.0px` Station table column drift and full-size letterforms across
  color and monochrome print.
- Pair with legend cue (`Underline = 24/7 service`) and `"24/7"` in `aria-label`
  and plain-text descriptions.
- Keep legacy `★` strings cleanly scoped to the Wave B2 data/API migration
  boundary rather than changing existing API schemas in this ADR.

### 4. Day-Type Label Policy (`2B · Context-Adaptive`)

- Spell out `Weekday` / `Weekend` (and `Daily` when condensed) on all WaitGrade
  site surfaces (`Home`, `Trip`, `Station`, OpenGraph cards, print briefs).
- Reserve `WD` / `WE` strictly for `micro` / `compact` external `/badge/*.svg`
  embeds, always providing full `"Weekday"` / `"Weekend"` in `aria-label`.
- Edge cases:
  - `Weekday — / Weekend F` renders `"Weekends only"` (never Weekend Cliff).
  - `Weekday D / Weekend —` renders `"Weekdays only"`.
  - `Weekday — / Weekend —` renders `"No service"` (never `"Daily —"`).

### 5. Reusable `1:1` Square Grade Tile and Optical Centering

- Use one canonical `1:1` square grade tile component everywhere (`Home`,
  `Trip`, `Station`, badges, Trip OG, Station OG); never stretch grade tiles
  into wide rectangular banners.
- HTML cap-height centering: `line-height: 1` with `text-box-trim: trim-both;
  text-box-edge: cap alphabetic;` plus calibrated fallback offset.
- SVG cap-height centering: `dominant-baseline="alphabetic"` with
  `y = boxCenterY + fontSize * 0.355` (`|top_gap - bottom_gap| <= 1px` across
  `20px`, `24px`, and `30px` tiles).
- Render `~4.2m avg` sub-caption inside both HTML and inline SVG `hero` (`56px`)
  tiles with matched vertical spacing.

### 6. Linear Headway Scale Track

- Plot a strictly linear headway axis per distance tier labeled with the active
  scale tier (`Urban scale · < 20 km` `0–30m+`, `Regional scale · 20–100 km`
  `0–45m+`, `Inter-City scale · 100–550 km` `0–120m+`, `Long-Distance`
  `0–240m+`).
- Draw cutoff tick marks extending only below the bar, labeled with exact tier
  cutoff minutes and WCAG AA grade letters centered inside each zone.
- Place `Weekday` and `Weekend` callouts side by side on a single top row
  (horizontal overlap-shift only; never stacked vertically and no tall stems),
  colored to match each grade (never purple) with a compact downward triangle
  touching the bar edge at its exact linear coordinate.
- Omit redundant upgrade-cue prose beneath the scale track.

### 7. Schedule-Bar Departure Ticks and `1200x630` OpenGraph Cards

- Individual departure-tick heights (`bar y=10..42`, baseline `y=40`):
  `A = 29px (y1=11)`, `B = 25px (y1=15)`, `C = 20px (y1=20)`,
  `D = 13px (y1=27)`, `F = 7px (y1=33)`.
- Trip OG (`1200x630`): `AC-3` Civic Slate, `Crisp 2px`, `W + Datum` mark,
  canonical `1:1` square `Weekday`/`Weekend` tiles with plain-English wait
  captions (e.g., `~12 min avg wait`, zero `eff.` jargon), labeled dual
  `Weekday` and `Weekend` real departure-tick bars, and `waitgrade.org` scope
  footer per [ADR 0006](0006-anti-weaponization-constructive-framing.md).
- Station OG (`1200x630`): same canonical `1:1` square grade tiles under aligned
  `WEEKDAY` / `WEEKEND` column headers, hub routes grouped by distance tier,
  dashed `—` plus `* Weekends only` footnote where applicable, and
  `waitgrade.org` scope footer.

## Consequences

- Good: cohesive civic identity across light/dark web, embeds, print briefs, and
  OpenGraph link previews with zero drop shadows and WCAG 2.2 AA contrast.
- Good: eliminates award-like `★` confusion on low-grade 24/7 services and keeps
  Station table columns strictly aligned.
- Good: consistent `1:1` square tiles and linear headway tracks cut visual noise
  for casual riders and advocates on `320px` phones.
- Bad: Wave B2 (`#25`) must migrate existing CSS tokens, HTML/SVG badge parity,
  `schedule-bar.ts` tick heights, OG renderers, and visual snapshot baselines.
- Bad: legacy `★` grade strings remain at the API/data boundary until Wave B2
  completes serialization migration.

## Links

- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [ADR 0011](0011-daisyui-v5-design-system-and-theme-architecture.md)
- [UX and Visual Design Spec](../design/ux-and-visual-design-spec.md)

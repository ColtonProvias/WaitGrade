# WaitGrade — Unified UX & Visual Design Specification (`v0.3 → v1.0`)

> **Note:** [ADR
> 0011](../adr/0011-daisyui-v5-design-system-and-theme-architecture.md) and
> [ADR 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md) lock
> the DaisyUI v5 `AC-3 — Civic Slate` theme, `Crisp` radii, `W + Datum` logo
> mark, `1C-Underline` 24/7 indicator, `2B` day-type labels, `1:1` square grade
> tiles, linear headway scale track, `29/25/20/13/7` schedule-bar ticks, and
> `1200x630` OpenGraph card standard. [ADR
> 0020](../adr/0020-unified-frequency-metric-and-si-units.md) amends ADR 0014
> §5–§7: all public surfaces report effective spacing (`H_eff`), `56px`/`44px`
> `1:1` tiles drop numeric `subCaption` (B2), and units follow SI-safe `min`,
> `hr`, `m`, and `km`. [ADR
> 0022](../adr/0022-retire-star-notation-from-schemas.md) completes retirement
> of `★` from schemas, badge query params, and UI helpers in favor of explicit
> 24/7 booleans and the `1C-Underline` bar.

**Owner:** Cold-Start Rider & Product/UX Review, synthesized against
WaitGrade PRD v1 and `ColtonProvias/WaitGrade`.

**North Star Vision:** *A world where people don't have to worry about when
their ride is coming, just where they're going.*

**North Star Mission:** *Empower the public to advocate for more convenient
public transit.*

**Verification Status:** Visually audited across all 15 rendered desktop
(`1280×900`), mobile (`320×800`), and US Letter `@media print` mockups + 1
full refinement round (`#25` → `#29`, `#31`) + verified `scrollWidth ===
320`, `page_count === 1`, and zero `<44px` new touch controls.

---

## 1. Visual Design Tokens, CSS Rules & Stylelint Compliance

WaitGrade's Swiss porcelain-enamel grammar extends
`src/design-system/tokens.ts`, `src/styles/global.css`, `src/styles/pages.css`,
and `src/styles/islands.css` with zero drop shadows, zero cockpit sliders, and
strict editorial neutrality.

### 1.1 Color, Typography & Shape Tokens

- **Surfaces & Keylines:** `#fff` cards (`.web-card`), `#f8fafc` page/nested
  ground (`--bg-page`), `#f1f5f9` subtle wells (`--bg-subtle`), `#cbd5e1` /
  `#e2e8f0` hairlines, `#768496` interactive control borders
  (`--border-control`), `#0b0d10` protective stamp keylines.
- **Locked Target Theme (`ADR 0014`, Wave B2 `#25`):** `AC-3 — Civic Slate`
  DaisyUI v5 light/dark themes (`#FDFDFC`/`#F3F4F6`/`#E5E7EB` light;
  `#101318`/`#181D24`/`#252C36` dark), `--depth: 0; --noise: 0;`,
  grade-decoupled neutral chrome, and the `WaitGrade W + Datum` square mark.
- **Radii (`Crisp`):** `2px` panels/cards/boxes (`--radius-box`), `2px`
  buttons/inputs (`--radius-field`), `3px` `1:1` square grade tiles/badges
  (`--radius-selector`), `1px` keylines (`--border`). (Replaces legacy `0px`
  panel tokens in Wave B2 `#25`.)
- **Typography:** Self-hosted `Atkinson Hyperlegible Next` (UI/prose) +
  `Atkinson Hyperlegible Mono` (`font-variant-numeric: tabular-nums` via
  `.mono`) on all headways, trip counts, deltas, timestamps, and citation
  strings.
- **Grade Palette & C-Grade Contrast Guarantees:**

| Grade / Token | Solid Tile (`bg` / `fg`) | Soft Card (`soft` / `softText` / `border`) | Chart / Distribution Bar Stroke on `#fff` |
| :---- | :---- | :---- | :---- |
| **`A`** (Great) | `#007a3d` / `#fff` | `#f0f9f4` / `#065f46` / `#a7f3d0` | `#007a3d` |
| **`B`** (Good) | `#005ea5` / `#fff` | `#f0f7fc` / `#1e40af` / `#bfdbfe` | `#005ea5` |
| **`C`** (Solid) | `#e5a000` / `#0b0d10` (`~9.5:1`) | `#fffbeb` / `#92400e` (`~7.1:1`) / `#fde68a` | **`#b47800`** (`>= 3.4:1` graphical contrast) |
| **`D`** (Limited) | `#b54700` / `#fff` | `#fff7ed` / `#9a3412` / `#fed7aa` | `#b54700` |
| **`F`** (Infrequent) | `#c41e22` / `#fff` | `#fef2f2` / `#991b1b` / `#fecaca` | `#c41e22` |
| **`—`** (No Service) | `var(--wg-none-hatch)` / `#0f172a` | `#f8fafc` / `#334155` / `#cbd5e1` | `#64748b` |

### 1.2 Stylelint, ESLint & Source-Order Rules (`src/styles/**/*.css`)

All CSS additions MUST pass WaitGrade's `.stylelintrc.json` and
`eslint.config.mjs` gates:

1. **Alphabetical CSS Properties:** Every declaration block MUST list CSS
   properties alphabetically (e.g., `align-items`, `background`, `border`,
   `display`, `gap`, `padding`).
2. **3-Char Hex & Kebab-Case Selectors:** Use `#fff` (never `#ffffff`),
   lowercase hex, and kebab-case class names matching `selector-class-pattern`.
3. **Zero Type-Qualified Selectors:** Write `[data-has-pins='1']` (never
   `html[data-has-pins='1']`) and `.planner-target-details` (never
   `details.planner-target-details`).
4. **Scoped Stamp Flex Guard:** Scope `.stamp` width protection to
   `.line-zone-card .stamp, .agency-metric-stack .stamp,
   .agency-mobile-metric-box .stamp { align-self: flex-start; width:
   fit-content; }` so `.mode-pill` in `src/design-system/icons.ts` stays
   unaffected.
5. **CSS Cascade Order (`@media print`):** Because `BaseLayout.astro` imports
   `global.css` *before* `islands.css`, consolidated print overrides MUST live
   at the bottom of `islands.css` (setting `.trip-body-wrap { padding: 0; }`,
   `.trip-answer-card { break-inside: auto; }`, `.has-active-sim
   .trip-improvement-cue`, `.has-active-sim .trip-sched-section { display: none;
   }`).
6. **Astro Inline Script (`index.astro`):** Use `const` (never `var`) and a
   non-empty `catch` block (`eslint-plugin-astro`).
7. **TSX Inline Styles:** Only `--*` CSS custom properties (e.g.,
   `--line-color`, `--seg-weight`) in `.tsx` `style` attributes.

---

## 2. Progressive Discovery, Simplicity Cuts & Neutrality Contract

### 2.1 `Delete → Update → Extend → Replace → Add` UI Ledger

| Action | Target Surface(s) | Progressive Discovery / Anti-Clutter Rule |
| :---- | :---- | :---- |
| **Delete / Omit** | Header nav, `/`, `/trip/*`, Drawer, `@media print`, `P1` `/compare` | Keep `.calm-nav-links` at 3 links (`Stations`, `Agencies`, `About`) — omit `/near` or `/compare` top-nav clutter. Omit maps on `/` and empty `WatchlistStrip` banners when 0 pins exist. Never auto-prompt GPS on load. Never fabricate `Haversine × 1.2` walk minutes in `P0`, never fold walk distances into letter grades, and omit `?walk=&from=` injection on `/trip/*`. Omit drag-and-drop timetable editors, multi-slider cockpits, and operating-cost calculators in Simulator. Hide badge style dropdowns inside collapsed Zone 2 (`ShareEmbedDrawer`). Omit 4-column blank pickers and radar charts on `/compare`. |
| **Replace** | `/trip/*` default period wall (`TripTierView.tsx:550–645`) | Replace the always-open 6-window period grid with the 3-card **Lifestyle Readout** (`9–5 Commute`, `Midday & Errands`, `Weekends & Late Night`), tucking the raw 4+2 windows inside `<details class="trip-periods-details">` (`"All 6 time-of-day windows"` + `"Show ▸"`). |
| **Update** | `tokens.ts`, `index.astro`, `about.astro`, `spec.astro`, `TripTierView.tsx`, `GradeExplainerSection.tsx`, `ShareEmbedDrawer.tsx`, `AgenciesDirectory.tsx` | Update `GRADE_META` `D` (`Limited`) & `F` (`Infrequent`), `.scale-key` (`—` strictly below `F`), and Interpretation Scope copy on `/about` & `/spec`. Keep `/` hero subtitle `<= 2` lines desktop (`<= 3` lines at `320px`). Consolidate `/trip/*` top utility row to 3 single-row buttons (`Pin`, `Share`, `Save PNG`). Rename `"Planner / Advocate target"` → `"What-If Schedule Simulator · How to reach [Next]"` and `"Share, Cite & Embed Badge"` → `"Use This Evidence — Cite, Share & Act"`. Add `"Agency Report Card →"` link on `/agencies` cards. |
| **Extend** | `TripLookup.tsx`, `TripTierView.tsx`, `schedule-bar.ts`, `StationLineCard.tsx`, `@media print` | Extend `.tl-tabs` to 3 tabs (`Trip` \| `Station` \| `Near Me`). Add neutral 1-line `.trip-improvement-cue` on `D`/`F` trips linking down to simulator fixes. Tag SVG `NO TRAINS` pills with `.sched-gap-pill` (hidden `< 420px`). Extend `.line-rail` with dashed `4.5,4.5` skip-stop spines and dashed `#475569` part-week rings. Extend `@media print` for 1-page Letter/A4 briefs with interpretation footer. |
| **Add** | `WatchlistStrip.tsx`, `/near` (`NearExplorer.tsx`), `/location/*` `LocationScorecard.tsx`, `/agency/[feedId]`, `/line/[feedId]/[lineSlug]` | Add zero-CLS `localStorage` Watchlist on `/`, client-side WASM straight-line `/near` explorer, prerendered City Transit Scorecard on `/location/*`, and Spec §2 Level 3 agency/line report cards. |

### 2.2 Editorial Neutrality, Dual Advocacy Separation & Constructive Framing Guardrails

- **100% Mathematical:** All grade tiles, `/badge/*.svg`, `/og/*.png`,
  `/embed/*`, `/near` nearby-station cards, `/location/*` scorecards, `/line/*`
  strip maps, and `?sim=` counterfactual deltas (`Δ effective spacing`, `±N`
  trips) stay
  strictly factual — zero slogans, exclamation marks, or campaign links.
- **Schedule-Scarcity Labels & `— < F` Hierarchy (Founder Decision #6):** `D`
  (`Limited`) and `F` (`Infrequent`) describe schedule scarcity imposed on
  riders rather than route viability; `—` (`No service`) ranks strictly below
  `F`, and `.trip-improvement-cue` on `D`/`F` trips points directly to What-If
  levers so low grades read as upgrade targets rather than shutdown triggers.
- **Anti-Gaming Rollups & Interpretation Boundary:** Agency/city distributions
  always stay paired with evaluated coverage counts and `—` shares (`/agency/*`,
  `/location/*`), `P1-2` diffs classify removed routes or `F → —` drops as
  **Service Loss / Downgrade**, and `/about`, `/spec`, Testimony quotes, Print
  Brief footers, and `/agency/*` footnotes carry the 1-sentence scope note
  (*"WaitGrade measures scheduled frequency convenience for riders—not ridership
  demand or route viability..."*).
- **Separated Action Bridge (`"Use This Evidence"` Zone 3 & `/agency/*`):**
  Official transit board submission links (`publicCommentUrl`, slate pill
  `OFFICIAL AGENCY CHANNEL`) and independent transit riders' coalitions
  (`riderAdvocacyUrl` + mandatory `riderAdvocacyLabel`, amber pill `INDEPENDENT
  ADVOCACY (NON-AFFILIATED)` with explicit non-affiliation copy) render strictly
  in Zone 3 beneath `"WHERE TO SUBMIT THIS DATA"`.

---

## 3. Verified Visual Specifications & Mockup Gallery

> **Note:** Sections covering Waves 8–10 and P1 show target layouts alongside
> shipped foundations. [ADR
> 0022](../adr/0022-retire-star-notation-from-schemas.md) retires `★` from
> schemas and UI helpers in favor of explicit 24/7 booleans and the
> `1C-Underline` bar per [ADR
> 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md).

### 3.1 `/` Calm Hero & Zero-CLS `WatchlistStrip` (`P0-3`, `P0-4`)

- **Serene Cold-Start (`0` pins):** `.watchlist-slot { display: none; }` (`0px`
  height, `0.000` CLS). `.tl-tabs` exposes `Trip` (default), `Station`, and
  `Near Me` (`role="tablist"` with `ArrowLeft`/`ArrowRight`/`Home`/`End`).
- **Grade Scale Strip (`.scale-strip`):** Uses the minimal schedule-scarcity
  label update (`D Limited · Check times`, `F Infrequent · Plan ahead`) and
  explicitly notes in `.scale-key` that `—` (`No service`) ranks strictly below
  `F`.
- **`Near Me` Tab:** Single-row input (`label="Neighborhood, ZIP, or landmark"`,
  `text-overflow: ellipsis`, lazy-loading `v1/geo/index.json` +
  `<region>.places.json` only on tab focus) + click-only `Use my location`
  button (`3`-decimal quantized `~110 m` coords). Helper line reads `"Find
  nearby
  stations (straight-line distance) & transit convenience across 10 metros"`
  with `"Find Nearby Stations"` CTA; hero subtitle stays `<= 3` lines at `320px`
  (`font-size: 0.875rem; line-height: 1.4` below `400px`).
- **Zero-CLS Watchlist (`>= 1` pin):** `<head>` `<script is:inline>` reads
  `wg_watchlist_v1` (max `12` items) and sets `data-has-pins="1"`
  (`[data-has-pins='1'] .watchlist-slot { display: block; margin-top: 14px;
  min-height: 92px; }`). Card links stay full-row `<a>` elements in browse mode
  (no nested `×`), switching to `44×44px` `Remove` / `Clear all` controls under
  `Edit`.
- **Area Pin Data Honesty:** A pinned `near` item MUST store and render the best
  nearby stop's real `wdGrade` / `weGrade` (e.g., `WD B | WE C`, subtext `Near
  Me · Best of 4 stops ≤ 0.5 mi`) — never a synthetic `DAILY` grade or
  fabricated walk time. Conditional `fetch('/api/v1/changes')` shows
  `.change-pill` (`WE Grade ↓ this week`) only on changed slugs.

### 3.2 `/near` Nearby Stations Explorer (`P0-3` Straight-Line; OSM Walk-Sheds Deferred to `P1-3`)

- **Strict Crow-Flies Honesty:** Never fabricate walking minutes from `Haversine
  × 1.2` (`72 m/min`) because US freeway-median stations, rail tracks, rivers,
  and missing sidewalks frequently turn short crow-flies gaps into 30–45 min
  walks. Left metadata zone displays dashed Swiss straight-line distance chips
  (`.near-dist-chip`, e.g., `0.2 mi (330 m) straight-line`, `max-width: 100%`
  wrapping safely at `320px`); right grade zone shows `WD/WE` or `DAILY` badge +
  effective spacing cue (`~4.2 min Weekday · ~7.8 min Weekend` from
  `GeoStopEntry.wdHEff`/`weHEff`). Distance never tints or alters transit letter
  grades.
- **Top Bar & Pedestrian Barrier Caveat:** Straight-line radius switch (`0.5 mi`
  [default `800 m`] \| `1 mi` \| `2 mi`), mode pills via `mode-filter.ts` (shown
  only when `>= 2` modes exist), and optional `"Going somewhere? (optional
  hub)"` input (`placeholder="Destination hub..."`). Persistent
  `.near-scope-note` clearly warns that highways, rail tracks, rivers, or
  missing sidewalks can make the actual walk much longer and to check a walking
  map before relying on a nearby stop.
- **Action Semantics:** Each stop card pairs `Station departures →`
  (`/station/[slug]`) with an optional outbound `"Walking route ↗"`
  OpenStreetMap directions link when exact GPS coordinates are used, plus either
  canonical `/trip/[o]/[d]` (`"Plan trip →"`, zero fake `?walk=`) when a
  destination is selected, or `<button type="button" class="near-plan-btn">Plan
  trip from here</button>` (`>= 44px` on mobile) that smooth-scrolls to
  `#near-dest` with an `"Origin: {stop}"` context chip when no destination is
  chosen yet.

### 3.3 `/trip/*` Lifestyle Readout, Representative Journey & Quick Actions (`P0-4`)

- **`< 5s` Hero + Improvement Lever Cue + 3-Card Lifestyle Readout:** Top
  utility bar (`.trip-quick-actions.no-print`) fits 3 single-row buttons (`Pin`
  [`>= 44×44px`], `Share` via `navigator.share` w/ clipboard fallback, `Save
  PNG` to `/og/trip/...png?service=...`) on one row at `320px`. Weekday/Weekend
  cards render schedule-scarcity labels (`Limited` for `D`, `Infrequent` for
  `F`), and whenever `WD` or `WE` is `D` or `F`, a neutral 1-line
  `.trip-improvement-cue` appears directly beneath `.trip-split-tiles`
  (*"Infrequent weekend schedule — reaching D (≤ 15 min) or C (≤ 10 min) is
  modeled below via re-spacing or additional trips."*). Directly below,
  `.trip-lifestyle-grid` (`3` cols desktop, `1` col `<= 820px`) answers
  real-life convenience:
  1. **9–5 Commute:** Worse of `amPeak` / `pmPeak` (`displayGradeRank`),
     fallback `summary.weekdayGrade`.
  2. **Midday & Errands:** `weekdayPeriods.midday` (`"No midday service ·
     Peak-only route"` when `—` while peaks run).
  3. **Weekends & Late Night:** Combines `summary.weekendGrade`,
     `weekdayPeriods.evening`, and Sunday span (`1C-Underline` `24/7` indicator
     per [ADR 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md)
     or `Weekend Cliff` pill).
- **Canonical `Weekend Cliff` Predicate (`src/core/tiers.ts` &
  `line_eval.rs`):** Uses **base letter rank** (`wdBase !== '—' && (weBase ===
  '—' || gradeRank(wdBase) - gradeRank(weBase) >= 2)`), eliminating false alarms
  on `B (24/7) → C` while catching `C → D (24/7)`, `C → F`, and `D → —`.
  (`Weekday — / Weekend F` renders `"Weekends only"`, never `"Weekend Cliff"`.)
- **Raw 6-Window Progressive Disclosure:** `<details class="formula-box
  trip-periods-details">` starts collapsed with crisp summary `"All 6
  time-of-day windows"` + `"Show ▸"` (no multi-line wrapping at `320px`) and
  carries `.no-print`. `JourneyBreakdown` keeps showing real station-to-station
  transit legs and curated `transfers.cue` hub walks (`accessWalk`/`egressWalk`
  integration waits for verified OSM `P1-3` walk-sheds).

### 3.4 `/trip/*` What-If Schedule Simulator (`?sim=`) & `"Use This Evidence"` Drawer (`P0-1`)

- **Collapsed-First Simulator (`GradeExplainerSection.tsx`):** `<details
  class="planner-target-details">` starts closed unless `?sim=` is active;
  summary keeps `Reach {next}` inside `.no-wrap`.
- **Discrete Presets (`0 ms` Worker CPU):** `role="radiogroup"` with `Baseline`,
  `Re-space Existing Fleet` (`even` — preserves excised owl trips untouched
  inside `excisedWindow` so `deltaTrips === 0`), `+1 Widest Lull` (`fill1`),
  context-aware `Match Weekday` (`match`) or `Close Evening Cliff` (`eve`), and
  up to `2` tier-matched clockface buttons (`c10`/`c15`/`c20`/`c30`/`c60`).
- **Live Comparison Stage:** Headline `.trip-header-badge` and
  `.trip-split-tiles` NEVER change. Inside `.sim-stage`, plain-English kicker
  (`SIMULATED · MATCH WEEKDAY`, never raw `?sim=` tokens in the badge label)
  sits beside `[CURRENT]` → `[SIMULATED]`, tabular `.mono` deltas
  (`Δ Effective`, `Trips`, `Weekend Cliff: Resolved`), stacked before/after
  `riderScheduleBarSvg` (`uid` `sim_before_*` / `sim_after_*`, `.sched-gap-pill`
  hidden `< 420px`, `06:00`/`18:00` axis ticks hidden `<= 360px` on both
  simulator and main schedule axes), and consistent prose (`"consistent C
  service all week"` matching `[WD C | WE C]`). Below `480px`, `.sim-stage`
  flattens horizontal borders/padding so `320px` bars retain full legibility.
- **3-Zone `"Use This Evidence"` Drawer (`ShareEmbedDrawer.tsx`):**
  - **Zone 1 (Open):** Deduplicated `.share-actions-bar` (`Print Testimony
    Brief`, `Download Share Card (PNG)`, `Share`, `Export CSV`) above the 2
    visible reference snippets (`Link` + `Copy URL` and `Testimony` + `Copy
    Testimony`, with the copied Testimony including the 1-sentence
    interpretation boundary noting that eliminating service drops a corridor to
    `—` below `F`).
  - **Zone 2 (Collapsed Sub-Drawer):** `<details class="share-embed-subdrawer">`
    (`"Badge, SVG & Markdown/HTML Embed"`) housing
    Surface/Lockup/Size/Service/Condense controls and Markdown/HTML snippets.
  - **Zone 3 (Civic Bridge):** `WHERE TO SUBMIT THIS DATA` cleanly separates
    `OFFICIAL AGENCY CHANNEL` (`publicCommentUrl`) and `INDEPENDENT ADVOCACY
    (NON-AFFILIATED)` (`riderAdvocacyUrl` + required `riderAdvocacyLabel`),
    enforcing `min-height: 44px` on `.share-civic-link` at `<= 768px`.

### 3.5 1-Page Print Testimony Brief (`@media print`)

- **Single-Page Budget (`@page { margin: 8mm 10mm; size: auto; }`):**
  `beforeprint`/`afterprint` listeners temporarily expand
  `.planner-target-details`, while `.no-print` hides `.trip-lookup-bar`,
  `.trip-quick-actions`, `.trip-periods-details`, `.sim-preset-controls`,
  `.sim-actions-bar`, `.planner-target-chevron`, `.trip-compare-block`,
  `.trip-card-actions`, `.trip-day-switch`, `.share-drawer`, and (when a
  simulator preset is active) `.has-active-sim .trip-improvement-cue` and
  `.has-active-sim .trip-sched-section`.
- **Print-Only Masthead & Footer:** Top masthead (`WAITGRADE SCHEDULE EVIDENCE
  BRIEF · SPEC v0.3` + snapshot dates); 3-column `.trip-lifestyle-grid`;
  full-width `width: 100%; height: auto` SVG bars (**never** constrain
  `max-height` on print SVGs, keeping `00:00–24:00` ticks 100% aligned); `1px
  solid #334155` B\&W-safe tile borders; bottom boxed `REPRODUCIBLE SPEC v0.3
  TESTIMONY & SIMULATION RECORD` carrying the counterfactual metrics, neutral
  interpretation boundary (*not ridership demand or route viability; eliminating
  service drops to `—` below `F`*), canonical/`?sim=` URL, and scale key —
  verified at `page_count === 1`.

### 3.6 `/location/[locationSlug]` City Transit Scorecard (`P0-2`)

- **Prerendered Static Scorecard (`src/core/scorecard.ts`, `0 ms` CPU):** Sits
  between `.loc-header` and `<LocationStationList />`.
- **Components:** `City median hub` badge (`standard`, `lockup="none"`, sorting
  `—` strictly below `F`) + `% A–C` WD/WE (`% A–B`) paired with evaluated
  station coverage counts & `—` shares, `Weekday | Weekend` toggleable
  `.agency-grade-bar` (`#b47800` C-contrast bar), `Copy summary`, `"Check an
  address →"` (`/near`), and 2-column spotlight (`Top Car-Lite Hubs` max 3 vs.
  `Biggest Weekend Drops` max 3, suppressed cleanly when `< 4` stations, with
  `>= 44px` touch rows on `<= 768px`).

### 3.7 `/agency/[feedId]` & `/line/[feedId]/[lineSlug]` Level 3 Equity Cards (`P0-2`)

- **`/agency/[feedId]` (`AgencyReportView.tsx`):** 3 KPI cards (`Lines Evaluated
  · N indexed stations`, `Median Hubs / Floor`, `Weekend Cliff Lines`),
  `.agency-grade-bar` (`"Share of stations by weekday grade · — marks part-week
  halts"`, zero internal hex codes in copy, `—` count pinned explicitly), filter
  chips (`All lines`, `Weekend Cliffs`, `Equity Spread ≥ 2`), sort `<select>`
  defaulting to `Worst All-Stops Floor` (`—` strictly below `F`), desktop table
  - `< 720px` mobile cards (`&nbsp;→` bound on titles, `>= 44px` touch height),
  `< 5%` flag-stop + neutral scope interpretation footnote (*"Grades measure
  scheduled frequency convenience—not ridership demand or route viability;
  removing an F route drops riders to — (No service)."*), and Zone 1/3
  `ShareEmbedDrawer`.
- **`/line/[feedId]/[lineSlug]` (`LineStripMap.tsx`):** 3-zone header (`Major
  Hubs 75th`, `All-Stops Floor 10th`, `Spec §2 Direction & Floor Rule`),
  branch/view/day controls (`WD | WE` vs. `WD | Sat | Sun`), desktop horizontal
  SVG strip map (`>= 720px`) + universal vertical `.line-rail` spine derived
  from the **exact same visible stop & `skipBefore` array** (`diff > 1` dashed
  `4.5,4.5` spine + `skip N`, solid `#0b0d10` rings vs. dashed `#475569`
  part-week rings, SVG diagonal `<pattern>` hatch on `—` tiles, `>= 9.5px`
  labels), and collapsed `ShareEmbedDrawer` at bottom.

### 3.8 `P1` Continuity Surfaces (`/embed/*`, `/compare`, `PMTiles`, `/changes`)

- **Chromeless `/embed/*` (`P1-3`):** Zero header/footer/advocacy links, `1px
  solid var(--border-mid)`, `0px` panel radius, optional `?surface=dark`, `32px`
  bottom provenance bar, plus `"Embed Card"` preview tab on `/design`.
- **`/compare` Matrix (`P1-3`):** Opens directly to 3 curated `?ids=` presets
  (*"Same Trips, Different Grade"*, *"Weekday B → Weekend Cliff"*, *"Rail vs.
  Frequent Bus"*), switching below `640px` to a paired 2-up comparison with
  quick slot swapper.
- **`PMTiles` Map & Offline OSM Walk-Sheds (`P1-3`):** Lazy-loaded only on
  toggle (`List | Map` on `< 900px`); Swiss porcelain palette (`#f8fafc` ground,
  `#cbd5e1` streets, `#005ea5` overlays, `GRADE_META` + `#b47800` pins).
  Upgrades `/near` from crow-flies distances to precomputed offline OSM
  pedestrian-network `5/10/15 min` walk-sheds (surfacing freeway, rail-corridor,
  and river barrier gaps alongside real walking times).
- **`/changes` Archive Horizon (`P1-2`):** Segmented `7-Day Log | vs 3 mo | vs 6
  mo | vs 1 y` backed by prune-safe `archive/YYYY-MM/summary.json`, muted
  `Temporary
  Detour (<14d)` slate pills excluded from red downgrade alerts by default, and
  explicit `Service Loss / Downgrade` categorization when routes are removed or
  drop `F → —` so service cuts never read as network upgrades.

---

## 4. Accessibility, `320px` Ergonomics & Empty/Degraded States

### 4.1 Accessibility & Contrast Guarantees (`WCAG AA+` / `axe-core = 0`)

- **Touch Targets (`@media (max-width: 768px), (pointer: coarse)`):** Every
  interactive button, tab, switch segment, drawer action, spotlight hub row,
  agency line title, and Zone 3 civic link enforces `min-height: 44px;
  min-width: 44px;`; `<input>` / `<select>` hold `font-size: max(1rem, 16px)`.
  *(Implementation note: keep `.calm-nav-link` padding balanced at `<= 360px`.)*
- **Live Announcements (`aria-live="polite"`):** Simulator preset changes
  announce old → new grade, effective spacing, and `±N` trips; Agency/Line sorts
  announce visible count; `Pin` and clipboard actions use
  `useClipboardFeedback`.
- **High Contrast & Reduced Motion:** `@media (forced-colors: active)` enforces
  `1px solid canvastext` borders on simulated badges, dashed spines, detour
  pills, and `highlight` active states.

### 4.2 Empty, Edge & Degraded States Matrix

| Condition | Surface(s) | Exact UX Behavior |
| :---- | :---- | :---- |
| **`1C-Underline` (24/7)** | All `1:1` grade tiles, Lifestyle Pill #3 | Bottom accent bar proportional to square tile size (`~10%`, min `2px`) per [ADR 0014](../adr/0014-brand-theme-notation-and-grade-tile-standard.md); pure letter + underline (no numeric `subCaption`) per [ADR 0020](../adr/0020-unified-frequency-metric-and-si-units.md); pair with legend cue (`Underline = 24/7 service`) and `"24/7"` in `aria-label` (replaces `★` per [ADR 0022](../adr/0022-retire-star-notation-from-schemas.md)). |
| **`—` (Zero Service)** | All tiles, Watchlist, Strip Map | Diagonal hatch + `—`; ranks strictly below `F`. Never condense `WD — / WE —` into `DAILY —`; label `WD — / WE F` `"Weekends only"` (no cliff). |
| **Unconnected O–D** | `/trip/[o]/[d]` | Keep `noindex`; state cross-metro separation or link origin `/location/*` and `/near`. |
| **Empty Metro Radius** | `/near` | Distinguish from uncovered cities; offer 1-click `"Expand to 1 mi"` / `"Expand to 2 mi"` + link closest stop outside radius. |
| **Uncovered ZIP / Area** | `/near`, `TripLookup` | *"WaitGrade doesn't index transit in {label} yet."* Link `/explore` + `/agencies`. |
| **Denied / Failed GPS** | `TripLookup`, `/near` | Explicit click only; `PERMISSION_DENIED` shows inline `role="status"` note and returns focus to text input. |
| **Blocked / Full Storage** | `/`, `PinPlaceButton` | `try/catch` everywhere; `0px` Watchlist if blocked; polite `aria-live` note on `Pin` or at `12`-item cap. |
| **Offline API Failure** | `/`, `/near` | Watchlist keeps cached pins (omits change pills); `/near` shows `.index-load-error` with `Retry` (`44px`). |
| **Small City (`< 4` stops)** | `/location/*` | Suppress 2-column spotlight; keep median badge + distribution bar above list. |

---

## 5. Defects Caught & Resolved During Visual Mockup Audit

Every defect below was caught via direct visual inspection of rendered PNGs and
Playwright DOM telemetry, resolved, and re-verified on refreshed PNGs:

1. **CRITICAL — Print 24h SVG Axis Misalignment
   (`print_testimony_brief_page1.png`):** `max-height: 27px` on `.sim-bars-stack
   svg` shrank `.svg-fluid` proportionally to `~59%` width (`24:00` bar edge
   stopped over `16:00` on `.sched-axis`). **Fix:** Removed `max-height` in
   `@media print` (`width: 100%; height: auto;`) and hid
   `.planner-target-chevron`, achieving edge-to-edge `00:00–24:00` alignment
   inside `page_count === 1`.
2. **`320px` Simulator Nested Padding & `NO TRAINS` Smudge
   (`trip_simulator_drawer_mobile320.png`, `trip_lifestyle_mobile320.png`):**
   Four nested card borders compressed the SVG bar to `~208px` wide (`18px`
   tall), turning `NO TRAINS` into a `~4px` blob. **Fix:** Flattened
   `.sim-stage` padding/side borders below `480px`, hid `.sched-gap-pill` (`NO
   TRAINS` text box) below `420px`, and aligned `06:00`/`18:00` tick hiding (`<=
   360px`) across both `.sim-stage` and `.trip-sched-section`.
3. **Cross-Spec `/trip/*` Chrome Alignment (`trip_simulator_drawer_*.png` vs.
   `trip_lifestyle_*.png`):** Unified quick actions to 1-row `Pin` / `Share` /
   `Save PNG`, shortened period drawer summary to `"All 6 time-of-day windows"`
   - `"Show ▸"` (fixing 4-line wrap + orphan caret), wrapped `Reach D` in
   `.no-wrap`, replaced raw `?SIM=WE:MATCH` badge kicker with `SIMULATED · MATCH
   WEEKDAY`, changed prose `"DAILY C"` to `"consistent C service all week"`
   matching `[WD C | WE C]`, and removed duplicate `Copy Testimony` / `Copy
   Link` buttons from Drawer Zone 1.
4. **Watchlist Area Grade Honesty & Subtitle Line Count (`home_lookup_*.png`):**
   Replaced synthetic `DAILY B` on `94110 · Mission District` with best stop's
   true `WD B | WE C`, and tightened `<= 400px` hero subtitle to `<= 3` lines
   (`height = 58.8px`).
5. **Unclipped `320px` Inputs & `>= 44px` Touch Targets
   (`home_lookup_mobile320.png`, `near_results_mobile320.png`,
   `location_scorecard_mobile320.png`, `agency_hubs_mobile320.png`):** Added
   `text-overflow: ellipsis` + concise defaults/placeholders, fixed `Pin`
   (`w=43px` → `>= 44px`), `.loc-spotlight-row` (`h=19px` → `>= 44px`),
   `.agency-line-title` (`h=16px` → `>= 44px`), `.share-civic-link` (`h=20px` →
   `>= 44px`), and converted `"Plan trip from here"` without destination from
   fake `→` link into `<button type="button" class="near-plan-btn">`.
6. **Agency Copy Jargon & Line Strip Map Consistency (`agency_hubs_desktop.png`,
   `line_strip_map_desktop.png`):** Removed dev jargon `"C uses #B47800 contrast
   bar"` → `"Share of stations by weekday grade · — marks part-week halts"`;
   bound `&nbsp;→` on agency titles; unified horizontal SVG strip and vertical
   spine list to the exact same 8-stop / `skipBefore` model; added SVG diagonal
   `<pattern>` hatch on `—` strip tiles; bumped SVG sub-labels to `>= 9.5px`;
   and rendered collapsed `ShareEmbedDrawer` at bottom of `/line/*`.
7. **Post-Audit Honesty Fix — Crow-Flies Distance vs. Fabricated Walk Times
   (`near_results_*.png`, `trip_lifestyle_*.png`):** In US cities, freeways,
   tracks, and rivers routinely turn a 100 m straight-line gap into a 30–45 min
   walk. Replaced `Haversine × 1.2` `N min walk` chips and `?walk=&from=`
   injection
   with dashed `.near-dist-chip` (`0.2 mi (330 m) straight-line`, wrapping
   safely without overflow at `320px`), `0.5 mi | 1 mi | 2 mi` radius controls,
   pedestrian-barrier caveat copy, and clean `.near-summary-actions` wrapping
   (`Closest distance` `<select>` fixed from `scrollWidth=342` → `320`).
   Deferred real walk-sheds to offline OSM routing in `P1-3`.
8. **Post-Audit Constructive Grade Framing (`home_lookup_*.png`,
   `trip_lifestyle_*.png`, `trip_simulator_drawer_*.png`,
   `print_testimony_brief_page1.png`, `agency_hubs_*.png`):** Replaced
   judgmental `"Inconvenient"`/`"Poor"` wording with `"Limited"`/`"Infrequent"`,
   clarified `—` (`No service`) < `F` in `.scale-key`, added the 1-line
   `.trip-improvement-cue` below `.trip-split-tiles` (hidden in `@media print`
   under `.has-active-sim` to avoid duplicate print prose), and added the
   neutral interpretation sentence to Testimony snippets, the 1-page Print Brief
   footer, and `/agency/*` footnotes — re-verified at `scrollWidth === 320`,
   `small_targets=[]`, and `page_count === 1`.

---

## 6. Three End-to-End Real User Journeys (Verified)

1. **Journey (a) — Mobile Cold-Start (`320px`): *"Can I rely on transit near my
   address?"***
   - Rider opens `/` (`home_lookup_mobile320.png`, `0px` Watchlist, zero map/GPS
     prompt) → taps `Near Me` tab → enters `94110` or taps `Use my location` →
     views `/near` (`near_results_mobile320.png`: dashed `0.2 mi (330 m)
     straight-line` chips cleanly separated from `WD B | WE C` badges + barrier
     caveat) → taps `Plan trip from here` / selects destination hub → reads
     `/trip/*` (`trip_lifestyle_mobile320.png`) in `< 5s` via the 2 headline
     tiles + 3-card Lifestyle Readout (`9–5 Commute B`, `Midday & Errands C`,
     `Weekends & Late Night F` + `Weekend Cliff`).
2. **Journey (b) — Returning Watchlist Rider Noticing a Weekend Drop:**
   - Rider who previously tapped `Pin` returns to `/`
     (`home_lookup_desktop.png`) → synchronous `<head>` check paints `SAVED
     PLACES (3)` with `0.000` CLS and surfaces red pill `WE Grade ↓ this week`
     on `Embarcadero → 12th St Oakland` via `/api/v1/changes` → taps through to
     `/trip/*` → sees `Grade changed ↓ this week` + `Weekend Cliff (WD C → WE
     F)` → opens `Why WE F` → tests `Match Weekday` (`?sim=we:match`).
3. **Journey (c) — Advocate Printing a 1-Page `?sim=` Testimony Brief + Civic
   Comment:**
   - Advocate activates `Match Weekday` (`?sim=we:match`) inside `What-If
     Schedule Simulator` (`trip_simulator_drawer_desktop.png`), seeing
     `-7.6 min effective`, `+61 Sun / +49 Sat`, `Weekend Cliff: Resolved`, and
     aligned
     before/after 24h bars → clicks `Print 1-Page Brief` → produces crisp 1-page
     Letter sheet (`print_testimony_brief_page1.png`, full-width aligned 24h
     SVGs, auto-expanded counterfactual, reproducible `Spec v0.3` testimony +
     `?sim=` URL) → opens `Use This Evidence` Zone 1 to copy the neutral
     `Testimony` quote and Zone 3 to submit via `OFFICIAL AGENCY CHANNEL` (`BART
     Board Public Comment Portal ↗`) or `INDEPENDENT ADVOCACY (NON-AFFILIATED)`
     (`Seamless Bay Area ↗`).

# WaitGrade — Product Requirements (v1)

## TL;DR

- Riders can't tell how convenient transit is where they live, and advocates

  lack evidence they can reproduce.

- P0 ships what-if fixes, testimony briefs, line/agency/city report cards, a

  nearby-station lookup, and rider-friendly readouts.

- Vision, mission, and strategy live in WaitGrade mission and strategy; locked

  decisions live in ADRs 0001–0009.

Status: Draft · Type: PRD · Scope: P0 in detail, P1/P2 one line each

Related:

- North Star: WaitGrade mission and strategy
- [ADR 0001](../adr/0001-advocacy-links.md) · [ADR

  0002](../adr/0002-edge-tier-capacity-guardrails.md) · [ADR
  0003](../adr/0003-urban-c-cutoff-10-min.md)

- [ADR 0004](../adr/0004-search-indexing-curated-trips.md) · [ADR

  0005](../adr/0005-nearby-lookup-straight-line-to-osm.md) · [ADR
  0006](../adr/0006-anti-weaponization-constructive-framing.md)

- [ADR 0007](../adr/0007-schedule-shard-schema-v3-uint32.md) · [ADR

  0008](../adr/0008-spec-v0-4-multi-hop-routing-and-transfers.md) · [ADR
  0009](../adr/0009-station-index-partitioned-r2-json.md)

## 1. Problem

### Riders can't judge transit convenience

- Today WaitGrade works like a station-to-station dictionary for fixed-route

  rail.

- Everyday riders think in addresses, neighborhoods, and ZIP codes, not stop

  codes.

- An effective-wait figure doesn't tell a rider whether a trip fits their 9–5,

  errands, or Sunday.

- Riders have no light way to come back when their trip's grade changes.
- On mobile, riders can't share a grade in one tap.

### Advocates lack evidence

- What-if fixes exist only as collapsed static bullets; nobody can try a fix and

  share it.

- No one-page printable brief exists for public hearings.
- Stations and agencies are summarized by their *best* line, which hides

  neglected outer stops.

- No line-level or agency-level report cards exist (Spec §2 Level 3 is unbuilt).
- City pages are flat lists with no citywide summary.
- Low grades can be misread as "shut this route down" instead of "add service"

  ([ADR 0006](../adr/0006-anti-weaponization-constructive-framing.md)).

## 2. Goals and Non-Goals

### Goals

- G1: Let any rider find the nearby stations and grades for an address, ZIP,

  neighborhood, or GPS fix.

- G2: Turn every low grade into a fix someone can try, plus a shareable link and

  printable evidence.

- G3: Grade lines, agencies, and cities by their weakest stops as well as their

  strongest.

- G4: Turn grades into plain real-life readouts (commute, errands, weekends/late

  night).

- G5: Give riders return hooks and sharing with no account.
- G6: Let search engines index curated trips without opening the whole long tail

  ([ADR 0004](../adr/0004-search-indexing-curated-trips.md)).

- G7: Keep primary paths within the approved hosting budget ([ADR

  0002](../adr/0002-edge-tier-capacity-guardrails.md)).

### Non-Goals

- No live countdowns, trip routing, or vehicle-tracking maps.
  - WaitGrade measures structural schedule convenience and complements trip

    planners.

- No opaque 0–100 composite score.
- No looser grading for buses; grading thresholds stay as locked ([ADR

  0003](../adr/0003-urban-c-cutoff-10-min.md)).

- No logins, accounts, cookies, or server-side personal data.
- No walk times in P0; nearby lookup shows straight-line distance only ([ADR

  0005](../adr/0005-nearby-lookup-straight-line-to-osm.md)).

- Walk time, fares, and advocacy copy never change a headline grade.
- No 24/7 live real-time ingestion; observed audits are bounded offline batches

  (P2).

- No judgment on ridership demand, whether a route should exist, or shutdowns

  ([ADR 0006](../adr/0006-anti-weaponization-constructive-framing.md)).

- Browser extension deferred to P2; not in P0 or P1.
- Bus coverage deferred to P1 pilot; P0 runs on existing feeds.

## 3. User Flows

### Personas

- **Everyday rider / mover** (Maya, Devon): apartment hunters, daily commuters,

  parents checking weekends.

  - Job: "Can I live car-lite from this address on Tuesday afternoons and Sunday

    mornings?"

- **Riders' union / advocate** (coalition organizer): prepares board testimony.
  - Job: "Prove where timetables underserve riders and find the cheapest

    schedule fix."

- **Local journalist / editor** (beat reporter): covers budgets and service

  cuts.

  - Job: "Catch schedule erosion fast and compare agencies on deadline."
- **Planner / civic technologist**: audits drafts and builds housing or campus

  tools (served mainly in P2).

### Flow A — Rider lookup (P0-3, P0-4)

1. Rider opens `/` and enters a ZIP, neighborhood, or address, or taps "Near

   Me".

2. `/near` lists the closest stations within 0.5 / 1 / 2 mi straight-line.

- Each row shows the distance (e.g., "0.2 mi (330 m) straight-line") next to the

  WD / WE grades.

- A caveat warns that highways, tracks, rivers, or missing sidewalks can make

  the real walk much longer.

- When GPS is used, an optional "Walking route ↗" link opens OpenStreetMap.

1. Rider picks a destination and lands on the canonical `/trip/*` page.
2. The "How This Fits Real Life" strip shows 9–5 Commute, Midday & Errands, and

   Weekends & Late Night.

- A "Weekend Cliff" tag appears when weekends grade far below weekdays.

1. Rider taps "Pin" to save the station, trip, or area on this device.
2. On a later visit, `/` shows pinned places and flags any grade change since

   the last refresh.

3. Rider taps "Save PNG" or Share to send the grade card.

### Flow B — Advocate testimony (P0-1, P0-2)

1. Advocate opens a `/trip/*` page graded D, F, or —.
2. A one-line, neutral cue under the grade tiles points to the what-if

   simulator.

3. Advocate tries a fix:

- "Re-space existing trips (base edge tier fleet)", or
- presets: "Match Weekday on Sunday", "Close Evening Cliff", "Fill Widest Lull",

  clockface 10/15/20/30 min.

1. The page shows the before/after WD \| WE grades, the change in effective

   wait, ±N trips/day needed, and an updated departure strip.

2. Advocate copies the `?sim=` link and a neutral testimony paragraph.
3. Advocate clicks "Print Testimony Brief" for a one-page evidence sheet.
4. In "Use This Evidence", advocate follows links to the agency's comment portal

   and local riders' union ([ADR 0001](../adr/0001-advocacy-links.md)).

5. Advocate opens `/agency/*` to show the line's All-Stops Floor next to its

   Major Hubs grade.

### Flow C — Journalist comparison (P0-2; P1 extends)

1. Reporter opens `/agency/*`, sorted by All-Stops Floor.
2. Reporter spots lines where hubs grade C but outer stops grade F or WE —.
3. Reporter opens `/line/*` to see per-stop WD / WE tiles on the line strip map.
4. Reporter opens `/location/*` for the citywide grade distribution, median

   WD/WE, and "Biggest Weekend Cliffs".

5. Reporter exports the agency table as CSV and copies a neutral city summary.
6. P1 adds: comparisons against 3m / 6m / 1y ago, regional change feeds, embeds,

   and `/compare`.

### Advocacy flywheel

- Discovery: neighborhood search, `/near`, city scorecards, and share cards

  bring riders in.

- Fluency: riders learn what their grades mean, e.g., "my weekday B is F on

  Sunday".

- Bridge: "Why F?" leads to the simulator, the brief, and the advocacy links.
- Evidence: advocates and reporters cite agency/line floors; schedule refreshes

  record real fixes.

## 4. Acceptance Criteria — P0

### P0-1: What-If Schedule Simulator & Print Testimony Brief

- Simulator
  - Re-spacing and every listed preset update the WD \| WE grades, the change in

    wait, ±N trips, and the departure strip with no page reload.

  - Simulated grades use the same grading math as headline grades, bit for bit.
  - The simulator runs entirely in the browser, with no extra server compute.
- Permalinks
  - Reloading a `?sim=` link reproduces the same simulated grades and trip

    counts.

  - The canonical URL stays the clean trip URL, without simulator parameters.
- Print brief
  - "Print Testimony Brief" yields one page: current vs. simulated grades, worst

    gaps, schedule snapshot dates, and a citation URL.

  - The brief stays on one page even with the interpretation sentence and an

    active simulation.

- Advocacy links
  - "Use This Evidence" shows the agency comment portal and labeled riders'

    union links when configured ([ADR 0001](../adr/0001-advocacy-links.md)).

  - Configured advocacy links must be valid https URLs.
  - Grade cards, badges, simulator output, and embeds carry no advocacy copy.
- Framing
  - Grade labels and the ranking of — follow [ADR

    0006](../adr/0006-anti-weaponization-constructive-framing.md).

  - A neutral improvement cue appears only when WD or WE is D or F.
  - `/about`, `/spec`, testimony text, and the print footer carry the

    interpretation-boundary sentence from [ADR
    0006](../adr/0006-anti-weaponization-constructive-framing.md).

- Accessibility
  - All simulator controls work by keyboard.
  - Grade changes are announced to screen readers.
  - Automated accessibility checks report zero violations.

### P0-2: Line / Agency Report Cards & City Scorecards

- Coverage
  - Every active feed has an `/agency/*` page with a Major Hubs and All-Stops

    Floor grade for each line.

  - Rare special-event stops are left out of the floor but still appear on the

    line strip map.

- Agency page
  - Lines rank by Hubs and Floor.
  - The page shows worst Weekend Cliffs, peak-vs-midday skew, and station equity

    spread.

  - The page offers a CSV export and the advocacy links.
- Line page
  - `/line/*` shows a strip map with WD / WE tiles per stop.
  - The map shows skip-stop and part-week service.
- City page
  - `/location/*` opens with a grade distribution bar, the number of stations

    evaluated, and median WD/WE.

  - It lists "Top Car-Lite Hubs" and "Worst Weekend Drops".
  - It offers a copyable neutral city summary.
- Rollup integrity ([ADR

  0006](../adr/0006-anti-weaponization-constructive-framing.md))

  - — ranks below F in every table, floor, and rollup.
  - Every distribution and median shows its station/line coverage counts and the

    share of —.

  - Removing a low-frequency route never raises an agency or city summary.
- Reliability
  - Unknown agencies or lines return a clear not-found page.
  - Outdated slugs redirect to the canonical URL.

### P0-3: Nearby Stations Lookup & Curated Search Indexing

- Lookup
  - ZIP, neighborhood, address, and GPS input all reach `/near` results.
  - Results sort by straight-line distance; radius choices are 0.5 / 1 / 2 mi,

    default 0.5 mi.

  - When nothing falls inside the radius, the page shows the nearest stations

    outside it.

- Honesty ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md))
  - The product shows no walk time anywhere in P0.
  - Distance is labeled "straight-line" and kept apart from transit grades.
  - Distance never changes a grade letter.
  - The pedestrian-barrier caveat is always visible on `/near` and in the "Near

    Me" tab.

  - Picking a destination opens the canonical `/trip/*` URL with no walk

    parameters.

- Public API
  - The nearby-lookup API returns the same straight-line results as `/near`.
  - Other sites can call it directly from the browser.
- Search indexing ([ADR 0004](../adr/0004-search-indexing-curated-trips.md))
  - The sitemap lists only static pages, location/agency/line/station pages, and

    featured trips.

  - Featured trips are indexable and canonical.
  - Every other trip pair is marked noindex, follow.
- Performance
  - First lookup on a mid-range phone feels instant; the bootstrap download

    stays small as coverage grows.

### P0-4: Lifestyle Readout, Watchlist & Share

- Lifestyle Readout
  - Three pills (9–5 Commute, Midday & Errands, Weekends & Late Night) come only

    from existing period grades.

  - "Weekend Cliff" appears when the weekend base grade is ≥ 2 letters below

    weekday, or is —.

  - Readouts never change the headline WD/WE grades.
  - Edge cases are covered: `—`, 24/7 underline (`is247`), `B (24/7) → C`, and
    curated corridors.
- Watchlist
  - "Pin" works on station, trip, and `/near` pages, with no account.
  - Pins are stored only on the user's device; no cookies or server-side

    storage.

  - `/` shows pinned places and flags any that changed in the latest refresh.
  - `/` renders with zero layout shift when storage is empty or blocked.
- Share
  - "Save PNG" downloads the grade card for the trip or station.
  - Native Share appears only where the device supports it.

## 5. Acceptance Criteria — P1 / P2

### P1 (Next)

- P1-1 Frequent Bus Pilot: ≥ 500 frequent bus corridors/hubs graded in 3–5

  metros under the same thresholds ([ADR
  0003](../adr/0003-urban-c-cutoff-10-min.md)), after capacity scaling ([ADR
  0007](../adr/0007-schedule-shard-schema-v3-uint32.md), [ADR
  0009](../adr/0009-station-index-partitioned-r2-json.md)), with no rail
  regressions.

  - Bus routes qualify by objective frequency (≥ 45 weekday trips per direction,

    or ≤ 15 min daytime headways), never by a "Rapid" marketing label.

  - Opposite-side bus stops pair correctly, with zero false cross-street merges.
- P1-2 Accountability Archive: `/changes` and `/agency/*` compare against 3m /

  6m / 1y ago, with 100% monthly retention.

  - Schedules lasting under 14 days are labeled Temporary Detour / Construction

    and don't trigger downgrade alerts.

  - Removing a route or stop, or F → —, is labeled Service Loss ([ADR

    0006](../adr/0006-anti-weaponization-constructive-framing.md)).

  - Each region gets its own change feed alongside the global feed.
- P1-3 Embeds, Compare, Map & Walk-Sheds: `/embed/*` can be framed by any site,

  but other pages can't be framed.

  - `/compare` shows up to 4 corridors, lines, or agencies side by side, rebuilt

    from the URL alone.

  - `/near` adds a map and real 5/10/15-min walk-sheds that respect barriers

    ([ADR 0005](../adr/0005-nearby-lookup-straight-line-to-osm.md)).

### P2 (Later)

- P2-1 Spec v1.0 & Planner CLI: Spec v1.0 published with API stability

  guarantees ([ADR 0003](../adr/0003-urban-c-cutoff-10-min.md)), after Spec v0.4
  multi-hop refinements ([ADR
  0008](../adr/0008-spec-v0-4-multi-hop-routing-and-transfers.md)).

  - The CLI grades a draft schedule locally against the current one and outputs

    Hubs/Floor deltas and CSV.

- P2-2 Scheduled vs. Observed: 5–10 flagship corridors show a scheduled vs.

  observed grade from bounded 7-day offline audits.

- P2-3 Homes Extension & Bus Wave 2: a read-only extension shows WD \| WE and

  nearby distances on listing pages, without sending data off the device beyond
  the lookup.

  - Wave 2 adds NYC, Toronto, DC, and Philadelphia buses, plus peer metros.

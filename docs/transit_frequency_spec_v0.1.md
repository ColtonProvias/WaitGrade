# WaitGrade — Transit Frequency Grading Standard (v0.4)

> **Status:** v0.4 Specification (reference engine: Rust `waitgrade-core`
> / `waitgrade-wasm` + Cap'n Proto v2, calibrated per
> [ADR 0013](adr/0013-transfer-realism-direct-dominance-and-reserved-rail.md);
> public metric and SI-safe units per
> [ADR 0020](adr/0020-unified-frequency-metric-and-si-units.md))
> **Scope:** Fixed-route public mass transit (rail, metro, light rail, BRT,
> bus, ferry)
> **Project Identity:** `WaitGrade` (`waitgrade.org`)

---

## 1. Overview & Design Principles

**WaitGrade** is an open specification and public advocacy standard that grades
fixed-route transit frequency on a universal **`A–F`** scale. It is designed to
be backed by an automated GTFS-to-web evaluation tool so riders, journalists,
planners, and advocates can inspect real-world service quality at a glance and
push agencies toward reliable all-day frequency.

### Core Principles

1. **Universal `A, B, C, D, F` Legibility:** Uses strictly the five standard
   academic letter grades (`A`, `B`, `C`, `D`, `F`) so any member of the public
   immediately understands what a rating means without learning a bespoke scale.
2. **Mode-Agnostic Evaluation:** Applies uniformly across all fixed-route mass
   transit—heavy rail, metro/subway, light rail/tram, regional/commuter rail,
   inter-city/high-speed rail, BRT, local/regional/inter-city buses, and
   ferries. Riders experience waiting time, not rolling-stock classification.
3. **Aspirational Yet Realistic:** `A` represents great, genuinely achievable
   service seen on leading networks today; `C` represents a dependable baseline;
   and `D`/`F` visibly expose peak-only commuter schedules, hourly service, and
   weekend service cliffs.
4. **Anti-Gaming by Design:** Peak-hour-only express bursts, bunched departures,
   and overtaken slow trains cannot inflate the grade.

---

## 2. Units of Evaluation (3 Zoom Levels)

Because transit riders experience trips between stops—while transit agencies
and the public often talk about whole lines or individual stations—**WaitGrade**
defines **Origin–Destination (O–D) Pairs** as the atomic unit of truth and rolls
them up cleanly to stations and lines.

| Zoom Level | What It Measures | Primary Use Case |
| :--- | :--- | :--- |
| **1. O–D Pair Grade** *(Atomic Unit)* | All valid direct and cross-platform 1-transfer itineraries from Origin $A$ to Destination $B$. | Exact rider experience (handles express/local splits, short-turns, and multi-operator corridors). |
| **2. Station / Stop Grade** | Effective headway of corridor departures actually serving a given stop (keyed to corridor tier using 50% of end-to-end runtime as $T_{\text{fast}}$), or all corridors departing a multi-modal hub. | Color-coded line strip maps exposing skip-stop gaps (San Bruno vs. Sunnyvale), plus **Station-Wide Timeline Boards** showing every departing corridor and its major stops + terminus. |
| **3. Line / Corridor Summary** | A paired headline: **`Major Hubs / All-Stops Floor`** (75th-percentile vs. 10th-percentile regular stations). | High-level system comparisons without letting express hubs hide neglected local stops. |

### Exclusion, Terminal & Scope Rules

- **Station Direction & Short-Turn Terminal Rule:** For each station on a
  corridor strip map, evaluate both directions independently. If a station is a
  line terminus or major short-turn terminal

  $$
  \min(n_{\text{dir A}}, n_{\text{dir B}}) <
  0.6 \times \max(n_{\text{dir A}}, n_{\text{dir B}})
  $$

  (such as San Francisco or San Jose Diridon on Caltrain), score it on its
  primary (higher-frequency) direction; otherwise report the worse of the two
  directions.
- **Special-Event / Limited-Stop Exclusion:** When computing the **All-Stops
  Floor** (10th percentile) for a line summary, exclude special-event, peak-only
  deviation, or flag stops served by fewer than **5%** of the line's daily trips
  (e.g., stadium stops, Broadway weekend-only, or College Park peak-only halts),
  while still grading them individually on the Station Strip Map.
- **Long-Distance & Once-Daily Routes Graded `F` (Never Excluded):**
  Once-daily, overnight, and multi-day inter-city or long-distance trains (such
  as Amtrak's *Coast Starlight* at `1 train/day`) are **graded `F`** using the
  $H_{\text{eff}} \ge 720\text{ min}$ floor rather than excluded from station
  boards, ensuring riders see a transparent wait grade for every route calling
  at the station.

---

## 3. Distance-Keyed Service Tiers & `A–F` Rubric

Service tiers are keyed strictly to **O–D route distance** rather than operator
branding ("Commuter," "InterCity," "International," "Rapid"). Keying to distance
prevents two classic distortions:

1. **The Speed Paradox:** Making a train faster reduces trip time $T$; if tiers
   were keyed to trip duration, speeding up a route could paradoxically *lower*
   its frequency grade. Keying to physical distance ensures speed upgrades never
   penalize a corridor.
2. **Branding & Border Distortion:** Short cross-border regional trains (e.g., a
   25 km international crossing) are graded like regional rail rather than
   long-haul international rail, while long domestic HSR corridors face
   long-distance expectations.

### Distance Measurement

- **Primary:** Track or road distance along the transit alignment (from GTFS
  `shapes.txt`).
- **Fallback:** $1.2 \times$ great-circle (Haversine) distance between Origin
  and Destination when shape geometry is unavailable.
- **Line-Level Tier Assignment:** When classifying a whole line for a Station
  Strip Map or Line Summary, assign its tier using **50% of end-to-end route
  length** as the representative trip distance.

### Grade Thresholds (Effective Headway $H_{\text{eff}}$)

| Tier | O–D Route Distance | **A** *(Great)* | **B** *(Good)* | **C** *(Solid)* | **D** *(Inconvenient)* | **F** *(Poor)* |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Urban** | $< 20\text{ km}$ $(< 12\text{ mi})$ | $\le 4\text{ min}$ | $\le 7\text{ min}$ | $\le 10\text{ min}$ | $\le 15\text{ min}$ | $> 15\text{ min}$ |
| **Regional** | $20\text{–}100\text{ km}$ $(12\text{–}60\text{ mi})$ | $\le 8\text{ min}$ | $\le 15\text{ min}$ | $\le 20\text{ min}$ | $\le 30\text{ min}$ | $> 30\text{ min}$ |
| **Inter-City** | $100\text{–}550\text{ km}$ $(60\text{–}340\text{ mi})$ | $\le 15\text{ min}$ | $\le 30\text{ min}$ | $\le 45\text{ min}$ | $\le 90\text{ min}$ | $> 90\text{ min}$ |
| **Long-Distance** | $> 550\text{ km}$ $(> 340\text{ mi})$ | $\le 30\text{ min}$ | $\le 60\text{ min}$ | $\le 90\text{ min}$ | $\le 180\text{ min}$ | $> 180\text{ min}$ |

> **Hard-Cutoff & Calibration Rule:** Exact unrounded $H_{\text{eff}}$ is
> compared strictly against the integer-minute cutoffs above (`≤ 4`, `≤ 7`,
> `≤ 10`, `≤ 15`, etc.) with **no grace band or rounding amnesty**. Per
> [ADR 0020](adr/0020-unified-frequency-metric-and-si-units.md), public displays
> format values `< 10` to one decimal place (e.g., `4.2 min`) and values `≥ 10`
> as integers (e.g., `31 min`), while formula/spec tables may retain one decimal
> place (e.g., `30.6 min`) so near-misses remain transparent. Across tiers, each
> step up roughly doubles the allowed headway—matching the sub-linear curve
> $H_{\text{eff}} / T^{0.75}$ observed in passenger wait-time sensitivity
> research while preserving clean clockface milestones.

---

## 4. Valid Itineraries, Transfers & the Overtake Filter

On corridors with mixed local, limited, and express services—or combined
multi-operator schedules—raw departure counts mislead riders. Before calculating
$H_{\text{eff}}$ for an O–D pair on a given service day, build the set of
**useful arrival opportunities** in two steps.

### Step 4.1: Gather Candidate Itineraries

Include all departures within the 24-hour service day belonging to:

1. **Direct Trips:** Any single-vehicle trip serving both Origin and Destination
   (across any operator serving that corridor, e.g., SNCF + Trenitalia on
   Paris–Lyon, or Acela + Northeast Regional on NYC–DC). Direct trips are
   **never** pruned by a duration cap—only by the Pareto overtake filter in
   Step 4.2—preserving legitimate un-overtaken Local, Regional, and affordable
   express alternatives (such as Caltrain Local trains alongside Express, or
   Amtrak Northeast Regional/Keystone trains alongside Acela).
2. **Timed 1-Transfer Same-Corridor Itineraries:** Any 2-leg itinerary meeting
   **all three** criteria:
   - **Transfer Proximity & Cross-Agency Graph:** Transfers combine curated
     overrides (up to `30 min`), shared complexes, and spatial footpaths with
     `walk_min = ceil(2 + 1.3 * dist_m / 75)` (per-tier caps: `15 min` Urban /
     `20 min` within complex, `20 min` Regional, `30 min` Inter-City &
     Long-Distance).
   - **Transfer Wait Window & Reserved-Rail Buffers:** Layover satisfies
     `min_gap <= wait <= min_gap + max_slack`, where `min_gap = max(walk_min,
     board_buf)` (`2 min` Urban, `2 min/4 min` Regional, `10 min` Inter-City,
     `20 min` Long-Distance; reserved-intercity defaults `60 min` Amtrak,
     `90 min` long-distance→NEC, `45 min` VIA Rail hubs) and `max_slack` scales
     by distance tier (`10 min` Urban, `40 min` Regional, `120 min` Inter-City,
     `300 min` Long-Distance). Guaranteed GTFS `transfer_type = 1` timed
     transfers bypass `board_buffer_min` when `wait >= 0`. Chains allow up to
     `2 / 2 / 3 / 4` hops across UTC-normalized schedules (`5`-day horizon for
     Long-Distance).
   - **Transfer Competitiveness Cap:** Total door-to-door physical duration
     (in-vehicle + walks + transfer waits) must not exceed:

     $$\max\bigl(1.25 \times T_{\text{base}},\; T_{\text{base}} + 10\text{ min}\bigr)$$

     where $T_{\text{base}}$ is the fastest direct trip duration (or fastest
     transfer duration when no direct service exists). *(This prevents geographic
     back-tracking detours while the $+10\text{ min}$ floor avoids overly tight
     cutoffs on short $< 20\text{ km}$ Urban trips.)*

### Step 4.2: Apply the Generalized Pareto (Overtake) Filter

Assign each transfer itinerary its hub-size, walk discomfort, cross-agency, hop
friction, and missed-connection risk penalty:

- **Base hub penalty:** $P_{\text{hub}} \in \{4\text{ min}, 5\text{ min},
  7\text{ min}, 9\text{ min}\}$ (reduced by `-50%`, floor `2 min`, for GTFS
  `transfer_type = 1` timed transfers).
- **Walk discomfort:** $\text{round}(1.0 \times \text{walk\_min})$ per walkable
  hop (direct trips have $P_{\text{xfer}} = 0$).
- **Cross-agency penalty:** `+5 min` open-barrier same-region, or `+9 min` gated
  or separate-fare-class rail boundary.
- **Progressive hop friction:** `+0 min` (hop 1), `+4 min` (hop 2), `+8 min`
  (hop 3+).
- **Missed-connection risk (unguaranteed transfers only):** when `wait < 8 min`
  onto a connecting leg with `H_next > 10 min`, add
  `min(15, 0.25 * H_next * (8 - wait) / 8)`.

This yields $\text{eff\_arr}(i) = \text{arr}(i) + \sum P_{\text{xfer}}(i)$.
Discard any candidate itinerary $A$ if there exists another valid itinerary $B$
such that:

$$
\text{dep}(B) \ge \text{dep}(A) \quad \text{and} \quad \text{eff\_arr}(B) \le \text{eff\_arr}(A)
$$

If two itineraries tie identically on departure and generalized arrival, break
the tie in favor of a **direct** trip over a transfer trip and earlier physical
arrival.

- **Direct-Dominance Suppression:** When direct-only weekday service already
  earns **`WD A` or `WD B`** and transfers improve $H_{\text{eff}}$ by less than
  `1.0 min` (or `< 5%`), suppress transfer itineraries from `transferSummary`
  and candidate pooling.

#### Why This Solves Skip-Stop & Overtaking Corridors

- **Local-only stops (`Sunnyvale → San Bruno` on Caltrain):** Transferring from
  an Express at Millbrae only puts the rider onto the exact same Local train they
  could have caught directly, or fails to beat the direct Local's arrival. The
  filter collapses everything back to the true Local frequency.
- **Un-overtaken locals (`Sunnyvale → SF` on Caltrain, `NYP → PHL` on Amtrak):**
  Midday Caltrain Local trains (`64 min` vs. `50 min` Express) and Amtrak
  Regional/Keystone trains (`85–95 min` vs. `66 min` Acela) are *not* overtaken
  by a later departure and remain valid choices for riders.
- **Overtaken locals (`Shin-Osaka → Odawara` on Tokaido Shinkansen):** All-stops
  *Kodama* trains that get overtaken en route by a faster *Hikari* (departing
  later and arriving earlier) are automatically stripped from the **Combined
  ("Any train")** view as non-useful departures, while timed cross-platform
  *Nozomi → Kodama* transfers (~30 minutes) are preserved. When inspecting
  *Kodama* on its own tier beneath (Step 4.3), *Kodama* trains are evaluated
  independently against one another without *Nozomi*/*Hikari* overtaking.

> **Transparency Rule (`#26`):** Surface `"Transfer at <Hub> · Direct alone:
> <Grade>"` whenever combined service improves over direct-only by $\ge 1$
> letter grade **or** reduces weekday $H_{\text{eff}}$ by $\ge 15\%$ (or no
> direct service exists), **and** transfers account for $\ge 10\%$ of kept
> departures (or `direct == 0`).

### Step 4.3: Multi-Service & Fare-Tier Rule (Combined Headline + Tiers Beneath)

When multiple services or fare classes connect the same O–D pair, WaitGrade
separates **same-fare express/local patterns** from **distinct fare or service
tiers**:

1. **Same-Fare Services** *(e.g., Caltrain Express + Local, NYC Subway
   Express + Local, shared BART trunk lines)*: Pool all trips together and run
   Steps 4.1–4.2 as one combined evaluation. Riders do not pay extra to board an
   un-overtaken express.
2. **Distinct Fare or Service Tiers** *(e.g., `Nozomi` / `Hikari` / `Kodama`,
   `Acela` / `Northeast Regional`, Shinkansen vs. Conventional Rail, or
   `Heathrow Express` vs. `Elizabeth Line`)*:
   - **Combined Headline ("Any train"):** Compute one headline O–D evaluation
     pooling all valid itineraries across the corridor with Pareto overtake
     filtering (Steps 4.1–4.2), showing the best overall convenience for riders
     open to any train.
   - **Independent Per-Tier Breakdown Beneath:** Partition trips by
     service/fare class (`route_id`, `route_short_name`, or GTFS Fares v2 class)
     and run Steps 4.1–4.2 **independently within each tier**, displaying
     selectable tier results beneath the headline grade. A pricier faster express
     (*Nozomi*, *Acela*) **never overtakes or deletes** a slower budget service
     (*Kodama*, *Northeast Regional*) inside that tier's own evaluation.
   - **Shared Distance-Keyed Rubric:** All tiers serving the same O–D pair
     retain the exact same distance-keyed tier cutoffs from Section 3 (so slower
     or local services are never graded on an artificially relaxed duration-based
     curve).

---

## 5. The 18-Hour Effective Headway Formula

Grading an agency purely on rush-hour headways rewards commuter-only networks;
grading over a flat 24-hour day unfairly penalizes top-tier systems that close
4–6 hours overnight for track maintenance. **WaitGrade** resolves this with a
**6-hour maintenance allowance** adjusted for trip length, paired with a
**wait-time-weighted effective headway**.

### Step 5.1: Trip-Length-Adjusted Active Window

Maintenance closes tracks overnight, not just morning/evening departures. A
train with a 2.5-hour runtime must depart ~2.5 hours before track shutdown
begins—shrinking its usable departure window compared to a 20-minute metro.

Define the fastest representative trip duration $T_{\text{fast}}$ (specifically
the **10th-percentile duration** among valid itineraries on the O–D pair, to
guard against one-off overnight anomalies), and compute the active window $W$
and maintenance allowance $M$ in minutes:

$$W = \max\bigl(720,\; 1080 - T_{\text{fast}}\bigr), \qquad M = 1440 - W$$

- **Urban metro ($T_{\text{fast}} = 20\text{ min}$):**
  $W = 1060\text{ min}$ ($17\text{ hr }40\text{ min}$),
  $M = 380\text{ min}$ ($6\text{ hr }20\text{ min}$)
- **Inter-City HSR ($T_{\text{fast}} = 150\text{ min}$):**
  $W = 930\text{ min}$ ($15\text{ hr }30\text{ min}$),
  $M = 510\text{ min}$ ($8\text{ hr }30\text{ min}$)
- **Long-Distance ($T_{\text{fast}} \ge 360\text{ min}$):**
  Floored at $W = 720\text{ min}$ ($12\text{ hr}$),
  $M = 720\text{ min}$

### Step 5.2: Unified $M$-Minute Quiet-Window Excision

Let the filtered valid departure times (in minutes since `00:00`, wrapped onto a
repeating 24-hour circle of length $1440$) be $0 \le t_1 < t_2 < \dots < t_n <
1440$.

- **If $n = 0$:** $H_{\text{eff}} = \infty$ — reported as **`—` (No Service,
  hatched neutral tile)** rather than `F`, reserving `F` strictly for operating
  routes ($n \ge 1$, including once-daily services like Amtrak's *Coast
  Starlight*). In numeric floor rankings, `—` ranks strictly below `F`.
- **If $n = 1$:** $H_{\text{eff}} = W$ (**Grade `F`**).
- **If $n \ge 2$:** Select the single contiguous $M$-minute window
  $[a, a + M) \pmod{1440}$ whose removal produces the **smallest** sum of
  squared remaining gaps $\sum {g'_i}^2$, where:
  1. All departures falling strictly inside $(a, a+M)$ are excluded (forgetting
     sparse owl runs that would otherwise distort daytime frequency, or cutting
     out the dead overnight window).
  2. The remaining departures form gaps around the circle, and the single gap
     spanning the excised $[a, a+M)$ block is reduced by $M$, so that:

     $$\sum_{i} g'_i = 1440 - M = W$$

> **Implementation Note:** Because $\sum {g'_i}^2$ is piecewise quadratic and
> concave/minimized at boundary breakpoints, the exact optimal cut point $a$
> always coincides with a departure boundary ($a = t_k$ or $a = t_k - M
> \pmod{1440}$ for some $k \in \{1,\dots,n\}$), making exact evaluation trivial
> in $O(n^2)$—or $O(n \log n)$ via a sliding window.

This single rule handles both overnight regimes seamlessly:

- **Systems with an overnight shutdown $\ge M$:** The optimal window sits
  cleanly inside the overnight shutdown. $M$ minutes are forgiven; any shutdown
  *longer* than $M$ remains as part of a large penalized gap.
- **24/7 or $> 18\text{h}$ systems (longest gap $< M$):** The optimal window
  excises the quietest $M$-minute overnight period so infrequent 3:00 AM owl
  trains never drag down the daytime grade.

### Step 5.3: Wait-Time-Weighted Effective Headway

Compute the effective headway across the $k$ remaining intervals
$g'_1, \dots, g'_k$:

$$H_{\text{eff}} = \frac{\sum_{i=1}^{k} {g'_i}^2}{W}$$

#### Mathematical Intuition

If riders arrive uniformly at random across the active window $W$, their
expected wait time is:

$$E[\text{wait}] = \frac{\sum {g'_i}^2}{2W} = \frac{1}{2} H_{\text{eff}}$$

Thus $H_{\text{eff}} = 2 \times E[\text{wait}]$. Equivalently, $H_{\text{eff}} =
\bar{g}'\bigl(1 + \text{CV}^2\bigr)$, where $\text{CV}$ is the coefficient of
variation of the gaps:

- **Perfect clockface (*Takt*) spacing** ($\text{CV} = 0$):
  $H_{\text{eff}} = \bar{g}'$ (zero penalty).
- **Peak-stuffed commuter service** (e.g., 18 trains crammed into rush hours
  with an 8-hour midday hole): $H_{\text{eff}}$ balloons dramatically because
  the long midday gap is squared.
- **Bunched departures** (e.g., `:00, :05, :10, :15` then a 45-minute wait):
  $H_{\text{eff}}$ increases sharply compared to true 15-minute spacing.

### Step 5.4: The `24/7` Distinction (`1C-Underline`)

Systems that run true all-night service deserve explicit recognition alongside
their daytime grade. Award an explicit `is247` flag (rendered as a bottom
underline bar on grade tiles per
[ADR 0014](./adr/0014-brand-theme-notation-and-grade-tile-standard.md) and
[ADR 0022](./adr/0022-retire-star-notation-from-schemas.md), or `C (24/7)` in
plain text) when **no gap anywhere in the full 24-hour cycle** exceeds:

- **30 minutes** for **Urban** corridors
- **60 minutes** for **Regional** corridors

*(This prevents a single 2:30 AM train from earning a `24/7` badge while leaving
riders stranded for 3 hours on either side.)*

### Step 5.5: Scheduled vs. Observed Extension

The $H_{\text{eff}}$ formula works identically on **observed** departures from
GTFS-Realtime (GTFS-RT) or Automated Vehicle Location (AVL) logs. Feeding real
arrival/departure timestamps into Step 5.3 automatically converts bunching,
missed runs, and irregular headways into an optional **"Observed Grade"** paired
against the **"Scheduled Grade."**

---

## 6. Rider Reporting Format & Schedule Outputs

### `WD / WE` Pair, Condensed `DAILY` Option & `—` No-Service Token

Every evaluated corridor, station, or line reports an explicit **`WD / WE`**
pair (e.g., `WD B / WE C`):

- **`WD` (Weekday Grade):** Representative mid-week service day (Wednesday,
  non-holiday).
- **`WE` (Weekend Grade):** Defined as the **worse of Saturday and Sunday**
  ($\min_{\text{grade}}(\text{Sat}, \text{Sun})$), so weekend schedules with
  Sunday service cuts cannot hide behind Saturday service.
- **Condensed `DAILY` Single-Box Option (`WD == WE` and matching 24/7):**
  Whenever `WD` and `WE` earn the exact same letter grade (`A–F`), share the
  same 24/7 flag, and both operate, displays may condense the two cells into one
  framed **`DAILY X`** capsule (`DAILY A`, `DAILY B`, `DAILY C` with 24/7
  underline, etc.) so commuters don't have to scan duplicate cells—while
  preserving explicit `DAILY` framing so it is never confused with a transit
  line letter.
- **`—` (No Service Token):** Whenever a service has zero trips on `WD` or `WE`
  (`n = 0`), display a diagonally hatched neutral **`—`** cell (`WD — | WE F`
  for Caltrain **Broadway**, or `WD F | WE —` for **College Park**, **Caltrain
  South County**, **ACE Rail**, and **JR Rakuraku Biwako**). Never condense
  `—` and never conflate zero service with an operating **`F`**.

### Standard Rider Journey Card Elements

1. **Prefixed `WD / WE` or `DAILY` Lockup:** Always displays explicit **`WD`**,
   **`WE`**, or **`DAILY`** labels alongside the letter grade (plus numeric
   effective spacing subtitles like `~5.2 min` / `~9.1 min` on web cards).
2. **"When Trains Run" 24-Hour Strip:** A simple rider-facing timeline
   highlighting active departure hours, first/last departures, and shaded
   overnight non-service hours.
3. **Practical Transfer & Route Tips:** Actionable rider shortcuts (e.g., *"Use
   timed transfers at San Bruno/SFO"*, part-week alerts like `WEEKENDS ONLY`, or
   `DIRECT: WD F` disclosure when transfers lift the grade).
4. **Weekday Peak, Midday & Evening + Weekend Windows:** Supporting
   time-of-day diagnostics evaluate `AM Peak (07:00–09:00)`, `Midday
   (10:00–15:00)`, `PM Peak (16:30–18:30)`, and `Evening (19:00–23:00)` on
   weekdays, plus `Daytime (09:00–18:00)` and `Evening (18:00–23:00)` on
   weekends, without modifying the 18-hour headline grade.
5. **Station-by-Station Service Lines:** Ordered stops along each route
   grouped with official agency `route_color` badges, hatched **`—`** cells
   for zero-service stops, and directional spines.
6. **Service / Fare Tier Selector *(Multi-Tier Trips Only)*:** Whenever distinct
   fare or service classes serve the same trip (such as *Nozomi* / *Hikari* /
   *Kodama* or *Acela* / *Northeast Regional*), display the pooled **Combined
   ("Any train")** grade as the headline convenience rating with selectable
   independent per-tier grades directly beneath (`?service=...`).

---

## 7. Visual Identity, Composable Component System & Signage

Built as a **single composable design architecture** (`src/design-system/`)
rather than ad-hoc layouts, **WaitGrade** combines classic Swiss timetable
discipline and porcelain-enamel transit signage with surface-agnostic
protective keylines.

![WaitGrade Composable Design System: Atomic WD/WE Pair, Condensed DAILY Option, No-Service State, 3 Logo Lockups, Transfer Iconography, Open Typography, and Tier Matrix](./plates/visual_grade_system.png)

### 7.1 Base Atom (`WD / WE`), Condensed `DAILY`, `—` No Service, Lockups & Typography

- **Standalone Pure-Vector SVG Logo Assets:** The **`WaitGrade`** mark (`W`
  geometric headway bars rising from an `#E5A000` timetable baseline axis with
  cadence ticks above) is resolution-independent and monochrome print-safe:
  - [`waitgrade_logo_mark.svg`](../public/brand/waitgrade_logo_mark.svg)
    — Standalone `40×40` dark enamel icon mark
  - [`waitgrade_logo_light.svg`](../public/brand/waitgrade_logo_light.svg)
    — Horizontal light-ground lockup
  - [`waitgrade_logo_dark.svg`](../public/brand/waitgrade_logo_dark.svg)
    — Horizontal dark-ground signage lockup (`#0B0D10`)
- **Surface-Agnostic Protective Keylines & Hardware Radii:** Posters default to
  crisp `#FFFFFF` cards on neutral `#F4F5F7` / `#F8FAFC`. On colored agency
  signage (`Red`, `Navy`, `Green`, `Yellow`, `Dark LED`), badges wrap tiles in
  `1.5px–2px` protective keylines (`#0B0D10` on light/yellow displays; `#FFFFFF`
  on dark, red, navy, or green displays). Badges use `3px` radii; controls
  `2px`; panels `0px` (zero drop shadows).
- **Base Component (`WD / WE`), Condensed `DAILY` Option & 3 Official Logo
  Placements:**
  1. **Base Atom (`[ WD X | WE Y ]` & `WD — | WE F`):** Always includes explicit
     **`WD`** and **`WE`** prefixes (never `WK`, `WKND`, or bare squares).
     Zero-service days render with a diagonal hatched neutral fill and bold
     **`—`**. Used alone inside stop rows and station timelines when the parent
     card header already displays the WaitGrade mark.
  2. **Condensed Single-Box Option (`[ DAILY X ]`):** Used strictly when
     `WD == WE` (`A–F`). Available in **Fixed-Column width** (`123×22px`
     Lockup A / `71×19px` micro) so condensed rows align edge-to-edge under
     split rows in departure boards and stop tables, or **Slim Standalone
     width** (`93×22px` Lockup A / `68×22px` Lockup B / `52×17px` timeline tile)
     to save space on standalone decals and strips.
  3. **Lockup A — Logo Right:** Horizontal badge (`123×22px` compact; `93×22px`
     slim condensed; `145×28px` standard) with the `[W]` mark docked to the
     right—ideal for LED departure boards, hub tables, slim strips, and app
     cards.
  4. **Lockup B — Logo Bottom-Center:** Small centered `[W]` emblem tab docked
     underneath either split `[ WD X | WE Y ]` or condensed `[ DAILY X ]`—ideal
     for bus flags, decals, hero cards, and web journey pages.
  5. **Lockup C — Stacked + Logo Right:** Stacked `WD/WE` or unified `DAILY`
     block with full-height square `[W]` mark on the right—matching height
     identically across mixed cards (`41px` compact / `51px` standard) for
     narrow Per-Track columns and corridor overview cards.
- **Route-Name Anti-Confusion Grammar:** On mixed networks (e.g., NYC Subway
  `(A)`/`(F)`, JR `[A]`), route bullets sit strictly on the left while framed
  **`[ DAILY X | [W] ]`** and **`[ WD X | WE Y | [W] ]`** lockups align on the
  right under `WAIT GRADE`. Prefixed `DAILY` / `WD` / `WE` labels plus the
  square WaitGrade emblem ensure even single-box `DAILY B` or `DAILY C` (with
  24/7 underline) badges are never read as a route letter.
- **Mode & Transfer Iconography:** Standardized pure-vector 1-color
  pictograms cover **`Rail`**, **`HSR`**, **`Metro`**, **`Light Rail`**,
  **`BRT`**, **`Bus`**, and **`Ferry`** inside mode pills (`HSR`, `RAIL`,
  `METRO`, `LRT`, `BRT`, `BUS`, `FERRY`), paired with official GTFS
  `route_color` line badges normalized to WCAG `>= 4.5:1` contrast.
- **Dashed Timeline Grammar for Skipped Stops & Part-Week Nodes:** On
  horizontal timelines, draw segments between adjacent visible nodes with a
  **solid line** when stops are consecutive (`diff == 1`), and a **dashed line
  (`4.5,4.5`)** whenever intermediate stops are skipped (`diff > 1`). White
  circular dots mark stops with solid `#0B0D10` rings (or **dashed `#475569`
  rings** on part-week `—` stops), topped by condensed **`DAILY X` (`52×17px`)**
  or split **`[ WD X | WE Y ]` (`58×17px`)** tiles.
- **Open Wayfinding Typography (SIL OFL 1.1):** Self-hosted **`Atkinson
  Hyperlegible Next` + `Atkinson Hyperlegible Mono`** *(Braille Institute ·
  SIL OFL 1.1)* for unmistakable `A/B/C/D/F` and `0/O/1/I/l` legibility.

### 7.2 Enamel-Sign Civic Color Palette & Rider Feel Key

| Grade | Label | Rider Feel Cue | Background | Text Ink | Soft Tint (Tables/Panels) |
| :---: | :--- | :--- | :---: | :---: | :---: |
| **A** | **Great** | *Just show up* | `#007A3D` | `#FFFFFF` | `#F0F9F4` |
| **B** | **Good** | *Short wait* | `#005EA5` | `#FFFFFF` | `#F0F7FC` |
| **C** | **Solid** | *Dependable* | `#E5A000` | `#0B0D10` | `#FFFBEB` |
| **D** | **Inconvenient** | *Check times* | `#B54700` | `#FFFFFF` | `#FFF7ED` |
| **F** | **Poor** | *Plan ahead* | `#C41E22` | `#FFFFFF` | `#FEF2F2` |
| **—** | **No service** | *None scheduled* | Hatch (`#F1F5F9` / `#CBD5E1`) | `#0F172A` *(Dark: `#E2E8F0`)* | `#F8FAFC` |

- **Standard Poster Rider Key Footer:** Every physical station poster
  closes with a plain-language key band showing all six mini chips (`A Great`,
  `B Good`, `C Solid`, `D Inconvenient`, `F Poor`, `— No service`),
  `WD = Weekday · WE = Weekend · DAILY = Same both · Underline = 24/7`,
  `WAITGRADE.ORG`, and: *"Grades reflect effective spacing across the day,
  adjusted for trip distance—longer trips allow slightly longer spacing.
  Effective spacing equals how often vehicles run when evenly spaced; uneven
  gaps raise it."*

### 7.3 Standardized Signage Concepts & Web Components

All WaitGrade layouts serve riders directly (`Where does this go?`, `Does it run
today?`, `How often does it come?`) using real-world corridors rather than
single-grade stations:

1. **Per-Service Station Posters:** Use a 3-zone summary strip (`Weekday Grade`
   | `Weekend Grade` | `Corridor Info`) above stop directories mixing split and
   condensed `DAILY` tiles.
2. **Per-Track Multi-Column Posters:** Pair multiple services on shared
   platforms using **Lockup C** (`Stack+Right`) and consistent alignment.
3. **Station-Wide Timeline Boards:** Highlight every departing corridor across
   modes (`HSR`, `RAIL`, `METRO`, `LRT`, `BRT`, `FERRY`) with hatched `WE —`
   part-week flags.
4. **Slim Platform Strips & Digital LED PIDs:** Lock straight `123px` columns
   for condensed `DAILY` alongside split `WD | WE` tiles on agency surfaces.
5. **Web Station Boards & Journey Cards:** Interactive cards pairing **Lockup
   A/B/C** badges with 24-hour *"When trains run"* plots, weekday peak/midday/
   evening breakdowns, practical multi-hop transfer chains, part-week `—`
   warnings, and direct-only comparisons.

![WaitGrade Standardized Print Templates: SF Embarcadero A4 Posters, Shin-Osaka A3 Board, Slim Strips w/ Broadway & College Park, and Agency Interop](./concepts/print_templates_mockups.png)

![WaitGrade Rider Web Journey Card (BART Embarcadero → Daly City), Corridor Cards, and Caltrain Strip Map w/ Broadway WD — & College Park WE —](./concepts/posted_signage_mockups.png)

![WaitGrade Station Hub Directories: SF Embarcadero vs. Shin-Osaka](./concepts/station_hub_mockups.png)

### 7.4 Minimum Required Disclosure Metadata

- **Full Web Journey Pages** display: (1) **Service Tier & Distance**,
  (2) **Prefixed `WD / WE` or Condensed `DAILY` Lockup** with effective spacing
  subtitle, (3) **Direct-Only Score** if transfer connections lift the grade
  by $\ge 1$ letter, and (4) **Feed Snapshot & `WAITGRADE.ORG`**.
- **Compact Platform Strips, Station Timelines, Vehicle Screens & LED PIDs**
  display at minimum a prefixed **`WD / WE`** or **`DAILY`** lockup
  (`Lockup A, B, or C`), using hatched **`—`** when zero trains run that day.

### 7.5 Deployment Matrix: Stations, On-Board Vehicles & Web/Mobile

![WaitGrade Multi-Medium & Audience Deployment Guide: At Stations, On Transit Vehicles, and On the Web](./concepts/context_mediums_mockups.png)

| Environment | Audience & Dwell Time | Core Rider Question | Recommended Formats | Exclude / Keep Off Medium |
| :--- | :--- | :--- | :--- | :--- |
| **At Stations** *(Platforms, Shelters, Concourses)* | Hurried riders · `2–15s` glance (`0.5–5 m`) | *"Am I on the right track, does it run today, and how long will I wait?"* | Per-Service (`01A`), Per-Track (`01B`), Station-Wide Timelines (`02`), Slim Strips (`03`), Dark LED PIDs (`04`), Drop-In Badges | Technical formulas, maintenance math, agency-facing improvement targets, tier-boundary split tags |
| **On Transit Vehicles** *(Above-Door Maps, Cabin LCDs, Door Glass)* | Captive riders en route · `1–5 min` (`1–3 m`) | *"How good is my transfer at the next hub, and what about my return trip?"* | Above-Door Strip Maps w/ dashed skipped segments, condensed `DAILY` nodes & SVG transfer icons, 16:9 Next-Stop Cabin LCDs, Door Return-Trip Stickers | Full station-wide multi-line tables, distance-tier cutoff matrices |
| **On the Web & Apps** *(Planners, Real Estate, Route Guides)* | Active browsers · `30s–5 min` (close screen) | *"Can I count on this commute or home location all day and on weekends?"* | Trip-Planner Search Cards (`live + WaitGrade`), Housing Walk+Wait Panels, Route Journey Pages w/ *"When Trains Run"* & part-week `—` warnings | Agency-facing schedule engineering pitches; keep language rider-practical |

---

## 8. Worked Reference Benchmarks (Live GTFS Pilot + Global Estimates)

The table below combines **live Dec 2026 GTFS calculations** (for Caltrain,
BART, and Amtrak) with **curated timetable estimates** (for global rail and
urban bus benchmarks where open GTFS is unavailable):

| Service / O–D Pair | Source | Distance (Tier) | Measured / Representative Service | $H_{\text{eff}}$ (`WD / WE`) | Grade (`WD / WE`) |
| :--- | :---: | :--- | :--- | :---: | :---: |
| **JR Yamanote Line** *(Tokyo loop segment)* | Curated Est. | ~10 km *(Urban)* | 2.5–3 min peak, 4–5 min midday, ~19 hr span | ~3.8 min / ~4.2 min | **A / B** |
| **BART** *(Embarcadero → Daly City)* | **Live GTFS** | 12.7 km *(Urban)* | 251 WD / 171 Sun trains (4-line trunk) | **5.2 min / 9.1 min** | **B / C** |
| **High-Frequency BRT / Trunk Bus** | Curated Est. | ~10 km *(Urban)* | 6–7 min steady across 18 hr day | ~6.8 min / ~8.5 min | **B / C** |
| **BART** *(Embarcadero → 12th St Oakland)* | **Live GTFS** | 12.0 km *(Urban)* | 156 WD / 107 Sat / 95 Sun (8 AM Sun start) | **8.4 min / 16.0 min** | **C / F** |
| **NYC Subway** *(single trunk line, e.g., E/R)* | Curated Est. | ~12 km *(Urban)* | 6–10 min day, 20 min owl (24/7) | ~9.5 min / ~12 min | **C / D** *(24/7 underline)* |
| **Typical US "Frequent" Bus** *(15 min day / 30 min eve)* | Curated Est. | ~8 km *(Urban)* | 15 min (6 AM–7 PM), 30 min (7 PM–12 AM) | ~19 min / ~24 min | **F / F** |
| **Paris RER A** *(La Défense → Noisy-le-Grand)* | Curated Est. | ~25 km *(Regional)* | 2–5 min daytime, 10–15 min late evening | ~5 min / ~7 min | **A / A** |
| **BART** *(Richmond → Embarcadero)* | **Live GTFS** | 31.7 km *(Regional)* | MacArthur timed xfer (`Direct: 42.6 min F`) | **12.1 min / 14.6 min** | **B / B** *(Dir: **F**)* |
| **BART** *(Embarcadero → Berryessa)* | **Live GTFS** | 73.0 km *(Regional)* | Timed evening xfers (`Direct: 35.3 min F`) | **19.9 min / 20.0 min** | **C / C** *(Dir: **F**)* |
| **Caltrain** *(Sunnyvale → San Francisco)* | **Live GTFS** | 62.2 km *(Regional)* | 52 WD trains (15 min peak / 30 min off-peak) | **23.9 min / 31.7 min** | **D / F** |
| **Caltrain** *(Sunnyvale → San Bruno)* | **Live GTFS** | 44.5 km *(Regional)* | 37 WD / 33 WE trains (30 min + evening gaps) | **30.6 min / 32.3 min** | **F / F** *(DAILY F)* |
| **Caltrain** *(San Francisco → Broadway\*)* | **Live GTFS** | 25.5 km *(Regional)* | Weekends only (0 WD / 33 WE trains) | **— / 34.9 min** | **— / F** |
| **Tokaido Shinkansen** *(Tokyo → Shin-Osaka)* | Curated Est. | 515 km *(Inter-City)* | 5–10 min *Nozomi* across ~15.5 hr window | ~6 min / ~6 min | **A / A** *(DAILY A)* |
| **Paris → Lyon HSR** *(SNCF + Trenitalia)* | Curated Est. | ~425 km *(Inter-City)* | ~32+ trains/day, ~20–30 min typical daytime | ~24 min / ~26 min | **B / B** |
| **Tokaido Shinkansen** *(Shin-Osaka → Odawara)* | Curated Est. | ~440 km *(Inter-City)* | *Nozomi → Kodama* (~30 min); direct filtered (~55 min) | ~30 min *(~55 min dir)* | **B** *(Dir: **D**)* |
| **Amtrak NEC** *(NY Moynihan → Philadelphia)* | **Live GTFS** | 145.3 km *(Inter-City)* | 48 WD / 35 Sat / 40 Sun Pareto trains | **30.5 min / 46.2 min** | **C / D** |
| **Amtrak NEC** *(NY Moynihan → Washington)* | **Live GTFS** | 361.2 km *(Inter-City)* | 31 WD / 26 Sat / 30 Sun Pareto trains | **39.7 min / 47.2 min** | **C / D** |
| **Eurostar** *(London → Paris)* | Curated Est. | ~490 km *(Inter-City)* | ~15 trains/day across ~15 hr span | ~70 min / ~75 min | **D / D** |
| **Amtrak Pacific Surfliner** *(LA → San Diego)* | **Live GTFS** | 204.5 km *(Inter-City)* | 13 daily rail trips (just above 90 min D cutoff) | **92.2 min / 92.2 min** | **F / F** |
| **Amtrak Midwest** *(Chicago → St. Louis)* | **Live GTFS** | 460.8 km *(Inter-City)* | 5 daily trains (~3 hr+ gaps) | **184.0 min / 184.0 min** | **F / F** |
| **Tokaido–Sanyo Shinkansen** *(Tokyo → Hiroshima)* | Curated Est. | 821 km *(Long-Dist.)* | ~4 *Nozomi*/hr across ~14 hr window | ~15 min / ~15 min | **A / A** |
| **Amtrak Coast Starlight** *(San Jose Diridon → LA)* | **Live GTFS** | 681 km *(Long-Dist.)* | 1 train/day each direction | **720.0 min / 720.0 min** | **F / F** |

> **Key Pilot Takeaways:** Live GTFS testing immediately confirmed two core
> advocacy theses. First, **Caltrain `Sunnyvale → SF`** earns **`D (23.9 min) /
> F (31.7 min)`**—proving peak-only 15-minute trains cannot disguise a 30-minute
> off-peak and weekend schedule—while **`Sunnyvale → San Bruno`** sits at **`F
> (30.6 min)`**, 0.6 minutes over the hard `30 min` cutoff due to minor
> late-evening/early-morning spacing gaps. Second, **BART `Embarcadero → 12th
> St`** drops from **`C (8.4 min)`** on weekdays to **`F (16.0 min)`** on
> weekends because of BART's 8:00 AM Sunday start and 20-minute headways—making
> the `Weekday / Weekend` pair essential.

---

## 9. GTFS Automation & Reference Data Architecture

To power an automated web tool without manual spreadsheet upkeep, the grading
engine ingests two standardized inputs:

### 9.1 Automated GTFS Compiler

- **Required GTFS Tables:** `stops.txt`, `routes.txt`, `trips.txt`,
  `stop_times.txt`, `calendar.txt` / `calendar_dates.txt`
- **Optional Enrichments:** `transfers.txt` (timed/cross-platform connections),
  `routes.txt` branding (`route_color`, `route_text_color` normalized to
  WCAG `>= 4.5:1` contrast)
- **Calendar Resolution:** Scan active service calendars directly (ignoring
  stale `feed_info.txt` dates) and select one representative non-holiday
  **Wednesday**, **Saturday**, and **Sunday** matching the feed's modal/median
  trip count—automatically avoiding single-day maintenance schedules and holiday
  reductions.
- **Direction & Branch Handling:** Computing at the **O–D pair** and
  **individual stop** level avoids the classic GTFS trap where a single
  `route_id` bundles multiple branches or short-turn patterns (`SF–San Jose` vs.
  `San Jose–Gilroy`).
- **Output Artifact:** Versioned **Cap'n Proto v2** binary schedule shards
  (`feeds/<id>.schedule.capnp.bin`) and spatial/curated walkable transfer graphs
  (`transfers.capnp.bin`) evaluated identically by `waitgrade-core` (offline) and
  `waitgrade-wasm` (edge Worker), alongside `index.json` and pre-rendered
  featured JSON snapshots.

### 9.2 Curated Benchmark Snapshot Format

Major Japanese operators (e.g., JR East, JR Central) and several inter-city
carriers do not publish open standard GTFS feeds. Declarative CUE timetables
under `config/curated/`—explicitly marked `sourceKind: "curated-estimate"` with
representative weekday/weekend departure distributions, station stop metadata,
and segment runtimes—allow curated global benchmarks (Tokaido Shinkansen) to sit
transparently beside GTFS feeds.

### 9.3 Two-Layer Entity ID & Alias Standard

WaitGrade separates immutable entity identity from mutable display names and
upstream feed codes (locked in
[ADR 0010](adr/0010-two-layer-transit-id-architecture.md)):

- **Layer 1 (Canonical Identity & Public URLs):** Every metro, agency, line, and
  station carries an opaque 128-bit **UUIDv4** encoded in 26-character lowercase
  **Crockford Base32** (`^[0-9a-hjkmnp-tv-z]{26}$`, unpadded, MSB-first with two
  zero trailing bits) stored in a split append-only registry
  ([ADR 0012](adr/0012-split-cue-and-r2-capnp-entity-registry.md)): human-authored
  metros and agencies in pure CUE under `config/registry/`, and compiler-owned
  lines and stations in Cap'n Proto (`schemas/registry.capnp` →
  `v1/registry.capnp.bin` on R2). Public entity pages use opaque canonical routes
  with no mutable slugs: `/station/<id>`, `/agency/<id>`, `/line/<id>`, and
  `/trip/<originId>/<destId>`. Canonical IDs are minted strictly inside the Rust
  compiler; web and Worker runtimes only parse and validate using pinned
  libraries (`data-encoding` in Rust, `@scure/base` in TypeScript).
- **Layer 2 (Namespaced Lookup Aliases & `301` Compatibility):** Human-readable
  names, operator/line codes (e.g., JR `JY01`), UN/LOCODE short codes, and
  upstream `gtfs_stop` keys (`<feedId>:<stopId>`) live strictly as namespaced
  `(namespace, value)` aliases pointing to canonical IDs. Upstream `stop_id`
  rotations reconcile spatially by coordinates and normalized name without
  changing canonical identity, and legacy slug URLs (`/station/<legacy>`,
  `/agency/<feedId>`, `/line/<feedId>/<lineSlug>`, `/trip/<legacy>/<legacy>`)
  resolve via runtime `301` redirects to their canonical UUID paths while JSON
  and badge endpoints resolve both canonical IDs and legacy aliases
  transparently.

---

## 10. Open Decisions to Lock Before v1.0

1. **Strict 5-Letter vs. `+`/`-` Modifiers:** Decide whether to keep strictly
   `A, B, C, D, F` paired with the numeric $H_{\text{eff}}$ subtitle (recommended
   for signage clarity) or introduce `+`/`-` modifiers.
2. **Urban Transfer Wait Cap *(Locked in v0.4)*:** Tightened from 15 minutes
   to **10 minutes** on Urban ($< 20\text{ km}$) itineraries per
   [ADR 0013](adr/0013-transfer-realism-direct-dominance-and-reserved-rail.md).
3. **Urban Bus / Non-Rail Calibration:** Verify the Urban rubric (`4 / 7 / 10 /
   15 min`) against major high-ridership bus/BRT GTFS feeds (e.g., SF Muni, NYC
   MTA Bus, London, or Bogotá).

# 0013. Transfer realism, direct dominance, and reserved-rail rules

Status: Accepted · Supersedes:
[0008](0008-spec-v0-4-multi-hop-routing-and-transfers.md) · Date: 2026-12-22

## TL;DR

- Supersedes ADR 0008 with empirically calibrated transfer penalties,
  direct-dominance suppression, and reserved-rail fare-class semantics for Spec
  `v0.4`.
- Stops noisy transfer suggestions on frequent direct corridors (e.g., 22
  1-transfer rides on `Times Sq → Union Sq`) while surfacing real
  transfer-lifted and reserved-rail journeys (`Harrisburg → DC` via `PHL`).
- Founder Gate accepted all parameters, additive Cap'n Proto v2 fields, the
  `[60, 180]m` Amtrak connection window, and the `#35` `targeted helper`
  decision on `2026-12-22`.

## Context

- `crates/waitgrade-core/src/raptor.rs:38` uses flat `board_buffer_min`
  (`2m` Urban, `2m/4m` Regional, `10m` Inter-City, `20m` Long-Distance) and
  `max_slack_min` (`15m` Urban, `40m` Regional, `120m` Inter-City, `300m`
  Long-Distance) with flat per-hop friction.
- `crates/waitgrade-core/src/raptor.rs:112` computes
  `max(hub_u, hub_v) + round(0.5 * walk_min) + (2m cross-feed)`, under-weighting
  walking time, cross-agency barriers, and 2nd+ transfers relative to empirical
  literature.
- `tools/gtfs-compiler/src/gtfs.rs:756` reads `transfers.txt` without
  `transfer_type`, dropping GTFS guaranteed timed transfers (`transfer_type = 1`).
- `src/data/edge.ts:576` skips multi-hop whenever `countRaw > 4`, blocking
  alternative multi-operator options even on `C`/`D`/`F` direct corridors.
- `config/feeds/amtrak.cue:16` sets `defaultAllowTransfers: false`, making
  reserved-rail journeys like `Harrisburg → DC` (Keystone + NEC via `PHL`)
  return `NULL` in single-feed evaluation.
- Auditing live compiled shards (`tests/fixtures/ci-snapshots.tar.gz`) via
  `src/core/wasm/waitgrade_wasm.wasm` exposes three failure modes:
  - `Times Sq → Union Sq` (`mta-subway`, `127 → 635`): 432 direct WD trains
    already earn `WD A★ (3.5m)`, yet 22 1-transfer rides via Grand Central, 49
    St, and 14 St remain bundled into `transferSummary`.
  - `NY Penn → Philadelphia 30th St` (`amtrak`, `NYP → PHL`): 48 direct WD
    trains (`WD C · 30.5m`) bypass multi-hop completely, hiding NJT+SEPTA context
    while also lacking a fare-class distinction between reserved intercity and
    unreserved regional rail.
  - `Harrisburg → DC` (`amtrak`, `HAR → WAS`): returns `NULL` despite operating
    `HAR → PHL` (`WD D · 88.0m`, 14 trips) and `PHL → WAS` (`WD C · 36.8m`, 42
    trips).

## Empirical Evidence

- **Interchange & walk/wait multipliers (Wardman, 2001/2004; Abrantes & Wardman,
  2011; Wardman et al., 2016):**
  - ITF-OECD DP2014/02 reports peak interchange penalties of `4 min` same-mode
    and `9 min` cross-mode.
  - Wardman et al. (2016) European meta-analysis reports walk multipliers of
    `1.45×` (urban) / `1.70×` (inter-urban) and wait multipliers of `1.50×`
    (urban) / `1.76×` (inter-urban).
- **Pure transfer penalty vs. revealed preference:**
  - Garcia-Martinez et al. (2018) (*Transp. Res. A*, 114:52–66) isolate a pure
    transfer penalty of `15.2–17.7 min` IVT in multimodal urban networks.
  - Yap et al. (2018) smart-card RP estimates find `~5 min` per urban transfer
    and `1.5–1.6×` wait weighting—lower than SP surveys because frequent urban
    riders self-select onto smoother links.
  - Douglas Economics (2004) reports `6 min` IVT for Sydney rail transfers.
- **Mode & station quality (Currie, 2005; De Keizer et al., 2015):**
  - Currie (2005) (*J. Public Transp.*, 8(1):41–55) finds bus-to-bus penalties
    average `~22 min` IVT (4.5–49.5 min range), far higher than weather-protected
    rail-to-rail interchanges.
  - De Keizer et al. (2015) (*Transp. Res. Procedia*, 8:72–79, NS/ProRail)
    measures a `23 min` cross-platform reference penalty (incl. `2 min` transfer
    time and `15 min` missed-connection wait), falling below `14 min` in optimal
    conditions, with `0.72 min` IVT per minute of missed-connection delay and
    `+7 min` for cross-station vs. cross-platform changes.
- **Optimal buffer & headway scaling (Schakenbos et al., 2016):**
  - *Transport Policy* 46:72–81 (`n > 1,145`) shows transfer disutility scales
    with transfer time, wait distribution, and connecting headway, with `8 min`
    optimal overall for BTM-to-rail transfers (`5 min` in NS rail).
- **TCQSM 3rd Ed. (TCRP Report 165, 2013):**
  - Establishes transfers as a distinct level-of-service barrier beyond raw
    in-vehicle time across rail, metro, bus, and ferry modes.
- **Intercity reserved-ticket & through-ticketing rules:**
  - **Amtrak:** recommends arriving `30 min` prior; does not normally guarantee
    connections `< 60 min` (`90 min` long-distance → local NEC).
  - **VIA Rail:** single-reservation bookings guarantee connections (`>= 45 min`
    typical buffer at Toronto Union); separate tickets carry no protection.
  - **DB / SNCF (CIT AJC):** *Agreement on Journey Continuation* covers next
    available train across 20+ European rail carriers only when booked with
    sufficient planned connection time; reservation-mandatory trains remain
    subject to seat availability.
  - **JR Shinkansen (`Nozomi`/`Hikari`/`Kodama`):** separate fare/pass tiers
    (standard JR Pass excludes `Nozomi`/`Mizuho` without surcharge) inside
    dedicated timed Shinkansen transfer gates.

## Decision

Founder Gate locked decisions (`2026-12-22`):

- All ADR 0013 transfer, slack, risk, dominance, and badge parameters below
  are accepted.
- Amtrak guaranteed-connection window is valid over **`[60, 180] min`**
  (`min_gap = 60m` + `max_slack = 120m`).
- Schema changes use **additive optional fields on Cap'n Proto v2**
  `schemas/schedule_shard.capnp` (keeping v3 `UInt32` bump out of scope).
- GTFS parser spike (`#35`) selects **`targeted helper`** in
  `tools/gtfs-compiler/src/gtfs_transfers.rs` (do not adopt
  `gtfs-structures`).
- Control-corridor check confirms `BART Millbrae → Civic Center` and
  `Embarcadero` (`SFO` timed hop) must retain `>= 15%` `H_eff` lift and surface
  `"Transfer at <Hub> · Direct alone: <Grade>"`.

### 1. Transfer Penalties & Hop Friction (`crates/waitgrade-core/src/raptor.rs`)

- Retain base hub penalty `P_hub ∈ {4m, 5m, 7m, 9m}` for in-station hops (matches
  Wardman `4m` same-mode to `9m` cross-mode bounds and RP `5–6m` rail range).
- Increase walk discomfort weight from `0.5 × walk_min` to **`1.0 × walk_min`**
  (conservative floor beneath Wardman et al. 2016 `1.45×` urban / `1.70×`
  inter-urban multipliers because physical walk time is already inside
  `final_phys_arr_t`).
- Increase cross-agency penalty from `+2m` to **`+5m`** for open-barrier /
  same-region turn-up-and-go agencies, and **`+9m`** when crossing into or out
  of a gated or separate-fare rail network.
- Add **progressive hop friction** per additional transfer after the first:
  - Hop 1: `+0m` extra (total `P_hub + walk_extra + cross_agency`).
  - Hop 2: **`+4m`** extra (Urban/Regional hard cap remains 2 transfers).
  - Hop 3+: **`+8m`** per hop (Inter-City cap 3, Long-Distance cap 4).
- Honor GTFS **`transfer_type = 1` (timed transfer)** parsed from
  `tools/gtfs-compiler/src/gtfs.rs`:
  - Bypass `board_buffer_min` floor when `transfer_type = 1` and `wait_min >= 0`.
  - Apply **`-50%` `P_hub` reduction** (floored at `2m`), keeping any walk term
    if `walk_min > 0`.

### 2. Urban Slack & Missed-Connection Risk

- Tighten Urban `max_slack_min` from **`15m` → `10m`** (locks ADR 0008 target).
- Keep Regional `40m`, Inter-City `120m`, Long-Distance `300m`.
- Add **headway-scaled missed-connection risk** to `edge_pen_t` whenever a
  transfer is unguaranteed (`transfer_type != 1`) and `wait_min < 8m` onto a
  second leg with median headway `H_next > 10m`:
  - `risk_min = min(15.0, 0.25 * H_next * max(0.0, (8.0 - wait_min) / 8.0))`
  - Calibrated below De Keizer et al. (2015) `0.72` IVT factor because only
    tight, unbuffered connections incur the risk term.
  - Zero penalty when `transfer_type = 1`, `wait_min >= 8m`, or `H_next <= 10m`.

### 3. Direct-Dominance Suppression & Narrowed Direct Bypass

- **Direct-dominance suppression (`raptor.rs` / `pareto.rs`):**
  - Drop transfer itineraries from `transferSummary` and candidate pooling on
    corridors where direct-only service already earns **`WD A` or `WD B`** AND
    transfers reduce `H_eff` by `< 1.0 min` (or `< 5%`).
  - Eliminates all 22 noise transfers on `Times Sq → Union Sq` (`WD A★ · 3.5m`
    direct) and similar `51 St` detours on `Grand Central → Union Sq`.
- **Narrowed `src/data/edge.ts:576` direct-trip bypass:**
  - Replace `sharedResult.combined.weekday.countRaw > 4` with:
    `sharedResult.directOnlySummary.weekdayGrade` ∈ `{'A', 'A★', 'B', 'B★'}`.
  - Still skips cross-feed RAPTOR on frequent `A`/`B` direct corridors, while
    allowing `C`/`D`/`F` corridors (such as `NY Penn → Philadelphia 30th St`, `WD
    C · 30.5m`) to evaluate multi-operator alternatives.

### 4. Reserved-Rail Fare Classes & CUE Schema (`config/schema/schema.cue`)

- Add `#TransferClass` and `#FeedConfig` / `#TransferOverride` optional fields:
  - `#TransferClass: "open-turn-up-and-go" | "gated-cross-agency" | "reserved-intercity"`
  - `#FeedConfig.transferClass?: #TransferClass` (defaults: `"open-turn-up-and-go"`
    for metro/LRT/BRT/bus; `"gated-cross-agency"` for commuter rail unless
    unified fare; `"reserved-intercity"` for Amtrak, VIA Rail, Shinkansen, DB
    ICE, SNCF TGV).
  - `#FeedConfig.minGuaranteedConnMin?: int & >=0 & <=180` (e.g., Amtrak `60`
    intercity→intercity, `90` long-distance→NEC; VIA Rail `45` at hubs).
  - `#TransferOverride.transferType?: 0 | 1 | 2 | 3` and
    `guaranteed?: bool` to express timed cross-platform gates and operator
    through-ticketing.
- **Same-agency reserved-rail routing rule:**
  - Replace `amtrak.cue` `defaultAllowTransfers: false` with
    `allow_transfers: true` gated by `transferClass: "reserved-intercity"` and
    `minGuaranteedConnMin: 60` so `HAR → PHL → WAS` evaluates realistic
    protected connections without allowing `10m` unguaranteed hops.
- **Cross-class mixing rule:**
  - Mixing `open-turn-up-and-go` / `gated-cross-agency` regional rail (e.g.,
    NJT + SEPTA at Trenton) with `reserved-intercity` Amtrak on the Combined
    headline remains allowed **only** with the `+9m` fare-class/cross-agency
    penalty and explicit fare-tier breakdown beneath (Spec Step 4.3).

### 5. Surface Disclosure Trigger (`#26`)

- Display **`"Transfer at <Hub> · Direct alone: <Grade>"`** whenever **both**
  hold:
  - Combined itinerary improves over direct-only by **`>= 1` letter grade** OR
    reduces `H_eff` by **`>= 15%`** (e.g., `BART Millbrae → Civic Center`:
    `26.8m → 20.3m`, `-24%`, even though both are `WD D`).
  - Transfers contribute **`>= 10%`** of kept departures (or `direct == 0`).
- Do **not** show this badge when direct service is already `WD A`/`B` and
  direct-dominance suppresses transfers.

## Before / After Corridor Impact Table

Measured baseline and post-implementation outputs come from
`public/data/v1/feeds/*.schedule.capnp.bin` evaluated with
`src/core/wasm/waitgrade_wasm.wasm` (snapshot pinned in
`tests/fixtures/ci-snapshots.lock.json`; single-feed `evaluateTrip` and
multi-hop `evaluateMultihopTrip` agree identically).

| Corridor (IDs / Feed) | Tier / Dist | Before (Spec v0.3) | After (Measured ADR 0013) |
| --- | --- | --- | --- |
| `Times Sq → Union Sq` (`USNYC-TSQ → USNYC-USQ`, `mta-subway` `127 → 635`) | Urban · 2.8 km | `WD A★ (3.47m)` · `WE B★ (5.46m)`; 432 direct + **22 noisy 1-xfer** (`GCT`, `49 St`, `14 St`) | `WD A★ (3.5m)` · `WE B★ (5.5m)`; **432 direct + 0 xfers** (`transferSummary` suppressed) |
| `Grand Central → Union Sq` (`USNYC-GCT → USNYC-USQ`, `mta-subway` `631 → 635`) | Urban · 2.6 km | `WD A★ (3.46m)`; 434 direct + **4 noisy 1-xfer** (`51 St`) | `WD A★ (3.5m)` · `WE B★ (5.3m)`; **434 direct + 0 xfers** (`transferSummary` suppressed) |
| `NY Penn → Philly 30th` (`USNYC-NYP → USPHL-PHL`, `amtrak` `NYP → PHL`, `njt-rail`/`septa-rail`) | Inter-City · 160.6 km | `WD C (30.50m)` · `WE D (45.86m)`; multi-hop **skipped** (`countRaw = 48 > 4`) | `WD C (30.5m)` · `WE D (45.9m)`; 48 direct + 0 xfers; multi-hop now eligible past `edge.ts` bypass |
| `Harrisburg → DC` (`USHRB-HAR → USWAS-WAS`, `amtrak` `HAR → PHL → WAS`) | Inter-City | `NULL` (`amtrak.cue` `defaultAllowTransfers: false`); legs: `HAR→PHL WD D (88.0m)`, `PHL→WAS WD C (36.8m)` | **`WD F (91.8m)` · `WE F (114.5m)`**; `directOnly: —`; 0 direct + **11 xfers via `PHL`** (`waitMinTypical: 62m ∈ [60, 180]m`) |
| `BART Millbrae → Civic Center` (`MLBR → CIVC`, `bart`, control) | Regional · 24.1 km | `WD D (20.28m)` vs direct `WD D (26.8m)` (`51` direct + `7` 1-xfer via `SFO`) | `WD D (20.3m vs 26.8m direct)` · `WE D (27.6m)`; **24.3% lift**, 51 direct + 7 xfers via `SFO Airport` |
| `BART Millbrae → Embarcadero` (`MLBR → EMBR`, `bart`, control) | Regional · 25.7 km | `WD D (20.27m)` vs direct `WD D (26.0m)` (`51` direct + `7` 1-xfer via `SFO`) | `WD D (20.3m vs 26.0m direct)` · `WE D (27.0m)`; **21.9% lift**, 51 direct + 7 xfers via `SFO Airport` |
| `Caltrain Sunnyvale → San Bruno` (`sunnyvale → san_bruno`, `caltrain`, control) | Regional · 52.4 km | `WD F (30.60m)`, `37` direct trips (`defaultAllowTransfers: false`) | `WD F (30.6m)` · `WE F (32.3m)`; 37 direct + 0 xfers |

## Spec Version Bump & `/changes` Criteria

- Bump `docs/transit_frequency_spec_v0.1.md` header and `src/pages/spec.astro`
  from **`v0.3 Draft` → `v0.4`**.
- Publish a `/changes` entry (and regenerate `changes-atom.golden.xml`) when
  enabled, covering:
  - Direct-dominance suppression on `A`/`B` corridors.
  - Updated transfer discomfort, cross-agency/fare-class, and hop-friction
    weights plus Urban `max_slack_min` (`15m → 10m`).
  - `transfer_type = 1` timed-transfer support and reserved-rail minimum
    connection buffers (`HAR → PHL → WAS`).
  - Re-baselined `tests/fixtures/golden_corridors.json` diffs.

## Consequences

- Good: removes misleading transfers from high-frequency metro trunks while
  preserving genuine transfer-lifted regional trips.
- Good: models real intercity ticketing rules instead of blindly disabling all
  Amtrak transfers.
- Good: grounds every penalty weight in cited empirical literature and live
  corridor audits.
- Bad: shifts multi-hop grades on some corridors and adds `transfer_type` /
  `transferClass` fields across CUE, compiler, Cap'n Proto shard/graph, and
  `raptor.rs`.
- Bad: requires updating `tests/fixtures/golden_corridors.json` and parity tests
  once approved and implemented.

## Links

- [ADR 0003](0003-urban-c-cutoff-10-min.md)
- [ADR 0008 (Superseded)](0008-spec-v0-4-multi-hop-routing-and-transfers.md)
- [Transit Frequency Spec](../transit_frequency_spec_v0.1.md)
- [GTFS Parser Spike](../design/gtfs-structures-spike.md)

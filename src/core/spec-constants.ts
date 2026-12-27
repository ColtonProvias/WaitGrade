/**
 * Single source of truth for WaitGrade Spec v0.4 numeric constants.
 * Mirrors `crates/waitgrade-core/src/transfer_policy.rs` and `docs/adr/0013-*`.
 * Consumed by `src/pages/spec.astro`, `src/core/transfer-display.ts`, and parity tests.
 */

/** Base in-station hub complexity penalties (minutes) keyed by distinct lines at interchange. */
export const HUB_PENALTY_TIERS = [
  {label: '≤ 2 lines', maxLines: 2, penaltyMin: 4},
  {label: '3–4 lines', maxLines: 4, penaltyMin: 5},
  {label: '5–7 lines', maxLines: 7, penaltyMin: 7},
  {label: '≥ 8 lines', maxLines: Number.POSITIVE_INFINITY, penaltyMin: 9},
] as const;

/** Walk discomfort weight applied on top of physical walk duration in generalized arrival. */
export const WALK_DISCOMFORT_MULTIPLIER = 1.0 as const;

/** Cross-agency transfer penalties (minutes). */
export const CROSS_AGENCY_PENALTY_MIN = {
  /** Open-barrier, same-region turn-up-and-go agency change. */
  openSameRegion: 5,
  /** Crossing into or out of a gated or separate-fare rail network. */
  gatedOrFareClass: 9,
} as const;

/** Progressive friction added per transfer hop beyond the first (minutes). */
export const PROGRESSIVE_HOP_FRICTION_MIN = {
  hop1: 0,
  hop2: 4,
  hop3Plus: 8,
} as const;

/** GTFS `transfer_type = 1` (timed transfer) hub-penalty reduction rule. */
export const TIMED_TRANSFER_POLICY = {
  /** Multiplicative factor applied to base hub penalty (`-50%`). */
  hubPenaltyFactor: 0.5,
  /** Minimum reduced hub penalty floor (minutes). */
  hubPenaltyFloorMin: 2,
  /** Timed transfers bypass `board_buffer_min` when `wait_min >= 0`. */
  bypassBoardBuffer: true,
} as const;

/** Boarding buffer floors (minutes) by service class. */
export const BOARD_BUFFER_MIN = {
  Urban: 2,
  RegionalSameFeed: 2,
  RegionalCrossFeed: 4,
  InterCity: 10,
  LongDistance: 20,
} as const;

/** Maximum transfer slack window (minutes) by service class (`min_gap <= wait <= min_gap + max_slack`). */
export const MAX_SLACK_MIN = {
  Urban: 10,
  Regional: 40,
  InterCity: 120,
  LongDistance: 300,
} as const;

/** Maximum transfer hops permitted per corridor distance tier. */
export const MAX_TRANSFERS_BY_TIER = {
  Urban: 2,
  Regional: 2,
  'Inter-City': 3,
  'Long-Distance': 4,
} as const;

/** Multi-day search horizon (days) per corridor distance tier. */
export const DAY_HORIZON_BY_TIER = {
  Urban: 2,
  Regional: 2,
  'Inter-City': 2,
  'Long-Distance': 5,
} as const;

/** Per-tier walk duration eligibility caps (minutes). */
export const WALK_CAP_MIN = {
  inStationMax: 30,
  sameComplexUrbanRegional: 20,
  sameComplexInterCityLongDistance: 30,
  streetWalkUrban: 15,
  streetWalkRegional: 20,
  streetWalkInterCityLongDistance: 30,
} as const;

/** Footpath walk-time estimate parameters: `ceil(baseMin + circuity * dist_m / speedMPerMin)`. */
export const WALK_TIME_MODEL = {
  baseMin: 2,
  circuity: 1.3,
  speedMPerMin: 75,
  ordinaryCapMin: 15,
  majorHubCapMin: 25,
  curatedCapMin: 30,
} as const;

/** Physical duration competitiveness cap: `max(multiplier * T_base, T_base + floorAddMin)`. */
export const DURATION_COMPETITIVENESS_CAP = {
  multiplier: 1.25,
  floorAddMin: 10,
} as const;

/** Headway-scaled missed-connection risk penalty for tight, unguaranteed transfers. */
export const MISSED_CONNECTION_RISK = {
  /** Fraction of connecting median headway scaled by remaining buffer deficit. */
  headwayFactor: 0.25,
  /** Maximum risk penalty added per hop (minutes). */
  maxPenaltyMin: 15,
  /** Tight-connection wait threshold below which risk applies (minutes). */
  waitThresholdMin: 8,
  /** Connecting headway threshold above which risk applies (minutes). */
  nextHeadwayThresholdMin: 10,
} as const;

/** Direct-dominance suppression rule (ADR 0013 §3). */
export const DIRECT_DOMINANCE_SUPPRESSION = {
  /** Direct-only weekday base grades eligible for suppressing marginal transfers. */
  eligibleDirectGrades: ['A', 'B'] as const,
  /** Suppress transfers when H_eff improvement is below this absolute threshold (minutes). */
  minHEffGainMin: 1.0,
  /** Suppress transfers when relative H_eff improvement is below this percentage (`5%`). */
  minHEffGainPct: 5,
} as const;

/**
 * Effective-headway difference (minutes) within which two trip candidates tie.
 * Mirrors `HEFF_TIE_TOLERANCE_MIN` in `crates/waitgrade-core/src/trip_selection.rs`.
 */
export const HEFF_TIE_TOLERANCE_MIN = 0.1 as const;

/** Transfer-hub disclosure cue trigger rule (`#26`, ADR 0013 §5). */
export const TRANSFER_LIFT_BADGE = {
  /** Minimum letter-grade improvement over direct-only service. */
  minGradeLift: 1,
  /** Alternative trigger: minimum weekday `H_eff` reduction percentage (`15%`). */
  minHEffReductionPct: 15,
  /** Minimum share of kept departures that use a transfer (`10%`), unless no direct service exists. */
  minTransferSharePct: 10,
} as const;

/** Reserved-intercity minimum guaranteed connection defaults (minutes). */
export const RESERVED_INTERCITY_DEFAULTS = {
  amtrakIntercityMinConnMin: 60,
  amtrakLongDistanceToNecMinConnMin: 90,
  viaRailHubMinConnMin: 45,
} as const;

/** Active day window and 24/7 (★) gap limits (minutes). */
export const ACTIVE_WINDOW_POLICY = {
  baseActiveMin: 1080,
  minActiveMin: 720,
  fullDayMin: 1440,
  starMaxGapUrbanMin: 30,
  starMaxGapRegionalMin: 60,
} as const;

/** Ordered list of base hub penalty values for concise parity checks. */
export const HUB_PENALTY_VALUES_MIN: readonly number[] = HUB_PENALTY_TIERS.map(
  (t) => t.penaltyMin,
);

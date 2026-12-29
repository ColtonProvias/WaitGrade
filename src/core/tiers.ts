import type {
  DisplayGrade,
  DistanceTier,
  GradeLetter,
  StationDestinationRow,
  TierWinner,
} from './types.js';

/** Distance range `[minKm, maxKm)` (inclusive upper bound on Inter-City) and A–D headway ceilings. */
export interface TierSpec {
  tier: DistanceTier;
  minKm: number;
  maxKm: number;
  bounds: ReadonlyArray<readonly [number, GradeLetter]>;
}

/**
 * Canonical display order for distance tiers from shortest (`Urban`) to longest (`Long-Distance`).
 * Must match `TIER_ORDER` in `crates/waitgrade-core/src/tiers.rs`.
 */
export const TIER_ORDER: readonly DistanceTier[] = [
  'Urban',
  'Regional',
  'Inter-City',
  'Long-Distance',
];

/**
 * Maximum effective headway limits (minutes) for grades A–D per distance tier.
 * Any finite effective headway exceeding the D threshold grades `F`.
 * Must match `tier_bounds` in `crates/waitgrade-core/src/tiers.rs`.
 */
export const TIER_THRESHOLDS: Record<DistanceTier, TierSpec> = {
  Urban: {
    tier: 'Urban',
    minKm: 0,
    maxKm: 20,
    bounds: [
      [4, 'A'],
      [7, 'B'],
      [10, 'C'],
      [15, 'D'],
    ],
  },
  Regional: {
    tier: 'Regional',
    minKm: 20,
    maxKm: 100,
    bounds: [
      [8, 'A'],
      [15, 'B'],
      [20, 'C'],
      [30, 'D'],
    ],
  },
  'Inter-City': {
    tier: 'Inter-City',
    minKm: 100,
    maxKm: 550,
    bounds: [
      [15, 'A'],
      [30, 'B'],
      [45, 'C'],
      [90, 'D'],
    ],
  },
  'Long-Distance': {
    tier: 'Long-Distance',
    minKm: 550,
    maxKm: Number.POSITIVE_INFINITY,
    bounds: [
      [30, 'A'],
      [60, 'B'],
      [90, 'C'],
      [180, 'D'],
    ],
  },
};

/**
 * Maps a corridor route distance in kilometers to its WaitGrade distance tier.
 * Thresholds: `< 20` Urban, `[20, 100)` Regional, `[100, 550]` Inter-City, `> 550` Long-Distance.
 * Must match `tier_for_distance` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function tierForDistance(km: number): DistanceTier {
  if (km < 20) {
    return 'Urban';
  }
  if (km < 100) {
    return 'Regional';
  }
  if (km <= 550) {
    return 'Inter-City';
  }
  return 'Long-Distance';
}

/**
 * Returns the base A–F grade letter for an effective headway in minutes under `tier`.
 * Treats `null`, `undefined`, and non-finite values as zero/infinite headway (`'F'`),
 * and applies a `1e-9` floating-point tolerance at each upper bound.
 * Must match `grade_for_h_eff` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function gradeForHEff(
  hEff: number | null | undefined,
  tier: DistanceTier,
): GradeLetter {
  if (hEff === null || hEff === undefined || !Number.isFinite(hEff)) {
    return 'F';
  }
  for (const [limit, letter] of TIER_THRESHOLDS[tier].bounds) {
    if (hEff <= limit + 1e-9) {
      return letter;
    }
  }
  return 'F';
}

/**
 * Formats a base letter grade for rider display.
 * Returns `'—'` whenever `countRaw <= 0`, appends `'★'` when `is247` holds,
 * and otherwise returns the bare letter.
 * Must match `format_display_grade` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function formatDisplayGrade(
  grade: GradeLetter,
  is247: boolean,
  countRaw: number,
): DisplayGrade {
  if (countRaw <= 0) {
    return '—';
  }
  if (is247) {
    return `${grade}★` as DisplayGrade;
  }
  return grade;
}

const VALID_DISPLAY_GRADES = new Set<DisplayGrade>([
  'A',
  'B',
  'C',
  'D',
  'F',
  'A★',
  'B★',
  'C★',
  'D★',
  'F★',
  '—',
]);

/**
 * Normalizes untrusted query or display grade strings into a valid {@link DisplayGrade}.
 * Accepts lowercase letters and trailing ASCII `'*'` (converted to `'★'`), and
 * maps empty, `'none'`, `'n/a'`, `'-'`, or unrecognized tokens to `'—'`.
 */
export function normGrade(g: string | null | undefined): DisplayGrade {
  if (g === null || g === undefined) {
    return '—';
  }
  const s = String(g).trim();
  const upper = s.toUpperCase();
  if (!s || s === '-' || upper === 'NONE' || upper === 'N/A' || s === '—') {
    return '—';
  }
  const normalized = upper.replace(/\*$/, '★') as DisplayGrade;
  return VALID_DISPLAY_GRADES.has(normalized) ? normalized : '—';
}

const RANK_MAP: Record<GradeLetter, number> = {
  A: 4,
  B: 3,
  C: 2,
  D: 1,
  F: 0,
};

/**
 * Returns descending convenience rank for a base grade letter (`A = 4` down to `F = 0`).
 */
export function gradeRank(letter: GradeLetter): number {
  return RANK_MAP[letter];
}

const DISPLAY_GRADE_RANK: Record<string, number> = {
  'A★': 0,
  A: 1,
  'B★': 2,
  B: 3,
  'C★': 4,
  C: 5,
  'D★': 6,
  D: 7,
  'F★': 8,
  F: 9,
  '—': 10,
};

/**
 * Returns ascending sort rank for display grades (`'A★' = 0` best through `'F' = 9`
 * and `'—' = 10` worst). Unrecognized tokens rank at `10` (`'—'`).
 * Must match `display_grade_rank` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function displayGradeRank(grade: string): number {
  return DISPLAY_GRADE_RANK[grade] ?? 10;
}

/**
 * Selects the worse (higher effective headway) of Saturday and Sunday evaluations.
 * Non-finite or `null` `hEff` values are treated as `+Infinity`; ties return `sat`.
 * Callers producing a headline weekend grade must intersect `sat.is247 && sun.is247`
 * via {@link formatWeekendGrade}.
 * Must match `pick_worse_day` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function pickWorseDay<
  T extends {hEff: number | null; countRaw?: number},
>(sat: T, sun: T): T {
  const sH =
    sat.hEff === null || !Number.isFinite(sat.hEff)
      ? Number.POSITIVE_INFINITY
      : sat.hEff;
  const uH =
    sun.hEff === null || !Number.isFinite(sun.hEff)
      ? Number.POSITIVE_INFINITY
      : sun.hEff;
  return sH >= uH ? sat : sun;
}

/**
 * Formats weekend `(displayGrade, is247Weekend)` from the worse weekend day's base grade
 * and departure count, requiring both Saturday and Sunday to qualify as 24/7.
 * Must match `format_weekend_grade` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function formatWeekendGrade(
  wkGrade: GradeLetter,
  satIs247: boolean,
  sunIs247: boolean,
  wkCountRaw: number,
): {displayGrade: DisplayGrade; is247Weekend: boolean} {
  const is247Weekend = satIs247 && sunIs247;
  return {
    displayGrade: formatDisplayGrade(wkGrade, is247Weekend, wkCountRaw),
    is247Weekend,
  };
}

/** Minimal weekday/weekend grade fields required to rank service rows by convenience. */
export interface GradeSortable {
  readonly wdGrade: string;
  readonly weGrade: string;
  readonly wdHEff?: number | null;
  readonly weHEff?: number | null;
  readonly wdCount?: number;
  readonly operatorSlug?: string;
  readonly destSlug?: string;
}

function cmpLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Comparator sorting two grade rows from best to worst convenience matching
 * `compute_best_by_tier` in `crates/waitgrade-core/src/tiers.rs`:
 * `wdGrade` rank -> `weGrade` rank -> `wdHEff` -> `weHEff` -> `wdCount` desc -> `operatorSlug` -> `destSlug`.
 */
export function compareGradePairs(a: GradeSortable, b: GradeSortable): number {
  return (
    displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
    displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
    (a.wdHEff ?? Number.POSITIVE_INFINITY) -
      (b.wdHEff ?? Number.POSITIVE_INFINITY) ||
    (a.weHEff ?? Number.POSITIVE_INFINITY) -
      (b.weHEff ?? Number.POSITIVE_INFINITY) ||
    (b.wdCount ?? 0) - (a.wdCount ?? 0) ||
    cmpLex(a.operatorSlug ?? '', b.operatorSlug ?? '') ||
    cmpLex(a.destSlug ?? '', b.destSlug ?? '')
  );
}

/**
 * Selects the highest-convenience row from `rows` using {@link compareGradePairs}.
 * Prefers rows with weekday service (`wdGrade !== '—'`), falls back only to
 * rows with weekend service (`weGrade !== '—'`), and returns `null` when `rows`
 * is empty or every row is inactive (`'—'` on both weekday and weekend).
 * Matches `compute_best_by_tier` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function pickBestGradeRow<T extends GradeSortable>(
  rows: readonly T[],
): T | null {
  const weekdayOperating = rows.filter((r) => r.wdGrade !== '—');
  const pool =
    weekdayOperating.length > 0
      ? weekdayOperating
      : rows.filter((r) => r.weGrade !== '—');
  if (pool.length === 0) {
    return null;
  }
  return [...pool].sort(compareGradePairs)[0] ?? null;
}

/**
 * Returns `true` when weekday and weekend display grades are identical and represent
 * active service (`!== '—'`), allowing badges to condense into a single `DAILY` cell.
 */
export function shouldCondenseDaily(wdGrade: string, weGrade: string): boolean {
  return wdGrade === weGrade && wdGrade !== '—';
}

/**
 * Returns `true` when weekend service drops by at least two base letter grades
 * relative to weekday service (ignoring `'★'` 24/7 markers), or drops from any
 * active weekday grade (`'A'`–`'F'`) to `'—'` (no weekend service).
 */
export function isWeekendCliff(wdGrade: string, weGrade: string): boolean {
  const wdBase = normGrade(wdGrade).replace('★', '');
  const weBase = normGrade(weGrade).replace('★', '');
  if (wdBase === '—') {
    return false;
  }
  if (weBase === '—') {
    return true;
  }
  return (
    gradeRank(wdBase as GradeLetter) - gradeRank(weBase as GradeLetter) >= 2
  );
}

/**
 * Computes the winning destination per distance tier across `rows`.
 * Tiers without destinations or with only inactive `—/—` rows map to `null`;
 * within each tier, {@link pickBestGradeRow} selects the top corridor
 * (preferring operating weekday service, matching `compute_best_by_tier` in
 * `crates/waitgrade-core/src/tiers.rs`).
 */
export function computeBestByTier(
  rows: readonly StationDestinationRow[],
): Record<DistanceTier, TierWinner | null> {
  const bestByTier: Record<DistanceTier, TierWinner | null> = {
    Urban: null,
    Regional: null,
    'Inter-City': null,
    'Long-Distance': null,
  };
  for (const tier of TIER_ORDER) {
    const tierRows = rows.filter((d) => d.tier === tier);
    const best = pickBestGradeRow(tierRows);
    if (!best) {
      continue;
    }
    bestByTier[tier] = {
      route: best.routeLabel ?? best.operator,
      destination: best.destName,
      mode: best.mode,
      wdGrade: best.wdGrade,
      wdHEff: best.wdHEff,
      weGrade: best.weGrade,
      weHEff: best.weHEff,
    };
  }
  return bestByTier;
}

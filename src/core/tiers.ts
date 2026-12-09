import type {DisplayGrade, DistanceTier, GradeLetter} from './types.js';

/** Distance boundaries and upper effective-headway limits for a service tier. */
export interface TierSpec {
  tier: DistanceTier;
  minKm: number;
  maxKm: number;
  bounds: ReadonlyArray<readonly [number, GradeLetter]>;
}

/** Canonical display order for distance tiers from shortest to longest. */
export const TIER_ORDER: readonly DistanceTier[] = [
  'Urban',
  'Regional',
  'Inter-City',
  'Long-Distance',
];

/** Maximum effective headway thresholds (in minutes) for grades A–D per tier. */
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

/** Maps a route distance in kilometers to its WaitGrade service tier. */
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

/** Computes the base A–F letter grade for an effective headway in a distance tier. */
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

/** Formats a base letter grade for display, adding `★` for 24/7 or `—` for zero trains. */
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

/** Normalizes arbitrary grade input strings into canonical display grade tokens. */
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

/** Returns numeric sort rank for a base grade letter (4 for A down to 0 for F). */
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

/** Returns ascending sort rank for display grades (0 best `A★`, 10 worst `—`). */
export function displayGradeRank(grade: string): number {
  return DISPLAY_GRADE_RANK[grade] ?? 10;
}

/** Selects the worse (higher effective headway) of Saturday and Sunday evaluations. */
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

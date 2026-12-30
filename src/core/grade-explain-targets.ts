import {TIER_THRESHOLDS} from './tiers.js';
import type {DisplayGrade, DistanceTier} from './types.js';
import {formatCutoff} from './units.js';

/** Target next grade and effective headway ceiling for trip grade explanations. */
export interface NextGradeTarget {
  nextGrade: DisplayGrade | null;
  nextIs247: boolean;
  nextTargetMaxHEff: number | null;
}

/** Computes the next achievable grade (or 24/7 `A`) and its effective headway ceiling. */
export function nextGradeFor(
  currentGrade: DisplayGrade,
  tier: DistanceTier,
  is247 = false,
): NextGradeTarget {
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const is247Capable = tier === 'Urban' || tier === 'Regional';
  switch (currentGrade) {
    case '—':
    case 'F':
      return {
        nextGrade: 'D',
        nextIs247: is247,
        nextTargetMaxHEff: bounds[3][0],
      };
    case 'D':
      return {
        nextGrade: 'C',
        nextIs247: is247,
        nextTargetMaxHEff: bounds[2][0],
      };
    case 'C':
      return {
        nextGrade: 'B',
        nextIs247: is247,
        nextTargetMaxHEff: bounds[1][0],
      };
    case 'B':
      return {
        nextGrade: 'A',
        nextIs247: is247,
        nextTargetMaxHEff: bounds[0][0],
      };
    case 'A':
      return !is247 && is247Capable
        ? {nextGrade: 'A', nextIs247: true, nextTargetMaxHEff: bounds[0][0]}
        : {nextGrade: null, nextIs247: false, nextTargetMaxHEff: null};
    default:
      return {nextGrade: null, nextIs247: false, nextTargetMaxHEff: null};
  }
}

/** Formats the distance-tier headway range label and upper bound for `grade`. */
export function tierBandText(
  grade: DisplayGrade,
  tier: DistanceTier,
): {label: string; upperBound: number | null} {
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const idx = ['A', 'B', 'C', 'D'].indexOf(grade);
  if (idx === 0) {
    return {label: formatCutoff('≤', bounds[0][0]), upperBound: bounds[0][0]};
  }
  if (idx > 0) {
    const [lo, hi] = [bounds[idx - 1][0], bounds[idx][0]];
    return {label: `> ${lo}–${hi} min`, upperBound: hi};
  }
  return {label: formatCutoff('>', bounds[3][0]), upperBound: null};
}

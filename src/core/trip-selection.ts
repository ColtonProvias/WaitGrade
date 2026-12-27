import {DIRECT_DOMINANCE_SUPPRESSION} from './spec-constants.js';
import {displayGradeRank} from './tiers.js';
import type {DisplayGrade, TripSnapshot} from './types.js';

// Mirrors `HEFF_TIE_TOLERANCE_MIN` in `crates/waitgrade-core/src/trip_selection.rs`.
const HEFF_TIE_TOLERANCE_MIN = 0.1;

const ELIGIBLE_DIRECT_GRADES = new Set<string>(
  DIRECT_DOMINANCE_SUPPRESSION.eligibleDirectGrades.flatMap((grade) => [
    grade,
    `${grade}★`,
  ]),
);

/**
 * Returns `true` only when direct-only service already achieves `A★` on both
 * weekdays and weekends, so running multi-hop search cannot improve either grade.
 */
export function shouldBypassMultihop(directCandidate: TripSnapshot): boolean {
  return (
    directCandidate.directOnlySummary.weekdayGrade === 'A★' &&
    directCandidate.directOnlySummary.weekendGrade === 'A★'
  );
}

// Mirrors `should_suppress_transfers_for_direct_dominance` in
// `crates/waitgrade-core/src/transfer_policy.rs:270`.
function shouldSuppressTransfersForDirectDominance(
  directGrade: DisplayGrade,
  directHEff: number | null,
  combinedHEff: number | null,
): boolean {
  if (!ELIGIBLE_DIRECT_GRADES.has(directGrade)) {
    return false;
  }
  if (directHEff === null || combinedHEff === null) {
    return false;
  }
  if (
    !Number.isFinite(directHEff) ||
    directHEff <= 0 ||
    !Number.isFinite(combinedHEff)
  ) {
    return false;
  }
  const gainMin = directHEff - combinedHEff;
  const gainFrac = gainMin / directHEff;
  return (
    gainMin < DIRECT_DOMINANCE_SUPPRESSION.minHEffGainMin ||
    gainFrac < DIRECT_DOMINANCE_SUPPRESSION.minHEffGainPct / 100
  );
}

function candidateUsesTransfers(candidate: TripSnapshot): boolean {
  return (
    Boolean(candidate.transferSummary) ||
    candidate.combined.weekday.transferKept > 0 ||
    candidate.combined.saturday.transferKept > 0 ||
    candidate.combined.sunday.transferKept > 0
  );
}

function compareDayMetric(
  candidateGrade: DisplayGrade,
  candidateHEff: number | null,
  incumbentGrade: DisplayGrade,
  incumbentHEff: number | null,
  suppressImprovement: boolean,
): -1 | 0 | 1 {
  const candidateRank = displayGradeRank(candidateGrade);
  const incumbentRank = displayGradeRank(incumbentGrade);
  if (candidateRank > incumbentRank) {
    return -1;
  }
  if (candidateRank < incumbentRank) {
    return suppressImprovement ? 0 : 1;
  }

  const candidateNorm =
    candidateHEff !== null && Number.isFinite(candidateHEff)
      ? candidateHEff
      : null;
  const incumbentNorm =
    incumbentHEff !== null && Number.isFinite(incumbentHEff)
      ? incumbentHEff
      : null;
  if (candidateNorm === null && incumbentNorm === null) {
    return 0;
  }
  if (candidateNorm !== null && incumbentNorm === null) {
    return suppressImprovement ? 0 : 1;
  }
  if (candidateNorm === null && incumbentNorm !== null) {
    return -1;
  }
  if (candidateNorm !== null && incumbentNorm !== null) {
    if (candidateNorm > incumbentNorm + HEFF_TIE_TOLERANCE_MIN) {
      return -1;
    }
    if (candidateNorm < incumbentNorm - HEFF_TIE_TOLERANCE_MIN) {
      return suppressImprovement ? 0 : 1;
    }
  }
  return 0;
}

/**
 * Returns `true` when `candidate` should replace `incumbent` under ADR 0013 §3:
 * weekday is compared first, then weekend, then raw departure counts, while
 * suppressing marginal transfer improvements against dominant direct service.
 */
export function isBetterTripCandidate(
  candidate: TripSnapshot,
  incumbent: TripSnapshot,
): boolean {
  const usesTransfers = candidateUsesTransfers(candidate);
  const weekdaySuppressed =
    usesTransfers &&
    shouldSuppressTransfersForDirectDominance(
      incumbent.directOnlySummary.weekdayGrade,
      incumbent.directOnlySummary.weekdayHEff,
      candidate.combined.summary.weekdayHEff,
    );
  const weekendSuppressed =
    usesTransfers &&
    shouldSuppressTransfersForDirectDominance(
      incumbent.directOnlySummary.weekendGrade,
      incumbent.directOnlySummary.weekendHEff,
      candidate.combined.summary.weekendHEff,
    );

  const weekdayCmp = compareDayMetric(
    candidate.combined.summary.weekdayGrade,
    candidate.combined.summary.weekdayHEff,
    incumbent.combined.summary.weekdayGrade,
    incumbent.combined.summary.weekdayHEff,
    weekdaySuppressed,
  );
  if (weekdayCmp !== 0) {
    return weekdayCmp > 0;
  }

  const weekendCmp = compareDayMetric(
    candidate.combined.summary.weekendGrade,
    candidate.combined.summary.weekendHEff,
    incumbent.combined.summary.weekendGrade,
    incumbent.combined.summary.weekendHEff,
    weekendSuppressed,
  );
  if (weekendCmp !== 0) {
    return weekendCmp > 0;
  }

  if (
    !weekdaySuppressed &&
    candidate.combined.weekday.countRaw !== incumbent.combined.weekday.countRaw
  ) {
    return (
      candidate.combined.weekday.countRaw > incumbent.combined.weekday.countRaw
    );
  }

  if (!weekendSuppressed) {
    const candidateWeekendCount =
      candidate.combined.saturday.countRaw + candidate.combined.sunday.countRaw;
    const incumbentWeekendCount =
      incumbent.combined.saturday.countRaw + incumbent.combined.sunday.countRaw;
    if (candidateWeekendCount !== incumbentWeekendCount) {
      return candidateWeekendCount > incumbentWeekendCount;
    }
  }

  return false;
}

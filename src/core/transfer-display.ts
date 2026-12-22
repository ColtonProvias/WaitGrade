import {TRANSFER_LIFT_BADGE} from './spec-constants.js';
import {gradeRank, normGrade} from './tiers.js';
import type {
  DisplayGrade,
  GradeLetter,
  ServiceTierEvaluation,
  TransferSummary,
  TripSnapshot,
} from './types.js';

/** Formatted transfer-hub disclosure cue rendered on transfer-lifted trip pages (`#26`). */
export interface TransferLiftCue {
  /** Primary interchange hub name. */
  readonly hubName: string;
  /** All deduplicated interchange hub names in order. */
  readonly hubNames: readonly string[];
  /** Direct-only weekday display grade (or `'—'` when no direct service exists). */
  readonly directGrade: DisplayGrade;
  /** Rider-facing disclosure string (e.g. `"Transfer at SFO · Direct alone: D"` or `"2 transfers (A, B) · No direct train"`). */
  readonly label: string;
}

function baseLetter(grade: DisplayGrade): GradeLetter | null {
  const clean = normGrade(grade).replace('★', '');
  if (
    clean === 'A' ||
    clean === 'B' ||
    clean === 'C' ||
    clean === 'D' ||
    clean === 'F'
  ) {
    return clean;
  }
  return null;
}

function resolveTransferHubNames(summary: TransferSummary): string[] {
  const seen = new Set<string>();
  const hubs: string[] = [];
  for (const raw of summary.transferHubs ?? []) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      hubs.push(trimmed);
    }
  }
  if (hubs.length > 0) {
    return hubs;
  }
  for (const leg of summary.representativeLegs) {
    const atStop = leg.transferAfter?.atStopName?.trim();
    if (atStop && !seen.has(atStop)) {
      seen.add(atStop);
      hubs.push(atStop);
    }
  }
  return hubs;
}

function hasTransfers(summary: TransferSummary): boolean {
  return summary.typicalTransfers > 0 || (summary.transferTripCount ?? 0) > 0;
}

function meetsTransferShareThreshold(
  summary: TransferSummary,
  directTripCount: number,
  transferTripCount: number,
): boolean {
  if (directTripCount === 0) {
    return true;
  }
  const total = directTripCount + transferTripCount;
  if (total <= 0) {
    return summary.typicalTransfers > 0;
  }
  const sharePct = (transferTripCount / total) * 100;
  return sharePct + 1e-9 >= TRANSFER_LIFT_BADGE.minTransferSharePct;
}

function meetsLiftThreshold(
  combinedGrade: DisplayGrade,
  directGrade: DisplayGrade,
  combinedHEff: number | null,
  directHEff: number | null,
): boolean {
  if (directGrade === '—') {
    return true;
  }
  const combinedBase = baseLetter(combinedGrade);
  const directBase = baseLetter(directGrade);
  if (
    combinedBase &&
    directBase &&
    gradeRank(combinedBase) - gradeRank(directBase) >=
      TRANSFER_LIFT_BADGE.minGradeLift
  ) {
    return true;
  }
  if (
    combinedHEff !== null &&
    directHEff !== null &&
    Number.isFinite(combinedHEff) &&
    Number.isFinite(directHEff) &&
    directHEff > 0
  ) {
    const reductionPct = ((directHEff - combinedHEff) / directHEff) * 100;
    if (reductionPct + 1e-9 >= TRANSFER_LIFT_BADGE.minHEffReductionPct) {
      return true;
    }
  }
  return false;
}

function formatTransferLiftLabel(
  hubNames: readonly string[],
  directGrade: DisplayGrade,
): string {
  const prefix =
    hubNames.length === 1
      ? `Transfer at ${hubNames[0]}`
      : `${hubNames.length} transfers (${hubNames.join(', ')})`;
  const suffix =
    directGrade === '—' ? 'No direct train' : `Direct alone: ${directGrade}`;
  return `${prefix} · ${suffix}`;
}

/**
 * Computes the `#26` prominent transfer-hub disclosure cue for a trip view.
 *
 * Returns `{ hubName, hubNames, directGrade, label }` strictly when
 * `activeTier.slug === 'combined'`, `trip.transferSummary` includes transfers,
 * at least one hub name is available, **and** both ADR 0013 §5 thresholds pass:
 * - Combined improves over `directOnlySummary` by `>= 1` letter grade OR reduces weekday
 *   `H_eff` by `>= 15%` (or no direct service exists: `directGrade === '—'`), AND
 * - Transfers account for `>= 10%` of kept departures (or `directTripCount === 0`).
 */
export function getTransferLiftCue(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
): TransferLiftCue | null {
  if (activeTier.slug.toLowerCase() !== 'combined') {
    return null;
  }
  const summary = trip.transferSummary;
  if (!summary || !hasTransfers(summary)) {
    return null;
  }
  const hubNames = resolveTransferHubNames(summary);
  if (hubNames.length === 0) {
    return null;
  }

  const directSummary = trip.directOnlySummary;
  const directGrade = directSummary.weekdayGrade;
  const directHEff = directSummary.weekdayHEff;
  const combinedGrade = activeTier.summary.weekdayGrade;
  const combinedHEff = activeTier.summary.weekdayHEff;

  const directTripCount =
    summary.directTripCount ?? activeTier.weekday.directKept;
  const transferTripCount =
    summary.transferTripCount ?? activeTier.weekday.transferKept;

  if (
    !meetsTransferShareThreshold(summary, directTripCount, transferTripCount)
  ) {
    return null;
  }
  if (
    !meetsLiftThreshold(combinedGrade, directGrade, combinedHEff, directHEff)
  ) {
    return null;
  }

  return {
    hubName: hubNames[0],
    hubNames,
    directGrade,
    label: formatTransferLiftLabel(hubNames, directGrade),
  };
}

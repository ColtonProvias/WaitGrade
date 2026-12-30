import {TRANSFER_LIFT_BADGE} from './spec-constants.js';
import {gradeRank, normGrade} from './tiers.js';
import type {
  DisplayGrade,
  GradeLetter,
  OdSummary,
  ServiceTierEvaluation,
  StationDestinationRow,
  TransferSummary,
  TripSnapshot,
} from './types.js';
import {formatMinutes} from './units.js';

/** Formatted transfer-hub disclosure cue rendered on transfer-lifted trip pages (`#26`). */
export interface TransferLiftCue {
  /** Primary interchange hub name. */
  readonly hubName: string;
  /** All deduplicated interchange hub names in order. */
  readonly hubNames: readonly string[];
  /** Direct-only display grade (or `'—'` when no direct service exists). */
  readonly directGrade: DisplayGrade;
  /** Rider-facing disclosure string (e.g. `"Transfer at SFO · Direct alone: D"` or `"Transfer at SFO · Direct Weekend: D"`). */
  readonly label: string;
}

/** Formatted transfer-lift pill rendered on station destination rows. */
export interface StationRowTransferCue {
  readonly label: string;
  readonly title: string;
}

/** Formatted direct-only baseline text for `JourneyBreakdown` notes. */
export interface DirectOnlyTransferNote {
  readonly weekendOnly: boolean;
  readonly grade: DisplayGrade;
  readonly monoLabel: string;
}

function baseLetter(grade: DisplayGrade): GradeLetter | null {
  const clean = normGrade(grade);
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

function meetsGradeLift(
  combinedGrade: DisplayGrade,
  directGrade: DisplayGrade,
): boolean {
  if (directGrade === '—') {
    return true;
  }
  const combinedBase = baseLetter(combinedGrade);
  const directBase = baseLetter(directGrade);
  return Boolean(
    combinedBase &&
    directBase &&
    gradeRank(combinedBase) - gradeRank(directBase) >=
      TRANSFER_LIFT_BADGE.minGradeLift,
  );
}

function meetsHEffReduction(
  combinedHEff: number | null,
  directHEff: number | null,
): boolean {
  if (
    combinedHEff === null ||
    directHEff === null ||
    !Number.isFinite(combinedHEff) ||
    !Number.isFinite(directHEff) ||
    directHEff <= 0
  ) {
    return false;
  }
  const reductionPct = ((directHEff - combinedHEff) / directHEff) * 100;
  return reductionPct + 1e-9 >= TRANSFER_LIFT_BADGE.minHEffReductionPct;
}

function meetsLiftThreshold(
  combinedGrade: DisplayGrade,
  directGrade: DisplayGrade,
  combinedHEff: number | null,
  directHEff: number | null,
): boolean {
  return (
    meetsGradeLift(combinedGrade, directGrade) ||
    meetsHEffReduction(combinedHEff, directHEff)
  );
}

function formatTransferLiftLabel(
  hubNames: readonly string[],
  directGrade: DisplayGrade,
  weekendOnly = false,
): string {
  const prefix =
    hubNames.length === 1
      ? `Transfer at ${hubNames[0]}`
      : `${hubNames.length} transfers (${hubNames.join(', ')})`;
  if (directGrade === '—') {
    return `${prefix} · ${weekendOnly ? 'No direct weekend train' : 'No direct train'}`;
  }
  return `${prefix} · ${weekendOnly ? `Direct Weekend: ${directGrade}` : `Direct alone: ${directGrade}`}`;
}

/**
 * Formats the transfer-lift disclosure pill for a station board destination row.
 * Covers weekday grade lift, weekend-only grade lift, and same-grade weekday
 * effective-wait reductions meeting `TRANSFER_LIFT_BADGE.minHEffReductionPct`.
 */
export function formatStationRowTransferCue(
  row: StationDestinationRow,
): StationRowTransferCue | null {
  if (row.directWdGrade && row.directWdGrade !== row.wdGrade) {
    return {
      label: `With transfer · direct ${row.directWdGrade}`,
      title: `This row grade includes timed transfers; direct single-seat service alone scores ${row.directWdGrade}.`,
    };
  }
  if (row.directWeGrade && row.directWeGrade !== row.weGrade) {
    return {
      label: `With transfer · Weekend direct ${row.directWeGrade}`,
      title: `This row's weekend grade includes timed transfers; direct single-seat weekend service alone scores ${row.directWeGrade}.`,
    };
  }
  const directWdHEff = row.directWdHEff ?? null;
  if (
    row.directWdGrade &&
    directWdHEff !== null &&
    meetsHEffReduction(row.wdHEff ?? null, directWdHEff)
  ) {
    const directWait = formatMinutes(directWdHEff, {
      approx: true,
      integer: true,
    });
    return {
      label: `With transfer · direct ${directWait}`,
      title: `Timed transfers reduce effective wait spacing from ${directWait} direct-only (${row.directWdGrade}).`,
    };
  }
  return null;
}

/**
 * Formats the direct-only baseline grade note for `JourneyBreakdown`, switching
 * to weekend metrics when only the weekend grade improves with transfers.
 */
export function formatDirectOnlyTransferNote(
  sum: Pick<
    OdSummary,
    | 'weekdayGrade'
    | 'directWeekdayGrade'
    | 'directWeekdayHEff'
    | 'weekendGrade'
    | 'directWeekendGrade'
    | 'directWeekendHEff'
  >,
): DirectOnlyTransferNote {
  const weekendOnly =
    sum.directWeekdayGrade === sum.weekdayGrade &&
    sum.directWeekendGrade !== sum.weekendGrade;
  const grade = weekendOnly ? sum.directWeekendGrade : sum.directWeekdayGrade;
  const hEff = weekendOnly ? sum.directWeekendHEff : sum.directWeekdayHEff;
  const prefix = weekendOnly ? 'Weekend' : 'Weekday';
  return {
    weekendOnly,
    grade,
    monoLabel: `${prefix} ${grade} (${hEff !== null ? formatMinutes(hEff) : '—'})`,
  };
}

/**
 * Computes the `#26` prominent transfer-hub disclosure cue for a trip view.
 *
 * Returns `{ hubName, hubNames, directGrade, label }` strictly when
 * `activeTier.slug === 'combined'`, `trip.transferSummary` includes transfers,
 * at least one hub name is available, **and** ADR 0013 §5 thresholds pass:
 * - Weekday combined improves over `directOnlySummary` by `>= 1` letter grade OR reduces
 *   weekday `H_eff` by `>= 15%` (or no direct service exists: `directGrade === '—'`), with
 *   transfers accounting for `>= 10%` of kept departures (or `directTripCount === 0`), OR
 * - Weekend-only grade lifts by `>= 1` letter (`directWeekendGrade !== weekendGrade`) with
 *   transfers accounting for `>= 10%` of weekend kept departures (or `directKept === 0`).
 */
export function getTransferLiftCue(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
): TransferLiftCue | null {
  if (activeTier.slug.toLowerCase() !== 'combined') {
    return null;
  }
  const summary = trip.transferSummary;
  if (!summary) {
    return null;
  }
  const weDirectKept =
    activeTier.saturday.directKept + activeTier.sunday.directKept;
  const weTransferKept =
    activeTier.saturday.transferKept + activeTier.sunday.transferKept;
  if (!hasTransfers(summary) && weTransferKept <= 0) {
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
    hasTransfers(summary) &&
    meetsTransferShareThreshold(summary, directTripCount, transferTripCount) &&
    meetsLiftThreshold(combinedGrade, directGrade, combinedHEff, directHEff)
  ) {
    return {
      hubName: hubNames[0],
      hubNames,
      directGrade,
      label: formatTransferLiftLabel(hubNames, directGrade),
    };
  }

  const directWeGrade = directSummary.weekendGrade;
  const combinedWeGrade = activeTier.summary.weekendGrade;
  if (
    directGrade === combinedGrade &&
    weTransferKept > 0 &&
    directWeGrade !== combinedWeGrade &&
    meetsTransferShareThreshold(summary, weDirectKept, weTransferKept) &&
    meetsGradeLift(combinedWeGrade, directWeGrade)
  ) {
    return {
      hubName: hubNames[0],
      hubNames,
      directGrade: directWeGrade,
      label: formatTransferLiftLabel(hubNames, directWeGrade, true),
    };
  }

  return null;
}

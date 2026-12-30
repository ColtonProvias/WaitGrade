import {baseGradeKey} from './grade-labels.js';
import {INTERPRETATION_BOUNDARY_SENTENCE} from './civic.js';
import {slugifyCity} from './config-types.js';
import {SITE_ORIGIN} from './constants.js';
import {displayGradeRank, gradeRank, normGrade} from './tiers.js';
import type {
  AgencyLineSummary,
  DisplayGrade,
  GradeDistribution,
  GradeLetter,
  LineStopGradeRow,
} from './types.js';

/** Filter categories supported by the agency line equity table. */
export type AgencyLineFilter = 'all' | 'weekend-cliffs' | 'equity-spread';

/** Sort keys supported by the agency line equity table. */
export type AgencyLineSort =
  | 'worst-floor'
  | 'equity-spread'
  | 'weekend-cliff'
  | 'best-hubs'
  | 'line-order';

/** Stop visibility modes shared between horizontal strip maps and vertical line spines. */
export type LineViewFilter = 'all' | 'key' | 'part-week';

/** Minimal indexed station fields required to build a city transit scorecard. */
export interface LocationScorecardStation {
  readonly code: string;
  readonly slug: string;
  readonly name: string;
  readonly wdGrade?: DisplayGrade | string;
  readonly wd247?: boolean;
  readonly weGrade?: DisplayGrade | string;
  readonly we247?: boolean;
  readonly weekdayTrips: number;
  readonly destinationCount: number;
  readonly services: readonly string[];
}

/** Ranked hub or weekend-drop highlight entry on a city transit scorecard. */
export interface LocationSpotlightEntry {
  readonly slug: string;
  readonly name: string;
  readonly code: string;
  readonly wdGrade: DisplayGrade;
  readonly wd247?: boolean;
  readonly weGrade: DisplayGrade;
  readonly we247?: boolean;
  readonly weekdayTrips: number;
  readonly services: readonly string[];
}

/** Precomputed summary metrics, distributions, and spotlights for `/location/[locationSlug]`. */
export interface LocationScorecardData {
  readonly city: string;
  readonly citySlug: string;
  readonly totalStations: number;
  readonly wdEvaluatedCount: number;
  readonly weEvaluatedCount: number;
  readonly wdDashSharePct: number;
  readonly weDashSharePct: number;
  readonly medianWdGrade: DisplayGrade;
  readonly medianWeGrade: DisplayGrade;
  readonly wdAcPct: number;
  readonly wdAbPct: number;
  readonly weAcPct: number;
  readonly weAbPct: number;
  readonly wdDistribution: GradeDistribution;
  readonly weDistribution: GradeDistribution;
  readonly showSpotlight: boolean;
  readonly topHubs: LocationSpotlightEntry[];
  readonly weekendDrops: LocationSpotlightEntry[];
  readonly summaryText: string;
}

/** Single visible stop along a line strip map paired with skipped-stop counts ahead of it. */
export interface VisibleLineStop {
  readonly stop: LineStopGradeRow;
  readonly seqIndex: number;
  readonly skipCountBefore: number;
}

/**
 * Returns ascending base grade rank where zero service (`'—'`) ranks `-1`
 * (strictly below `'F' = 0` up to `'A' = 4`).
 */
export function rankGradeWithDash(grade: string | null | undefined): number {
  const base = normGrade(grade);
  if (base === '—') {
    return -1;
  }
  return gradeRank(base as GradeLetter);
}

/**
 * Computes the largest weekday or weekend grade-tier gap between a line's Major Hubs (75th pct)
 * and its All-Stops Floor (10th pct), treating `'—'` as `-1` (strictly below `'F' = 0`).
 */
export function computeEquitySpread(
  hubsWd: string,
  hubsWe: string,
  floorWd: string,
  floorWe: string,
): number {
  return Math.max(
    0,
    rankGradeWithDash(hubsWd) - rankGradeWithDash(floorWd),
    rankGradeWithDash(hubsWe) - rankGradeWithDash(floorWe),
  );
}

/** Counts base `A–F` and `'—'` buckets across a sequence of display grades. */
export function computeGradeDistribution(
  grades: ReadonlyArray<string | null | undefined>,
): GradeDistribution {
  const dist: GradeDistribution = {A: 0, B: 0, C: 0, D: 0, F: 0, dash: 0};
  for (const g of grades) {
    const key = baseGradeKey(g);
    if (key === '—') {
      dist.dash += 1;
    } else {
      dist[key] += 1;
    }
  }
  return dist;
}

/**
 * Selects the conservative median {@link DisplayGrade} from `grades`, sorting `'—'`
 * strictly below `'F'` and returning `'—'` when `grades` is empty.
 */
export function computeMedianDisplayGrade(
  grades: ReadonlyArray<string | null | undefined>,
): DisplayGrade {
  if (grades.length === 0) {
    return '—';
  }
  // Grade-only helper: callers without 24/7 flags compute letter-grade median.
  const sorted = grades
    .map((g) => normGrade(g))
    .sort((a, b) => displayGradeRank(a, false) - displayGradeRank(b, false));
  return sorted[Math.floor(sorted.length / 2)] ?? '—';
}

function pctOf(count: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((count / total) * 100);
}

/**
 * Computes city-level grade distributions, median hub grades, `% A–C`/`% A–B` shares,
 * and spotlight cards from indexed stations for static `/location/[locationSlug]` scorecards.
 */
export function buildLocationScorecard(
  city: string,
  stations: readonly LocationScorecardStation[],
  citySlugOverride?: string,
): LocationScorecardData {
  const citySlug = citySlugOverride || slugifyCity(city);
  const totalStations = stations.length;
  const wdGrades = stations.map((s) => normGrade(s.wdGrade));
  const weGrades = stations.map((s) => normGrade(s.weGrade));

  const wdDistribution = computeGradeDistribution(wdGrades);
  const weDistribution = computeGradeDistribution(weGrades);
  const wdEvaluatedCount = totalStations - wdDistribution.dash;
  const weEvaluatedCount = totalStations - weDistribution.dash;
  const wdDashSharePct = pctOf(wdDistribution.dash, totalStations);
  const weDashSharePct = pctOf(weDistribution.dash, totalStations);

  const medianWdGrade = computeMedianDisplayGrade(wdGrades);
  const medianWeGrade = computeMedianDisplayGrade(weGrades);

  const wdAcPct = pctOf(
    wdDistribution.A + wdDistribution.B + wdDistribution.C,
    totalStations,
  );
  const wdAbPct = pctOf(wdDistribution.A + wdDistribution.B, totalStations);
  const weAcPct = pctOf(
    weDistribution.A + weDistribution.B + weDistribution.C,
    totalStations,
  );
  const weAbPct = pctOf(weDistribution.A + weDistribution.B, totalStations);

  const showSpotlight = totalStations >= 4;
  let topHubs: LocationSpotlightEntry[] = [];
  let weekendDrops: LocationSpotlightEntry[] = [];

  if (showSpotlight) {
    const normalized = stations.map((s) => ({
      slug: s.slug,
      name: s.name,
      code: s.code,
      wdGrade: normGrade(s.wdGrade),
      ...(s.wd247 ? {wd247: true} : {}),
      weGrade: normGrade(s.weGrade),
      ...(s.we247 ? {we247: true} : {}),
      weekdayTrips: s.weekdayTrips,
      destinationCount: s.destinationCount,
      services: s.services,
    }));

    topHubs = [...normalized]
      .filter((s) => s.wdGrade !== '—')
      .sort(
        (a, b) =>
          displayGradeRank(a.wdGrade, Boolean(a.wd247)) -
            displayGradeRank(b.wdGrade, Boolean(b.wd247)) ||
          displayGradeRank(a.weGrade, Boolean(a.we247)) -
            displayGradeRank(b.weGrade, Boolean(b.we247)) ||
          b.weekdayTrips - a.weekdayTrips ||
          b.destinationCount - a.destinationCount ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 3)
      .map(({destinationCount: _dc, ...rest}) => rest);

    const topHubSlugs = new Set(topHubs.map((h) => h.slug));
    weekendDrops = [...normalized]
      .map((s) => ({
        entry: s,
        drop: rankGradeWithDash(s.wdGrade) - rankGradeWithDash(s.weGrade),
      }))
      .filter(({drop}) => drop >= 1)
      .sort(
        (a, b) =>
          b.drop - a.drop ||
          displayGradeRank(b.entry.weGrade, Boolean(b.entry.we247)) -
            displayGradeRank(a.entry.weGrade, Boolean(a.entry.we247)) ||
          (topHubSlugs.has(a.entry.slug) ? 1 : 0) -
            (topHubSlugs.has(b.entry.slug) ? 1 : 0) ||
          b.entry.weekdayTrips - a.entry.weekdayTrips ||
          a.entry.name.localeCompare(b.entry.name),
      )
      .slice(0, 3)
      .map(({entry: {destinationCount: _dc, ...rest}}) => rest);
  }

  const stationWord = totalStations === 1 ? 'station' : 'stations';
  const summaryText = `${city} WaitGrade Scorecard (${totalStations} indexed ${stationWord}): Median hub Weekday ${medianWdGrade} / Weekend ${medianWeGrade}; ${wdAcPct}% A–C weekdays (${wdAbPct}% A–B, ${wdEvaluatedCount}/${totalStations} active), ${weAcPct}% A–C weekends (${weEvaluatedCount}/${totalStations} active). ${INTERPRETATION_BOUNDARY_SENTENCE} Source: ${SITE_ORIGIN}/location/${citySlug}`;

  return {
    city,
    citySlug,
    totalStations,
    wdEvaluatedCount,
    weEvaluatedCount,
    wdDashSharePct,
    weDashSharePct,
    medianWdGrade,
    medianWeGrade,
    wdAcPct,
    wdAbPct,
    weAcPct,
    weAbPct,
    wdDistribution,
    weDistribution,
    showSpotlight,
    topHubs,
    weekendDrops,
    summaryText,
  };
}

/** Filters agency lines by weekend cliff or Hubs-to-Floor equity spread criteria. */
export function filterAgencyLines(
  lines: readonly AgencyLineSummary[],
  filter: AgencyLineFilter,
): AgencyLineSummary[] {
  if (filter === 'weekend-cliffs') {
    return lines.filter((line) => line.isWeekendCliff);
  }
  if (filter === 'equity-spread') {
    return lines.filter((line) => line.equitySpread >= 2);
  }
  return [...lines];
}

function worstFloorRanks(line: AgencyLineSummary): {
  primary: number;
  secondary: number;
  maxFiniteHEff: number;
} {
  const wdRank = displayGradeRank(line.floorWdGrade, Boolean(line.floorWd247));
  const weRank = displayGradeRank(line.floorWeGrade, Boolean(line.floorWe247));
  const wdEff =
    line.floorWdHEff !== null && Number.isFinite(line.floorWdHEff)
      ? line.floorWdHEff
      : -1;
  const weEff =
    line.floorWeHEff !== null && Number.isFinite(line.floorWeHEff)
      ? line.floorWeHEff
      : -1;
  return {
    primary: Math.max(wdRank, weRank),
    secondary: Math.min(wdRank, weRank),
    maxFiniteHEff: Math.max(wdEff, weEff),
  };
}

function compareWorstFloor(a: AgencyLineSummary, b: AgencyLineSummary): number {
  const af = worstFloorRanks(a);
  const bf = worstFloorRanks(b);
  if (bf.primary !== af.primary) {
    return bf.primary - af.primary;
  }
  if (bf.secondary !== af.secondary) {
    return bf.secondary - af.secondary;
  }
  if (bf.maxFiniteHEff !== af.maxFiniteHEff) {
    return bf.maxFiniteHEff - af.maxFiniteHEff;
  }
  return (
    a.sortRank - b.sortRank ||
    a.shortName.localeCompare(b.shortName) ||
    a.lineSlug.localeCompare(b.lineSlug)
  );
}

function maxWeekendDrop(line: AgencyLineSummary): number {
  return Math.max(
    rankGradeWithDash(line.hubsWdGrade) - rankGradeWithDash(line.hubsWeGrade),
    rankGradeWithDash(line.floorWdGrade) - rankGradeWithDash(line.floorWeGrade),
  );
}

/**
 * Sorts agency lines deterministically, ranking `'—'` strictly below `'F'` in worst-floor sorts.
 */
export function sortAgencyLines(
  lines: readonly AgencyLineSummary[],
  sortBy: AgencyLineSort,
): AgencyLineSummary[] {
  const out = [...lines];
  if (sortBy === 'worst-floor') {
    return out.sort(compareWorstFloor);
  }
  if (sortBy === 'equity-spread') {
    return out.sort(
      (a, b) => b.equitySpread - a.equitySpread || compareWorstFloor(a, b),
    );
  }
  if (sortBy === 'weekend-cliff') {
    return out.sort(
      (a, b) =>
        (b.isWeekendCliff ? 1 : 0) - (a.isWeekendCliff ? 1 : 0) ||
        maxWeekendDrop(b) - maxWeekendDrop(a) ||
        compareWorstFloor(a, b),
    );
  }
  if (sortBy === 'best-hubs') {
    return out.sort(
      (a, b) =>
        displayGradeRank(a.hubsWdGrade, Boolean(a.hubsWd247)) -
          displayGradeRank(b.hubsWdGrade, Boolean(b.hubsWd247)) ||
        displayGradeRank(a.hubsWeGrade, Boolean(a.hubsWe247)) -
          displayGradeRank(b.hubsWeGrade, Boolean(b.hubsWe247)) ||
        (a.hubsWdHEff ?? Number.POSITIVE_INFINITY) -
          (b.hubsWdHEff ?? Number.POSITIVE_INFINITY) ||
        a.sortRank - b.sortRank ||
        a.shortName.localeCompare(b.shortName),
    );
  }
  return out.sort(
    (a, b) =>
      a.sortRank - b.sortRank ||
      a.shortName.localeCompare(b.shortName) ||
      a.lineSlug.localeCompare(b.lineSlug),
  );
}

function orderStopsForView(
  stops: readonly LineStopGradeRow[],
  branchStopSlugs?: readonly string[],
): LineStopGradeRow[] {
  if (!branchStopSlugs || branchStopSlugs.length === 0) {
    return [...stops].sort((a, b) => a.order - b.order);
  }
  const bySlug = new Map(stops.map((s) => [s.stopSlug, s]));
  const ordered: LineStopGradeRow[] = [];
  const seen = new Set<string>();
  for (const slug of branchStopSlugs) {
    if (seen.has(slug)) {
      continue;
    }
    const row = bySlug.get(slug);
    if (row) {
      seen.add(slug);
      ordered.push(row);
    }
  }
  return ordered.length > 0
    ? ordered
    : [...stops].sort((a, b) => a.order - b.order);
}

function addEvenlySampled(
  pool: readonly number[],
  quota: number,
  target: Set<number>,
): void {
  if (quota <= 0 || pool.length === 0) {
    return;
  }
  if (pool.length <= quota) {
    for (const idx of pool) {
      target.add(idx);
    }
    return;
  }
  for (let k = 0; k < quota; k++) {
    const pick = Math.floor((k * pool.length) / quota);
    target.add(pool[pick]);
  }
}

function selectKeyIndices(seq: readonly LineStopGradeRow[]): number[] {
  const n = seq.length;
  if (n <= 8) {
    return seq.map((_, i) => i);
  }

  const core = new Set<number>([0, n - 1]);
  const majorHubs: number[] = [];
  const exceptions: number[] = [];
  const skipContext: number[] = [];

  for (let i = 0; i < n; i++) {
    const s = seq[i];
    if (i === 0 || i === n - 1 || s.isTerminus || s.isFloorStop) {
      core.add(i);
    } else if (s.isMajorHub) {
      majorHubs.push(i);
    } else if (s.isPartWeek || s.excludedFromFloor || s.excludedFromWdFloor) {
      exceptions.push(i);
    } else if ((s.skipBefore ?? 0) > 0) {
      skipContext.push(i);
    }
  }

  const maxVisible = 10;
  const chosen = new Set<number>(core);
  const remaining = Math.max(0, maxVisible - chosen.size);

  if (majorHubs.length + exceptions.length <= remaining) {
    addEvenlySampled(majorHubs, majorHubs.length, chosen);
    addEvenlySampled(exceptions, exceptions.length, chosen);
  } else if (remaining > 0) {
    const majorHubQuota = Math.min(
      majorHubs.length,
      Math.max(0, remaining - Math.min(exceptions.length, 2)),
    );
    const exceptionQuota = Math.min(
      exceptions.length,
      Math.max(0, remaining - majorHubQuota),
    );
    addEvenlySampled(majorHubs, majorHubQuota, chosen);
    addEvenlySampled(exceptions, exceptionQuota, chosen);
  }

  const spare = Math.max(0, maxVisible - chosen.size);
  if (spare > 0 && skipContext.length > 0) {
    addEvenlySampled(skipContext, Math.min(skipContext.length, spare), chosen);
  }

  if (chosen.size < 4 && n >= 6) {
    const step = Math.floor(n / 4);
    for (let idx = step; idx < n - 1 && chosen.size < 5; idx += step) {
      chosen.add(idx);
    }
  }

  return Array.from(chosen).sort((a, b) => a - b);
}

/**
 * Selects visible stops and skipped-stop counts along a line so horizontal SVG strip maps
 * and vertical stop spines share an identical visible sequence.
 */
export function selectVisibleLineStops(
  stops: readonly LineStopGradeRow[],
  filter: LineViewFilter,
  branchStopSlugs?: readonly string[],
): VisibleLineStop[] {
  const seq = orderStopsForView(stops, branchStopSlugs);
  if (seq.length === 0) {
    return [];
  }

  if (filter === 'all') {
    return seq.map((stop, seqIndex) => ({
      stop,
      seqIndex,
      skipCountBefore: 0,
    }));
  }

  const chosenIndices =
    filter === 'part-week'
      ? seq.map((s, idx) => (s.isPartWeek ? idx : -1)).filter((idx) => idx >= 0)
      : selectKeyIndices(seq);

  return chosenIndices.map((seqIndex, pos) => ({
    stop: seq[seqIndex],
    seqIndex,
    skipCountBefore: pos === 0 ? 0 : seqIndex - chosenIndices[pos - 1] - 1,
  }));
}

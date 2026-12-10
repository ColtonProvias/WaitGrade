import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join} from 'node:path';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  displayGradeRank,
  pickBestGradeRow,
  pickWorseDay,
  TIER_ORDER,
} from '../src/core/tiers.js';
import type {
  ChangeDirection,
  ChangeDriverDay,
  ChangelogData,
  ChangelogDayBucket,
  ChangelogDayTotals,
  ChangelogHighlight,
  ChangelogTrigger,
  CorridorChangeEvent,
  CoverageChangeEvent,
  DisplayGrade,
  DistanceTier,
  FeedRefreshEvent,
  FeedRouteSummary,
  FeedRoutesMap,
  ModeCode,
  QuietArchiveRecord,
  RecentChangedBadge,
  RegionId,
  SiteIndex,
  StationChangeEvent,
  StationHubSnapshot,
  TierWinner,
  TripSnapshot,
} from '../src/core/types.js';
import type {FeedStateFile} from './feed-state.js';

/** Maximum Tier 1–2 corridor events stored per UTC calendar day bucket. */
export const MAX_CORRIDOR_CHANGES_PER_DAY = 80;

/** Maximum Tier 1–3 station events stored per UTC calendar day bucket. */
export const MAX_STATION_CHANGES_PER_DAY = 100;

/** Maximum Tier 3 agency/line coverage events stored per UTC calendar day bucket. */
export const MAX_LINE_CHANGES_PER_DAY = 60;

/** Maximum Tier 1–3 highlights retained across the 30-day fallback window. */
export const MAX_RECENT_HIGHLIGHTS = 10;

/** Hard upper byte limit (`100 KB`) enforced on serialized `v1/changelog.json`. */
export const CHANGELOG_MAX_BYTES = 100 * 1024;

/** Rolling retention window in UTC calendar days for `days[]`. */
export const WINDOW_DAYS = 7;

/** Rolling retention window in UTC calendar days for `recentHighlights[]`. */
export const HIGHLIGHT_WINDOW_DAYS = 30;

const MS_PER_DAY = 86_400_000;

/** Inputs consumed by {@link detectChangelogTrigger}. */
export interface DetectTriggerInput {
  explicitTrigger?: ChangelogTrigger;
  feedIds?: readonly string[];
  prevFeedState?: FeedStateFile;
  nextFeedState?: FeedStateFile;
  prevFeedDates?: Readonly<
    Record<string, {weekday: string; saturday: string; sunday: string}>
  >;
  nextFeedDates?: Readonly<
    Record<string, {weekday: string; saturday: string; sunday: string}>
  >;
  prevConfigSha256?: string;
  nextConfigSha256?: string;
  prevGitSha?: string;
  gitSha?: string;
}

/** Pure diff inputs comparing a previous live snapshot tree to a newly staged tree. */
export interface ChangelogDiffInput {
  prevIndex: SiteIndex | null;
  nextIndex: SiteIndex;
  prevTrips: ReadonlyMap<string, TripSnapshot>;
  nextTrips: ReadonlyMap<string, TripSnapshot>;
  prevStations: ReadonlyMap<string, StationHubSnapshot>;
  nextStations: ReadonlyMap<string, StationHubSnapshot>;
  prevFeedRoutes: FeedRoutesMap | null;
  nextFeedRoutes: FeedRoutesMap | null;
  prevChangelog: ChangelogData | null;
  prevFeedState?: FeedStateFile;
  nextFeedState?: FeedStateFile;
  trigger?: ChangelogTrigger;
  nowIso: string;
  gitSha?: string;
  prevGitSha?: string;
  prevConfigSha256?: string;
  nextConfigSha256?: string;
}

/** Result returned by {@link computeChangelogDiff} and {@link diffSnapshotDirs}. */
export interface ChangelogDiffResult {
  changelog: ChangelogData;
  hasNewMaterialEntries: boolean;
  daysChanged: boolean;
  newMaterialCount: number;
  quietUpdatesThisRun: number;
}

/** Filesystem options passed to {@link diffSnapshotDirs}. */
export interface DiffSnapshotDirsOptions {
  prevDir: string;
  nextDir: string;
  prevFeedState?: FeedStateFile;
  nextFeedState?: FeedStateFile;
  trigger?: ChangelogTrigger;
  nowIso: string;
  gitSha?: string;
  prevGitSha?: string;
  prevConfigSha256?: string;
  nextConfigSha256?: string;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function toUtcDateString(iso: string): string {
  const m = iso.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : new Date().toISOString().slice(0, 10);
}

function daysBetweenUtcDates(olderYmd: string, newerYmd: string): number {
  const a = Date.parse(`${olderYmd}T00:00:00Z`);
  const b = Date.parse(`${newerYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return 9999;
  }
  return Math.floor((b - a) / MS_PER_DAY);
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  mkdirSync(dirname(filePath), {recursive: true});
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
}

/**
 * Creates a clean schema v1 empty baseline `ChangelogData` manifest with zero events.
 */
export function createEmptyChangelog(opts: {
  nowIso: string;
  feedsCheckedCount: number;
}): ChangelogData {
  return {
    schemaVersion: 1,
    specVersion: SPEC_VERSION,
    lastCheckedAt: opts.nowIso,
    lastChangedAt: null,
    feedsCheckedCount: opts.feedsCheckedCount,
    quietUpdatesCount: 0,
    windowDays: 7,
    summary: {
      upgrades: 0,
      downgrades: 0,
      headwayShifts: 0,
      coverageChanges: 0,
      feedRefreshes: 0,
      feedErrors: 0,
      activeFeedIds: [],
    },
    days: [],
    recentHighlights: [],
    recentChangedSlugs: {
      stations: {},
      trips: {},
    },
  };
}

/**
 * Ensures `dataDir/changelog.json` exists on disk, preserving any valid existing file or
 * synthesizing an empty baseline from `dataDir/index.json` without emitting fake initial diffs.
 */
export function ensureBaselineChangelog(
  dataDir: string,
  nowIso = new Date().toISOString(),
): ChangelogData {
  const changelogPath = join(dataDir, 'changelog.json');
  if (existsSync(changelogPath)) {
    try {
      const parsed = JSON.parse(
        readFileSync(changelogPath, 'utf-8'),
      ) as Partial<ChangelogData>;
      if (
        parsed &&
        parsed.schemaVersion === 1 &&
        Array.isArray(parsed.days) &&
        parsed.summary &&
        parsed.recentChangedSlugs
      ) {
        return parsed as ChangelogData;
      }
    } catch {
      // Fall through to re-seed corrupt baseline
    }
  }

  let checkedAt = nowIso;
  let feedCount = 0;
  const indexPath = join(dataDir, 'index.json');
  if (existsSync(indexPath)) {
    try {
      const idx = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
      if (idx.generatedAt) {
        checkedAt = idx.generatedAt;
      }
      feedCount = Object.keys(idx.feedMeta ?? {}).length;
    } catch {
      // Fall back to defaults
    }
  }

  const baseline = createEmptyChangelog({
    nowIso: checkedAt,
    feedsCheckedCount: feedCount,
  });
  atomicWriteJson(changelogPath, baseline);
  return baseline;
}

/**
 * Returns the minimum effective headway change in minutes required to emit a Tier 2 shift
 * (`max(2.0m, 10% * prevHEff)` for Urban/Regional, `max(5.0m, 10% * prevHEff)` for Inter-City/Long-Distance).
 */
export function headwayShiftThreshold(
  prevHEff: number,
  distanceTier: DistanceTier,
): number {
  const floorMin =
    distanceTier === 'Inter-City' || distanceTier === 'Long-Distance'
      ? 5.0
      : 2.0;
  return Math.max(floorMin, 0.1 * prevHEff);
}

/**
 * Attributes an observed snapshot change to upstream GTFS updates, WaitGrade config edits,
 * or WaitGrade compiler/scoring changes using checksum and git revision comparisons.
 */
export function detectChangelogTrigger(
  input: DetectTriggerInput,
): ChangelogTrigger {
  if (input.explicitTrigger) {
    return input.explicitTrigger;
  }

  const rawFeeds = input.feedIds ?? [];
  const targetFeeds = rawFeeds.filter((f) => f !== 'curated');
  const prevFeeds = input.prevFeedState?.feeds ?? {};
  const nextFeeds = input.nextFeedState?.feeds ?? {};
  const globalConfigChanged = Boolean(
    input.prevConfigSha256 &&
    input.nextConfigSha256 &&
    input.prevConfigSha256 !== input.nextConfigSha256,
  );
  const compilerChanged = Boolean(
    input.prevGitSha && input.gitSha && input.prevGitSha !== input.gitSha,
  );

  if (rawFeeds.length > 0 && targetFeeds.length === 0) {
    if (globalConfigChanged) {
      return 'config-update';
    }
    if (compilerChanged) {
      return 'compiler-update';
    }
    return 'config-update';
  }

  const candidateFeeds =
    targetFeeds.length > 0
      ? targetFeeds
      : Array.from(
          new Set([...Object.keys(prevFeeds), ...Object.keys(nextFeeds)]),
        );

  let anyFeedUpstreamChanged = false;
  let anyFeedConfigChanged = false;

  for (const fid of candidateFeeds) {
    const p = prevFeeds[fid];
    const n = nextFeeds[fid];
    if (p?.zipSha256 && n?.zipSha256 && p.zipSha256 !== n.zipSha256) {
      anyFeedUpstreamChanged = true;
    }
    const pd = input.prevFeedDates?.[fid];
    const nd = input.nextFeedDates?.[fid];
    if (
      pd &&
      nd &&
      (pd.weekday !== nd.weekday ||
        pd.saturday !== nd.saturday ||
        pd.sunday !== nd.sunday)
    ) {
      anyFeedUpstreamChanged = true;
    }
    if (
      p?.configSha256 &&
      n?.configSha256 &&
      p.configSha256 !== n.configSha256
    ) {
      anyFeedConfigChanged = true;
    }
  }

  if (anyFeedConfigChanged) {
    return 'config-update';
  }
  if (anyFeedUpstreamChanged) {
    return 'gtfs-refresh';
  }
  if (globalConfigChanged) {
    return 'config-update';
  }
  if (compilerChanged) {
    return 'compiler-update';
  }
  return 'gtfs-refresh';
}

function datesChangedFor(
  a?: {weekday: string; saturday: string; sunday: string},
  b?: {weekday: string; saturday: string; sunday: string},
): boolean {
  if (!a || !b) {
    return false;
  }
  return (
    a.weekday !== b.weekday ||
    a.saturday !== b.saturday ||
    a.sunday !== b.sunday
  );
}

function computeTripDriverDay(
  trip: TripSnapshot,
  period: 'wd' | 'we',
): ChangeDriverDay {
  if (period === 'wd') {
    return 'weekday';
  }
  const sat = trip.combined.saturday;
  const sun = trip.combined.sunday;
  const worse = pickWorseDay(sat, sun);
  if (worse === sun && sat.hEff !== sun.hEff) {
    return 'sunday';
  }
  return 'saturday';
}

function buildStationIndexLookup(index: SiteIndex): {
  byCode: Map<string, SiteIndex['stations'][number]>;
  bySlug: Map<string, SiteIndex['stations'][number]>;
  feedIdsByName: Map<string, string>;
} {
  const byCode = new Map<string, SiteIndex['stations'][number]>();
  const bySlug = new Map<string, SiteIndex['stations'][number]>();
  const feedIdsByName = new Map<string, string>();
  for (const st of index.stations) {
    byCode.set(st.code.trim().toUpperCase(), st);
    bySlug.set(st.slug, st);
  }
  for (const [fid, meta] of Object.entries(index.feedMeta ?? {})) {
    feedIdsByName.set(meta.name.trim().toLowerCase(), fid);
  }
  return {byCode, bySlug, feedIdsByName};
}

function resolveTripFeedIds(
  trip: TripSnapshot,
  lookup: ReturnType<typeof buildStationIndexLookup>,
): string[] {
  if (trip.feedIds && trip.feedIds.length > 0) {
    return Array.from(new Set(trip.feedIds)).sort();
  }
  if (trip.sourceKind === 'curated-estimate') {
    return ['curated'];
  }
  const matched = new Set<string>();
  const orig =
    lookup.byCode.get(trip.originCode.trim().toUpperCase()) ??
    lookup.bySlug.get(trip.originSlug);
  const dest =
    lookup.byCode.get(trip.destCode.trim().toUpperCase()) ??
    lookup.bySlug.get(trip.destSlug);
  for (const op of trip.operators) {
    const fid = lookup.feedIdsByName.get(op.trim().toLowerCase());
    if (fid) {
      matched.add(fid);
    }
  }
  if (matched.size === 0 && orig?.feeds && dest?.feeds) {
    const destSet = new Set(dest.feeds);
    for (const fid of orig.feeds) {
      if (destSet.has(fid) && fid !== 'curated') {
        matched.add(fid);
      }
    }
  }
  if (matched.size === 0) {
    for (const fid of orig?.feeds ?? []) {
      if (fid !== 'curated') {
        matched.add(fid);
      }
    }
    for (const fid of dest?.feeds ?? []) {
      if (fid !== 'curated') {
        matched.add(fid);
      }
    }
  }
  return Array.from(matched).sort();
}

interface StationSummaryEval {
  tier: DistanceTier;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  wdHEff: number | null;
  weHEff: number | null;
  weDriverDay: ChangeDriverDay;
  operatorSlug?: string;
  routeLabel?: string;
}

function evaluateStationHubPrimary(
  hub: StationHubSnapshot,
): StationSummaryEval | null {
  const tierCandidates: Array<{
    tier: DistanceTier;
    winner: TierWinner;
    wdGrade: DisplayGrade;
    weGrade: DisplayGrade;
    wdHEff: number | null;
    weHEff: number | null;
  }> = [];

  for (const tier of TIER_ORDER) {
    const w = hub.bestByTier?.[tier];
    if (w) {
      tierCandidates.push({
        tier,
        winner: w,
        wdGrade: w.wdGrade,
        weGrade: w.weGrade,
        wdHEff: w.wdHEff,
        weHEff: w.weHEff,
      });
    }
  }

  const bestTier = pickBestGradeRow(tierCandidates);
  if (bestTier) {
    const matchingRow = hub.destinations.find(
      (r) =>
        r.tier === bestTier.tier &&
        r.destName === bestTier.winner.destination &&
        r.wdGrade === bestTier.wdGrade &&
        r.weGrade === bestTier.weGrade,
    );
    let weDriverDay: ChangeDriverDay = 'saturday';
    if (matchingRow) {
      const satH = matchingRow.satHEff ?? Number.POSITIVE_INFINITY;
      const sunH = matchingRow.sunHEff ?? Number.POSITIVE_INFINITY;
      if (sunH > satH) {
        weDriverDay = 'sunday';
      }
    }
    return {
      tier: bestTier.tier,
      wdGrade: bestTier.wdGrade,
      weGrade: bestTier.weGrade,
      wdHEff: bestTier.wdHEff,
      weHEff: bestTier.weHEff,
      weDriverDay,
      operatorSlug: matchingRow?.operatorSlug,
      routeLabel: bestTier.winner.route,
    };
  }

  const bestRow = pickBestGradeRow(hub.destinations);
  if (!bestRow) {
    return null;
  }
  const satH = bestRow.satHEff ?? Number.POSITIVE_INFINITY;
  const sunH = bestRow.sunHEff ?? Number.POSITIVE_INFINITY;
  return {
    tier: bestRow.tier,
    wdGrade: bestRow.wdGrade,
    weGrade: bestRow.weGrade,
    wdHEff: bestRow.wdHEff,
    weHEff: bestRow.weHEff,
    weDriverDay: sunH > satH ? 'sunday' : 'saturday',
    operatorSlug: bestRow.operatorSlug,
    routeLabel: bestRow.routeLabel ?? bestRow.operator,
  };
}

function resolveStationSampleDate(
  hub: StationHubSnapshot,
  feedIds: readonly string[],
  driverDay: ChangeDriverDay,
  index: SiteIndex,
  preferredFeedId?: string,
): string | undefined {
  if (preferredFeedId && index.feedMeta?.[preferredFeedId]?.dates) {
    return index.feedMeta[preferredFeedId].dates[driverDay];
  }
  for (const fid of feedIds) {
    const d = index.feedMeta?.[fid]?.dates?.[driverDay];
    if (d) {
      return d;
    }
  }
  const sampleVals = Object.values(hub.sampleDates ?? {});
  return sampleVals[0];
}

function departureSpanMin(
  departures: readonly number[],
): [number, number] | null {
  if (!departures || departures.length === 0) {
    return null;
  }
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;
  for (const dep of departures) {
    const shifted = (((dep - 210) % 1440) + 1440) % 1440;
    if (shifted < minVal) {
      minVal = shifted;
    }
    if (shifted > maxVal) {
      maxVal = shifted;
    }
  }
  return [minVal, maxVal];
}

function computeSpanShiftMin(
  prevDeps: readonly number[],
  nextDeps: readonly number[],
): number {
  const p = departureSpanMin(prevDeps);
  const n = departureSpanMin(nextDeps);
  if (!p && !n) {
    return 0;
  }
  if (!p || !n) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(Math.abs(p[0] - n[0]), Math.abs(p[1] - n[1]));
}

function collectFeedDatesMap(
  index: SiteIndex | null,
): Record<string, {weekday: string; saturday: string; sunday: string}> {
  const out: Record<
    string,
    {weekday: string; saturday: string; sunday: string}
  > = {};
  if (!index?.feedMeta) {
    return out;
  }
  for (const [fid, meta] of Object.entries(index.feedMeta)) {
    out[fid] = meta.dates;
  }
  return out;
}

function diffFeedRoutes(
  feedId: string,
  feedName: string,
  region: RegionId | undefined,
  prevRoutes: readonly FeedRouteSummary[],
  nextRoutes: readonly FeedRouteSummary[],
  trigger: ChangelogTrigger,
  todayUtc: string,
): CoverageChangeEvent[] {
  const events: CoverageChangeEvent[] = [];
  const nextById = new Map<string, number>();
  const matchedPrev = new Set<number>();
  const matchedNext = new Set<number>();

  for (let ni = 0; ni < nextRoutes.length; ni++) {
    nextById.set(nextRoutes[ni].id, ni);
  }

  // Pass 1: exact route_id match
  for (let pi = 0; pi < prevRoutes.length; pi++) {
    const ni = nextById.get(prevRoutes[pi].id);
    if (ni !== undefined && !matchedNext.has(ni)) {
      matchedPrev.add(pi);
      matchedNext.add(ni);
    }
  }

  // Pass 2: match remaining by normalized (shortName, mode) to ignore GTFS schedule-pick ID churn
  const unmatchedNextBySig = new Map<string, number[]>();
  for (let ni = 0; ni < nextRoutes.length; ni++) {
    if (matchedNext.has(ni)) {
      continue;
    }
    const r = nextRoutes[ni];
    const sig = `${r.shortName.trim().toLowerCase()}::${r.mode}`;
    const list = unmatchedNextBySig.get(sig);
    if (list) {
      list.push(ni);
    } else {
      unmatchedNextBySig.set(sig, [ni]);
    }
  }

  for (let pi = 0; pi < prevRoutes.length; pi++) {
    if (matchedPrev.has(pi)) {
      continue;
    }
    const r = prevRoutes[pi];
    const sig = `${r.shortName.trim().toLowerCase()}::${r.mode}`;
    const candidates = unmatchedNextBySig.get(sig);
    if (candidates && candidates.length > 0) {
      const ni = candidates.shift();
      if (ni !== undefined) {
        matchedPrev.add(pi);
        matchedNext.add(ni);
      }
    }
  }

  for (let ni = 0; ni < nextRoutes.length; ni++) {
    if (matchedNext.has(ni)) {
      continue;
    }
    const r = nextRoutes[ni];
    events.push({
      id: `line-added:${feedId}:${r.id}`,
      tier: 3,
      kind: 'line-added',
      feedId,
      feedName,
      region,
      routeId: r.id,
      routeShortName: r.shortName,
      mode: r.mode,
      wdTrips: r.wdTrips,
      trigger,
      date: todayUtc,
    });
  }

  for (let pi = 0; pi < prevRoutes.length; pi++) {
    if (matchedPrev.has(pi)) {
      continue;
    }
    const r = prevRoutes[pi];
    events.push({
      id: `line-removed:${feedId}:${r.id}`,
      tier: 3,
      kind: 'line-removed',
      feedId,
      feedName,
      region,
      routeId: r.id,
      routeShortName: r.shortName,
      mode: r.mode,
      wdTrips: r.wdTrips,
      trigger,
      date: todayUtc,
    });
  }

  return events;
}

function compareCorridorEvents(
  a: CorridorChangeEvent,
  b: CorridorChangeEvent,
): number {
  const rankDiffA = Math.abs(
    displayGradeRank(a.after) - displayGradeRank(a.before),
  );
  const rankDiffB = Math.abs(
    displayGradeRank(b.after) - displayGradeRank(b.before),
  );
  return (
    a.tier - b.tier ||
    rankDiffB - rankDiffA ||
    Math.abs(b.deltaHEff ?? 0) - Math.abs(a.deltaHEff ?? 0) ||
    (a.period === b.period ? 0 : a.period === 'wd' ? -1 : 1) ||
    a.tripKey.localeCompare(b.tripKey)
  );
}

function compareStationEvents(
  a: StationChangeEvent,
  b: StationChangeEvent,
): number {
  const rankDiffA =
    a.before && a.after
      ? Math.abs(displayGradeRank(a.after) - displayGradeRank(a.before))
      : 0;
  const rankDiffB =
    b.before && b.after
      ? Math.abs(displayGradeRank(b.after) - displayGradeRank(b.before))
      : 0;
  return (
    a.tier - b.tier ||
    rankDiffB - rankDiffA ||
    Math.abs(b.deltaHEff ?? 0) - Math.abs(a.deltaHEff ?? 0) ||
    a.code.localeCompare(b.code)
  );
}

function compareCoverageEvents(
  a: CoverageChangeEvent,
  b: CoverageChangeEvent,
): number {
  const isAgencyA = a.kind === 'agency-added' || a.kind === 'agency-removed';
  const isAgencyB = b.kind === 'agency-added' || b.kind === 'agency-removed';
  if (isAgencyA !== isAgencyB) {
    return isAgencyA ? -1 : 1;
  }
  const weightA = a.stationCount ?? a.wdTrips ?? 0;
  const weightB = b.stationCount ?? b.wdTrips ?? 0;
  return (
    weightB - weightA ||
    a.feedId.localeCompare(b.feedId) ||
    (a.routeId ?? '').localeCompare(b.routeId ?? '')
  );
}

function mergeCorridorChange(
  existing: CorridorChangeEvent | undefined,
  incoming: CorridorChangeEvent,
): CorridorChangeEvent | null {
  if (!existing) {
    return incoming;
  }
  const before = existing.before;
  const after = incoming.after;
  const prevHEff = existing.prevHEff;
  const nextHEff = incoming.nextHEff;
  const deltaHEff =
    prevHEff !== null && nextHEff !== null ? round1(nextHEff - prevHEff) : null;

  if (before !== after) {
    const kind =
      displayGradeRank(after) < displayGradeRank(before)
        ? 'grade-up'
        : 'grade-down';
    return {
      ...incoming,
      tier: 1,
      kind,
      before,
      after,
      prevHEff,
      nextHEff,
      deltaHEff,
      prevDate: existing.prevDate ?? incoming.prevDate,
    };
  }

  if (
    before !== '—' &&
    prevHEff !== null &&
    nextHEff !== null &&
    Math.abs(nextHEff - prevHEff) >=
      headwayShiftThreshold(prevHEff, incoming.distanceTier) - 1e-9
  ) {
    return {
      ...incoming,
      tier: 2,
      kind: nextHEff < prevHEff ? 'headway-up' : 'headway-down',
      before,
      after,
      prevHEff,
      nextHEff,
      deltaHEff,
      prevDate: existing.prevDate ?? incoming.prevDate,
    };
  }

  return null;
}

function mergeStationChange(
  existing: StationChangeEvent | undefined,
  incoming: StationChangeEvent,
): StationChangeEvent | null {
  if (!existing) {
    return incoming;
  }
  if (existing.tier === 3 || incoming.tier === 3) {
    if (
      (existing.kind === 'station-added' &&
        incoming.kind === 'station-removed') ||
      (existing.kind === 'station-removed' && incoming.kind === 'station-added')
    ) {
      return null;
    }
    return incoming;
  }

  const before = existing.before ?? '—';
  const after = incoming.after ?? '—';
  const prevHEff = existing.prevHEff ?? null;
  const nextHEff = incoming.nextHEff ?? null;
  const deltaHEff =
    prevHEff !== null && nextHEff !== null ? round1(nextHEff - prevHEff) : null;

  if (before !== after) {
    return {
      ...incoming,
      tier: 1,
      kind:
        displayGradeRank(after) < displayGradeRank(before)
          ? 'grade-up'
          : 'grade-down',
      before,
      after,
      prevHEff,
      nextHEff,
      deltaHEff,
      prevDate: existing.prevDate ?? incoming.prevDate,
    };
  }

  if (
    before !== '—' &&
    prevHEff !== null &&
    nextHEff !== null &&
    Math.abs(nextHEff - prevHEff) >=
      headwayShiftThreshold(
        prevHEff,
        incoming.distanceTier ?? existing.distanceTier ?? 'Urban',
      ) -
        1e-9
  ) {
    return {
      ...incoming,
      tier: 2,
      kind: nextHEff < prevHEff ? 'headway-up' : 'headway-down',
      before,
      after,
      prevHEff,
      nextHEff,
      deltaHEff,
      prevDate: existing.prevDate ?? incoming.prevDate,
    };
  }

  return null;
}

function buildHighlightsFromDay(
  bucket: ChangelogDayBucket,
): ChangelogHighlight[] {
  const out: ChangelogHighlight[] = [];
  for (const c of bucket.corridorChanges) {
    const periodLabel = c.period === 'wd' ? 'WD' : 'WE';
    const title = `${c.originName} → ${c.destName}`;
    const subtitle =
      c.tier === 1
        ? `${c.operators.join(' & ')} · ${periodLabel} ${c.before} → ${c.after}${c.deltaHEff !== null ? ` (${c.deltaHEff > 0 ? '+' : ''}${c.deltaHEff.toFixed(1)}m eff.)` : ''}`
        : `${c.operators.join(' & ')} · ${periodLabel} ${c.prevHEff?.toFixed(1) ?? '—'}m → ${c.nextHEff?.toFixed(1) ?? '—'}m eff.`;
    out.push({
      id: c.id,
      date: c.date,
      tier: c.tier,
      category: 'corridor',
      kind: c.kind,
      title,
      subtitle,
      href: `/trip/${c.tripSlug}`,
      region: c.region,
      feedIds: c.feedIds,
      before: c.before,
      after: c.after,
      deltaHEff: c.deltaHEff,
      period: c.period,
      driverDay: c.driverDay,
      prevDate: c.prevDate,
      nextDate: c.nextDate,
      trigger: c.trigger,
    });
  }

  for (const s of bucket.stationChanges) {
    let subtitle: string;
    if (s.kind === 'station-added') {
      subtitle = `${s.services.join(' & ')} · Indexed station added (${s.city})`;
    } else if (s.kind === 'station-removed') {
      subtitle = `${s.services.join(' & ')} · Indexed station removed (${s.city})`;
    } else if (s.tier === 1 && s.before && s.after) {
      const periodLabel = s.period === 'we' ? 'WE' : 'WD';
      subtitle = `${s.services.join(' & ')} · ${periodLabel} ${s.before} → ${s.after}`;
    } else {
      const periodLabel = s.period === 'we' ? 'WE' : 'WD';
      subtitle = `${s.services.join(' & ')} · ${periodLabel} ${s.prevHEff?.toFixed(1) ?? '—'}m → ${s.nextHEff?.toFixed(1) ?? '—'}m eff.`;
    }
    out.push({
      id: s.id,
      date: s.date,
      tier: s.tier,
      category: 'station',
      kind: s.kind,
      title: s.name,
      subtitle,
      href: `/station/${s.slug}`,
      region: s.region,
      feedIds: s.feedIds,
      before: s.before,
      after: s.after,
      deltaHEff: s.deltaHEff,
      period: s.period,
      driverDay: s.driverDay,
      prevDate: s.prevDate,
      nextDate: s.nextDate,
      trigger: s.trigger,
    });
  }

  for (const l of bucket.lineChanges) {
    const title =
      l.kind === 'agency-added' || l.kind === 'agency-removed'
        ? l.feedName
        : `${l.feedName} ${l.routeShortName ?? l.routeId ?? ''}`.trim();
    const subtitle =
      l.kind === 'agency-added'
        ? `Agency feed added (${l.stationCount ?? 0} stations)`
        : l.kind === 'agency-removed'
          ? `Agency feed removed`
          : l.kind === 'line-added'
            ? `Transit line added (${l.wdTrips ?? 0} weekday trips)`
            : `Transit line removed`;
    out.push({
      id: l.id,
      date: l.date,
      tier: 3,
      category: 'coverage',
      kind: l.kind,
      title,
      subtitle,
      href: `/agencies#${l.feedId}`,
      region: l.region,
      feedIds: [l.feedId],
      trigger: l.trigger,
    });
  }

  return out;
}

function computeDayTotals(
  corridors: readonly CorridorChangeEvent[],
  stations: readonly StationChangeEvent[],
  lines: readonly CoverageChangeEvent[],
  refreshes: readonly FeedRefreshEvent[],
  quietUpdates: number,
): ChangelogDayTotals {
  let upgrades = 0;
  let downgrades = 0;
  let headwayShifts = 0;
  for (const c of corridors) {
    if (c.kind === 'grade-up') {
      upgrades++;
    } else if (c.kind === 'grade-down') {
      downgrades++;
    } else {
      headwayShifts++;
    }
  }
  for (const s of stations) {
    if (s.kind === 'grade-up') {
      upgrades++;
    } else if (s.kind === 'grade-down') {
      downgrades++;
    } else if (s.kind === 'headway-up' || s.kind === 'headway-down') {
      headwayShifts++;
    }
  }
  const stationCoverageCount = stations.filter(
    (s) => s.kind === 'station-added' || s.kind === 'station-removed',
  ).length;
  let feedRefreshes = 0;
  let feedErrors = 0;
  for (const r of refreshes) {
    if (r.kind === 'feed-error') {
      feedErrors++;
    } else {
      feedRefreshes++;
    }
  }
  return {
    upgrades,
    downgrades,
    headwayShifts,
    corridorChanges: corridors.length,
    stationChanges: stations.length,
    coverageChanges: lines.length + stationCoverageCount,
    feedRefreshes,
    feedErrors,
    quietUpdates,
  };
}

function computeSummaryAndBadges(days: readonly ChangelogDayBucket[]): {
  summary: ChangelogData['summary'];
  recentChangedSlugs: ChangelogData['recentChangedSlugs'];
} {
  let upgrades = 0;
  let downgrades = 0;
  let headwayShifts = 0;
  let coverageChanges = 0;
  let feedRefreshes = 0;
  let feedErrors = 0;
  const activeFeeds = new Set<string>();
  const stationBadges: Record<string, RecentChangedBadge> = {};
  const tripBadges: Record<string, RecentChangedBadge> = {};

  const recordBadge = (
    map: Record<string, RecentChangedBadge>,
    key: string,
    dir: ChangeDirection,
    date: string,
  ) => {
    const prev = map[key];
    if (!prev || date > prev.date) {
      map[key] = {dir, date};
    } else if (
      date === prev.date &&
      prev.dir === 'changed' &&
      dir !== 'changed'
    ) {
      map[key] = {dir, date};
    }
  };

  for (const day of days) {
    upgrades += day.totals.upgrades;
    downgrades += day.totals.downgrades;
    headwayShifts += day.totals.headwayShifts;
    coverageChanges += day.totals.coverageChanges;
    feedRefreshes += day.totals.feedRefreshes;
    feedErrors += day.totals.feedErrors;

    for (const c of day.corridorChanges) {
      for (const fid of c.feedIds) {
        if (fid !== 'curated') {
          activeFeeds.add(fid);
        }
      }
      const dir: ChangeDirection =
        c.kind === 'grade-up' || c.kind === 'headway-up' ? 'up' : 'down';
      recordBadge(tripBadges, c.tripKey, dir, day.date);
    }
    for (const s of day.stationChanges) {
      for (const fid of s.feedIds) {
        if (fid !== 'curated') {
          activeFeeds.add(fid);
        }
      }
      if (s.kind !== 'station-removed') {
        const dir: ChangeDirection =
          s.kind === 'grade-up' || s.kind === 'headway-up'
            ? 'up'
            : s.kind === 'grade-down' || s.kind === 'headway-down'
              ? 'down'
              : 'changed';
        recordBadge(stationBadges, s.slug, dir, day.date);
      }
    }
    for (const l of day.lineChanges) {
      if (l.feedId !== 'curated') {
        activeFeeds.add(l.feedId);
      }
    }
    for (const r of day.feedRefreshes) {
      if (r.kind !== 'curated-updated' && r.kind !== 'feed-error') {
        activeFeeds.add(r.feedId);
      }
    }
  }

  return {
    summary: {
      upgrades,
      downgrades,
      headwayShifts,
      coverageChanges,
      feedRefreshes,
      feedErrors,
      activeFeedIds: Array.from(activeFeeds).sort(),
    },
    recentChangedSlugs: {
      stations: stationBadges,
      trips: tripBadges,
    },
  };
}

function enforceChangelogSizeLimit(data: ChangelogData): ChangelogData {
  let bytes = Buffer.byteLength(JSON.stringify(data), 'utf-8');
  if (bytes < CHANGELOG_MAX_BYTES) {
    return data;
  }

  // Clone days for trimming lowest-priority tails starting from oldest day
  const clonedDays = data.days.map((d) => ({
    ...d,
    corridorChanges: [...d.corridorChanges],
    stationChanges: [...d.stationChanges],
    lineChanges: [...d.lineChanges],
    feedRefreshes: [...d.feedRefreshes],
  }));

  for (let pass = 0; pass < 256 && bytes >= CHANGELOG_MAX_BYTES; pass++) {
    let trimmed = false;
    for (let idx = clonedDays.length - 1; idx >= 0; idx--) {
      const bucket = clonedDays[idx];
      if (bucket.feedRefreshes.length > 5) {
        bucket.feedRefreshes.length = Math.floor(
          bucket.feedRefreshes.length / 2,
        );
        trimmed = true;
      } else if (bucket.lineChanges.length > 10) {
        bucket.lineChanges.length = Math.floor(bucket.lineChanges.length / 2);
        trimmed = true;
      } else if (bucket.stationChanges.length > 10) {
        bucket.stationChanges.length = Math.floor(
          bucket.stationChanges.length / 2,
        );
        trimmed = true;
      } else if (bucket.corridorChanges.length > 10) {
        bucket.corridorChanges.length = Math.floor(
          bucket.corridorChanges.length / 2,
        );
        trimmed = true;
      } else if (bucket.feedRefreshes.length > 0) {
        bucket.feedRefreshes.pop();
        trimmed = true;
      } else if (bucket.lineChanges.length > 1) {
        bucket.lineChanges.length = Math.floor(bucket.lineChanges.length / 2);
        trimmed = true;
      } else if (bucket.stationChanges.length > 1) {
        bucket.stationChanges.length = Math.floor(
          bucket.stationChanges.length / 2,
        );
        trimmed = true;
      } else if (bucket.corridorChanges.length > 1) {
        bucket.corridorChanges.length = Math.floor(
          bucket.corridorChanges.length / 2,
        );
        trimmed = true;
      }
      if (trimmed) {
        break;
      }
    }
    if (!trimmed) {
      if (clonedDays.length > 1) {
        clonedDays.pop();
      } else {
        break;
      }
    }
    bytes = Buffer.byteLength(
      JSON.stringify({...data, days: clonedDays}),
      'utf-8',
    );
  }

  return {...data, days: clonedDays};
}

/**
 * Pure diff engine comparing previous and newly assembled snapshot trees into a bounded,
 * rolling 7-day `v1/changelog.json` payload with 30-day fallback highlights and noise suppression.
 */
export function computeChangelogDiff(
  input: ChangelogDiffInput,
): ChangelogDiffResult {
  const todayUtc = toUtcDateString(input.nowIso);
  const nextFeedCount = Object.keys(input.nextIndex.feedMeta ?? {}).length;
  const prevChangelog = input.prevChangelog;

  if (!input.prevIndex) {
    const base = createEmptyChangelog({
      nowIso: input.nowIso,
      feedsCheckedCount: nextFeedCount,
    });
    return {
      changelog: base,
      hasNewMaterialEntries: false,
      daysChanged: false,
      newMaterialCount: 0,
      quietUpdatesThisRun: 0,
    };
  }

  const prevLookup = buildStationIndexLookup(input.prevIndex);
  const nextLookup = buildStationIndexLookup(input.nextIndex);
  const prevFeedDates = collectFeedDatesMap(input.prevIndex);
  const nextFeedDates = collectFeedDatesMap(input.nextIndex);
  const prevGitSha = input.prevGitSha ?? input.prevFeedState?.gitSha;
  const prevConfigSha256 =
    input.prevConfigSha256 ?? input.prevFeedState?.configSha256;
  const nextConfigSha256 =
    input.nextConfigSha256 ?? input.nextFeedState?.configSha256;

  const inferTrigger = (feedIds?: readonly string[]) =>
    detectChangelogTrigger({
      explicitTrigger: input.trigger,
      feedIds,
      prevFeedState: input.prevFeedState,
      nextFeedState: input.nextFeedState,
      prevFeedDates,
      nextFeedDates,
      prevConfigSha256,
      nextConfigSha256,
      prevGitSha,
      gitSha: input.gitSha,
    });

  const newCorridors: CorridorChangeEvent[] = [];
  const newStations: StationChangeEvent[] = [];
  const newCoverage: CoverageChangeEvent[] = [];
  const newRefreshes: FeedRefreshEvent[] = [];

  const feedTier1To3Set = new Set<string>();
  const feedMaxDeltaHEff = new Map<string, number>();
  const feedSpanShifted = new Set<string>();

  const recordFeedMetrics = (
    feedIds: readonly string[],
    delta: number | null,
    spanShift: number,
    isMaterial: boolean,
  ) => {
    for (const fid of feedIds) {
      if (isMaterial) {
        feedTier1To3Set.add(fid);
      }
      if (delta !== null && Number.isFinite(delta)) {
        const absD = Math.abs(delta);
        const cur = feedMaxDeltaHEff.get(fid) ?? 0;
        if (absD > cur) {
          feedMaxDeltaHEff.set(fid, absD);
        }
      }
      if (spanShift >= 5) {
        feedSpanShifted.add(fid);
      }
    }
  };

  const featuredTripRegions = new Map<string, RegionId>();
  for (const ft of input.nextIndex.featuredTrips) {
    if (ft.region) {
      featuredTripRegions.set(`${ft.originSlug}__${ft.destSlug}`, ft.region);
    }
  }

  // 1 & 2. Corridors (trips/*.json) Tier 1 Grade Changes & Tier 2 Notable Headway Shifts
  for (const [tripKey, nextTrip] of input.nextTrips.entries()) {
    const prevTrip = input.prevTrips.get(tripKey);
    if (!prevTrip) {
      continue;
    }
    const feedIds = resolveTripFeedIds(nextTrip, nextLookup);
    const region =
      featuredTripRegions.get(tripKey) ??
      nextLookup.byCode.get(nextTrip.originCode.trim().toUpperCase())?.region ??
      nextLookup.bySlug.get(nextTrip.originSlug)?.region;
    const trigger = inferTrigger(feedIds);

    const spanShift = Math.max(
      computeSpanShiftMin(
        prevTrip.combined.weekday.departuresMod1440,
        nextTrip.combined.weekday.departuresMod1440,
      ),
      computeSpanShiftMin(
        prevTrip.combined.saturday.departuresMod1440,
        nextTrip.combined.saturday.departuresMod1440,
      ),
      computeSpanShiftMin(
        prevTrip.combined.sunday.departuresMod1440,
        nextTrip.combined.sunday.departuresMod1440,
      ),
    );
    const maxDayDelta = Math.max(
      Math.abs(
        (nextTrip.combined.weekday.hEff ?? 0) -
          (prevTrip.combined.weekday.hEff ?? 0),
      ),
      Math.abs(
        (nextTrip.combined.saturday.hEff ?? 0) -
          (prevTrip.combined.saturday.hEff ?? 0),
      ),
      Math.abs(
        (nextTrip.combined.sunday.hEff ?? 0) -
          (prevTrip.combined.sunday.hEff ?? 0),
      ),
    );
    recordFeedMetrics(feedIds, maxDayDelta, spanShift, false);

    const periods: Array<{
      period: 'wd' | 'we';
      before: DisplayGrade;
      after: DisplayGrade;
      prevH: number | null;
      nextH: number | null;
      driverDay: ChangeDriverDay;
      prevDate?: string;
      nextDate?: string;
    }> = [
      {
        period: 'wd',
        before: prevTrip.combined.summary.weekdayGrade,
        after: nextTrip.combined.summary.weekdayGrade,
        prevH: prevTrip.combined.summary.weekdayHEff,
        nextH: nextTrip.combined.summary.weekdayHEff,
        driverDay: 'weekday',
        prevDate: prevTrip.dates?.weekday,
        nextDate: nextTrip.dates?.weekday,
      },
      (() => {
        const driverDay =
          nextTrip.combined.summary.weekendGrade === '—' &&
          prevTrip.combined.summary.weekendGrade !== '—'
            ? computeTripDriverDay(prevTrip, 'we')
            : computeTripDriverDay(nextTrip, 'we');
        return {
          period: 'we',
          before: prevTrip.combined.summary.weekendGrade,
          after: nextTrip.combined.summary.weekendGrade,
          prevH: prevTrip.combined.summary.weekendHEff,
          nextH: nextTrip.combined.summary.weekendHEff,
          driverDay,
          prevDate: prevTrip.dates?.[driverDay],
          nextDate: nextTrip.dates?.[driverDay],
        };
      })(),
    ];

    for (const p of periods) {
      const delta =
        p.prevH !== null && p.nextH !== null ? round1(p.nextH - p.prevH) : null;
      if (p.before !== p.after) {
        const kind =
          displayGradeRank(p.after) < displayGradeRank(p.before)
            ? 'grade-up'
            : 'grade-down';
        newCorridors.push({
          id: `corridor:${tripKey}:${p.period}`,
          tier: 1,
          kind,
          tripKey,
          tripSlug: `${nextTrip.originSlug}/${nextTrip.destSlug}`,
          originName: nextTrip.originName,
          destName: nextTrip.destName,
          distanceTier: nextTrip.tier,
          region,
          feedIds,
          operators: nextTrip.operators,
          modes: nextTrip.modes,
          period: p.period,
          driverDay: p.driverDay,
          before: p.before,
          after: p.after,
          prevHEff: p.prevH,
          nextHEff: p.nextH,
          deltaHEff: delta,
          prevDate: p.prevDate,
          nextDate: p.nextDate,
          trigger,
          date: todayUtc,
        });
        recordFeedMetrics(feedIds, delta, 0, true);
      } else if (
        p.before !== '—' &&
        p.prevH !== null &&
        p.nextH !== null &&
        Math.abs(p.nextH - p.prevH) >=
          headwayShiftThreshold(p.prevH, nextTrip.tier) - 1e-9
      ) {
        newCorridors.push({
          id: `corridor:${tripKey}:${p.period}`,
          tier: 2,
          kind: p.nextH < p.prevH ? 'headway-up' : 'headway-down',
          tripKey,
          tripSlug: `${nextTrip.originSlug}/${nextTrip.destSlug}`,
          originName: nextTrip.originName,
          destName: nextTrip.destName,
          distanceTier: nextTrip.tier,
          region,
          feedIds,
          operators: nextTrip.operators,
          modes: nextTrip.modes,
          period: p.period,
          driverDay: p.driverDay,
          before: p.before,
          after: p.after,
          prevHEff: p.prevH,
          nextHEff: p.nextH,
          deltaHEff: delta,
          prevDate: p.prevDate,
          nextDate: p.nextDate,
          trigger,
          date: todayUtc,
        });
        recordFeedMetrics(feedIds, delta, 0, true);
      }
    }
  }

  // Featured station hubs (stations/*.json) Tier 1 Grade Changes & Tier 2 Headway Shifts
  const prevStationHubByCode = new Map<string, StationHubSnapshot>();
  for (const hub of input.prevStations.values()) {
    prevStationHubByCode.set(hub.code.trim().toUpperCase(), hub);
  }

  for (const nextHub of input.nextStations.values()) {
    const prevHub =
      prevStationHubByCode.get(nextHub.code.trim().toUpperCase()) ??
      input.prevStations.get(nextHub.slug);
    if (!prevHub) {
      continue;
    }
    const prevEval = evaluateStationHubPrimary(prevHub);
    const nextEval = evaluateStationHubPrimary(nextHub);
    if (!prevEval || !nextEval) {
      continue;
    }

    const idxEntry =
      nextLookup.byCode.get(nextHub.code.trim().toUpperCase()) ??
      nextLookup.bySlug.get(nextHub.slug);
    const feedIds =
      idxEntry?.feeds && idxEntry.feeds.length > 0
        ? idxEntry.feeds
        : nextHub.services.map((s) => s.slug);
    const services = nextHub.services.map((s) => s.name);
    const modes: ModeCode[] =
      idxEntry?.modes ?? nextHub.services.map((s) => s.mode);
    const region = idxEntry?.region;
    const trigger = inferTrigger(feedIds);
    const prefFeed = nextEval.operatorSlug ?? prevEval.operatorSlug;

    const periods: Array<{
      period: 'wd' | 'we';
      before: DisplayGrade;
      after: DisplayGrade;
      prevH: number | null;
      nextH: number | null;
      driverDay: ChangeDriverDay;
    }> = [
      {
        period: 'wd',
        before: prevEval.wdGrade,
        after: nextEval.wdGrade,
        prevH: prevEval.wdHEff,
        nextH: nextEval.wdHEff,
        driverDay: 'weekday',
      },
      {
        period: 'we',
        before: prevEval.weGrade,
        after: nextEval.weGrade,
        prevH: prevEval.weHEff,
        nextH: nextEval.weHEff,
        driverDay:
          nextEval.weGrade === '—' && prevEval.weGrade !== '—'
            ? prevEval.weDriverDay
            : nextEval.weDriverDay,
      },
    ];

    for (const p of periods) {
      const delta =
        p.prevH !== null && p.nextH !== null ? round1(p.nextH - p.prevH) : null;
      recordFeedMetrics(feedIds, delta, 0, false);
      const prevDate = resolveStationSampleDate(
        prevHub,
        feedIds,
        p.driverDay,
        input.prevIndex,
        prefFeed,
      );
      const nextDate = resolveStationSampleDate(
        nextHub,
        feedIds,
        p.driverDay,
        input.nextIndex,
        prefFeed,
      );

      if (p.before !== p.after) {
        newStations.push({
          id: `station:${nextHub.code.toUpperCase()}:${p.period}`,
          tier: 1,
          kind:
            displayGradeRank(p.after) < displayGradeRank(p.before)
              ? 'grade-up'
              : 'grade-down',
          code: nextHub.code,
          slug: nextHub.slug,
          name: nextHub.name,
          city: nextHub.city,
          region,
          distanceTier: nextEval.tier,
          feedIds,
          services,
          modes,
          period: p.period,
          driverDay: p.driverDay,
          before: p.before,
          after: p.after,
          prevHEff: p.prevH,
          nextHEff: p.nextH,
          deltaHEff: delta,
          prevDate,
          nextDate,
          trigger,
          date: todayUtc,
        });
        recordFeedMetrics(feedIds, delta, 0, true);
      } else if (
        p.before !== '—' &&
        p.prevH !== null &&
        p.nextH !== null &&
        Math.abs(p.nextH - p.prevH) >=
          headwayShiftThreshold(p.prevH, nextEval.tier) - 1e-9
      ) {
        newStations.push({
          id: `station:${nextHub.code.toUpperCase()}:${p.period}`,
          tier: 2,
          kind: p.nextH < p.prevH ? 'headway-up' : 'headway-down',
          code: nextHub.code,
          slug: nextHub.slug,
          name: nextHub.name,
          city: nextHub.city,
          region,
          distanceTier: nextEval.tier,
          feedIds,
          services,
          modes,
          period: p.period,
          driverDay: p.driverDay,
          before: p.before,
          after: p.after,
          prevHEff: p.prevH,
          nextHEff: p.nextH,
          deltaHEff: delta,
          prevDate,
          nextDate,
          trigger,
          date: todayUtc,
        });
        recordFeedMetrics(feedIds, delta, 0, true);
      }
    }
  }

  // 3. Network Coverage: Agencies, Stations (keyed by code), and Transit Lines (feed-routes.json)
  const prevMeta = input.prevIndex.feedMeta ?? {};
  const nextMeta = input.nextIndex.feedMeta ?? {};

  const stationCountByFeed = (idx: SiteIndex): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const s of idx.stations) {
      for (const fid of s.feeds ?? []) {
        counts.set(fid, (counts.get(fid) ?? 0) + 1);
      }
    }
    return counts;
  };
  const nextFeedStations = stationCountByFeed(input.nextIndex);
  const prevFeedStations = stationCountByFeed(input.prevIndex);

  for (const [fid, meta] of Object.entries(nextMeta)) {
    if (!Object.prototype.hasOwnProperty.call(prevMeta, fid)) {
      const trigger = inferTrigger([fid]);
      newCoverage.push({
        id: `agency-added:${fid}`,
        tier: 3,
        kind: 'agency-added',
        feedId: fid,
        feedName: meta.name,
        region: meta.region,
        stationCount: nextFeedStations.get(fid) ?? 0,
        trigger,
        date: todayUtc,
      });
      feedTier1To3Set.add(fid);
    }
  }
  for (const [fid, meta] of Object.entries(prevMeta)) {
    if (!Object.prototype.hasOwnProperty.call(nextMeta, fid)) {
      const trigger = inferTrigger([fid]);
      newCoverage.push({
        id: `agency-removed:${fid}`,
        tier: 3,
        kind: 'agency-removed',
        feedId: fid,
        feedName: meta.name,
        region: meta.region,
        stationCount: prevFeedStations.get(fid) ?? 0,
        trigger,
        date: todayUtc,
      });
      feedTier1To3Set.add(fid);
    }
  }

  // Stations keyed strictly by canonical code
  for (const [code, nextSt] of nextLookup.byCode.entries()) {
    if (!prevLookup.byCode.has(code)) {
      const feedIds = nextSt.feeds ?? [];
      newStations.push({
        id: `station-added:${code}`,
        tier: 3,
        kind: 'station-added',
        code: nextSt.code,
        slug: nextSt.slug,
        name: nextSt.name,
        city: nextSt.city,
        region: nextSt.region,
        feedIds,
        services: nextSt.services,
        modes: nextSt.modes,
        trigger: inferTrigger(feedIds),
        date: todayUtc,
      });
      for (const fid of feedIds) {
        feedTier1To3Set.add(fid);
      }
    }
  }
  for (const [code, prevSt] of prevLookup.byCode.entries()) {
    if (!nextLookup.byCode.has(code)) {
      const feedIds = prevSt.feeds ?? [];
      newStations.push({
        id: `station-removed:${code}`,
        tier: 3,
        kind: 'station-removed',
        code: prevSt.code,
        slug: prevSt.slug,
        name: prevSt.name,
        city: prevSt.city,
        region: prevSt.region,
        feedIds,
        services: prevSt.services,
        modes: prevSt.modes,
        trigger: inferTrigger(feedIds),
        date: todayUtc,
      });
      for (const fid of feedIds) {
        feedTier1To3Set.add(fid);
      }
    }
  }

  // Lines via feed-routes.json (only for feeds present in BOTH baselines)
  if (input.prevFeedRoutes && input.nextFeedRoutes) {
    for (const fid of Object.keys(input.nextFeedRoutes).sort()) {
      const prevRoutes = input.prevFeedRoutes[fid];
      const nextRoutes = input.nextFeedRoutes[fid];
      if (!prevRoutes || !nextRoutes) {
        continue;
      }
      if (
        !Object.prototype.hasOwnProperty.call(prevMeta, fid) ||
        !Object.prototype.hasOwnProperty.call(nextMeta, fid)
      ) {
        continue;
      }
      const lineEvents = diffFeedRoutes(
        fid,
        nextMeta[fid]?.name ?? fid,
        nextMeta[fid]?.region,
        prevRoutes,
        nextRoutes,
        inferTrigger([fid]),
        todayUtc,
      );
      if (lineEvents.length > 0) {
        newCoverage.push(...lineEvents);
        feedTier1To3Set.add(fid);
      }
    }
  }

  // 4. Tier 4: Feed Refreshes, Curated Edition Bumps, Fetch Errors & Zero-Impact Noise Suppression
  const prevCuratedMap = new Map(
    (input.prevIndex.curatedMeta ?? []).map((c) => [c.id, c]),
  );
  for (const nextCur of input.nextIndex.curatedMeta ?? []) {
    const prevCur = prevCuratedMap.get(nextCur.id);
    if (
      prevCur &&
      prevCur.timetableEdition !== nextCur.timetableEdition &&
      (prevCur.timetableEdition || nextCur.timetableEdition)
    ) {
      newRefreshes.push({
        id: `curated-updated:${nextCur.id}`,
        tier: 4,
        kind: 'curated-updated',
        feedId: nextCur.id,
        feedName: nextCur.datasetName ?? nextCur.id,
        region: nextCur.region,
        prevEdition: prevCur.timetableEdition,
        nextEdition: nextCur.timetableEdition,
        trigger: inferTrigger(['curated']),
        date: todayUtc,
      });
    }
  }

  for (const [fid, stateEntry] of Object.entries(
    input.nextFeedState?.feeds ?? {},
  )) {
    if (
      stateEntry.status === 'error' &&
      (stateEntry.consecutiveFailures ?? 0) >= 2
    ) {
      const meta = nextMeta[fid] ?? prevMeta[fid];
      newRefreshes.push({
        id: `feed-error:${fid}`,
        tier: 4,
        kind: 'feed-error',
        feedId: fid,
        feedName: meta?.name ?? fid,
        region: meta?.region,
        consecutiveFailures: stateEntry.consecutiveFailures,
        trigger: 'gtfs-refresh',
        date: todayUtc,
      });
    }
  }

  let quietUpdatesThisRun = 0;
  for (const [fid, nMeta] of Object.entries(nextMeta)) {
    const pMeta = prevMeta[fid];
    if (!pMeta) {
      continue;
    }
    const prevZip = input.prevFeedState?.feeds?.[fid]?.zipSha256;
    const nextZip = input.nextFeedState?.feeds?.[fid]?.zipSha256;
    const zipChanged = Boolean(prevZip && nextZip && prevZip !== nextZip);
    const repDatesChanged = datesChangedFor(pMeta.dates, nMeta.dates);

    if (!zipChanged && !repDatesChanged) {
      continue;
    }

    const prevTrips = pMeta.tripCount;
    const nextTrips = nMeta.tripCount;
    const tripDeltaPct =
      prevTrips > 0
        ? ((nextTrips - prevTrips) / prevTrips) * 100
        : nextTrips > 0
          ? 100
          : 0;

    if (Math.abs(tripDeltaPct) >= 1.0) {
      newRefreshes.push({
        id: `feed-refreshed:${fid}`,
        tier: 4,
        kind: 'feed-refreshed',
        feedId: fid,
        feedName: nMeta.name,
        region: nMeta.region,
        prevDates: pMeta.dates,
        nextDates: nMeta.dates,
        prevTrips,
        nextTrips,
        tripDeltaPct: round1(tripDeltaPct),
        trigger: inferTrigger([fid]),
        date: todayUtc,
      });
    } else {
      const hasTier1To3 = feedTier1To3Set.has(fid);
      const maxDelta = feedMaxDeltaHEff.get(fid) ?? 0;
      const spanShifted = feedSpanShifted.has(fid);
      if (!hasTier1To3 && maxDelta < 0.5 && !spanShifted) {
        quietUpdatesThisRun++;
      }
    }
  }

  const newMaterialCount =
    newCorridors.length +
    newStations.length +
    newCoverage.length +
    newRefreshes.length;

  // Coalesce into UTC day buckets and prune strictly to rolling 7 calendar days
  const retainedBuckets = new Map<string, ChangelogDayBucket>();
  for (const day of prevChangelog?.days ?? []) {
    const ageDays = daysBetweenUtcDates(day.date, todayUtc);
    if (ageDays >= 0 && ageDays < WINDOW_DAYS) {
      retainedBuckets.set(day.date, {
        ...day,
        triggers: [...day.triggers],
        totals: {...day.totals},
        corridorChanges: [...day.corridorChanges],
        stationChanges: [...day.stationChanges],
        lineChanges: [...day.lineChanges],
        feedRefreshes: [...day.feedRefreshes],
      });
    }
  }

  const quietArchiveMap = new Map<string, number>();
  for (const q of prevChangelog?.quietArchiveDays ?? []) {
    const ageDays = daysBetweenUtcDates(q.date, todayUtc);
    if (ageDays >= 0 && ageDays < WINDOW_DAYS && q.count > 0) {
      quietArchiveMap.set(q.date, (quietArchiveMap.get(q.date) ?? 0) + q.count);
    }
  }
  if (quietUpdatesThisRun > 0) {
    quietArchiveMap.set(
      todayUtc,
      (quietArchiveMap.get(todayUtc) ?? 0) + quietUpdatesThisRun,
    );
  }

  const existingToday = retainedBuckets.get(todayUtc);
  if (newMaterialCount > 0 || existingToday) {
    const corridorMap = new Map<string, CorridorChangeEvent>();
    for (const c of existingToday?.corridorChanges ?? []) {
      corridorMap.set(c.id, c);
    }
    for (const c of newCorridors) {
      const merged = mergeCorridorChange(corridorMap.get(c.id), c);
      if (merged) {
        corridorMap.set(c.id, merged);
      } else {
        corridorMap.delete(c.id);
      }
    }

    const stationMap = new Map<string, StationChangeEvent>();
    for (const s of existingToday?.stationChanges ?? []) {
      stationMap.set(s.id, s);
    }
    for (const s of newStations) {
      const merged = mergeStationChange(stationMap.get(s.id), s);
      if (merged) {
        stationMap.set(s.id, merged);
      } else {
        stationMap.delete(s.id);
      }
    }

    const lineMap = new Map<string, CoverageChangeEvent>();
    for (const l of existingToday?.lineChanges ?? []) {
      lineMap.set(l.id, l);
    }
    for (const l of newCoverage) {
      if (l.kind === 'line-added') {
        const oppositeId = l.id.replace('line-added:', 'line-removed:');
        if (lineMap.has(oppositeId)) {
          lineMap.delete(oppositeId);
          continue;
        }
      } else if (l.kind === 'line-removed') {
        const oppositeId = l.id.replace('line-removed:', 'line-added:');
        if (lineMap.has(oppositeId)) {
          lineMap.delete(oppositeId);
          continue;
        }
      }
      lineMap.set(l.id, l);
    }

    const refreshMap = new Map<string, FeedRefreshEvent>();
    for (const r of existingToday?.feedRefreshes ?? []) {
      refreshMap.set(r.id, r);
    }
    for (const r of newRefreshes) {
      const prevR = refreshMap.get(r.id);
      if (
        prevR &&
        r.kind === 'feed-refreshed' &&
        prevR.kind === 'feed-refreshed'
      ) {
        const prevT = prevR.prevTrips ?? r.prevTrips ?? 0;
        const nextT = r.nextTrips ?? 0;
        const deltaPct =
          prevT > 0 ? round1(((nextT - prevT) / prevT) * 100) : r.tripDeltaPct;
        refreshMap.set(r.id, {
          ...r,
          prevDates: prevR.prevDates ?? r.prevDates,
          prevTrips: prevR.prevTrips ?? r.prevTrips,
          tripDeltaPct: deltaPct,
        });
      } else {
        refreshMap.set(r.id, r);
      }
    }

    const allCorridors = Array.from(corridorMap.values()).sort(
      compareCorridorEvents,
    );
    const allStations = Array.from(stationMap.values()).sort(
      compareStationEvents,
    );
    const allLines = Array.from(lineMap.values()).sort(compareCoverageEvents);
    const allRefreshes = Array.from(refreshMap.values()).sort((a, b) =>
      a.feedId.localeCompare(b.feedId),
    );

    const hasRows =
      allCorridors.length > 0 ||
      allStations.length > 0 ||
      allLines.length > 0 ||
      allRefreshes.length > 0;

    if (hasRows) {
      const triggersSet = new Set<ChangelogTrigger>(
        existingToday?.triggers ?? [],
      );
      for (const c of allCorridors) {
        triggersSet.add(c.trigger);
      }
      for (const s of allStations) {
        triggersSet.add(s.trigger);
      }
      for (const l of allLines) {
        triggersSet.add(l.trigger);
      }
      for (const r of allRefreshes) {
        triggersSet.add(r.trigger);
      }

      const quietToday = quietArchiveMap.get(todayUtc) ?? 0;
      const totals = computeDayTotals(
        allCorridors,
        allStations,
        allLines,
        allRefreshes,
        quietToday,
      );

      retainedBuckets.set(todayUtc, {
        date: todayUtc,
        updatedAt:
          newMaterialCount > 0
            ? input.nowIso
            : (existingToday?.updatedAt ?? input.nowIso),
        triggers: Array.from(triggersSet).sort(),
        ...(input.gitSha || existingToday?.gitSha
          ? {gitSha: input.gitSha ?? existingToday?.gitSha}
          : {}),
        totals,
        corridorChanges: allCorridors.slice(0, MAX_CORRIDOR_CHANGES_PER_DAY),
        stationChanges: allStations.slice(0, MAX_STATION_CHANGES_PER_DAY),
        lineChanges: allLines.slice(0, MAX_LINE_CHANGES_PER_DAY),
        feedRefreshes: allRefreshes,
      });
    } else {
      retainedBuckets.delete(todayUtc);
    }
  }

  const days = Array.from(retainedBuckets.values()).sort((a, b) =>
    b.date.localeCompare(a.date),
  );

  // Merge 30-day Tier 1-3 highlights (rebuilding todayUtc strictly from todayBucket)
  const highlightMap = new Map<string, ChangelogHighlight>();
  for (const h of prevChangelog?.recentHighlights ?? []) {
    const ageDays = daysBetweenUtcDates(h.date, todayUtc);
    if (ageDays > 0 && ageDays < HIGHLIGHT_WINDOW_DAYS) {
      highlightMap.set(h.id, h);
    }
  }
  const todayBucket = retainedBuckets.get(todayUtc);
  if (todayBucket) {
    for (const h of buildHighlightsFromDay(todayBucket)) {
      highlightMap.set(h.id, h);
    }
  }
  const recentHighlights = Array.from(highlightMap.values())
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.tier - b.tier ||
        Math.abs(b.deltaHEff ?? 0) - Math.abs(a.deltaHEff ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_RECENT_HIGHLIGHTS);

  const quietArchiveDays: QuietArchiveRecord[] = Array.from(
    quietArchiveMap.entries(),
  )
    .map(([date, count]) => ({date, count}))
    .sort((a, b) => b.date.localeCompare(a.date));
  const quietUpdatesCount = quietArchiveDays.reduce(
    (sum, item) => sum + item.count,
    0,
  );

  const {summary, recentChangedSlugs} = computeSummaryAndBadges(days);
  const lastChangedAt =
    newMaterialCount > 0
      ? input.nowIso
      : (prevChangelog?.lastChangedAt ?? null);

  const assembled: ChangelogData = {
    schemaVersion: 1,
    specVersion: SPEC_VERSION,
    lastCheckedAt: input.nowIso,
    lastChangedAt,
    feedsCheckedCount: nextFeedCount,
    quietUpdatesCount,
    windowDays: 7,
    ...(quietArchiveDays.length > 0 ? {quietArchiveDays} : {}),
    summary,
    days,
    recentHighlights,
    recentChangedSlugs,
  };

  const changelog = enforceChangelogSizeLimit(assembled);
  const daysChanged =
    JSON.stringify(prevChangelog?.days ?? []) !==
    JSON.stringify(changelog.days);

  return {
    changelog,
    hasNewMaterialEntries: newMaterialCount > 0,
    daysChanged,
    newMaterialCount,
    quietUpdatesThisRun,
  };
}

function readJsonMapFromDir<T>(dirPath: string): Map<string, T> {
  const out = new Map<string, T>();
  if (!existsSync(dirPath)) {
    return out;
  }
  for (const name of readdirSync(dirPath)) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const stem = name.slice(0, -'.json'.length);
    const full = join(dirPath, name);
    try {
      out.set(stem, JSON.parse(readFileSync(full, 'utf-8')) as T);
    } catch {
      // Ignore unreadable individual snapshot files
    }
  }
  return out;
}

function readJsonOptional<T>(filePath: string): T | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

/**
 * Loads `prevDir` and `nextDir` snapshot trees (`index.json`, `trips/*.json`, `stations/*.json`,
 * `feed-routes.json`, and `changelog.json`) from disk and delegates to {@link computeChangelogDiff}.
 */
export function diffSnapshotDirs(
  opts: DiffSnapshotDirsOptions,
): ChangelogDiffResult {
  const prevIndex = readJsonOptional<SiteIndex>(
    join(opts.prevDir, 'index.json'),
  );
  const nextIndex = readJsonOptional<SiteIndex>(
    join(opts.nextDir, 'index.json'),
  );
  if (!nextIndex) {
    throw new Error(`Missing next index.json in ${opts.nextDir}`);
  }

  const prevTrips = prevIndex
    ? readJsonMapFromDir<TripSnapshot>(join(opts.prevDir, 'trips'))
    : new Map<string, TripSnapshot>();
  const nextTrips = readJsonMapFromDir<TripSnapshot>(
    join(opts.nextDir, 'trips'),
  );
  const prevStations = prevIndex
    ? readJsonMapFromDir<StationHubSnapshot>(join(opts.prevDir, 'stations'))
    : new Map<string, StationHubSnapshot>();
  const nextStations = readJsonMapFromDir<StationHubSnapshot>(
    join(opts.nextDir, 'stations'),
  );
  const prevFeedRoutes = readJsonOptional<FeedRoutesMap>(
    join(opts.prevDir, 'feed-routes.json'),
  );
  const nextFeedRoutes = readJsonOptional<FeedRoutesMap>(
    join(opts.nextDir, 'feed-routes.json'),
  );
  const prevChangelog = readJsonOptional<ChangelogData>(
    join(opts.prevDir, 'changelog.json'),
  );

  return computeChangelogDiff({
    prevIndex,
    nextIndex,
    prevTrips,
    nextTrips,
    prevStations,
    nextStations,
    prevFeedRoutes,
    nextFeedRoutes,
    prevChangelog,
    prevFeedState: opts.prevFeedState,
    nextFeedState: opts.nextFeedState,
    trigger: opts.trigger,
    nowIso: opts.nowIso,
    gitSha: opts.gitSha,
    prevGitSha: opts.prevGitSha,
    prevConfigSha256: opts.prevConfigSha256,
    nextConfigSha256: opts.nextConfigSha256,
  });
}

import {
  type GtfsFeed,
  GtfsRouteFilter,
  haversineKm,
  type RepresentativeDatesMap,
  type RouteMeta,
} from './gtfs-parser.js';
import {
  computeHEff,
  computeWeekdayPeriods,
  mod1440,
  roundTo,
} from './headway.js';
import {buildOdSummary, filterAndScoreItineraries} from './pareto.js';
import {
  TIER_ORDER,
  compareGradePairs,
  displayGradeRank,
  formatWeekendGrade,
  pickWorseDay,
  tierForDistance,
} from './tiers.js';
import {
  hubTransferPenaltyMin,
  normalizeFeedService,
  serviceLineSortRank,
} from '../design-system/service-lines.js';
import type {
  CompactTripTuple,
  DisplayGrade,
  DistanceTier,
  FeedRouteRecord,
  FeedScheduleShard,
  FeedStopRecord,
  Itinerary,
  JourneyLeg,
  JourneyTransfer,
  ModeCode,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceBranch,
  StationServiceLine,
  TierWinner,
  TransferSummary,
  TripSnapshot,
} from './types.js';

/** Fare or service tier classification metadata assigned to a route. */
export interface RouteTierInfo {
  slug: string;
  name: string;
  tagline: string;
}

/** Configuration inputs for compiling a compact {@link FeedScheduleShard}. */
export interface BuildShardOptions {
  feedId: string;
  name: string;
  defaultMode: ModeCode;
  allowTransfers: boolean;
  feed: GtfsFeed;
  repDates: RepresentativeDatesMap;
  stopSlugById: ReadonlyMap<string, string>;
  stopCodeById?: ReadonlyMap<string, string>;
  stopNameById?: ReadonlyMap<string, string>;
  skipBusRoutes?: boolean;
  excludeRouteTypes?: readonly string[];
  includeRouteIds?: readonly string[];
  includeRouteShortNames?: readonly string[];
  brtRouteIds?: readonly string[];
  brtRouteShortNames?: readonly string[];
  routeTierClassifier?: (r: RouteMeta) => RouteTierInfo | null;
}

/** Default cap on number of transfer upgrade candidates evaluated per station hub. */
export const DEFAULT_TRANSFER_UPGRADE_LIMIT = 12;
/** Pattern stop flag bit indicating boarding (`pickup_type=1`) is prohibited. */
export const STOP_FLAG_NO_PICKUP = 1 << 0;
/** Pattern stop flag bit indicating alighting (`drop_off_type=1`) is prohibited. */
export const STOP_FLAG_NO_DROPOFF = 1 << 1;

/** Returns the default standard-time UTC offset in minutes for a configured transit feed. */
export function defaultTzOffsetMin(feedId: string): number {
  switch (feedId) {
    case 'bart':
    case 'caltrain':
    case 'muni':
    case 'smart':
    case 'vta':
      return -480;
    case 'cta':
    case 'metra':
      return -360;
    case 'amtrak':
    case 'lirr':
    case 'mnr':
    case 'mta-subway':
    case 'njt-rail':
    case 'path':
      return -300;
    default:
      return 0;
  }
}

/** Infers standard-time North American UTC offset in minutes from stop coordinates. */
export function inferNaTzOffsetFromCoords(
  lat: number,
  lon: number,
): number | undefined {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < 20.0 ||
    lat > 72.0 ||
    lon < -170.0 ||
    lon > -50.0
  ) {
    return undefined;
  }
  if ((lat >= 47.0 && lon <= -116.1) || (lat < 47.0 && lon <= -114.2)) {
    return -480;
  }
  if ((lat < 32.0 && lon <= -104.8) || (lat >= 32.0 && lon <= -103.8)) {
    return -420;
  }
  if (lon <= -87.3 || (lat < 37.5 && lon <= -86.6)) {
    return -360;
  }
  return -300;
}

/** Returns the shard's base standard-time UTC offset in minutes. */
export function effectiveFeedTzOffsetMin(shard: FeedScheduleShard): number {
  return shard.tzOffsetMin !== undefined && shard.tzOffsetMin !== 0
    ? shard.tzOffsetMin
    : defaultTzOffsetMin(shard.feedId);
}

/** Returns the local UTC offset in minutes for a specific stop inside `shard`. */
export function effectiveStopTzOffsetMin(
  shard: FeedScheduleShard,
  stopIdx: number,
): number {
  const stop = shard.stops[stopIdx];
  if (stop?.tzOffsetMin !== undefined) {
    return stop.tzOffsetMin;
  }
  if (stop && shard.feedId.toLowerCase() === 'amtrak') {
    const inferred = inferNaTzOffsetFromCoords(stop.lat, stop.lon);
    if (inferred !== undefined) {
      return inferred;
    }
  }
  return effectiveFeedTzOffsetMin(shard);
}

/** Resolves the effective local UTC offset in minutes from a set of candidate stops on `shard`. */
export function resolveStopsTzOffsetMin(
  shard: FeedScheduleShard,
  stopIndices: readonly number[],
): number {
  return stopIndices.length > 0
    ? effectiveStopTzOffsetMin(shard, stopIndices[0])
    : effectiveFeedTzOffsetMin(shard);
}

function patternStopFlags(
  shard: FeedScheduleShard,
  patIdx: number,
  pos: number,
): number {
  return shard.patternFlags?.[patIdx]?.[pos] ?? 0;
}

function sameFeedMaxTransferWaitMin(tier: DistanceTier): number {
  switch (tier) {
    case 'Urban':
      return 15.0;
    case 'Regional':
      return 30.0;
    case 'Inter-City':
      return 45.0;
    case 'Long-Distance':
    default:
      return 60.0;
  }
}

function shiftDepArrMin(
  depMin: number,
  arrMin: number,
  deltaMin: number,
): [number, number] {
  if (Math.abs(deltaMin) < 0.5) {
    return [depMin, arrMin];
  }
  const dur = arrMin - depMin;
  let dep = roundTo(depMin + deltaMin, 1);
  if (dep < 0) {
    dep += 1440.0;
  } else if (deltaMin > 0 && dep >= 1440.0) {
    dep -= 1440.0;
  }
  const arr = roundTo(dep + dur, 1);
  return [dep, arr];
}

function shiftShardPairDayTz(
  day: ShardPairDayData,
  deltaMin: number,
): ShardPairDayData {
  if (Math.abs(deltaMin) < 0.5) {
    return day;
  }
  return {
    ...day,
    directItins: day.directItins.map((it) => {
      const [depMin, arrMin] = shiftDepArrMin(it.depMin, it.arrMin, deltaMin);
      return {...it, depMin, arrMin};
    }),
    transferItins: day.transferItins.map((it) => {
      const [depMin, arrMin] = shiftDepArrMin(it.depMin, it.arrMin, deltaMin);
      return {...it, depMin, arrMin};
    }),
    transferTraces: day.transferTraces.map((tr) => {
      const [depMin, arrMin] = shiftDepArrMin(tr.depMin, tr.arrMin, deltaMin);
      return {...tr, depMin, arrMin};
    }),
  };
}

/** Captured per-trip trace details for same-feed timed 1-transfer itineraries. */
export interface SameFeedTransferTrace {
  depMin: number;
  arrMin: number;
  transferPenaltyMin: number;
  oStopIdx: number;
  hubIdx: number;
  dStopIdx: number;
  r1Idx: number;
  r2Idx: number;
  ride1Min: number;
  waitMin: number;
  ride2Min: number;
  hubPenMin: number;
}

/** Direct single-leg WaitGrade evaluation result between two shard stops. */
export interface LegGradeInfo {
  fromStopSlug?: string;
  toStopSlug?: string;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  wdHEff?: number;
  weHEff?: number;
  tier: DistanceTier;
  distanceKm: number;
}

/** Single-day shard evaluation breakdown for direct and 1-transfer itineraries. */
export interface ShardPairDayData {
  directItins: Itinerary[];
  transferItins: Itinerary[];
  transferTraces: SameFeedTransferTrace[];
  evalWithTransfers: OdDayEvaluation;
  evalDirectOnly: OdDayEvaluation;
  usedRouteIndices: Set<number>;
}

/** Multi-day origin-destination evaluation output from a {@link FeedScheduleShard}. */
export interface ShardPairEvalResult {
  distanceKm: number;
  distanceSource: string;
  tier: DistanceTier;
  weekday: ShardPairDayData;
  saturday: ShardPairDayData;
  sunday: ShardPairDayData;
  summary: OdSummary;
  usedRouteIndices: Set<number>;
}

/**
 * Compiles a parsed {@link GtfsFeed} and representative dates into a compact {@link FeedScheduleShard}
 * suitable for JSON or Cap'n Proto serialization. Coordinates are rounded to 5 decimal places and
 * trip arrival/departure offsets to 0.1 min.
 */
export function buildScheduleShard(opts: BuildShardOptions): FeedScheduleShard {
  const {feed, repDates} = opts;
  const routeFilter = new GtfsRouteFilter({
    railOnly: opts.skipBusRoutes ?? true,
    excludeRouteTypes: opts.excludeRouteTypes,
    includeRouteIds: opts.includeRouteIds,
    includeRouteShortNames: opts.includeRouteShortNames,
    brtRouteIds: opts.brtRouteIds,
    brtRouteShortNames: opts.brtRouteShortNames,
  });

  const activeSvcs = new Set<string>([
    ...repDates.weekday.services,
    ...repDates.saturday.services,
    ...repDates.sunday.services,
  ]);

  const candidateTrips: Array<{
    tid: string;
    serviceId: string;
    routeId: string;
    stops: Array<{
      canonId: string;
      arrMin: number;
      depMin: number;
      pickupType?: number;
      dropOffType?: number;
    }>;
  }> = [];

  const usedStopIds = new Set<string>();
  const usedRouteIds = new Set<string>();

  for (const [tid, t] of feed.trips.entries()) {
    if (!activeSvcs.has(t.serviceId)) {
      continue;
    }
    const rm = feed.routes.get(t.routeId);
    if (rm && routeFilter.isExcluded(t.routeId, rm.shortName, rm.routeType)) {
      continue;
    }
    const rawStops = feed.tripStops.get(tid);
    if (!rawStops || rawStops.length < 2) {
      continue;
    }
    candidateTrips.push({
      tid,
      serviceId: t.serviceId,
      routeId: t.routeId,
      stops: rawStops,
    });
    usedRouteIds.add(t.routeId);
    for (const s of rawStops) {
      usedStopIds.add(s.canonId);
    }
  }

  const stops: FeedStopRecord[] = [];
  const stopIdxMap = new Map<string, number>();
  for (const cid of Array.from(usedStopIds).sort()) {
    const meta = feed.canonicalMeta.get(cid);
    if (!meta) {
      continue;
    }
    const idx = stops.length;
    stopIdxMap.set(cid, idx);
    const code = opts.stopCodeById?.get(cid);
    stops.push({
      id: cid,
      slug:
        opts.stopSlugById.get(cid) ??
        cid.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      ...(code ? {code} : {}),
      name: opts.stopNameById?.get(cid) ?? meta.name,
      lat: roundTo(meta.lat, 5),
      lon: roundTo(meta.lon, 5),
      ...(meta.tzOffsetMin !== undefined
        ? {tzOffsetMin: meta.tzOffsetMin}
        : {}),
    });
  }

  const routes: FeedRouteRecord[] = [];
  const routeIdxMap = new Map<string, number>();
  for (const rid of Array.from(usedRouteIds).sort()) {
    const rm = feed.routes.get(rid);
    const mode = rm
      ? routeFilter.resolveMode(
          rid,
          rm.shortName,
          rm.routeType,
          opts.defaultMode,
        )
      : opts.defaultMode;
    const tierInfo =
      rm && opts.routeTierClassifier ? opts.routeTierClassifier(rm) : null;
    const idx = routes.length;
    routeIdxMap.set(rid, idx);
    routes.push({
      id: rid,
      shortName: rm?.shortName ?? '',
      longName: rm?.longName ?? '',
      mode,
      ...(tierInfo
        ? {
            tierSlug: tierInfo.slug,
            tierName: tierInfo.name,
            tierTagline: tierInfo.tagline,
          }
        : {}),
    });
  }

  const patterns: number[][] = [];
  const patternFlags: number[][] = [];
  let hasAnyFlags = false;
  const patKeyToIdx = new Map<string, number>();
  const offsets: number[][] = [];
  const offKeyToIdx = new Map<string, number>();

  const getOffsetIdx = (vals: readonly number[]): number => {
    const key = vals.join(',');
    let idx = offKeyToIdx.get(key);
    if (idx === undefined) {
      idx = offsets.length;
      offsets.push([...vals]);
      offKeyToIdx.set(key, idx);
    }
    return idx;
  };

  const encodeTrip = (
    routeId: string,
    rawStops: Array<{
      canonId: string;
      arrMin: number;
      depMin: number;
      pickupType?: number;
      dropOffType?: number;
    }>,
  ): CompactTripTuple | null => {
    const r = routeIdxMap.get(routeId);
    if (r === undefined) {
      return null;
    }
    const sIdx: number[] = [];
    const sFlags: number[] = [];
    const deps: number[] = [];
    const arrs: number[] = [];

    for (const st of rawStops) {
      const si = stopIdxMap.get(st.canonId);
      if (si === undefined) {
        continue;
      }
      const fl =
        (st.pickupType === 1 ? STOP_FLAG_NO_PICKUP : 0) |
        (st.dropOffType === 1 ? STOP_FLAG_NO_DROPOFF : 0);
      if (fl !== 0) {
        hasAnyFlags = true;
      }
      sIdx.push(si);
      sFlags.push(fl);
      deps.push(roundTo(st.depMin, 1));
      arrs.push(roundTo(st.arrMin, 1));
    }
    if (sIdx.length < 2) {
      return null;
    }

    let patKey = '';
    for (let i = 0; i < sIdx.length; i++) {
      if (i > 0) {
        patKey += ',';
      }
      patKey += `${sIdx[i]}:${sFlags[i]}`;
    }
    let patIdx = patKeyToIdx.get(patKey);
    if (patIdx === undefined) {
      patIdx = patterns.length;
      patterns.push(sIdx);
      patternFlags.push(sFlags);
      patKeyToIdx.set(patKey, patIdx);
    }

    const t0 = deps[0];
    const depOffs = deps.map((d) => roundTo(d - t0, 1));
    const arrOffs = arrs.map((a) => roundTo(a - t0, 1));
    const depOffIdx = getOffsetIdx(depOffs);

    let sameArr = true;
    for (let i = 0; i < depOffs.length; i++) {
      if (Math.abs(arrOffs[i] - depOffs[i]) > 0.05) {
        sameArr = false;
        break;
      }
    }
    if (sameArr) {
      return [r, patIdx, depOffIdx, t0];
    }
    const arrOffIdx = getOffsetIdx(arrOffs);
    return [r, patIdx, depOffIdx, t0, arrOffIdx];
  };

  const weekday: CompactTripTuple[] = [];
  const saturday: CompactTripTuple[] = [];
  const sunday: CompactTripTuple[] = [];

  for (const ct of candidateTrips) {
    const encoded = encodeTrip(ct.routeId, ct.stops);
    if (!encoded) {
      continue;
    }
    if (repDates.weekday.services.has(ct.serviceId)) {
      weekday.push(encoded);
    }
    if (repDates.saturday.services.has(ct.serviceId)) {
      saturday.push(encoded);
    }
    if (repDates.sunday.services.has(ct.serviceId)) {
      sunday.push(encoded);
    }
  }

  return {
    feedId: opts.feedId,
    name: opts.name,
    defaultMode: opts.defaultMode,
    allowTransfers: opts.allowTransfers,
    dates: {
      weekday: repDates.weekday.date,
      saturday: repDates.saturday.date,
      sunday: repDates.sunday.date,
    },
    stops,
    routes,
    patterns,
    ...(hasAnyFlags ? {patternFlags} : {}),
    offsets,
    weekday,
    saturday,
    sunday,
  };
}

interface ShardDerivedIndex {
  stopIdxById: Map<string, number>;
  patternsByStop: number[][];
  patternStopPos: Array<Map<number, number>>;
  patternStopPositions: Array<Map<number, number[]>>;
  dayTripsByPattern: Record<
    'weekday' | 'saturday' | 'sunday',
    Map<number, CompactTripTuple[]>
  >;
  stopVolume: Uint32Array;
  isTerminus: Uint8Array;
  hubTransferPenalty: Uint8Array;
  maxStopVolume: number;
}

const derivedIndexCache = new WeakMap<FeedScheduleShard, ShardDerivedIndex>();

function getDerivedIndex(shard: FeedScheduleShard): ShardDerivedIndex {
  let cached = derivedIndexCache.get(shard);
  if (cached) {
    return cached;
  }

  const stopIdxById = new Map<string, number>();
  for (let i = 0; i < shard.stops.length; i++) {
    stopIdxById.set(shard.stops[i].id, i);
  }

  const patternsByStop: number[][] = Array.from(
    {length: shard.stops.length},
    () => [],
  );
  const patternStopPos: Array<Map<number, number>> = [];
  const patternStopPositions: Array<Map<number, number[]>> = [];

  for (let pIdx = 0; pIdx < shard.patterns.length; pIdx++) {
    const pat = shard.patterns[pIdx];
    const posMap = new Map<number, number>();
    const allPosMap = new Map<number, number[]>();
    for (let pos = 0; pos < pat.length; pos++) {
      const sIdx = pat[pos];
      let arr = allPosMap.get(sIdx);
      if (!arr) {
        arr = [];
        allPosMap.set(sIdx, arr);
        posMap.set(sIdx, pos);
        if (patternsByStop[sIdx]) {
          patternsByStop[sIdx].push(pIdx);
        }
      }
      arr.push(pos);
    }
    patternStopPos.push(posMap);
    patternStopPositions.push(allPosMap);
  }

  const bucketDay = (tuples: readonly CompactTripTuple[]) => {
    const byPat = new Map<number, CompactTripTuple[]>();
    for (let i = 0; i < tuples.length; i++) {
      const t = tuples[i];
      const pIdx = t[1];
      let arr = byPat.get(pIdx);
      if (!arr) {
        arr = [];
        byPat.set(pIdx, arr);
      }
      arr.push(t);
    }
    return byPat;
  };

  const dayTripsByPattern = {
    weekday: bucketDay(shard.weekday),
    saturday: bucketDay(shard.saturday),
    sunday: bucketDay(shard.sunday),
  };

  const routeServiceKeyId: number[] = [];
  const serviceKeyMap = new Map<string, number>();
  for (let rIdx = 0; rIdx < shard.routes.length; rIdx++) {
    const key = normalizeFeedService(shard.feedId, shard.routes[rIdx]).key;
    let kid = serviceKeyMap.get(key);
    if (kid === undefined) {
      kid = serviceKeyMap.size;
      serviceKeyMap.set(key, kid);
    }
    routeServiceKeyId.push(kid);
  }

  const stopVolume = new Uint32Array(shard.stops.length);
  const isTerminus = new Uint8Array(shard.stops.length);
  const stopServiceSets: Array<Set<number>> = Array.from(
    {length: shard.stops.length},
    () => new Set<number>(),
  );
  for (let pIdx = 0; pIdx < shard.patterns.length; pIdx++) {
    const pat = shard.patterns[pIdx];
    if (pat.length === 0) {
      continue;
    }
    const wdList = dayTripsByPattern.weekday.get(pIdx);
    const satList = dayTripsByPattern.saturday.get(pIdx);
    const sunList = dayTripsByPattern.sunday.get(pIdx);
    const wdCnt = wdList?.length ?? 0;
    const satCnt = satList?.length ?? 0;
    const sunCnt = sunList?.length ?? 0;
    const patTotal = wdCnt + satCnt + sunCnt;
    if (patTotal === 0) {
      continue;
    }

    if (wdCnt >= 4) {
      isTerminus[pat[0]] = 1;
      isTerminus[pat[pat.length - 1]] = 1;
    }

    const patKeys = new Set<number>();
    if (wdList) {
      for (let t = 0; t < wdList.length; t++) {
        patKeys.add(routeServiceKeyId[wdList[t][0]]);
      }
    }
    if (satList) {
      for (let t = 0; t < satList.length; t++) {
        patKeys.add(routeServiceKeyId[satList[t][0]]);
      }
    }
    if (sunList) {
      for (let t = 0; t < sunList.length; t++) {
        patKeys.add(routeServiceKeyId[sunList[t][0]]);
      }
    }

    for (const sIdx of patternStopPos[pIdx].keys()) {
      stopVolume[sIdx] += patTotal;
      for (const k of patKeys) {
        stopServiceSets[sIdx].add(k);
      }
    }
  }

  const hubTransferPenalty = new Uint8Array(shard.stops.length);
  for (let i = 0; i < shard.stops.length; i++) {
    hubTransferPenalty[i] = hubTransferPenaltyMin(stopServiceSets[i].size);
  }

  let maxStopVolume = 1;
  for (let i = 0; i < stopVolume.length; i++) {
    if (stopVolume[i] > maxStopVolume) {
      maxStopVolume = stopVolume[i];
    }
  }

  cached = {
    stopIdxById,
    patternsByStop,
    patternStopPos,
    patternStopPositions,
    dayTripsByPattern,
    stopVolume,
    isTerminus,
    hubTransferPenalty,
    maxStopVolume,
  };
  derivedIndexCache.set(shard, cached);
  return cached;
}

function resolveStopIndices(
  stopMap: ReadonlyMap<string, number>,
  rawId: string | readonly string[],
): number[] {
  const ids = typeof rawId === 'string' ? [rawId] : rawId;
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of ids) {
    const idx = stopMap.get(id);
    if (idx !== undefined && !seen.has(idx)) {
      seen.add(idx);
      out.push(idx);
    }
  }
  return out;
}

function canBoardAt(
  shard: FeedScheduleShard,
  pIdx: number,
  pos: number,
): boolean {
  const fl = shard.patternFlags?.[pIdx]?.[pos] ?? 0;
  return (fl & STOP_FLAG_NO_PICKUP) === 0;
}

function canAlightAt(
  shard: FeedScheduleShard,
  pIdx: number,
  pos: number,
): boolean {
  const fl = shard.patternFlags?.[pIdx]?.[pos] ?? 0;
  return (fl & STOP_FLAG_NO_DROPOFF) === 0;
}

function collectPatternStopPositions(
  shard: FeedScheduleShard,
  pIdx: number,
  allPosMap: ReadonlyMap<number, number[]>,
  stopIndices: readonly number[],
  requireBoard: boolean,
  requireAlight: boolean,
): number[] {
  const out: number[] = [];
  for (const sIdx of stopIndices) {
    const positions = allPosMap.get(sIdx);
    if (!positions) {
      continue;
    }
    for (const pos of positions) {
      if (requireBoard && !canBoardAt(shard, pIdx, pos)) {
        continue;
      }
      if (requireAlight && !canAlightAt(shard, pIdx, pos)) {
        continue;
      }
      out.push(pos);
    }
  }
  if (out.length > 1) {
    out.sort((a, b) => a - b);
    let write = 1;
    for (let i = 1; i < out.length; i++) {
      if (out[i] !== out[i - 1]) {
        out[write++] = out[i];
      }
    }
    out.length = write;
  }
  return out;
}

function evalShardDay(
  shard: FeedScheduleShard,
  derived: ShardDerivedIndex,
  dayKey: 'weekday' | 'saturday' | 'sunday',
  origSet: ReadonlySet<number>,
  destSet: ReadonlySet<number>,
  origPositionsByPat: ReadonlyMap<number, number[]>,
  destPositionsByPat: ReadonlyMap<number, number[]>,
  tier: DistanceTier,
  allowTransfers: boolean,
  routeIndices?: ReadonlySet<number>,
  disableTransferPenalty = false,
): ShardPairDayData {
  const dayTrips = derived.dayTripsByPattern[dayKey];
  const directItins: Itinerary[] = [];
  const transferItins: Itinerary[] = [];
  const transferTraces: SameFeedTransferTrace[] = [];
  const usedRouteIndices = new Set<number>();
  const directMinArrByDep = new Map<number, number>();
  const directPosByPatO = new Map<number, Map<number, number>>();
  let minDirectDur = Number.POSITIVE_INFINITY;
  const maxTransferWaitMin = sameFeedMaxTransferWaitMin(tier);

  // 1. Direct connections: strictly intersect patterns visiting origin & destination
  for (const [pIdx, oPositions] of origPositionsByPat.entries()) {
    const dPositions = destPositionsByPat.get(pIdx);
    if (!dPositions || dPositions.length === 0) {
      continue;
    }
    const trips = dayTrips.get(pIdx);
    if (!trips || trips.length === 0) {
      continue;
    }

    const patLen = shard.patterns[pIdx].length;
    const pairs: Array<{oPos: number; dPos: number}> = [];
    for (let m = 0; m < oPositions.length; m++) {
      const oPos = oPositions[m];
      const nextOPos = m + 1 < oPositions.length ? oPositions[m + 1] : patLen;
      const dPos = dPositions.find((d) => d > oPos && d < nextOPos);
      if (dPos !== undefined) {
        pairs.push({oPos, dPos});
      }
    }
    if (pairs.length === 0) {
      continue;
    }

    let patDirectMap: Map<number, number> | undefined;
    for (let i = 0; i < trips.length; i++) {
      const trip = trips[i];
      const rIdx = trip[0];
      if (routeIndices && !routeIndices.has(rIdx)) {
        continue;
      }
      const t0 = trip[3];
      const depOffs = shard.offsets[trip[2]];
      const arrOffIdx = trip[4];
      const arrOffs =
        arrOffIdx !== undefined ? shard.offsets[arrOffIdx] : depOffs;
      const route = shard.routes[rIdx];

      for (const {oPos, dPos} of pairs) {
        const dep = roundTo(t0 + depOffs[oPos], 1);
        const arr = roundTo(t0 + arrOffs[dPos], 1);
        if (arr > dep) {
          if (!patDirectMap) {
            patDirectMap = new Map<number, number>();
          }
          if (!patDirectMap.has(oPos)) {
            patDirectMap.set(oPos, dPos);
          }
          const dur = arr - dep;
          if (dur < minDirectDur) {
            minDirectDur = dur;
          }
          directItins.push({
            depMin: dep,
            arrMin: arr,
            isDirect: true,
            tripId: `${shard.feedId}_${pIdx}_${i}`,
            routeId: route?.id,
            serviceTier: route?.tierSlug,
          });
          const prevMin = directMinArrByDep.get(dep);
          if (prevMin === undefined || arr < prevMin) {
            directMinArrByDep.set(dep, arr);
          }
          usedRouteIndices.add(rIdx);
        }
      }
    }
    if (patDirectMap && patDirectMap.size > 0) {
      directPosByPatO.set(pIdx, patDirectMap);
    }
  }

  // Exact pareto.ts transfer duration cap when at least one direct trip exists
  const maxXferDur = Number.isFinite(minDirectDur)
    ? Math.max(1.25 * minDirectDur, minDirectDur + 10.0) + 1e-6
    : Number.POSITIVE_INFINITY;
  const hasFiniteCap = Number.isFinite(maxXferDur);

  // 2. 1-Transfer connections via pruned pattern-level hub intersection
  if (
    allowTransfers &&
    origPositionsByPat.size > 0 &&
    destPositionsByPat.size > 0
  ) {
    interface OrigSlotMeta {
      oPos: number;
      h: number;
      j: number;
      minDur1: number;
      maxRemDirect: number;
    }

    const getUniqueOffPairs = (trips: readonly CompactTripTuple[]) => {
      const offPairKeys = new Set<number>();
      const pairs: Array<{
        depOffs: readonly number[];
        arrOffs: readonly number[];
      }> = [];
      for (let i = 0; i < trips.length; i++) {
        const trip = trips[i];
        if (routeIndices && !routeIndices.has(trip[0])) {
          continue;
        }
        const depIdx = trip[2];
        const arrIdx = trip[4] ?? depIdx;
        const key = depIdx * 65536 + arrIdx;
        if (!offPairKeys.has(key)) {
          offPairKeys.add(key);
          pairs.push({
            depOffs: shard.offsets[depIdx],
            arrOffs: shard.offsets[arrIdx],
          });
        }
      }
      return pairs;
    };

    // Pass 2a: Origin patterns -> deduplicate offsets per pattern & bound minLeg1 / maxRemDirect
    const minLeg1ByHub = new Map<number, number>();
    const origPatSlots = new Map<number, OrigSlotMeta[]>();

    for (const [pIdx, oPositions] of origPositionsByPat.entries()) {
      const trips = dayTrips.get(pIdx);
      if (!trips || trips.length === 0) {
        continue;
      }
      const offPairs = getUniqueOffPairs(trips);
      if (offPairs.length === 0) {
        continue;
      }

      const pat = shard.patterns[pIdx];
      const patDirectMap = directPosByPatO.get(pIdx);
      const slots: OrigSlotMeta[] = [];

      for (let oi = 0; oi < oPositions.length; oi++) {
        const oPos = oPositions[oi];
        const nextOPos =
          oi + 1 < oPositions.length ? oPositions[oi + 1] : pat.length;
        const dPosDirect = patDirectMap?.get(oPos) ?? -1;
        const stopLimit =
          dPosDirect !== -1 ? Math.min(dPosDirect, nextOPos) : nextOPos;
        const seenStop = new Set<number>();

        for (let j = oPos + 1; j < stopLimit; j++) {
          const h = pat[j];
          if (
            destSet.has(h) ||
            origSet.has(h) ||
            seenStop.has(h) ||
            !canAlightAt(shard, pIdx, j)
          ) {
            continue;
          }
          seenStop.add(h);

          let minDur1 = Number.POSITIVE_INFINITY;
          let maxRem =
            dPosDirect !== -1
              ? Number.NEGATIVE_INFINITY
              : Number.POSITIVE_INFINITY;
          for (let k = 0; k < offPairs.length; k++) {
            const {depOffs, arrOffs} = offPairs[k];
            const d1 = arrOffs[j] - depOffs[oPos];
            if (d1 >= 0 && d1 < minDur1) {
              minDur1 = d1;
            }
            if (dPosDirect !== -1) {
              const rem = arrOffs[dPosDirect] - arrOffs[j];
              if (rem > maxRem) {
                maxRem = rem;
              }
            }
          }
          if (!Number.isFinite(minDur1)) {
            continue;
          }
          if (hasFiniteCap && minDur1 + 2.0 > maxXferDur + 0.2) {
            continue;
          }

          slots.push({oPos, h, j, minDur1, maxRemDirect: maxRem});
          const prev = minLeg1ByHub.get(h);
          if (prev === undefined || minDur1 < prev) {
            minLeg1ByHub.set(h, minDur1);
          }
        }
      }
      if (slots.length > 0) {
        origPatSlots.set(pIdx, slots);
      }
    }

    // Pass 2b: Destination patterns -> compute minLeg2ByHub only for stops reached in Pass 2a
    const minLeg2ByHub = new Map<number, number>();
    const destPatSlots = new Map<
      number,
      Array<{dPos: number; h: number; j: number}>
    >();

    if (minLeg1ByHub.size > 0) {
      for (const [pIdx, dPositions] of destPositionsByPat.entries()) {
        const trips = dayTrips.get(pIdx);
        if (!trips || trips.length === 0) {
          continue;
        }

        const pat = shard.patterns[pIdx];
        const rawSlots: Array<{dPos: number; h: number; j: number}> = [];
        for (let di = 0; di < dPositions.length; di++) {
          const dPos = dPositions[di];
          const prevDPos = di > 0 ? dPositions[di - 1] : -1;
          const seenHubInSeg = new Set<number>();
          for (let j = prevDPos + 1; j < dPos; j++) {
            const h = pat[j];
            if (
              origSet.has(h) ||
              destSet.has(h) ||
              !minLeg1ByHub.has(h) ||
              !canBoardAt(shard, pIdx, j) ||
              seenHubInSeg.has(h)
            ) {
              continue;
            }
            seenHubInSeg.add(h);
            rawSlots.push({dPos, h, j});
          }
        }
        if (rawSlots.length === 0) {
          continue;
        }

        const offPairs = getUniqueOffPairs(trips);
        if (offPairs.length === 0) {
          continue;
        }

        const validSlots: Array<{dPos: number; h: number; j: number}> = [];
        for (let s = 0; s < rawSlots.length; s++) {
          const {dPos, h, j} = rawSlots[s];
          let minDur2 = Number.POSITIVE_INFINITY;
          for (let k = 0; k < offPairs.length; k++) {
            const {depOffs, arrOffs} = offPairs[k];
            const d2 = arrOffs[dPos] - depOffs[j];
            if (d2 >= 0 && d2 < minDur2) {
              minDur2 = d2;
            }
          }
          if (!Number.isFinite(minDur2)) {
            continue;
          }
          const minL1Check = minLeg1ByHub.get(h);
          if (
            hasFiniteCap &&
            minL1Check !== undefined &&
            minL1Check + 2.0 + minDur2 > maxXferDur + 0.2
          ) {
            continue;
          }
          validSlots.push({dPos, h, j});
          const prev = minLeg2ByHub.get(h);
          if (prev === undefined || minDur2 < prev) {
            minLeg2ByHub.set(h, minDur2);
          }
        }
        if (validSlots.length > 0) {
          destPatSlots.set(pIdx, validSlots);
        }
      }
    }

    // Pass 2c: Keep only candidate hubs feasible within maxXferDur
    const candidateHubMinLeg2 = new Map<number, number>();
    for (const [h, minL2] of minLeg2ByHub.entries()) {
      const minL1 = minLeg1ByHub.get(h);
      if (
        minL1 !== undefined &&
        (!hasFiniteCap || minL1 + 2.0 + minL2 <= maxXferDur + 0.2)
      ) {
        candidateHubMinLeg2.set(h, minL2);
      }
    }

    if (candidateHubMinLeg2.size > 0) {
      const leg1ByHub = new Map<
        number,
        Array<{
          depO: number;
          arrH: number;
          rIdx: number;
          pIdx: number;
          tPos: number;
          oStopIdx: number;
        }>
      >();
      const leg2ByHub = new Map<
        number,
        Array<{
          depH: number;
          arrD: number;
          rIdx: number;
          pIdx: number;
          tPos: number;
          dStopIdx: number;
        }>
      >();

      // Pass 2d: Build pruned leg1 entries
      for (const [pIdx, slots] of origPatSlots.entries()) {
        const trips = dayTrips.get(pIdx);
        if (!trips) {
          continue;
        }
        const hubSlots: Array<{
          oPos: number;
          oStopIdx: number;
          h: number;
          j: number;
          minLeg2: number;
          hubPen: number;
        }> = [];
        for (let s = 0; s < slots.length; s++) {
          const slot = slots[s];
          const minLeg2 = candidateHubMinLeg2.get(slot.h);
          if (minLeg2 === undefined) {
            continue;
          }
          if (hasFiniteCap && slot.minDur1 + 2.0 + minLeg2 > maxXferDur + 0.2) {
            continue;
          }
          const hubPen = disableTransferPenalty
            ? 0
            : derived.hubTransferPenalty[slot.h];
          if (
            Number.isFinite(slot.maxRemDirect) &&
            slot.maxRemDirect + 0.2 <= 2.0 + minLeg2 + hubPen
          ) {
            continue;
          }
          hubSlots.push({
            oPos: slot.oPos,
            oStopIdx: shard.patterns[pIdx][slot.oPos],
            h: slot.h,
            j: slot.j,
            minLeg2,
            hubPen,
          });
        }
        if (hubSlots.length === 0) {
          continue;
        }

        for (let i = 0; i < trips.length; i++) {
          const trip = trips[i];
          const rIdx = trip[0];
          if (routeIndices && !routeIndices.has(rIdx)) {
            continue;
          }
          const t0 = trip[3];
          const depOffs = shard.offsets[trip[2]];
          const arrOffIdx = trip[4];
          const arrOffs =
            arrOffIdx !== undefined ? shard.offsets[arrOffIdx] : depOffs;

          for (let s = 0; s < hubSlots.length; s++) {
            const {oPos, oStopIdx, h, j, minLeg2, hubPen} = hubSlots[s];
            const depO = roundTo(t0 + depOffs[oPos], 1);
            const arrH = roundTo(t0 + arrOffs[j], 1);
            if (arrH < depO) {
              continue;
            }
            const directArr = directMinArrByDep.get(depO);
            if (
              hasFiniteCap &&
              arrH - depO + 2.0 + minLeg2 - 0.2 > maxXferDur
            ) {
              continue;
            }
            if (
              directArr !== undefined &&
              arrH + 2.0 + minLeg2 + hubPen - 0.2 >= directArr
            ) {
              continue;
            }
            let list = leg1ByHub.get(h);
            if (!list) {
              list = [];
              leg1ByHub.set(h, list);
            }
            list.push({depO, arrH, rIdx, pIdx, tPos: i, oStopIdx});
          }
        }
      }

      // Pass 2e: Build pruned leg2 entries only for hubs with surviving leg1s
      if (leg1ByHub.size > 0) {
        for (const [pIdx, slots] of destPatSlots.entries()) {
          const trips = dayTrips.get(pIdx);
          if (!trips) {
            continue;
          }
          const hubSlots: Array<{
            dPos: number;
            dStopIdx: number;
            h: number;
            j: number;
            minLeg1: number;
          }> = [];
          for (let s = 0; s < slots.length; s++) {
            const slot = slots[s];
            if (!leg1ByHub.has(slot.h)) {
              continue;
            }
            const minL1 = minLeg1ByHub.get(slot.h);
            if (minL1 !== undefined) {
              hubSlots.push({
                dPos: slot.dPos,
                dStopIdx: shard.patterns[pIdx][slot.dPos],
                h: slot.h,
                j: slot.j,
                minLeg1: minL1,
              });
            }
          }
          if (hubSlots.length === 0) {
            continue;
          }

          for (let i = 0; i < trips.length; i++) {
            const trip = trips[i];
            const rIdx = trip[0];
            if (routeIndices && !routeIndices.has(rIdx)) {
              continue;
            }
            const t0 = trip[3];
            const depOffs = shard.offsets[trip[2]];
            const arrOffIdx = trip[4];
            const arrOffs =
              arrOffIdx !== undefined ? shard.offsets[arrOffIdx] : depOffs;

            for (let s = 0; s < hubSlots.length; s++) {
              const {dPos, dStopIdx, h, j, minLeg1} = hubSlots[s];
              const depH = roundTo(t0 + depOffs[j], 1);
              const arrD = roundTo(t0 + arrOffs[dPos], 1);
              if (arrD <= depH) {
                continue;
              }
              if (
                hasFiniteCap &&
                minLeg1 + 2.0 + (arrD - depH) - 0.2 > maxXferDur
              ) {
                continue;
              }
              let list = leg2ByHub.get(h);
              if (!list) {
                list = [];
                leg2ByHub.set(h, list);
              }
              list.push({depH, arrD, rIdx, pIdx, tPos: i, dStopIdx});
              if (depH >= 0 && depH < maxTransferWaitMin + 120) {
                list.push({
                  depH: depH + 1440,
                  arrD: arrD + 1440,
                  rIdx,
                  pIdx,
                  tPos: i,
                  dStopIdx,
                });
              }
            }
          }
        }
      }

      // Pass 2f: Two-pointer sorted merge per hub
      const bestXferByDep = new Map<
        number,
        {
          arrMin: number;
          effArr: number;
          transferPenaltyMin: number;
          r1Idx: number;
          r2Idx: number;
          p1: number;
          t1: number;
          p2: number;
          t2: number;
          oStopIdx: number;
          hubIdx: number;
          dStopIdx: number;
          arrH: number;
          depH: number;
          hubPenMin: number;
        }
      >();

      for (const [hubIdx, leg1s] of leg1ByHub.entries()) {
        const leg2sRaw = leg2ByHub.get(hubIdx);
        if (!leg2sRaw || leg2sRaw.length === 0) {
          continue;
        }
        leg1s.sort((a, b) => a.arrH - b.arrH);
        leg2sRaw.sort((a, b) => a.depH - b.depH);
        const minLeg2 = candidateHubMinLeg2.get(hubIdx);
        if (minLeg2 === undefined) {
          continue;
        }

        const hubPen = disableTransferPenalty
          ? 0
          : derived.hubTransferPenalty[hubIdx];
        let k0 = 0;
        for (let i = 0; i < leg1s.length; i++) {
          const l1 = leg1s[i];
          const existing = bestXferByDep.get(l1.depO);
          let curBestEff: number;
          let curBestArr: number;
          let curIsDirect: boolean;
          if (existing) {
            curBestEff = existing.effArr;
            curBestArr = existing.arrMin;
            curIsDirect = false;
          } else {
            const directArr = directMinArrByDep.get(l1.depO);
            if (directArr !== undefined) {
              curBestEff = directArr;
              curBestArr = directArr;
              curIsDirect = true;
            } else {
              curBestEff = Number.POSITIVE_INFINITY;
              curBestArr = Number.POSITIVE_INFINITY;
              curIsDirect = false;
            }
          }
          if (
            hasFiniteCap &&
            l1.arrH - l1.depO + 2.0 + minLeg2 - 0.2 > maxXferDur
          ) {
            continue;
          }
          if (l1.arrH + 2.0 + minLeg2 + hubPen - 0.2 >= curBestEff) {
            continue;
          }

          const minDep = l1.arrH + 2.0;
          while (k0 < leg2sRaw.length && leg2sRaw[k0].depH < minDep) {
            k0++;
          }
          const maxDep = l1.arrH + maxTransferWaitMin;

          let bestEff = curBestEff;
          let bestArr = curBestArr;
          let bestIsDirect = curIsDirect;
          for (
            let k = k0;
            k < leg2sRaw.length && leg2sRaw[k].depH <= maxDep;
            k++
          ) {
            const l2 = leg2sRaw[k];
            if (
              !(l1.pIdx === l2.pIdx && l1.tPos === l2.tPos) &&
              l2.arrD > l1.depO &&
              l2.arrD - l1.depO <= maxXferDur
            ) {
              const candEff = l2.arrD + hubPen;
              const isBetter = bestIsDirect
                ? candEff < bestEff - 1e-9
                : candEff < bestEff - 1e-9 ||
                  (Math.abs(candEff - bestEff) <= 1e-9 &&
                    l2.arrD < bestArr - 1e-9);
              if (isBetter) {
                bestEff = candEff;
                bestArr = l2.arrD;
                bestIsDirect = false;
                const rec = bestXferByDep.get(l1.depO);
                if (rec) {
                  rec.arrMin = l2.arrD;
                  rec.effArr = candEff;
                  rec.transferPenaltyMin = hubPen;
                  rec.r1Idx = l1.rIdx;
                  rec.r2Idx = l2.rIdx;
                  rec.p1 = l1.pIdx;
                  rec.t1 = l1.tPos;
                  rec.p2 = l2.pIdx;
                  rec.t2 = l2.tPos;
                  rec.oStopIdx = l1.oStopIdx;
                  rec.hubIdx = hubIdx;
                  rec.dStopIdx = l2.dStopIdx;
                  rec.arrH = l1.arrH;
                  rec.depH = l2.depH;
                  rec.hubPenMin = hubPen;
                } else {
                  bestXferByDep.set(l1.depO, {
                    arrMin: l2.arrD,
                    effArr: candEff,
                    transferPenaltyMin: hubPen,
                    r1Idx: l1.rIdx,
                    r2Idx: l2.rIdx,
                    p1: l1.pIdx,
                    t1: l1.tPos,
                    p2: l2.pIdx,
                    t2: l2.tPos,
                    oStopIdx: l1.oStopIdx,
                    hubIdx,
                    dStopIdx: l2.dStopIdx,
                    arrH: l1.arrH,
                    depH: l2.depH,
                    hubPenMin: hubPen,
                  });
                }
              }
            }
          }
        }
      }

      for (const [depMin, rec] of bestXferByDep.entries()) {
        const route1 = shard.routes[rec.r1Idx];
        transferItins.push({
          depMin,
          arrMin: rec.arrMin,
          isDirect: false,
          tripId: `${shard.feedId}_${rec.p1}_${rec.t1}->${rec.p2}_${rec.t2}`,
          routeId: route1?.id,
          serviceTier: route1?.tierSlug,
          transferPenaltyMin: rec.transferPenaltyMin,
        });
        transferTraces.push({
          depMin,
          arrMin: rec.arrMin,
          transferPenaltyMin: rec.transferPenaltyMin,
          oStopIdx: rec.oStopIdx,
          hubIdx: rec.hubIdx,
          dStopIdx: rec.dStopIdx,
          r1Idx: rec.r1Idx,
          r2Idx: rec.r2Idx,
          ride1Min: Math.round(Math.max(0, rec.arrH - depMin)),
          waitMin: Math.round(Math.max(0, rec.depH - rec.arrH)),
          ride2Min: Math.round(Math.max(0, rec.arrMin - rec.depH)),
          hubPenMin: rec.hubPenMin,
        });
        usedRouteIndices.add(rec.r1Idx);
        usedRouteIndices.add(rec.r2Idx);
      }
    }
  }

  const evalDirectOnly = filterAndScoreItineraries(directItins, tier).metrics;
  const evalWithTransfers =
    allowTransfers && transferItins.length > 0
      ? filterAndScoreItineraries([...directItins, ...transferItins], tier)
          .metrics
      : evalDirectOnly;

  return {
    directItins,
    transferItins,
    transferTraces,
    evalWithTransfers,
    evalDirectOnly,
    usedRouteIndices,
  };
}

/**
 * Evaluates an origin-destination stop pair directly from a {@link FeedScheduleShard}.
 * Lazily caches derived pattern/stop/volume indices on `shard` in an internal `WeakMap`.
 * Returns `null` when origin and destination stop IDs share no distinct valid stops in `shard`.
 * Produces results equivalent to `evaluate_pair_from_shard_with_options` in
 * `crates/waitgrade-core/src/shard_eval.rs`.
 */
export function evaluatePairFromShard(
  shard: FeedScheduleShard,
  origStopId: string | readonly string[],
  destStopId: string | readonly string[],
  opts?: {
    routeIndices?: ReadonlySet<number>;
    allowTransfers?: boolean;
    disableTransferPenalty?: boolean;
  },
): ShardPairEvalResult | null {
  const derived = getDerivedIndex(shard);
  const origIdxs = resolveStopIndices(derived.stopIdxById, origStopId);
  const origSet = new Set(origIdxs);
  const destIdxs = resolveStopIndices(derived.stopIdxById, destStopId).filter(
    (idx) => !origSet.has(idx),
  );

  if (origIdxs.length === 0 || destIdxs.length === 0) {
    return null;
  }
  const destSet = new Set(destIdxs);

  let minRawKm = Number.POSITIVE_INFINITY;
  for (const oi of origIdxs) {
    const oStop = shard.stops[oi];
    for (const di of destIdxs) {
      const dStop = shard.stops[di];
      const km = haversineKm(oStop.lat, oStop.lon, dStop.lat, dStop.lon);
      if (km < minRawKm) {
        minRawKm = km;
      }
    }
  }
  const distanceKm = roundTo(1.2 * minRawKm, 1);
  const tier = tierForDistance(distanceKm);
  const allowXfer = opts?.allowTransfers ?? shard.allowTransfers;
  const disablePen = opts?.disableTransferPenalty ?? false;

  const candidatePats = new Set<number>();
  for (const oi of origIdxs) {
    for (const pIdx of derived.patternsByStop[oi] ?? []) {
      candidatePats.add(pIdx);
    }
  }
  const origPositionsByPat = new Map<number, number[]>();
  for (const pIdx of candidatePats) {
    const positions = collectPatternStopPositions(
      shard,
      pIdx,
      derived.patternStopPositions[pIdx],
      origIdxs,
      true,
      false,
    );
    if (positions.length > 0) {
      origPositionsByPat.set(pIdx, positions);
    }
  }

  const destCandidatePats = new Set<number>();
  for (const di of destIdxs) {
    for (const pIdx of derived.patternsByStop[di] ?? []) {
      destCandidatePats.add(pIdx);
    }
  }
  const destPositionsByPat = new Map<number, number[]>();
  for (const pIdx of destCandidatePats) {
    const positions = collectPatternStopPositions(
      shard,
      pIdx,
      derived.patternStopPositions[pIdx],
      destIdxs,
      false,
      true,
    );
    if (positions.length > 0) {
      destPositionsByPat.set(pIdx, positions);
    }
  }

  const weekday = evalShardDay(
    shard,
    derived,
    'weekday',
    origSet,
    destSet,
    origPositionsByPat,
    destPositionsByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
    disablePen,
  );
  const saturday = evalShardDay(
    shard,
    derived,
    'saturday',
    origSet,
    destSet,
    origPositionsByPat,
    destPositionsByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
    disablePen,
  );
  const sunday = evalShardDay(
    shard,
    derived,
    'sunday',
    origSet,
    destSet,
    origPositionsByPat,
    destPositionsByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
    disablePen,
  );

  const usedRouteIndices = new Set<number>([
    ...weekday.usedRouteIndices,
    ...saturday.usedRouteIndices,
    ...sunday.usedRouteIndices,
  ]);

  const summary = buildOdSummary(
    weekday.evalWithTransfers,
    saturday.evalWithTransfers,
    sunday.evalWithTransfers,
    weekday.evalDirectOnly,
    saturday.evalDirectOnly,
    sunday.evalDirectOnly,
  );

  return {
    distanceKm,
    distanceSource: '1.2x_haversine',
    tier,
    weekday,
    saturday,
    sunday,
    summary,
    usedRouteIndices,
  };
}

/**
 * Evaluates the direct-only WaitGrade between two stop indices in one schedule shard.
 * Returns `null` when indices match, are out of bounds, or carry zero direct weekday/weekend trips.
 * Mirrors `evaluate_leg_direct_grade` in `crates/waitgrade-core/src/shard_eval.rs`.
 */
export function evaluateLegDirectGrade(
  shard: FeedScheduleShard,
  fromLocalStopIdx: number,
  toLocalStopIdx: number,
): LegGradeInfo | null {
  if (fromLocalStopIdx === toLocalStopIdx) {
    return null;
  }
  const s1 = shard.stops[fromLocalStopIdx];
  const s2 = shard.stops[toLocalStopIdx];
  if (!s1 || !s2) {
    return null;
  }
  const collectForSlug = (slug: string, fallbackId: string): string[] => {
    if (!slug) {
      return fallbackId ? [fallbackId] : [];
    }
    const ids = shard.stops
      .filter((st) => st.slug === slug && st.id)
      .map((st) => st.id);
    return ids.length > 0 ? ids : fallbackId ? [fallbackId] : [];
  };
  const fromIds = collectForSlug(s1.slug, s1.id);
  const toIds = collectForSlug(s2.slug, s2.id);
  if (fromIds.length === 0 || toIds.length === 0) {
    return null;
  }

  const res = evaluatePairFromShard(shard, fromIds, toIds, {
    allowTransfers: false,
  });
  if (!res) {
    return null;
  }
  const total =
    res.weekday.evalDirectOnly.countRaw +
    res.saturday.evalDirectOnly.countRaw +
    res.sunday.evalDirectOnly.countRaw;
  if (total === 0) {
    return null;
  }

  return {
    fromStopSlug: s1.slug || undefined,
    toStopSlug: s2.slug || undefined,
    wdGrade: res.summary.weekdayGrade,
    weGrade: res.summary.weekendGrade,
    wdHEff: res.summary.weekdayHEff ?? undefined,
    weHEff: res.summary.weekendHEff ?? undefined,
    tier: res.tier,
    distanceKm: res.distanceKm,
  };
}

/**
 * Evaluates an origin-destination corridor across one or more agency schedule shards.
 * Returns `null` when no participating shard has scheduled service between the stops.
 * Produces output deep-equal to `evaluate_trip_across_shards` in
 * `crates/waitgrade-core/src/shard_eval.rs`.
 */
export function evaluateTripAcrossShards(params: {
  originCode?: string;
  originSlug: string;
  originName: string;
  destCode?: string;
  destSlug: string;
  destName: string;
  shardEntries: Array<{
    shard: FeedScheduleShard;
    origStopId: string | readonly string[];
    destStopId: string | readonly string[];
  }>;
}): TripSnapshot | null {
  const evals: Array<{
    entry: {
      shard: FeedScheduleShard;
      origStopId: string | readonly string[];
      destStopId: string | readonly string[];
    };
    res: ShardPairEvalResult;
  }> = [];
  let originTzOpt: {tz: number; isAmtrak: boolean} | null = null;

  for (const entry of params.shardEntries) {
    const res = evaluatePairFromShard(
      entry.shard,
      entry.origStopId,
      entry.destStopId,
    );
    if (!res) {
      continue;
    }
    const totalCount =
      res.weekday.evalWithTransfers.countRaw +
      res.saturday.evalWithTransfers.countRaw +
      res.sunday.evalWithTransfers.countRaw;
    if (totalCount === 0) {
      continue;
    }
    const isAmtrak = entry.shard.feedId.toLowerCase() === 'amtrak';
    const derived = getDerivedIndex(entry.shard);
    const origIndices = resolveStopIndices(
      derived.stopIdxById,
      entry.origStopId,
    );
    const stopTz = resolveStopsTzOffsetMin(entry.shard, origIndices);
    if (!originTzOpt || (originTzOpt.isAmtrak && !isAmtrak)) {
      originTzOpt = {tz: stopTz, isAmtrak};
    }
    evals.push({entry, res});
  }

  if (evals.length === 0) {
    return null;
  }

  const originTz = originTzOpt?.tz ?? 0;
  for (const item of evals) {
    const deltaMin = originTz - effectiveFeedTzOffsetMin(item.entry.shard);
    if (Math.abs(deltaMin) >= 0.5) {
      item.res = {
        ...item.res,
        weekday: shiftShardPairDayTz(item.res.weekday, deltaMin),
        saturday: shiftShardPairDayTz(item.res.saturday, deltaMin),
        sunday: shiftShardPairDayTz(item.res.sunday, deltaMin),
      };
    }
  }

  const distanceKm = roundTo(
    evals.reduce((acc, e) => acc + e.res.distanceKm, 0) / evals.length,
    1,
  );
  const tier = tierForDistance(distanceKm);

  const poolDay = (dayKey: 'weekday' | 'saturday' | 'sunday') => {
    const dir: Itinerary[] = [];
    const all: Itinerary[] = [];
    for (const {res} of evals) {
      dir.push(...res[dayKey].directItins);
      all.push(...res[dayKey].directItins, ...res[dayKey].transferItins);
    }
    const resAll = filterAndScoreItineraries(all, tier);
    return {
      direct: filterAndScoreItineraries(dir, tier).metrics,
      withXfer: resAll.metrics,
      kept: resAll.kept,
    };
  };

  const combWd = poolDay('weekday');
  const combSat = poolDay('saturday');
  const combSun = poolDay('sunday');
  const combSummary = buildOdSummary(
    combWd.withXfer,
    combSat.withXfer,
    combSun.withXfer,
    combWd.direct,
    combSat.direct,
    combSun.direct,
  );

  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Best route',
    tagline:
      evals.length > 1
        ? `Combined (${evals.map((e) => e.entry.shard.name).join(' + ')})`
        : evals[0].entry.shard.allowTransfers
          ? `${evals[0].entry.shard.name} · direct + timed transfer`
          : `${evals[0].entry.shard.name} · direct service`,
    summary: combSummary,
    weekday: combWd.withXfer,
    saturday: combSat.withXfer,
    sunday: combSun.withXfer,
    weekdayPeriods: computeWeekdayPeriods(
      combWd.withXfer.departuresMod1440,
      tier,
    ),
  };

  const scoreDirectSubset = (
    wdItins: readonly Itinerary[],
    satItins: readonly Itinerary[],
    sunItins: readonly Itinerary[],
  ) => {
    const weekday = filterAndScoreItineraries([...wdItins], tier).metrics;
    const saturday = filterAndScoreItineraries([...satItins], tier).metrics;
    const sunday = filterAndScoreItineraries([...sunItins], tier).metrics;
    return {
      weekday,
      saturday,
      sunday,
      weekdayPeriods: computeWeekdayPeriods(weekday.departuresMod1440, tier),
      summary: buildOdSummary(
        weekday,
        saturday,
        sunday,
        weekday,
        saturday,
        sunday,
      ),
      totalCount: weekday.countRaw + saturday.countRaw + sunday.countRaw,
    };
  };

  const scoreFullDay = (d: ShardPairDayData) => {
    const dir = filterAndScoreItineraries(d.directItins, tier).metrics;
    const all =
      d.transferItins.length > 0
        ? filterAndScoreItineraries(
            [...d.directItins, ...d.transferItins],
            tier,
          ).metrics
        : dir;
    return {dir, all};
  };

  const tiers: ServiceTierEvaluation[] = [];
  for (const {entry, res} of evals) {
    const shard = entry.shard;
    const tierBuckets = new Map<
      string,
      {name: string; tagline: string; routeIds: Set<string>}
    >();
    for (const rIdx of res.usedRouteIndices) {
      const r = shard.routes[rIdx];
      if (!r?.tierSlug) {
        continue;
      }
      let bucket = tierBuckets.get(r.tierSlug);
      if (!bucket) {
        bucket = {
          name: r.tierName ?? r.tierSlug,
          tagline: r.tierTagline ?? shard.name,
          routeIds: new Set<string>(),
        };
        tierBuckets.set(r.tierSlug, bucket);
      }
      bucket.routeIds.add(r.id);
    }

    if (tierBuckets.size >= 2) {
      for (const [slug, b] of tierBuckets.entries()) {
        const sub = scoreDirectSubset(
          res.weekday.directItins.filter(
            (it) => it.routeId !== undefined && b.routeIds.has(it.routeId),
          ),
          res.saturday.directItins.filter(
            (it) => it.routeId !== undefined && b.routeIds.has(it.routeId),
          ),
          res.sunday.directItins.filter(
            (it) => it.routeId !== undefined && b.routeIds.has(it.routeId),
          ),
        );
        if (sub.totalCount === 0) {
          continue;
        }
        tiers.push({
          slug,
          name: b.name,
          tagline: b.tagline,
          summary: sub.summary,
          weekday: sub.weekday,
          saturday: sub.saturday,
          sunday: sub.sunday,
          weekdayPeriods: sub.weekdayPeriods,
        });
      }
    } else if (evals.length > 1) {
      const wdS = scoreFullDay(res.weekday);
      const satS = scoreFullDay(res.saturday);
      const sunS = scoreFullDay(res.sunday);
      tiers.push({
        slug: shard.feedId,
        name: shard.name,
        tagline: `${wdS.all.countRaw} WD · ${shard.defaultMode}`,
        summary: buildOdSummary(
          wdS.all,
          satS.all,
          sunS.all,
          wdS.dir,
          satS.dir,
          sunS.dir,
        ),
        weekday: wdS.all,
        saturday: satS.all,
        sunday: sunS.all,
        weekdayPeriods: computeWeekdayPeriods(wdS.all.departuresMod1440, tier),
      });
    } else {
      const routeById = new Map(shard.routes.map((r) => [r.id, r]));
      const svcBuckets = new Map<
        string,
        {
          norm: ReturnType<typeof normalizeFeedService>;
          weekday: Itinerary[];
          saturday: Itinerary[];
          sunday: Itinerary[];
        }
      >();
      const collectDay = (
        dayKey: 'weekday' | 'saturday' | 'sunday',
        itins: readonly Itinerary[],
      ) => {
        for (const it of itins) {
          const route = it.routeId ? routeById.get(it.routeId) : undefined;
          if (!route) {
            continue;
          }
          const norm = normalizeFeedService(shard.feedId, route);
          let acc = svcBuckets.get(norm.key);
          if (!acc) {
            acc = {norm, weekday: [], saturday: [], sunday: []};
            svcBuckets.set(norm.key, acc);
          }
          acc[dayKey].push(it);
        }
      };
      collectDay('weekday', res.weekday.directItins);
      collectDay('saturday', res.saturday.directItins);
      collectDay('sunday', res.sunday.directItins);

      const candidates = Array.from(svcBuckets.values()).filter(
        (b) => b.weekday.length + b.saturday.length + b.sunday.length > 0,
      );
      if (candidates.length >= 2) {
        candidates.sort(
          (a, b) =>
            b.weekday.length - a.weekday.length ||
            serviceLineSortRank(shard.feedId, a.norm.shortName) -
              serviceLineSortRank(shard.feedId, b.norm.shortName) ||
            a.norm.shortName.localeCompare(b.norm.shortName) ||
            a.norm.key.localeCompare(b.norm.key),
        );
        for (const b of candidates.slice(0, 8)) {
          const sub = scoreDirectSubset(b.weekday, b.saturday, b.sunday);
          if (sub.totalCount === 0) {
            continue;
          }
          const safeKey =
            b.norm.key
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || 'line';
          tiers.push({
            slug: `svc-${safeKey}`,
            name: b.norm.shortName,
            tagline:
              b.norm.longName && b.norm.longName !== b.norm.shortName
                ? `${shard.name} · ${b.norm.longName}`
                : `${shard.name} · direct service`,
            summary: sub.summary,
            weekday: sub.weekday,
            saturday: sub.saturday,
            sunday: sub.sunday,
            weekdayPeriods: sub.weekdayPeriods,
          });
        }
      }
    }
  }

  const operators = Array.from(new Set(evals.map((e) => e.entry.shard.name)));
  const modes = Array.from(
    new Set(evals.map((e) => e.entry.shard.defaultMode)),
  );
  const fastestDurMin =
    combWd.withXfer.minDurMin ??
    combSat.withXfer.minDurMin ??
    combSun.withXfer.minDurMin;
  const medianDurMin =
    combWd.withXfer.medianDurMin ??
    combSat.withXfer.medianDurMin ??
    combSun.withXfer.medianDurMin;

  const directOnlySummary = buildOdSummary(
    combWd.direct,
    combSat.direct,
    combSun.direct,
    combWd.direct,
    combSat.direct,
    combSun.direct,
  );

  const repDayKey: 'weekday' | 'saturday' | 'sunday' = combWd.kept.some(
    (it) => !it.isDirect,
  )
    ? 'weekday'
    : combSat.kept.some((it) => !it.isDirect)
      ? 'saturday'
      : combSun.kept.some((it) => !it.isDirect)
        ? 'sunday'
        : combWd.kept.length > 0
          ? 'weekday'
          : combSat.kept.length > 0
            ? 'saturday'
            : 'sunday';
  const repKept =
    repDayKey === 'weekday'
      ? combWd.kept
      : repDayKey === 'saturday'
        ? combSat.kept
        : combSun.kept;
  const directCnt = repKept.filter((it) => it.isDirect).length;
  const xferCnt = repKept.length - directCnt;
  const transfersAffectScore =
    directCnt === 0 ||
    combSummary.directWeekdayGrade !== combSummary.weekdayGrade ||
    combSummary.directWeekendGrade !== combSummary.weekendGrade ||
    combSummary.directWeekdayHEff !== combSummary.weekdayHEff ||
    combSummary.directWeekendHEff !== combSummary.weekendHEff;

  let transferSummary: TransferSummary | undefined;
  if (xferCnt > 0 && transfersAffectScore) {
    interface Matched {
      evalIdx: number;
      trace: SameFeedTransferTrace;
      hubName: string;
      origName: string;
      destName: string;
      svc1: string;
      mode1: ModeCode;
      svc2: string;
      mode2: ModeCode;
    }
    const matched: Matched[] = [];
    const hubCounts = new Map<string, number>();

    for (const kp of repKept) {
      if (kp.isDirect) {
        continue;
      }
      const pen = kp.transferPenaltyMin ?? 0;
      let found: {ei: number; tr: SameFeedTransferTrace} | undefined;
      for (let ei = 0; ei < evals.length; ei++) {
        const tr = evals[ei].res[repDayKey].transferTraces.find(
          (t) =>
            Math.abs(t.depMin - kp.depMin) <= 1e-4 &&
            Math.abs(t.arrMin - kp.arrMin) <= 1e-4 &&
            Math.abs(t.transferPenaltyMin - pen) <= 1e-4,
        );
        if (tr) {
          found = {ei, tr};
          break;
        }
      }
      if (!found) {
        continue;
      }
      const shard = evals[found.ei].entry.shard;
      const tr = found.tr;
      const r1 = shard.routes[tr.r1Idx];
      const r2 = shard.routes[tr.r2Idx];
      const norm1 = r1
        ? normalizeFeedService(shard.feedId, r1).shortName
        : 'Transit';
      const norm2 = r2
        ? normalizeFeedService(shard.feedId, r2).shortName
        : 'Transit';
      const hubName = shard.stops[tr.hubIdx]?.name ?? '';
      const origName = shard.stops[tr.oStopIdx]?.name ?? '';
      const destName = shard.stops[tr.dStopIdx]?.name ?? '';
      hubCounts.set(hubName, (hubCounts.get(hubName) ?? 0) + 1);
      matched.push({
        evalIdx: found.ei,
        trace: tr,
        hubName,
        origName,
        destName,
        svc1: norm1,
        mode1: r1?.mode ?? shard.defaultMode,
        svc2: norm2,
        mode2: r2?.mode ?? shard.defaultMode,
      });
    }

    const transferHubs = Array.from(hubCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([h]) => h);

    const targetMed = medianDurMin ?? fastestDurMin ?? 0;
    const groupCounts = new Map<string, number>();
    const groupKey = (m: Matched) =>
      `${m.evalIdx}:${m.trace.hubIdx}:${m.svc1}:${m.svc2}`;
    for (const m of matched) {
      const k = groupKey(m);
      groupCounts.set(k, (groupCounts.get(k) ?? 0) + 1);
    }

    matched.sort((a, b) => {
      const ca = groupCounts.get(groupKey(a)) ?? 0;
      const cb = groupCounts.get(groupKey(b)) ?? 0;
      if (cb !== ca) {
        return cb - ca;
      }
      const da = Math.abs(a.trace.arrMin - a.trace.depMin - targetMed);
      const db = Math.abs(b.trace.arrMin - b.trace.depMin - targetMed);
      if (Math.abs(da - db) > 1e-6) {
        return da - db;
      }
      const midA = Math.abs(mod1440(a.trace.depMin) - 720);
      const midB = Math.abs(mod1440(b.trace.depMin) - 720);
      return midA - midB;
    });

    const rep = matched[0];
    if (rep) {
      const shard = evals[rep.evalIdx].entry.shard;
      const tr = rep.trace;
      const g1 = evaluateLegDirectGrade(shard, tr.oStopIdx, tr.hubIdx);
      const g2 = evaluateLegDirectGrade(shard, tr.hubIdx, tr.dStopIdx);

      const transferAfter: JourneyTransfer = {
        atStopName: rep.hubName,
        ...(g1?.toStopSlug ? {atStopSlug: g1.toStopSlug} : {}),
        walkMin: 0,
        kind: 'in-station',
        waitMinTypical: tr.waitMin,
        penaltyMin: tr.hubPenMin,
      };

      const leg1: JourneyLeg = {
        feedId: shard.feedId,
        operator: shard.name,
        serviceName: rep.svc1,
        mode: rep.mode1,
        fromStopName: rep.origName,
        toStopName: rep.hubName,
        ...(g1?.fromStopSlug ? {fromStopSlug: g1.fromStopSlug} : {}),
        ...(g1?.toStopSlug ? {toStopSlug: g1.toStopSlug} : {}),
        rideMinTypical: tr.ride1Min,
        ...(g1 ? {wdGrade: g1.wdGrade, weGrade: g1.weGrade} : {}),
        ...(g1?.wdHEff !== undefined ? {wdHEff: g1.wdHEff} : {}),
        ...(g1?.weHEff !== undefined ? {weHEff: g1.weHEff} : {}),
        ...(g1 ? {tier: g1.tier, distanceKm: g1.distanceKm} : {}),
        transferAfter,
      };

      const leg2: JourneyLeg = {
        feedId: shard.feedId,
        operator: shard.name,
        serviceName: rep.svc2,
        mode: rep.mode2,
        fromStopName: rep.hubName,
        toStopName: rep.destName,
        ...(g2?.fromStopSlug ? {fromStopSlug: g2.fromStopSlug} : {}),
        ...(g2?.toStopSlug ? {toStopSlug: g2.toStopSlug} : {}),
        rideMinTypical: tr.ride2Min,
        ...(g2 ? {wdGrade: g2.wdGrade, weGrade: g2.weGrade} : {}),
        ...(g2?.wdHEff !== undefined ? {wdHEff: g2.wdHEff} : {}),
        ...(g2?.weHEff !== undefined ? {weHEff: g2.weHEff} : {}),
        ...(g2 ? {tier: g2.tier, distanceKm: g2.distanceKm} : {}),
      };

      const hubDesc =
        transferHubs.length <= 1
          ? `at ${rep.hubName}`
          : `via ${transferHubs.join(', ')}`;
      const isWdRep = repDayKey === 'weekday';
      const dayCtx = isWdRep ? 'weekday' : 'weekend';
      const dirTag = isWdRep ? 'WD' : 'WE';
      const dirGrade = isWdRep
        ? directOnlySummary.weekdayGrade
        : directOnlySummary.weekendGrade;
      const dirWaitVal = isWdRep
        ? directOnlySummary.weekdayHEff
        : directOnlySummary.weekendHEff;
      const mixDesc =
        directCnt > 0
          ? `${directCnt} direct + ${xferCnt} 1-transfer ${dayCtx} departures (direct alone: ${dirTag} ${dirGrade}${dirWaitVal !== null ? ` · ${dirWaitVal.toFixed(1)}m` : ''})`
          : `${xferCnt} timed 1-transfer ${dayCtx} departures (no direct service)`;
      const penDesc =
        tr.hubPenMin > 0
          ? `+${tr.hubPenMin}m station transfer penalty`
          : '0m transfer penalty';
      const maxWait = sameFeedMaxTransferWaitMin(tier);

      transferSummary = {
        maxTransfers: 1,
        typicalTransfers: xferCnt >= directCnt ? 1 : 0,
        includesWalkTransfer: false,
        totalWalkMinTypical: 0,
        spansMultipleDays:
          fastestDurMin !== null ? fastestDurMin >= 1440 : false,
        directTripCount: directCnt,
        transferTripCount: xferCnt,
        ...(transferHubs.length > 0 ? {transferHubs} : {}),
        calculationNote: `Combined ${mixDesc} using timed 2–${maxWait}m connections ${hubDesc} (${penDesc} added to generalized arrivals during schedule comparison; physical ride durations remain unmodified).`,
        representativeLegs: [leg1, leg2],
      };
    }
  }

  return {
    originCode: params.originCode ?? params.originSlug.toUpperCase(),
    originSlug: params.originSlug,
    originName: params.originName,
    destCode: params.destCode ?? params.destSlug.toUpperCase(),
    destSlug: params.destSlug,
    destName: params.destName,
    distanceKm,
    distanceSource: evals[0].res.distanceSource,
    tier,
    operators,
    modes,
    fastestDurMin,
    medianDurMin,
    combined,
    tiers,
    directOnlySummary,
    dates: evals[0].entry.shard.dates,
    source: 'GTFS Schedule Snapshot',
    ...(transferSummary ? {transferSummary} : {}),
  };
}

const PACK_STRIDE = 1048576;

function scorePackedDirectDay(
  packed: number[],
  tier: DistanceTier,
): {metrics: ReturnType<typeof computeHEff>; minDurMin: number | null} {
  if (packed.length === 0) {
    return {metrics: computeHEff([], 0.0, tier), minDurMin: null};
  }
  packed.sort((a, b) => a - b);

  const keptDeps: number[] = [];
  const keptDurs: number[] = [];
  let minArrLater = Number.POSITIVE_INFINITY;
  let i = packed.length - 1;
  while (i >= 0) {
    const dep10 = Math.floor(packed[i] / PACK_STRIDE);
    let j = i - 1;
    while (j >= 0 && Math.floor(packed[j] / PACK_STRIDE) === dep10) {
      j--;
    }
    const best = packed[j + 1];
    const arr10 = best - dep10 * PACK_STRIDE;
    if (arr10 < minArrLater) {
      keptDeps.push(mod1440(dep10 / 10));
      keptDurs.push((arr10 - dep10) / 10);
      minArrLater = arr10;
    }
    i = j;
  }

  keptDeps.reverse();
  keptDurs.sort((a, b) => a - b);
  const p10Idx = Math.max(0, Math.floor(0.1 * (keptDurs.length - 1)));
  const tFast = keptDurs[p10Idx];
  const metrics = computeHEff(keptDeps, tFast, tier);
  return {
    metrics,
    minDurMin: roundTo(keptDurs[0], 1),
  };
}

interface ServicePatternSeq {
  slugs: string[];
  termStop: FeedStopRecord;
  trips: number;
}

function mergeSpineOrder(seqs: readonly ServicePatternSeq[]): string[] {
  if (seqs.length === 0) {
    return [];
  }
  const sorted = [...seqs].sort(
    (a, b) =>
      b.slugs.length - a.slugs.length ||
      b.trips - a.trips ||
      a.slugs.join(',').localeCompare(b.slugs.join(',')),
  );
  const out = [...sorted[0].slugs];
  const inOut = new Set(out);
  for (let s = 1; s < sorted.length; s++) {
    const seq = sorted[s].slugs;
    let lastAnchorIdx = -1;
    for (let i = 0; i < seq.length; i++) {
      const slug = seq[i];
      if (inOut.has(slug)) {
        lastAnchorIdx = out.indexOf(slug);
      } else {
        let nextAnchorIdx = -1;
        for (let k = i + 1; k < seq.length; k++) {
          if (inOut.has(seq[k])) {
            nextAnchorIdx = out.indexOf(seq[k]);
            break;
          }
        }
        const insertAt =
          lastAnchorIdx >= 0 &&
          (nextAnchorIdx === -1 || lastAnchorIdx < nextAnchorIdx)
            ? lastAnchorIdx + 1
            : nextAnchorIdx >= 0
              ? nextAnchorIdx
              : out.length;
        out.splice(insertAt, 0, slug);
        inOut.add(slug);
        lastAnchorIdx = insertAt;
      }
    }
  }
  return out;
}

function splitServiceBranches(
  pats: readonly ServicePatternSeq[],
  origLat: number,
  origLon: number,
): StationServiceBranch[] {
  if (pats.length === 0) {
    return [];
  }
  const n = pats.length;
  const parent = Array.from({length: n}, (_, i) => i);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[ra] = rb;
    }
  };

  const ownerByStop = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    for (const slug of pats[i].slugs) {
      const prev = ownerByStop.get(slug);
      if (prev === undefined) {
        ownerByStop.set(slug, i);
      } else {
        union(prev, i);
      }
    }
  }

  const comps = new Map<number, ServicePatternSeq[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let list = comps.get(r);
    if (!list) {
      list = [];
      comps.set(r, list);
    }
    list.push(pats[i]);
  }

  const cosLat = Math.cos((origLat * Math.PI) / 180) || 1;
  const built = Array.from(comps.values()).map((g) => {
    const ordered = mergeSpineOrder(g);
    const totalTrips = g.reduce((acc, p) => acc + p.trips, 0);
    let dLatSum = 0;
    let dLonSum = 0;
    let wSum = 0;
    const byTerm = new Map<
      string,
      {
        name: string;
        slug: string;
        trips: number;
        maxLen: number;
        longestSlugs: Set<string>;
      }
    >();
    for (const p of g) {
      const w = Math.max(1, p.trips);
      dLatSum += (p.termStop.lat - origLat) * w;
      dLonSum += (p.termStop.lon - origLon) * cosLat * w;
      wSum += w;
      const k = p.termStop.slug;
      const prev = byTerm.get(k);
      if (!prev) {
        byTerm.set(k, {
          name: p.termStop.name,
          slug: p.termStop.slug,
          trips: p.trips,
          maxLen: p.slugs.length,
          longestSlugs: new Set(p.slugs),
        });
      } else {
        prev.trips += p.trips;
        if (p.slugs.length > prev.maxLen) {
          prev.maxLen = p.slugs.length;
          prev.longestSlugs = new Set(p.slugs);
        }
      }
    }

    const allTerms = Array.from(byTerm.values());
    const majorTerms = allTerms.filter((t) => t.trips >= totalTrips * 0.12);
    const baseTerms = majorTerms.length > 0 ? majorTerms : allTerms;
    const maxBranchLen = Math.max(...baseTerms.map((t) => t.maxLen));
    const deepTerms = baseTerms.filter((t) => t.maxLen >= maxBranchLen * 0.5);
    const pool = deepTerms.length > 0 ? deepTerms : baseTerms;
    pool.sort(
      (a, b) =>
        b.maxLen - a.maxLen ||
        b.trips - a.trips ||
        a.slug.localeCompare(b.slug),
    );

    const chosenNames: string[] = [];
    if (pool.length > 0) {
      const t0 = pool[0];
      chosenNames.push(t0.name);
      for (let i = 1; i < pool.length; i++) {
        const cand = pool[i];
        if (!t0.longestSlugs.has(cand.slug)) {
          chosenNames.push(cand.name);
          break;
        }
      }
    }

    return {
      directionLabel: chosenNames.join(' / ') || 'Terminus',
      destSlugs: ordered,
      totalTrips,
      dLat: dLatSum / Math.max(1, wSum),
      dLon: dLonSum / Math.max(1, wSum),
      beforeScore: 0,
      position: 'after' as 'before' | 'after',
    };
  });

  const sumAbsLat = built.reduce(
    (acc, b) => acc + Math.abs(b.dLat) * Math.max(1, b.totalTrips),
    0,
  );
  const sumAbsLon = built.reduce(
    (acc, b) => acc + Math.abs(b.dLon) * Math.max(1, b.totalTrips),
    0,
  );
  const isNorthSouth = sumAbsLat >= sumAbsLon;
  for (const b of built) {
    b.beforeScore = isNorthSouth ? b.dLat : -b.dLon;
    b.position = b.beforeScore >= 0 ? 'before' : 'after';
  }
  if (
    built.length === 2 &&
    built[0].beforeScore >= 0 === built[1].beforeScore >= 0
  ) {
    if (built[0].beforeScore >= built[1].beforeScore) {
      built[0].position = 'before';
      built[1].position = 'after';
    } else {
      built[1].position = 'before';
      built[0].position = 'after';
    }
  }

  built.sort(
    (a, b) =>
      (a.position === 'before' ? 0 : 1) - (b.position === 'before' ? 0 : 1) ||
      b.totalTrips - a.totalTrips ||
      a.directionLabel.localeCompare(b.directionLabel),
  );
  return built.map(({directionLabel, destSlugs, position}) => ({
    directionLabel,
    destSlugs,
    position,
  }));
}

/**
 * Synthesizes a multi-service {@link StationHubSnapshot} from schedule shards in a single pass.
 * Balances opposing corridor directions, applies selective timed-transfer upgrades up to
 * `transferUpgradeLimit`, builds ordered directional service lines, and produces output
 * deep-equal to `evaluate_station_hub_from_shards` in `crates/waitgrade-core/src/shard_eval.rs`.
 */
export function evaluateStationHubFromShards(params: {
  code?: string;
  slug: string;
  name: string;
  location: string;
  city?: string;
  citySlug?: string;
  shardEntries: Array<{
    shard: FeedScheduleShard;
    stopId: string | readonly string[];
  }>;
  stationImportance?: ReadonlyMap<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >;
  maxDestinations?: number;
  transferUpgradeLimit?: number;
}): StationHubSnapshot {
  const totalLimit = params.maxDestinations ?? Number.POSITIVE_INFINITY;
  const hasFiniteLimit = Number.isFinite(totalLimit);
  const leadLimit = params.shardEntries.length > 1 ? 16 : 12;
  const oppQuota = hasFiniteLimit
    ? params.shardEntries.length <= 1
      ? totalLimit
      : Math.max(4, Math.ceil(totalLimit / params.shardEntries.length))
    : params.shardEntries.length <= 1
      ? 12
      : Math.max(4, Math.ceil(leadLimit / params.shardEntries.length));

  interface DestBucket {
    slug: string;
    stopIdxs: Set<number>;
    stopHits: Map<number, number>;
    hits: number;
    wdHits: number;
    isTerm: boolean;
    labels: Set<string>;
    weekday: number[];
    saturday: number[];
    sunday: number[];
  }

  interface ServiceAccEntry {
    id: string;
    operatorSlug: string;
    operator: string;
    mode: ModeCode;
    shortName: string;
    longName?: string;
    color: string;
    textColor?: string;
    wdTrips: number;
    origLat: number;
    origLon: number;
    pats: ServicePatternSeq[];
  }

  interface ScoredCandidate {
    shard: FeedScheduleShard;
    origStopId: string | readonly string[];
    stopIds: string[];
    destSlug: string;
    score: number;
    dot: number;
    row: StationDestinationRow;
  }

  const services: Array<{slug: string; name: string; mode: ModeCode}> = [];
  const sampleDates: Record<string, string> = {};
  const feedQueues: ScoredCandidate[][] = [];
  const serviceAcc = new Map<string, ServiceAccEntry>();
  const dayKeys = ['weekday', 'saturday', 'sunday'] as const;

  for (const {shard, stopId} of params.shardEntries) {
    services.push({
      slug: shard.feedId,
      name: shard.name,
      mode: shard.defaultMode,
    });
    sampleDates[shard.name] = shard.dates.weekday;

    const derived = getDerivedIndex(shard);
    const origIdxs = resolveStopIndices(derived.stopIdxById, stopId);
    if (origIdxs.length === 0) {
      feedQueues.push([]);
      continue;
    }
    const origSet = new Set(origIdxs);

    let origLat = 0;
    let origLon = 0;
    for (const oi of origIdxs) {
      const s = shard.stops[oi];
      origLat += s.lat;
      origLon += s.lon;
    }
    origLat /= origIdxs.length;
    origLon /= origIdxs.length;

    const patSet = new Set<number>();
    for (const oi of origIdxs) {
      for (const pIdx of derived.patternsByStop[oi] ?? []) {
        patSet.add(pIdx);
      }
    }

    const buckets = new Map<string, DestBucket>();

    for (const pIdx of patSet) {
      const pat = shard.patterns[pIdx];
      if (pat.length < 2) {
        continue;
      }
      const oPositions: number[] = [];
      for (let k = 0; k < pat.length - 1; k++) {
        if (
          origSet.has(pat[k]) &&
          (patternStopFlags(shard, pIdx, k) & STOP_FLAG_NO_PICKUP) === 0
        ) {
          oPositions.push(k);
        }
      }
      if (oPositions.length === 0) {
        continue;
      }

      const wdLen = derived.dayTripsByPattern.weekday.get(pIdx)?.length ?? 0;
      let totalTripsForPat = 0;
      const routeLabelsForPat = new Set<string>();
      for (const dk of dayKeys) {
        const list = derived.dayTripsByPattern[dk].get(pIdx);
        if (!list) {
          continue;
        }
        totalTripsForPat += list.length;
        for (let i = 0; i < list.length && routeLabelsForPat.size < 3; i++) {
          const rm = shard.routes[list[i][0]];
          const lbl = rm?.shortName || rm?.longName || shard.name;
          if (lbl) {
            routeLabelsForPat.add(lbl);
          }
        }
      }
      if (totalTripsForPat === 0) {
        continue;
      }

      const destEntries: Array<{
        slug: string;
        oPos: number;
        dPos: number;
        dIdx: number;
        bucket: DestBucket;
      }> = [];
      const patSlugSet = new Set<string>();
      const lastPos = pat.length - 1;

      for (let m = 0; m < oPositions.length; m++) {
        const oPos = oPositions[m];
        const segEnd =
          m + 1 < oPositions.length ? oPositions[m + 1] : pat.length;
        const seenDestInSeg = new Set<string>();

        for (let j = oPos + 1; j < segEnd; j++) {
          if ((patternStopFlags(shard, pIdx, j) & STOP_FLAG_NO_DROPOFF) !== 0) {
            continue;
          }
          const dIdx = pat[j];
          if (origSet.has(dIdx)) {
            continue;
          }
          const destStop = shard.stops[dIdx];
          if (
            !destStop ||
            destStop.slug === params.slug ||
            seenDestInSeg.has(destStop.slug)
          ) {
            continue;
          }
          seenDestInSeg.add(destStop.slug);
          patSlugSet.add(destStop.slug);

          let bucket = buckets.get(destStop.slug);
          if (!bucket) {
            bucket = {
              slug: destStop.slug,
              stopIdxs: new Set<number>(),
              stopHits: new Map<number, number>(),
              hits: 0,
              wdHits: 0,
              isTerm: false,
              labels: new Set<string>(),
              weekday: [],
              saturday: [],
              sunday: [],
            };
            buckets.set(destStop.slug, bucket);
          }
          bucket.stopIdxs.add(dIdx);
          bucket.stopHits.set(
            dIdx,
            (bucket.stopHits.get(dIdx) ?? 0) + totalTripsForPat,
          );
          bucket.hits += totalTripsForPat;
          bucket.wdHits += wdLen;
          if (j === lastPos && totalTripsForPat >= 4) {
            bucket.isTerm = true;
          }
          for (const lbl of routeLabelsForPat) {
            if (bucket.labels.size < 3) {
              bucket.labels.add(lbl);
            }
          }
          destEntries.push({
            slug: destStop.slug,
            oPos,
            dPos: j,
            dIdx,
            bucket,
          });
        }
      }

      if (destEntries.length === 0) {
        continue;
      }

      const rCounts = new Map<number, {wd: number; total: number}>();
      for (const dk of dayKeys) {
        const trips = derived.dayTripsByPattern[dk].get(pIdx);
        if (!trips || trips.length === 0) {
          continue;
        }
        for (let ti = 0; ti < trips.length; ti++) {
          const trip = trips[ti];
          const rIdx = trip[0];
          let rc = rCounts.get(rIdx);
          if (!rc) {
            rc = {wd: 0, total: 0};
            rCounts.set(rIdx, rc);
          }
          rc.total++;
          if (dk === 'weekday') {
            rc.wd++;
          }

          const t0 = trip[3];
          const depOffs = shard.offsets[trip[2]];
          const arrOffIdx = trip[4];
          const arrOffs =
            arrOffIdx !== undefined ? shard.offsets[arrOffIdx] : depOffs;

          for (let di = 0; di < destEntries.length; di++) {
            const {oPos, dPos, bucket} = destEntries[di];
            const dep10 = Math.round(roundTo(t0 + depOffs[oPos], 1) * 10);
            if (dep10 < 0) {
              continue;
            }
            const arr10 = Math.round(roundTo(t0 + arrOffs[dPos], 1) * 10);
            if (arr10 > dep10 && arr10 < PACK_STRIDE) {
              bucket[dk].push(dep10 * PACK_STRIDE + arr10);
            }
          }
        }
      }

      const firstOPos = oPositions[0];
      let termStop = shard.stops[pat[lastPos]];
      for (let k = lastPos; k > firstOPos; k--) {
        const cand = shard.stops[pat[k]];
        if (cand && !/NOT A PUBLIC STOP|POCKET TRACK/i.test(cand.name)) {
          termStop = cand;
          break;
        }
      }
      if (termStop) {
        const patSlugs = Array.from(patSlugSet);
        for (const [rIdx, rc] of rCounts.entries()) {
          const route = shard.routes[rIdx];
          if (!route) {
            continue;
          }
          const norm = normalizeFeedService(shard.feedId, route);
          const accKey = `${shard.feedId}:${norm.key}`;
          let acc = serviceAcc.get(accKey);
          if (!acc) {
            const safeKey =
              norm.key.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') ||
              'line';
            acc = {
              id: `${shard.feedId}__${safeKey}`,
              operatorSlug: shard.feedId,
              operator: shard.name,
              mode: route.mode ?? shard.defaultMode,
              shortName: norm.shortName,
              longName: norm.longName,
              color: norm.color,
              textColor: norm.textColor,
              wdTrips: 0,
              origLat,
              origLon,
              pats: [],
            };
            serviceAcc.set(accKey, acc);
          }
          acc.wdTrips += rc.wd;
          acc.pats.push({
            slugs: patSlugs,
            termStop,
            trips: rc.total,
          });
        }
      }
    }

    if (buckets.size === 0) {
      feedQueues.push([]);
      continue;
    }

    let maxDirectHits = 1;
    let farLat = 0;
    let farLon = 0;
    let farDist2 = 0;
    const bucketStopMeta = new Map<
      string,
      {bestDIdx: number; destStop: FeedStopRecord}
    >();

    for (const bucket of buckets.values()) {
      if (bucket.hits > maxDirectHits) {
        maxDirectHits = bucket.hits;
      }
      let bestDIdx = -1;
      let bestHits = -1;
      for (const [dIdx, h] of bucket.stopHits.entries()) {
        if (h > bestHits) {
          bestHits = h;
          bestDIdx = dIdx;
        }
      }
      const destStop = shard.stops[bestDIdx];
      if (!destStop) {
        continue;
      }
      bucketStopMeta.set(bucket.slug, {bestDIdx, destStop});

      const dLat = destStop.lat - origLat;
      const dLon = destStop.lon - origLon;
      const d2 = dLat * dLat + dLon * dLon;
      if (d2 > farDist2) {
        farDist2 = d2;
        farLat = dLat;
        farLon = dLon;
      }
    }

    const farLen = Math.hypot(farLat, farLon) || 1;
    const uLat = farLat / farLen;
    const uLon = farLon / farLen;

    const scored: ScoredCandidate[] = [];
    for (const bucket of buckets.values()) {
      const stopMeta = bucketStopMeta.get(bucket.slug);
      if (!stopMeta) {
        continue;
      }
      const {bestDIdx, destStop} = stopMeta;

      let minRawKm = Number.POSITIVE_INFINITY;
      for (const oi of origIdxs) {
        const oStop = shard.stops[oi];
        for (const di of bucket.stopIdxs) {
          const dStop = shard.stops[di];
          const km = haversineKm(oStop.lat, oStop.lon, dStop.lat, dStop.lon);
          if (km < minRawKm) {
            minRawKm = km;
          }
        }
      }
      const distanceKm = roundTo(1.2 * minRawKm, 1);
      const tier = tierForDistance(distanceKm);

      const wd = scorePackedDirectDay(bucket.weekday, tier);
      const sat = scorePackedDirectDay(bucket.saturday, tier);
      const sun = scorePackedDirectDay(bucket.sunday, tier);
      if (
        wd.metrics.countRaw === 0 &&
        sat.metrics.countRaw === 0 &&
        sun.metrics.countRaw === 0
      ) {
        continue;
      }

      const wk = pickWorseDay(
        {...sat.metrics, minDurMin: sat.minDurMin},
        {...sun.metrics, minDurMin: sun.minDurMin},
      );
      const {displayGrade: weGrade} = formatWeekendGrade(
        wk.grade,
        sat.metrics.is247,
        sun.metrics.is247,
        wk.countRaw,
      );
      const durMin =
        wd.minDurMin !== null
          ? Math.round(wd.minDurMin)
          : wk.minDurMin !== null
            ? Math.round(wk.minDurMin)
            : null;
      const isPartWeek =
        wd.metrics.countRaw === 0 ||
        sat.metrics.countRaw === 0 ||
        sun.metrics.countRaw === 0;

      const row: StationDestinationRow = {
        destSlug: destStop.slug,
        destName: destStop.name,
        distanceKm,
        tier,
        durMin,
        operator: shard.name,
        operatorSlug: shard.feedId,
        mode: shard.defaultMode,
        routeLabel: Array.from(bucket.labels).join(' · ') || shard.name,
        wdGrade: wd.metrics.displayGrade,
        wdHEff: wd.metrics.hEff !== null ? roundTo(wd.metrics.hEff, 1) : null,
        weGrade,
        weHEff: wk.hEff !== null ? roundTo(wk.hEff, 1) : null,
        satHEff:
          sat.metrics.hEff !== null ? roundTo(sat.metrics.hEff, 1) : null,
        sunHEff:
          sun.metrics.hEff !== null ? roundTo(sun.metrics.hEff, 1) : null,
        wdCount: wd.metrics.countRaw,
        weCount:
          Math.min(sat.metrics.countRaw, sun.metrics.countRaw) === 0
            ? Math.max(sat.metrics.countRaw, sun.metrics.countRaw)
            : wk.countRaw,
        isPartWeek,
      };

      const impMeta = params.stationImportance?.get(destStop.slug);
      const svcCount = impMeta?.serviceCount ?? 1;
      const normDirect = bucket.hits / maxDirectHits;
      const normVol =
        (derived.stopVolume[bestDIdx] ?? 0) / derived.maxStopVolume;

      const hubBonus = svcCount >= 3 ? 1.6 : svcCount === 2 ? 1.2 : 0;
      const featBonus = impMeta?.isFeatured ? 0.7 : 0;
      const termBonus = bucket.isTerm
        ? 0.25 * normDirect
        : derived.isTerminus[bestDIdx]
          ? 0.2
          : 0;
      const localPenalty =
        distanceKm < 1.5 &&
        svcCount < 2 &&
        !impMeta?.isFeatured &&
        !bucket.isTerm
          ? 0.25
          : 0;

      const score =
        normDirect +
        0.75 * normVol +
        hubBonus +
        featBonus +
        termBonus -
        localPenalty;
      const dot =
        (destStop.lat - origLat) * uLat + (destStop.lon - origLon) * uLon;

      scored.push({
        shard,
        origStopId: stopId,
        stopIds: Array.from(bucket.stopIdxs).map((idx) => shard.stops[idx].id),
        destSlug: destStop.slug,
        score,
        dot,
        row,
      });
    }

    scored.sort(
      (a, b) => b.score - a.score || a.destSlug.localeCompare(b.destSlug),
    );

    // Ensure opposing-direction stops appear in the feed's primary quota without dropping remaining stops
    const posSide = scored.filter((c) => c.dot >= 0);
    const negSide = scored.filter((c) => c.dot < 0);
    const ordered: ScoredCandidate[] = [];
    const picked = new Set<string>();

    if (posSide.length > 0 && negSide.length > 0) {
      const small = posSide.length <= negSide.length ? posSide : negSide;
      const minOpp = Math.min(
        small.length,
        Math.max(2, Math.floor(oppQuota / 3)),
      );
      const headMain = Math.max(1, oppQuota - minOpp);
      const large = posSide.length > negSide.length ? posSide : negSide;
      for (const item of large.slice(0, headMain)) {
        ordered.push(item);
        picked.add(item.destSlug);
      }
      for (const item of small.slice(0, minOpp)) {
        if (!picked.has(item.destSlug)) {
          ordered.push(item);
          picked.add(item.destSlug);
        }
      }
    }

    for (const item of scored) {
      if (!picked.has(item.destSlug)) {
        ordered.push(item);
        picked.add(item.destSlug);
      }
    }
    feedQueues.push(ordered);
  }

  // Selective timed-transfer upgrades on top transfer-enabled destinations
  const xferLimit =
    params.transferUpgradeLimit ?? DEFAULT_TRANSFER_UPGRADE_LIMIT;
  if (xferLimit > 0) {
    const xferQueues = feedQueues.filter(
      (q) => q.length > 0 && q[0].shard.allowTransfers,
    );
    const xCursors = xferQueues.map(() => 0);
    let xferDone = 0;
    let xProgressed = true;
    while (xferDone < xferLimit && xProgressed) {
      xProgressed = false;
      for (let f = 0; f < xferQueues.length && xferDone < xferLimit; f++) {
        const q = xferQueues[f];
        while (xCursors[f] < q.length) {
          const cand = q[xCursors[f]++];
          const r = cand.row;
          if (
            (r.wdGrade === 'A★' || r.wdGrade === 'A') &&
            (r.weGrade === 'A★' || r.weGrade === 'A')
          ) {
            continue;
          }
          xProgressed = true;
          const res = evaluatePairFromShard(
            cand.shard,
            cand.origStopId,
            cand.stopIds,
            {
              allowTransfers: true,
            },
          );
          xferDone++;
          if (res) {
            const wd = res.weekday.evalWithTransfers;
            const sat = res.saturday.evalWithTransfers;
            const sun = res.sunday.evalWithTransfers;
            if (wd.countRaw > 0 || sat.countRaw > 0 || sun.countRaw > 0) {
              const wk = pickWorseDay(sat, sun);
              const durMin =
                wd.minDurMin !== null
                  ? Math.round(wd.minDurMin)
                  : wk.minDurMin !== null
                    ? Math.round(wk.minDurMin)
                    : null;
              cand.row = {
                ...r,
                durMin,
                wdGrade: res.summary.weekdayGrade,
                wdHEff: res.summary.weekdayHEff,
                weGrade: res.summary.weekendGrade,
                weHEff: res.summary.weekendHEff,
                satHEff: sat.hEff !== null ? roundTo(sat.hEff, 1) : null,
                sunHEff: sun.hEff !== null ? roundTo(sun.hEff, 1) : null,
                wdCount: wd.countRaw,
                weCount:
                  Math.min(sat.countRaw, sun.countRaw) === 0
                    ? Math.max(sat.countRaw, sun.countRaw)
                    : wk.countRaw,
                isPartWeek:
                  wd.countRaw === 0 || sat.countRaw === 0 || sun.countRaw === 0,
                directWdGrade:
                  res.summary.directWeekdayGrade !== res.summary.weekdayGrade
                    ? res.summary.directWeekdayGrade
                    : undefined,
                directWdHEff:
                  res.summary.directWeekdayGrade !== res.summary.weekdayGrade
                    ? res.summary.directWeekdayHEff
                    : undefined,
              };
            }
          }
          break;
        }
      }
    }
  }

  const byDestPriority = (a: ScoredCandidate, b: ScoredCandidate) => {
    const gr =
      displayGradeRank(a.row.wdGrade) - displayGradeRank(b.row.wdGrade);
    if (gr !== 0) {
      return gr;
    }
    const weGr =
      displayGradeRank(a.row.weGrade) - displayGradeRank(b.row.weGrade);
    if (weGr !== 0) {
      return weGr;
    }
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return (
      (a.row.durMin ?? 9999) - (b.row.durMin ?? 9999) ||
      a.row.operatorSlug.localeCompare(b.row.operatorSlug) ||
      a.destSlug.localeCompare(b.destSlug)
    );
  };

  let destinations: StationDestinationRow[];

  if (hasFiniteLimit) {
    const selected: ScoredCandidate[] = [];
    const cursors = feedQueues.map(() => 0);
    let progressed = true;
    while (selected.length < totalLimit && progressed) {
      progressed = false;
      for (
        let f = 0;
        f < feedQueues.length && selected.length < totalLimit;
        f++
      ) {
        const q = feedQueues[f];
        if (cursors[f] < q.length) {
          selected.push(q[cursors[f]++]);
          progressed = true;
        }
      }
    }
    selected.sort(byDestPriority);
    destinations = selected.map((s) => s.row);
  } else {
    const leadCands: ScoredCandidate[] = [];
    const cursors = feedQueues.map(() => 0);
    let progressed = true;
    while (leadCands.length < leadLimit && progressed) {
      progressed = false;
      for (
        let f = 0;
        f < feedQueues.length && leadCands.length < leadLimit;
        f++
      ) {
        const q = feedQueues[f];
        if (cursors[f] < q.length) {
          leadCands.push(q[cursors[f]++]);
          progressed = true;
        }
      }
    }
    const remainingCands: ScoredCandidate[] = [];
    for (let f = 0; f < feedQueues.length; f++) {
      const q = feedQueues[f];
      for (let i = cursors[f]; i < q.length; i++) {
        remainingCands.push(q[i]);
      }
    }
    leadCands.sort(byDestPriority);
    remainingCands.sort(byDestPriority);
    destinations = [
      ...leadCands.map((c) => c.row),
      ...remainingCands.map((c) => c.row),
    ];
  }

  const bestByTier: Record<DistanceTier, TierWinner | null> = {
    Urban: null,
    Regional: null,
    'Inter-City': null,
    'Long-Distance': null,
  };
  for (const tier of TIER_ORDER) {
    const operating = destinations.filter(
      (d) => d.tier === tier && d.wdGrade !== '—',
    );
    if (operating.length === 0) {
      continue;
    }
    operating.sort(
      (a, b) =>
        compareGradePairs(a, b) ||
        a.operatorSlug.localeCompare(b.operatorSlug) ||
        a.destSlug.localeCompare(b.destSlug),
    );
    const top = operating[0];
    bestByTier[tier] = {
      route: top.routeLabel ?? top.operator,
      destination: top.destName,
      mode: top.mode,
      wdGrade: top.wdGrade,
      wdHEff: top.wdHEff,
      weGrade: top.weGrade,
      weHEff: top.weHEff,
    };
  }

  const validPairs = new Set(
    destinations.map((d) => `${d.operatorSlug}:${d.destSlug}`),
  );
  const builtLines: StationServiceLine[] = [];
  for (const acc of serviceAcc.values()) {
    const rawBranches = splitServiceBranches(
      acc.pats,
      acc.origLat,
      acc.origLon,
    );
    const branches: StationServiceBranch[] = [];
    for (const br of rawBranches) {
      const destSlugs = br.destSlugs.filter((slug) =>
        validPairs.has(`${acc.operatorSlug}:${slug}`),
      );
      if (destSlugs.length > 0) {
        branches.push({
          directionLabel: br.directionLabel,
          destSlugs,
          ...(br.position ? {position: br.position} : {}),
        });
      }
    }
    if (branches.length === 0) {
      continue;
    }
    builtLines.push({
      id: acc.id,
      operatorSlug: acc.operatorSlug,
      operator: acc.operator,
      mode: acc.mode,
      shortName: acc.shortName,
      ...(acc.longName ? {longName: acc.longName} : {}),
      color: acc.color,
      ...(acc.textColor ? {textColor: acc.textColor} : {}),
      wdTrips: acc.wdTrips,
      branches,
    });
  }

  const opWdTotals = new Map<string, number>();
  for (const l of builtLines) {
    opWdTotals.set(
      l.operatorSlug,
      (opWdTotals.get(l.operatorSlug) ?? 0) + l.wdTrips,
    );
  }
  builtLines.sort((a, b) => {
    const opDiff =
      (opWdTotals.get(b.operatorSlug) ?? 0) -
      (opWdTotals.get(a.operatorSlug) ?? 0);
    if (opDiff !== 0) {
      return opDiff;
    }
    if (a.operatorSlug !== b.operatorSlug) {
      return a.operatorSlug.localeCompare(b.operatorSlug);
    }
    const ra = serviceLineSortRank(a.operatorSlug, a.shortName);
    const rb = serviceLineSortRank(b.operatorSlug, b.shortName);
    if (ra !== rb) {
      return ra - rb;
    }
    if (b.wdTrips !== a.wdTrips) {
      return b.wdTrips - a.wdTrips;
    }
    return a.shortName.localeCompare(b.shortName);
  });

  const city = params.city ?? params.location;
  const citySlug =
    params.citySlug ??
    city
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  return {
    code: params.code ?? params.slug.toUpperCase(),
    slug: params.slug,
    name: params.name,
    shortName: params.name.toUpperCase(),
    location: params.location,
    city,
    citySlug,
    services,
    sampleDates,
    bestByTier,
    destinations,
    serviceLines: builtLines,
  };
}

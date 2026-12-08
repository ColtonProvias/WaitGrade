import { GtfsFeed, haversineKm, type RepresentativeDatesMap, type RouteMeta } from "./gtfs-parser.js";
import { roundTo } from "./headway.js";
import { buildOdSummary, filterAndScoreItineraries } from "./pareto.js";
import { TIER_ORDER, pickWorseDay, tierForDistance } from "./tiers.js";
import type {
  CompactTripTuple,
  DistanceTier,
  FeedRouteRecord,
  FeedScheduleShard,
  FeedStopRecord,
  Itinerary,
  ModeCode,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  StationDestinationRow,
  StationHubSnapshot,
  TierWinner,
  TripSnapshot,
} from "./types.js";

export interface RouteTierInfo {
  slug: string;
  name: string;
  tagline: string;
}

export interface BuildShardOptions {
  feedId: string;
  name: string;
  defaultMode: ModeCode;
  allowTransfers: boolean;
  feed: GtfsFeed;
  repDates: RepresentativeDatesMap;
  stopSlugById: ReadonlyMap<string, string>;
  stopNameById?: ReadonlyMap<string, string>;
  skipBusRoutes?: boolean;
  excludeRouteTypes?: readonly string[];
  routeTierClassifier?: (r: RouteMeta) => RouteTierInfo | null;
}

export interface ShardPairDayData {
  directItins: Itinerary[];
  transferItins: Itinerary[];
  evalWithTransfers: OdDayEvaluation;
  evalDirectOnly: OdDayEvaluation;
  usedRouteIndices: Set<number>;
}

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

function routeTypeToMode(routeType: string, fallback: ModeCode): ModeCode {
  const t = routeType.trim();
  if (t === "101" || t === "102") return "HSR";
  if (t === "1") return "METRO";
  if (t === "0" || t === "5" || t === "12") return "LRT";
  if (t === "4") return "FERRY";
  if (t === "2" || (t.length === 3 && t.startsWith("1"))) return "RAIL";
  if (t === "3") return "BUS";
  return fallback;
}

export function buildScheduleShard(opts: BuildShardOptions): FeedScheduleShard {
  const { feed, repDates } = opts;
  const excludedTypes = new Set(
    opts.excludeRouteTypes ?? ((opts.skipBusRoutes ?? true) ? ["3"] : []),
  );

  const activeSvcs = new Set<string>([
    ...repDates.weekday.services,
    ...repDates.saturday.services,
    ...repDates.sunday.services,
  ]);

  const candidateTrips: Array<{
    tid: string;
    serviceId: string;
    routeId: string;
    stops: Array<{ canonId: string; arrMin: number; depMin: number }>;
  }> = [];

  const usedStopIds = new Set<string>();
  const usedRouteIds = new Set<string>();

  for (const [tid, t] of feed.trips.entries()) {
    if (!activeSvcs.has(t.serviceId)) continue;
    const rm = feed.routes.get(t.routeId);
    if (rm && excludedTypes.has(rm.routeType.trim())) continue;
    const rawStops = feed.tripStops.get(tid);
    if (!rawStops || rawStops.length < 2) continue;
    candidateTrips.push({
      tid,
      serviceId: t.serviceId,
      routeId: t.routeId,
      stops: rawStops,
    });
    usedRouteIds.add(t.routeId);
    for (const s of rawStops) usedStopIds.add(s.canonId);
  }

  const stops: FeedStopRecord[] = [];
  const stopIdxMap = new Map<string, number>();
  for (const cid of Array.from(usedStopIds).sort()) {
    const meta = feed.canonicalMeta.get(cid);
    if (!meta) continue;
    const idx = stops.length;
    stopIdxMap.set(cid, idx);
    stops.push({
      id: cid,
      slug: opts.stopSlugById.get(cid) ?? cid.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      name: opts.stopNameById?.get(cid) ?? meta.name,
      lat: roundTo(meta.lat, 5),
      lon: roundTo(meta.lon, 5),
    });
  }

  const routes: FeedRouteRecord[] = [];
  const routeIdxMap = new Map<string, number>();
  for (const rid of Array.from(usedRouteIds).sort()) {
    const rm = feed.routes.get(rid);
    const mode = rm ? routeTypeToMode(rm.routeType, opts.defaultMode) : opts.defaultMode;
    const tierInfo = rm && opts.routeTierClassifier ? opts.routeTierClassifier(rm) : null;
    const idx = routes.length;
    routeIdxMap.set(rid, idx);
    routes.push({
      id: rid,
      shortName: rm?.shortName ?? "",
      longName: rm?.longName ?? "",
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
  const patKeyToIdx = new Map<string, number>();
  const offsets: number[][] = [];
  const offKeyToIdx = new Map<string, number>();

  const getOffsetIdx = (vals: readonly number[]): number => {
    const key = vals.join(",");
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
    rawStops: Array<{ canonId: string; arrMin: number; depMin: number }>,
  ): CompactTripTuple | null => {
    const r = routeIdxMap.get(routeId);
    if (r === undefined) return null;
    const sIdx: number[] = [];
    const deps: number[] = [];
    const arrs: number[] = [];

    for (const st of rawStops) {
      const si = stopIdxMap.get(st.canonId);
      if (si === undefined) continue;
      sIdx.push(si);
      deps.push(roundTo(st.depMin, 1));
      arrs.push(roundTo(st.arrMin, 1));
    }
    if (sIdx.length < 2) return null;

    const patKey = sIdx.join(",");
    let patIdx = patKeyToIdx.get(patKey);
    if (patIdx === undefined) {
      patIdx = patterns.length;
      patterns.push(sIdx);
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
    if (!encoded) continue;
    if (repDates.weekday.services.has(ct.serviceId)) weekday.push(encoded);
    if (repDates.saturday.services.has(ct.serviceId)) saturday.push(encoded);
    if (repDates.sunday.services.has(ct.serviceId)) sunday.push(encoded);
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
    offsets,
    weekday,
    saturday,
    sunday,
  };
}

interface ShardDerivedIndex {
  stopIdxById: Map<string, number>;
  patternsByStop: number[][];
  patternStopPos: Map<number, number>[];
  dayTripsByPattern: Record<"weekday" | "saturday" | "sunday", Map<number, CompactTripTuple[]>>;
}

const derivedIndexCache = new WeakMap<FeedScheduleShard, ShardDerivedIndex>();

function getDerivedIndex(shard: FeedScheduleShard): ShardDerivedIndex {
  let cached = derivedIndexCache.get(shard);
  if (cached) return cached;

  const stopIdxById = new Map<string, number>();
  for (let i = 0; i < shard.stops.length; i++) {
    stopIdxById.set(shard.stops[i].id, i);
  }

  const patternsByStop: number[][] = Array.from({ length: shard.stops.length }, () => []);
  const patternStopPos: Map<number, number>[] = new Array(shard.patterns.length);

  for (let pIdx = 0; pIdx < shard.patterns.length; pIdx++) {
    const pat = shard.patterns[pIdx];
    const posMap = new Map<number, number>();
    for (let pos = 0; pos < pat.length; pos++) {
      const sIdx = pat[pos];
      if (!posMap.has(sIdx)) {
        posMap.set(sIdx, pos);
        if (patternsByStop[sIdx]) {
          patternsByStop[sIdx].push(pIdx);
        }
      }
    }
    patternStopPos[pIdx] = posMap;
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

  cached = {
    stopIdxById,
    patternsByStop,
    patternStopPos,
    dayTripsByPattern: {
      weekday: bucketDay(shard.weekday),
      saturday: bucketDay(shard.saturday),
      sunday: bucketDay(shard.sunday),
    },
  };
  derivedIndexCache.set(shard, cached);
  return cached;
}

function resolveStopIndices(stopMap: ReadonlyMap<string, number>, rawId: string | readonly string[]): number[] {
  const ids = typeof rawId === "string" ? [rawId] : rawId;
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

function findBestPos(
  pat: readonly number[],
  posMap: ReadonlyMap<number, number>,
  stopIndices: readonly number[],
  afterPos = -1,
): number {
  let best = -1;
  for (const sIdx of stopIndices) {
    const p0 = posMap.get(sIdx);
    if (p0 === undefined) continue;
    let p = p0;
    if (p <= afterPos) {
      p = pat.indexOf(sIdx, afterPos + 1);
    }
    if (p !== -1 && (best === -1 || p < best)) {
      best = p;
    }
  }
  return best;
}

function evalShardDay(
  shard: FeedScheduleShard,
  derived: ShardDerivedIndex,
  dayKey: "weekday" | "saturday" | "sunday",
  _origIdxs: readonly number[],
  destIdxs: readonly number[],
  origSet: ReadonlySet<number>,
  destSet: ReadonlySet<number>,
  origPosByPat: ReadonlyMap<number, number>,
  destPosByPat: ReadonlyMap<number, number>,
  tier: DistanceTier,
  allowTransfers: boolean,
  routeIndices?: ReadonlySet<number>,
): ShardPairDayData {
  const dayTrips = derived.dayTripsByPattern[dayKey];
  const directItins: Itinerary[] = [];
  const transferItins: Itinerary[] = [];
  const usedRouteIndices = new Set<number>();
  const directMinArrByDep = new Map<number, number>();
  const directPosByPat = new Map<number, number>();
  let minDirectDur = Number.POSITIVE_INFINITY;

  // 1. Direct connections: strictly intersect patterns visiting origin & destination
  for (const [pIdx, oPos] of origPosByPat.entries()) {
    if (!destPosByPat.has(pIdx)) continue;
    const trips = dayTrips.get(pIdx);
    if (!trips || trips.length === 0) continue;

    const pat = shard.patterns[pIdx];
    const posMap = derived.patternStopPos[pIdx];
    const dPos = findBestPos(pat, posMap, destIdxs, oPos);
    if (dPos === -1) continue;

    let patHasDirect = false;
    for (let i = 0; i < trips.length; i++) {
      const trip = trips[i];
      const rIdx = trip[0];
      if (routeIndices && !routeIndices.has(rIdx)) continue;
      const t0 = trip[3];
      const depOffs = shard.offsets[trip[2]];
      const arrOffs = trip.length > 4 ? shard.offsets[trip[4]!] : depOffs;
      const dep = roundTo(t0 + depOffs[oPos], 1);
      const arr = roundTo(t0 + arrOffs[dPos], 1);
      if (arr > dep) {
        patHasDirect = true;
        const dur = arr - dep;
        if (dur < minDirectDur) minDirectDur = dur;
        const route = shard.routes[rIdx];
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
    if (patHasDirect) {
      directPosByPat.set(pIdx, dPos);
    }
  }

  // Exact pareto.ts transfer duration cap when at least one direct trip exists
  const maxXferDur = Number.isFinite(minDirectDur)
    ? Math.max(1.25 * minDirectDur, minDirectDur + 10.0) + 1e-6
    : Number.POSITIVE_INFINITY;
  const hasFiniteCap = Number.isFinite(maxXferDur);

  // 2. 1-Transfer connections via pruned pattern-level hub intersection
  if (allowTransfers && origPosByPat.size > 0 && destPosByPat.size > 0) {
    interface OrigSlotMeta {
      h: number;
      j: number;
      minDur1: number;
      maxRemDirect: number;
    }

    const getUniqueOffPairs = (trips: readonly CompactTripTuple[]) => {
      const offPairKeys = new Set<number>();
      const pairs: Array<{ depOffs: readonly number[]; arrOffs: readonly number[] }> = [];
      for (let i = 0; i < trips.length; i++) {
        const trip = trips[i];
        if (routeIndices && !routeIndices.has(trip[0])) continue;
        const depIdx = trip[2];
        const arrIdx = trip.length > 4 ? trip[4]! : depIdx;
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

    for (const [pIdx, oPos] of origPosByPat.entries()) {
      const trips = dayTrips.get(pIdx);
      if (!trips || trips.length === 0) continue;
      const offPairs = getUniqueOffPairs(trips);
      if (offPairs.length === 0) continue;

      const pat = shard.patterns[pIdx];
      const dPosDirect = directPosByPat.get(pIdx) ?? -1;
      const stopLimit = dPosDirect !== -1 ? dPosDirect : pat.length;
      const seenStop = new Set<number>();
      const slots: OrigSlotMeta[] = [];

      for (let j = oPos + 1; j < stopLimit; j++) {
        const h = pat[j];
        if (destSet.has(h) || origSet.has(h) || seenStop.has(h)) continue;
        seenStop.add(h);

        let minDur1 = Number.POSITIVE_INFINITY;
        let maxRem = dPosDirect !== -1 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
        for (let k = 0; k < offPairs.length; k++) {
          const { depOffs, arrOffs } = offPairs[k];
          const d1 = arrOffs[j] - depOffs[oPos];
          if (d1 >= 0 && d1 < minDur1) minDur1 = d1;
          if (dPosDirect !== -1) {
            const rem = arrOffs[dPosDirect] - arrOffs[j];
            if (rem > maxRem) maxRem = rem;
          }
        }
        if (!Number.isFinite(minDur1)) continue;
        if (hasFiniteCap && minDur1 + 2.0 > maxXferDur + 0.2) continue;

        slots.push({ h, j, minDur1, maxRemDirect: maxRem });
        const prev = minLeg1ByHub.get(h);
        if (prev === undefined || minDur1 < prev) {
          minLeg1ByHub.set(h, minDur1);
        }
      }
      if (slots.length > 0) {
        origPatSlots.set(pIdx, slots);
      }
    }

    // Pass 2b: Destination patterns -> compute minLeg2ByHub only for stops reached in Pass 2a
    const minLeg2ByHub = new Map<number, number>();
    const destPatSlots = new Map<number, Array<{ h: number; j: number }>>();

    if (minLeg1ByHub.size > 0) {
      for (const [pIdx, dPos] of destPosByPat.entries()) {
        const trips = dayTrips.get(pIdx);
        if (!trips || trips.length === 0) continue;

        const pat = shard.patterns[pIdx];
        const rawSlots: Array<{ h: number; j: number }> = [];
        for (let j = 0; j < dPos; j++) {
          const h = pat[j];
          if (minLeg1ByHub.has(h)) {
            rawSlots.push({ h, j });
          }
        }
        if (rawSlots.length === 0) continue;

        const offPairs = getUniqueOffPairs(trips);
        if (offPairs.length === 0) continue;

        const validSlots: Array<{ h: number; j: number }> = [];
        for (let s = 0; s < rawSlots.length; s++) {
          const { h, j } = rawSlots[s];
          let minDur2 = Number.POSITIVE_INFINITY;
          for (let k = 0; k < offPairs.length; k++) {
            const { depOffs, arrOffs } = offPairs[k];
            const d2 = arrOffs[dPos] - depOffs[j];
            if (d2 >= 0 && d2 < minDur2) minDur2 = d2;
          }
          if (!Number.isFinite(minDur2)) continue;
          if (hasFiniteCap && minLeg1ByHub.get(h)! + 2.0 + minDur2 > maxXferDur + 0.2) continue;
          validSlots.push({ h, j });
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
      const minL1 = minLeg1ByHub.get(h)!;
      if (!hasFiniteCap || minL1 + 2.0 + minL2 <= maxXferDur + 0.2) {
        candidateHubMinLeg2.set(h, minL2);
      }
    }

    if (candidateHubMinLeg2.size > 0) {
      const leg1ByHub = new Map<
        number,
        Array<{ depO: number; arrH: number; rIdx: number; pIdx: number; tPos: number }>
      >();
      const leg2ByHub = new Map<
        number,
        Array<{ depH: number; arrD: number; rIdx: number; pIdx: number; tPos: number }>
      >();

      // Pass 2d: Build pruned leg1 entries
      for (const [pIdx, slots] of origPatSlots.entries()) {
        const oPos = origPosByPat.get(pIdx)!;
        const trips = dayTrips.get(pIdx)!;
        const hubSlots: Array<{ h: number; j: number; minLeg2: number }> = [];
        for (let s = 0; s < slots.length; s++) {
          const slot = slots[s];
          const minLeg2 = candidateHubMinLeg2.get(slot.h);
          if (minLeg2 === undefined) continue;
          if (hasFiniteCap && slot.minDur1 + 2.0 + minLeg2 > maxXferDur + 0.2) continue;
          if (Number.isFinite(slot.maxRemDirect) && slot.maxRemDirect + 0.2 <= 2.0 + minLeg2) continue;
          hubSlots.push({ h: slot.h, j: slot.j, minLeg2 });
        }
        if (hubSlots.length === 0) continue;

        for (let i = 0; i < trips.length; i++) {
          const trip = trips[i];
          const rIdx = trip[0];
          if (routeIndices && !routeIndices.has(rIdx)) continue;
          const t0 = trip[3];
          const depOffs = shard.offsets[trip[2]];
          const arrOffs = trip.length > 4 ? shard.offsets[trip[4]!] : depOffs;
          const depO = roundTo(t0 + depOffs[oPos], 1);
          const directArr = directMinArrByDep.get(depO);

          for (let s = 0; s < hubSlots.length; s++) {
            const { h, j, minLeg2 } = hubSlots[s];
            const arrH = roundTo(t0 + arrOffs[j], 1);
            if (hasFiniteCap && arrH - depO + 2.0 + minLeg2 - 0.2 > maxXferDur) continue;
            if (directArr !== undefined && arrH + 2.0 + minLeg2 - 0.2 >= directArr) continue;
            let list = leg1ByHub.get(h);
            if (!list) {
              list = [];
              leg1ByHub.set(h, list);
            }
            list.push({ depO, arrH, rIdx, pIdx, tPos: i });
          }
        }
      }

      // Pass 2e: Build pruned leg2 entries only for hubs with surviving leg1s
      if (leg1ByHub.size > 0) {
        for (const [pIdx, slots] of destPatSlots.entries()) {
          const dPos = destPosByPat.get(pIdx)!;
          const trips = dayTrips.get(pIdx)!;
          const hubSlots: Array<{ h: number; j: number; minLeg1: number }> = [];
          for (let s = 0; s < slots.length; s++) {
            const slot = slots[s];
            if (!leg1ByHub.has(slot.h)) continue;
            hubSlots.push({ h: slot.h, j: slot.j, minLeg1: minLeg1ByHub.get(slot.h)! });
          }
          if (hubSlots.length === 0) continue;

          for (let i = 0; i < trips.length; i++) {
            const trip = trips[i];
            const rIdx = trip[0];
            if (routeIndices && !routeIndices.has(rIdx)) continue;
            const t0 = trip[3];
            const depOffs = shard.offsets[trip[2]];
            const arrOffs = trip.length > 4 ? shard.offsets[trip[4]!] : depOffs;
            const arrD = roundTo(t0 + arrOffs[dPos], 1);

            for (let s = 0; s < hubSlots.length; s++) {
              const { h, j, minLeg1 } = hubSlots[s];
              const depH = roundTo(t0 + depOffs[j], 1);
              if (hasFiniteCap && minLeg1 + 2.0 + (arrD - depH) - 0.2 > maxXferDur) continue;
              let list = leg2ByHub.get(h);
              if (!list) {
                list = [];
                leg2ByHub.set(h, list);
              }
              list.push({ depH, arrD, rIdx, pIdx, tPos: i });
            }
          }
        }
      }

      // Pass 2f: Two-pointer sorted merge per hub
      const bestXferByDep = new Map<
        number,
        { arrMin: number; r1Idx: number; r2Idx: number; p1: number; t1: number; p2: number; t2: number }
      >();

      for (const [hubIdx, leg1s] of leg1ByHub.entries()) {
        const leg2sRaw = leg2ByHub.get(hubIdx);
        if (!leg2sRaw || leg2sRaw.length === 0) continue;
        leg1s.sort((a, b) => a.arrH - b.arrH);
        leg2sRaw.sort((a, b) => a.depH - b.depH);
        const minLeg2 = candidateHubMinLeg2.get(hubIdx)!;

        let k0 = 0;
        for (let i = 0; i < leg1s.length; i++) {
          const l1 = leg1s[i];
          const existing = bestXferByDep.get(l1.depO);
          const curBest =
            existing?.arrMin ??
            directMinArrByDep.get(l1.depO) ??
            Number.POSITIVE_INFINITY;
          const maxAllowedArr = hasFiniteCap
            ? Math.min(curBest, l1.depO + maxXferDur)
            : curBest;
          if (l1.arrH + 2.0 + minLeg2 - 0.2 >= maxAllowedArr) continue;

          const minDep = l1.arrH + 2.0;
          while (k0 < leg2sRaw.length && leg2sRaw[k0].depH < minDep) k0++;
          const maxDep = l1.arrH + 15.0;

          let bestArr = curBest;
          for (let k = k0; k < leg2sRaw.length && leg2sRaw[k].depH <= maxDep; k++) {
            const l2 = leg2sRaw[k];
            if (
              !(l1.pIdx === l2.pIdx && l1.tPos === l2.tPos) &&
              l2.arrD > l1.depO &&
              l2.arrD < bestArr &&
              l2.arrD - l1.depO <= maxXferDur
            ) {
              bestArr = l2.arrD;
              const rec = bestXferByDep.get(l1.depO);
              if (rec) {
                rec.arrMin = l2.arrD;
                rec.r1Idx = l1.rIdx;
                rec.r2Idx = l2.rIdx;
                rec.p1 = l1.pIdx;
                rec.t1 = l1.tPos;
                rec.p2 = l2.pIdx;
                rec.t2 = l2.tPos;
              } else {
                bestXferByDep.set(l1.depO, {
                  arrMin: l2.arrD,
                  r1Idx: l1.rIdx,
                  r2Idx: l2.rIdx,
                  p1: l1.pIdx,
                  t1: l1.tPos,
                  p2: l2.pIdx,
                  t2: l2.tPos,
                });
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
        });
        usedRouteIndices.add(rec.r1Idx);
        usedRouteIndices.add(rec.r2Idx);
      }
    }
  }

  const evalDirectOnly = filterAndScoreItineraries(directItins, tier).metrics;
  const evalWithTransfers =
    allowTransfers && transferItins.length > 0
      ? filterAndScoreItineraries([...directItins, ...transferItins], tier).metrics
      : evalDirectOnly;

  return {
    directItins,
    transferItins,
    evalWithTransfers,
    evalDirectOnly,
    usedRouteIndices,
  };
}

export function evaluatePairFromShard(
  shard: FeedScheduleShard,
  origStopId: string | readonly string[],
  destStopId: string | readonly string[],
  opts?: { routeIndices?: ReadonlySet<number>; allowTransfers?: boolean },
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
      if (km < minRawKm) minRawKm = km;
    }
  }
  const distanceKm = roundTo(1.2 * minRawKm, 1);
  const tier = tierForDistance(distanceKm);
  const allowXfer = opts?.allowTransfers ?? shard.allowTransfers;

  const origPosByPat = new Map<number, number>();
  for (const oi of origIdxs) {
    const patIds = derived.patternsByStop[oi] ?? [];
    for (const pIdx of patIds) {
      const pos = derived.patternStopPos[pIdx].get(oi);
      if (pos === undefined) continue;
      const prev = origPosByPat.get(pIdx);
      if (prev === undefined || pos < prev) {
        origPosByPat.set(pIdx, pos);
      }
    }
  }

  const destPosByPat = new Map<number, number>();
  for (const di of destIdxs) {
    const patIds = derived.patternsByStop[di] ?? [];
    for (const pIdx of patIds) {
      const pat = shard.patterns[pIdx];
      const posMap = derived.patternStopPos[pIdx];
      // Prefer last occurrence of dest stop in pattern for transfer leg2
      let pos = posMap.get(di) ?? -1;
      for (let k = pat.length - 1; k > pos; k--) {
        if (pat[k] === di) {
          pos = k;
          break;
        }
      }
      if (pos < 0) continue;
      const prev = destPosByPat.get(pIdx);
      if (prev === undefined || pos > prev) {
        destPosByPat.set(pIdx, pos);
      }
    }
  }

  const weekday = evalShardDay(
    shard,
    derived,
    "weekday",
    origIdxs,
    destIdxs,
    origSet,
    destSet,
    origPosByPat,
    destPosByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
  );
  const saturday = evalShardDay(
    shard,
    derived,
    "saturday",
    origIdxs,
    destIdxs,
    origSet,
    destSet,
    origPosByPat,
    destPosByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
  );
  const sunday = evalShardDay(
    shard,
    derived,
    "sunday",
    origIdxs,
    destIdxs,
    origSet,
    destSet,
    origPosByPat,
    destPosByPat,
    tier,
    allowXfer,
    opts?.routeIndices,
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
    distanceSource: "1.2x_haversine",
    tier,
    weekday,
    saturday,
    sunday,
    summary,
    usedRouteIndices,
  };
}

export function evaluateTripAcrossShards(params: {
  originSlug: string;
  originName: string;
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

  for (const entry of params.shardEntries) {
    const res = evaluatePairFromShard(entry.shard, entry.origStopId, entry.destStopId);
    if (!res) continue;
    const totalCount =
      res.weekday.evalWithTransfers.countRaw +
      res.saturday.evalWithTransfers.countRaw +
      res.sunday.evalWithTransfers.countRaw;
    if (totalCount === 0) continue;
    evals.push({ entry, res });
  }

  if (evals.length === 0) {
    return null;
  }

  const distanceKm = roundTo(
    evals.reduce((acc, e) => acc + e.res.distanceKm, 0) / evals.length,
    1,
  );
  const tier = tierForDistance(distanceKm);

  const poolDay = (dayKey: "weekday" | "saturday" | "sunday") => {
    const dir: Itinerary[] = [];
    const all: Itinerary[] = [];
    for (const { res } of evals) {
      dir.push(...res[dayKey].directItins);
      all.push(...res[dayKey].directItins, ...res[dayKey].transferItins);
    }
    return {
      direct: filterAndScoreItineraries(dir, tier).metrics,
      withXfer: filterAndScoreItineraries(all, tier).metrics,
    };
  };

  const combWd = poolDay("weekday");
  const combSat = poolDay("saturday");
  const combSun = poolDay("sunday");
  const combSummary = buildOdSummary(
    combWd.withXfer,
    combSat.withXfer,
    combSun.withXfer,
    combWd.direct,
    combSat.direct,
    combSun.direct,
  );

  const combined: ServiceTierEvaluation = {
    slug: "combined",
    name: "Any train",
    tagline:
      evals.length > 1
        ? `Combined (${evals.map((e) => e.entry.shard.name).join(" + ")})`
        : evals[0].entry.shard.allowTransfers
          ? `${evals[0].entry.shard.name} · direct + timed transfer`
          : `${evals[0].entry.shard.name} · direct service`,
    summary: combSummary,
    weekday: combWd.withXfer,
    saturday: combSat.withXfer,
    sunday: combSun.withXfer,
  };

  const tiers: ServiceTierEvaluation[] = [];
  for (const { entry, res } of evals) {
    const shard = entry.shard;
    const tierBuckets = new Map<string, { name: string; tagline: string; routeIndices: Set<number> }>();
    for (const rIdx of res.usedRouteIndices) {
      const r = shard.routes[rIdx];
      if (!r?.tierSlug) continue;
      let bucket = tierBuckets.get(r.tierSlug);
      if (!bucket) {
        bucket = {
          name: r.tierName ?? r.tierSlug,
          tagline: r.tierTagline ?? shard.name,
          routeIndices: new Set<number>(),
        };
        tierBuckets.set(r.tierSlug, bucket);
      }
      bucket.routeIndices.add(rIdx);
    }

    if (tierBuckets.size >= 2) {
      for (const [slug, b] of tierBuckets.entries()) {
        const tEval = evaluatePairFromShard(shard, entry.origStopId, entry.destStopId, {
          routeIndices: b.routeIndices,
          allowTransfers: false,
        });
        if (!tEval) continue;
        tiers.push({
          slug,
          name: b.name,
          tagline: b.tagline,
          summary: tEval.summary,
          weekday: tEval.weekday.evalWithTransfers,
          saturday: tEval.saturday.evalWithTransfers,
          sunday: tEval.sunday.evalWithTransfers,
        });
      }
    } else if (evals.length > 1) {
      tiers.push({
        slug: shard.feedId,
        name: shard.name,
        tagline: `${res.weekday.evalWithTransfers.countRaw} WD · ${shard.defaultMode}`,
        summary: res.summary,
        weekday: res.weekday.evalWithTransfers,
        saturday: res.saturday.evalWithTransfers,
        sunday: res.sunday.evalWithTransfers,
      });
    }
  }

  const operators = Array.from(new Set(evals.map((e) => e.entry.shard.name)));
  const modes = Array.from(new Set(evals.map((e) => e.entry.shard.defaultMode)));
  const fastestDurMin =
    combWd.withXfer.minDurMin ?? combSat.withXfer.minDurMin ?? combSun.withXfer.minDurMin;
  const medianDurMin =
    combWd.withXfer.medianDurMin ?? combSat.withXfer.medianDurMin ?? combSun.withXfer.medianDurMin;

  return {
    originSlug: params.originSlug,
    originName: params.originName,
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
    directOnlySummary: buildOdSummary(
      combWd.direct,
      combSat.direct,
      combSun.direct,
      combWd.direct,
      combSat.direct,
      combSun.direct,
    ),
    dates: evals[0].entry.shard.dates,
    source: "LIVE GTFS (ON-DEMAND)",
  };
}

export function evaluateStationHubFromShards(params: {
  slug: string;
  name: string;
  location: string;
  shardEntries: Array<{ shard: FeedScheduleShard; stopId: string | readonly string[] }>;
  maxDestinations?: number;
  lineLinks?: Array<{ agency: string; lineId: string; label: string }>;
}): StationHubSnapshot {
  const maxDest = params.maxDestinations ?? 12;
  const destCandidates: Array<{
    shard: FeedScheduleShard;
    origStopId: string | readonly string[];
    destStop: FeedStopRecord;
    directHits: number;
    routeLabels: string[];
  }> = [];

  const services: Array<{ slug: string; name: string; mode: ModeCode }> = [];
  const sampleDates: Record<string, string> = {};

  for (const { shard, stopId } of params.shardEntries) {
    services.push({ slug: shard.feedId, name: shard.name, mode: shard.defaultMode });
    sampleDates[shard.name] = shard.dates.weekday;

    const derived = getDerivedIndex(shard);
    const origIdxs = resolveStopIndices(derived.stopIdxById, stopId);
    if (origIdxs.length === 0) continue;
    const origSet = new Set(origIdxs);

    const patPosMap = new Map<number, number>();
    for (const oi of origIdxs) {
      for (const pIdx of derived.patternsByStop[oi] ?? []) {
        const pos = derived.patternStopPos[pIdx].get(oi);
        if (pos === undefined) continue;
        const prev = patPosMap.get(pIdx);
        if (prev === undefined || pos < prev) patPosMap.set(pIdx, pos);
      }
    }

    const downCounts = new Map<number, { hits: number; labels: Set<string> }>();
    for (const [pIdx, oPos] of patPosMap.entries()) {
      const pat = shard.patterns[pIdx];
      if (oPos >= pat.length - 1) continue;

      const dayKeys: Array<"weekday" | "saturday" | "sunday"> = ["weekday", "saturday", "sunday"];
      let totalTripsForPat = 0;
      const routeLabelsForPat = new Set<string>();
      for (const dk of dayKeys) {
        const list = derived.dayTripsByPattern[dk].get(pIdx);
        if (!list) continue;
        totalTripsForPat += list.length;
        for (let i = 0; i < list.length && routeLabelsForPat.size < 3; i++) {
          const rm = shard.routes[list[i][0]];
          const lbl = rm?.shortName || rm?.longName || shard.name;
          if (lbl) routeLabelsForPat.add(lbl);
        }
      }
      if (totalTripsForPat === 0) continue;

      for (let j = oPos + 1; j < pat.length; j++) {
        const dIdx = pat[j];
        if (origSet.has(dIdx)) continue;
        let rec = downCounts.get(dIdx);
        if (!rec) {
          rec = { hits: 0, labels: new Set<string>() };
          downCounts.set(dIdx, rec);
        }
        rec.hits += totalTripsForPat;
        for (const lbl of routeLabelsForPat) {
          if (rec.labels.size < 3) rec.labels.add(lbl);
        }
      }
    }

    const sortedDown = Array.from(downCounts.entries()).sort((a, b) => b[1].hits - a[1].hits);
    const chosenIndices: Array<[number, { hits: number; labels: Set<string> }]> = [];
    if (sortedDown.length <= maxDest) {
      chosenIndices.push(...sortedDown);
    } else {
      const topSlice = sortedDown.slice(0, Math.ceil(maxDest * 0.6));
      chosenIndices.push(...topSlice);
      const rest = sortedDown.slice(topSlice.length);
      const step = Math.max(
        1,
        Math.floor(rest.length / Math.max(1, maxDest - chosenIndices.length)),
      );
      for (let i = 0; i < rest.length && chosenIndices.length < maxDest; i += step) {
        chosenIndices.push(rest[i]);
      }
    }

    for (const [dIdx, info] of chosenIndices) {
      const destStop = shard.stops[dIdx];
      if (!destStop) continue;
      destCandidates.push({
        shard,
        origStopId: stopId,
        destStop,
        directHits: info.hits,
        routeLabels: Array.from(info.labels),
      });
    }
  }

  destCandidates.sort((a, b) => b.directHits - a.directHits);
  const destinations: StationDestinationRow[] = [];

  for (const cand of destCandidates.slice(0, Math.max(maxDest, params.shardEntries.length * 8))) {
    const res = evaluatePairFromShard(cand.shard, cand.origStopId, cand.destStop.id);
    if (!res) continue;
    const wd = res.weekday.evalWithTransfers;
    const sat = res.saturday.evalWithTransfers;
    const sun = res.sunday.evalWithTransfers;
    if (wd.countRaw === 0 && sat.countRaw === 0 && sun.countRaw === 0) continue;
    const wk = pickWorseDay(sat, sun);
    const isPartWeek = wd.countRaw === 0 || sat.countRaw === 0 || sun.countRaw === 0;

    destinations.push({
      destSlug: cand.destStop.slug,
      destName: cand.destStop.name,
      distanceKm: res.distanceKm,
      tier: res.tier,
      durMin:
        wd.minDurMin !== null
          ? Math.round(wd.minDurMin)
          : wk.minDurMin !== null
            ? Math.round(wk.minDurMin)
            : null,
      operator: cand.shard.name,
      operatorSlug: cand.shard.feedId,
      mode: cand.shard.defaultMode,
      routeLabel: cand.routeLabels.join(" · ") || cand.shard.name,
      wdGrade: res.summary.weekdayGrade,
      wdHEff: res.summary.weekdayHEff,
      weGrade: res.summary.weekendGrade,
      weHEff: res.summary.weekendHEff,
      wdCount: wd.countRaw,
      weCount:
        Math.min(sat.countRaw, sun.countRaw) === 0
          ? Math.max(sat.countRaw, sun.countRaw)
          : wk.countRaw,
      isPartWeek,
      directWdGrade:
        res.summary.directWeekdayGrade !== res.summary.weekdayGrade
          ? res.summary.directWeekdayGrade
          : undefined,
      directWdHEff:
        res.summary.directWeekdayGrade !== res.summary.weekdayGrade
          ? res.summary.directWeekdayHEff
          : undefined,
    });
  }

  const bestByTier: Record<DistanceTier, TierWinner | null> = {
    Urban: null,
    Regional: null,
    "Inter-City": null,
    "Long-Distance": null,
  };
  for (const tier of TIER_ORDER) {
    const operating = destinations.filter((d) => d.tier === tier && d.wdGrade !== "—");
    if (operating.length === 0) continue;
    operating.sort(
      (a, b) =>
        (a.wdHEff ?? Number.POSITIVE_INFINITY) - (b.wdHEff ?? Number.POSITIVE_INFINITY),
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

  return {
    slug: params.slug,
    name: params.name,
    shortName: params.name.toUpperCase(),
    location: params.location,
    services,
    sampleDates,
    bestByTier,
    destinations,
    lineLinks: params.lineLinks,
  };
}

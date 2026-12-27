import {displayGradeRank} from './tiers.js';
import type {TripSnapshot} from './types.js';

const SLUG_RE = /^[a-z0-9-]{1,128}$/;

/** Default target cap when expanding `selectReachableFeeds` beyond the shortest core path. */
export const DEFAULT_MAX_ROUTING_FEEDS = 8;
/** Absolute ceiling on feeds loaded for a single routing query when `maxFeeds` is omitted. */
export const HARD_MAX_ROUTING_FEEDS = 12;
/** Cumulative `stopCount + tripCount` soft budget for optional feeder expansion. */
export const MAX_ROUTING_FEED_WEIGHT = 40_000;

/** Feed metadata fields consulted by `selectReachableFeeds`. */
export interface FeedRoutingMeta {
  stopCount?: number;
  tripCount?: number;
  region?: string;
  defaultServiceClass?: string;
  transferClass?: string;
}

/**
 * Returns `true` when `feedMeta[feedId]` marks the feed as an intercity/national
 * backbone operator that should be excluded from local-transit paths unless needed.
 */
export function isIntercityBackboneFeed(
  feedId: string,
  feedMeta?: Readonly<Record<string, FeedRoutingMeta>>,
): boolean {
  const meta = feedMeta?.[feedId];
  if (!meta) {
    return false;
  }
  return (
    meta.region === 'national' ||
    meta.transferClass === 'reserved-intercity' ||
    meta.defaultServiceClass === 'intercity' ||
    meta.defaultServiceClass === 'long-distance'
  );
}

/**
 * Selects feed IDs along shortest cross-feed graph paths connecting `origFeeds` and
 * `destFeeds`, returning them sorted alphabetically (or `[]` when unreachable).
 * Uses feed metadata (`region`, `transferClass`, `defaultServiceClass`) to keep
 * intercity/national backbone operators out of local-transit paths unless both
 * endpoints directly serve a backbone feed or no local path exists.
 */
export function selectReachableFeeds(
  origFeeds: readonly string[],
  destFeeds: readonly string[],
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxFeeds?: number,
  feedMeta?: Readonly<Record<string, FeedRoutingMeta>>,
  detourSlack = 0,
): string[] {
  if (!feedGraph || origFeeds.length === 0 || destFeeds.length === 0) {
    return [];
  }

  const explicitMax = maxFeeds !== undefined;
  const expandCap = explicitMax ? maxFeeds : DEFAULT_MAX_ROUTING_FEEDS;
  const coreCap = explicitMax ? maxFeeds : HARD_MAX_ROUTING_FEEDS;
  const isBackbone = (fid: string) => isIntercityBackboneFeed(fid, feedMeta);

  const feedWeight = (fid: string): number => {
    const meta = feedMeta?.[fid];
    return (meta?.tripCount ?? 0) + (meta?.stopCount ?? 0);
  };

  const computeReach = (allowBackbone: boolean): string[] | null => {
    if (coreCap <= 0) {
      return [];
    }
    const orig = allowBackbone ? origFeeds : origFeeds.filter((f) => !isBackbone(f));
    const dest = allowBackbone ? destFeeds : destFeeds.filter((f) => !isBackbone(f));
    if (orig.length === 0 || dest.length === 0) {
      return null;
    }

    const adj = new Map<string, Set<string>>();
    const ensureNode = (k: string) => {
      let s = adj.get(k);
      if (!s) {
        s = new Set<string>();
        adj.set(k, s);
      }
      return s;
    };
    for (const [k, nbrs] of Object.entries(feedGraph)) {
      if (!allowBackbone && isBackbone(k)) {
        continue;
      }
      const ks = ensureNode(k);
      for (const n of nbrs) {
        if (!allowBackbone && isBackbone(n)) {
          continue;
        }
        ks.add(n);
        ensureNode(n).add(k);
      }
    }

    const bfs = (starts: readonly string[]) => {
      const dist = new Map<string, number>();
      const q: string[] = [];
      for (const f of starts) {
        if (!dist.has(f)) {
          dist.set(f, 0);
          q.push(f);
        }
      }
      for (let i = 0; i < q.length; i++) {
        const cur = q[i];
        const d = dist.get(cur) ?? 0;
        for (const nxt of adj.get(cur) ?? []) {
          if (!dist.has(nxt)) {
            dist.set(nxt, d + 1);
            q.push(nxt);
          }
        }
      }
      return dist;
    };

    const distO = bfs(orig);
    const distD = bfs(dest);
    let minSum = Number.POSITIVE_INFINITY;
    for (const [f, doVal] of distO.entries()) {
      const ddVal = distD.get(f);
      if (ddVal !== undefined && doVal + ddVal < minSum) {
        minSum = doVal + ddVal;
      }
    }
    if (!Number.isFinite(minSum)) {
      return null;
    }

    const picked = new Set<string>();
    let bestDest: string | null = null;
    for (const d of dest) {
      if ((distO.get(d) ?? 999) === minSum) {
        if (
          !bestDest ||
          feedWeight(d) > feedWeight(bestDest) ||
          (feedWeight(d) === feedWeight(bestDest) &&
            d.localeCompare(bestDest) < 0)
        ) {
          bestDest = d;
        }
      }
    }

    const corePath: string[] = [];
    if (bestDest !== null) {
      let cur = bestDest;
      corePath.push(cur);
      for (let step = minSum; step > 0; step--) {
        let bestPrev: string | null = null;
        for (const nbr of adj.get(cur) ?? []) {
          if (distO.get(nbr) === step - 1) {
            if (
              !bestPrev ||
              feedWeight(nbr) > feedWeight(bestPrev) ||
              (feedWeight(nbr) === feedWeight(bestPrev) &&
                nbr.localeCompare(bestPrev) < 0)
            ) {
              bestPrev = nbr;
            }
          }
        }
        if (!bestPrev) {
          break;
        }
        corePath.push(bestPrev);
        cur = bestPrev;
      }
      corePath.reverse();
    }

    let pickedWeight = 0;
    for (const fid of corePath) {
      if (picked.size >= coreCap) {
        break;
      }
      if (!picked.has(fid)) {
        picked.add(fid);
        pickedWeight += feedWeight(fid);
      }
    }

    const tryAddOptional = (fid: string) => {
      if (picked.has(fid) || picked.size >= expandCap) {
        return;
      }
      const w = feedWeight(fid);
      if (!explicitMax && pickedWeight + w > MAX_ROUTING_FEED_WEIGHT) {
        return;
      }
      picked.add(fid);
      pickedWeight += w;
    };

    const ranked: Array<{fid: string; sum: number}> = [];
    for (const f of adj.keys()) {
      const sum = (distO.get(f) ?? 999) + (distD.get(f) ?? 999);
      if (sum <= minSum + detourSlack) {
        ranked.push({fid: f, sum});
      }
    }
    ranked.sort(
      (a, b) =>
        a.sum - b.sum ||
        feedWeight(b.fid) - feedWeight(a.fid) ||
        a.fid.localeCompare(b.fid),
    );
    for (const {fid} of ranked) {
      tryAddOptional(fid);
    }
    for (const fid of [...orig, ...dest].sort(
      (a, b) => feedWeight(b) - feedWeight(a) || a.localeCompare(b),
    )) {
      tryAddOptional(fid);
    }
    return Array.from(picked).sort();
  };

  const origBackbone = origFeeds.filter(isBackbone);
  const destBackbone = destFeeds.filter(isBackbone);
  const hasSharedBackbone = origBackbone.some((f) => destBackbone.includes(f));
  if ((origBackbone.length > 0 && destBackbone.length > 0) || hasSharedBackbone) {
    return computeReach(true) ?? [];
  }

  const localPath = computeReach(false);
  if (localPath) {
    return localPath;
  }

  if (origBackbone.length > 0 || destBackbone.length > 0) {
    return computeReach(true) ?? [];
  }

  return [];
}

/**
 * Selects the minimal regional transfer graph keys needed for `feeds`.
 * Returns `null` when `availableTransferRegions` is absent (legacy monolithic `transfers.capnp.bin` fallback).
 */
export function selectTransferRegionsForFeeds(
  feeds: readonly string[],
  feedMeta: Readonly<Record<string, {region?: string}>> | undefined,
  availableTransferRegions: readonly string[] | undefined,
): string[] | null {
  if (!availableTransferRegions) {
    return null;
  }
  const available = new Set(
    availableTransferRegions
      .map((r) => r.trim().toLowerCase())
      .filter((r) => SLUG_RE.test(r)),
  );
  const distinctRegions = new Set<string>();
  for (const fid of feeds) {
    const region = feedMeta?.[fid]?.region?.trim().toLowerCase();
    if (region) {
      distinctRegions.add(region);
    }
  }
  const needed = new Set<string>();
  for (const r of distinctRegions) {
    if (available.has(r)) {
      needed.add(r);
    }
  }
  if (
    (distinctRegions.size > 1 || distinctRegions.has('national')) &&
    available.has('cross-region')
  ) {
    needed.add('cross-region');
  }
  return Array.from(needed).sort();
}

/** Returns `true` when `candidate` improves upon `incumbent` on weekday display grade, effective wait, or count. */
export function isBetterTripCandidate(
  candidate: TripSnapshot,
  incumbent: TripSnapshot,
): boolean {
  const c = candidate.combined.weekday;
  const i = incumbent.combined.weekday;
  const cRank = displayGradeRank(c.displayGrade);
  const iRank = displayGradeRank(i.displayGrade);
  if (cRank !== iRank) {
    return cRank < iRank;
  }
  const cEff = c.hEff ?? Number.POSITIVE_INFINITY;
  const iEff = i.hEff ?? Number.POSITIVE_INFINITY;
  if (cEff < iEff - 0.1) {
    return true;
  }
  if (Math.abs(cEff - iEff) <= 0.1 || (c.hEff === null && i.hEff === null)) {
    return c.countRaw > i.countRaw;
  }
  return false;
}

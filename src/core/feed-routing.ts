import {displayGradeRank} from './tiers.js';
import type {TripSnapshot} from './types.js';

const SLUG_RE = /^[a-z0-9-]{1,128}$/;

/**
 * Selects up to `maxFeeds` feed IDs along shortest cross-feed graph paths connecting
 * `origFeeds` and `destFeeds`, returning them sorted alphabetically (or `[]` when unreachable).
 * Excludes `amtrak` from local-transit paths unless both endpoints directly include `amtrak` or
 * no non-Amtrak path exists and at least one endpoint serves `amtrak`.
 */
export function selectReachableFeeds(
  origFeeds: readonly string[],
  destFeeds: readonly string[],
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxFeeds = 4,
  feedMeta?: Readonly<Record<string, {stopCount?: number; tripCount?: number}>>,
  detourSlack = 0,
): string[] {
  if (!feedGraph || origFeeds.length === 0 || destFeeds.length === 0) {
    return [];
  }

  const feedWeight = (fid: string): number => {
    const meta = feedMeta?.[fid];
    return (meta?.tripCount ?? 0) + (meta?.stopCount ?? 0);
  };

  const computeReach = (allowAmtrak: boolean): string[] | null => {
    if (maxFeeds <= 0) {
      return [];
    }
    const orig = allowAmtrak
      ? origFeeds
      : origFeeds.filter((f) => f !== 'amtrak');
    const dest = allowAmtrak
      ? destFeeds
      : destFeeds.filter((f) => f !== 'amtrak');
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
      if (!allowAmtrak && k === 'amtrak') {
        continue;
      }
      const ks = ensureNode(k);
      for (const n of nbrs) {
        if (!allowAmtrak && n === 'amtrak') {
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

    for (const fid of corePath) {
      if (picked.size >= maxFeeds) {
        break;
      }
      picked.add(fid);
    }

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
      if (picked.size >= maxFeeds) {
        break;
      }
      picked.add(fid);
    }
    for (const fid of [...orig, ...dest].sort(
      (a, b) => feedWeight(b) - feedWeight(a) || a.localeCompare(b),
    )) {
      if (picked.size >= maxFeeds) {
        break;
      }
      picked.add(fid);
    }
    return Array.from(picked).sort();
  };

  const origHasAmtrak = origFeeds.includes('amtrak');
  const destHasAmtrak = destFeeds.includes('amtrak');
  if (origHasAmtrak && destHasAmtrak) {
    return computeReach(true) ?? [];
  }

  const localPath = computeReach(false);
  if (localPath) {
    return localPath;
  }

  if (origHasAmtrak || destHasAmtrak) {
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

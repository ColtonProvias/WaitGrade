import {computeReachableFeeds} from '../core/search.js';
import type {ClientSiteStation} from '../core/types.js';
import {
  loadClientSiteIndex,
  loadRegionSearchStations,
  searchStationsApi,
} from './client-index.js';

/** Merges multiple station lists deduplicating by `slug`, preferring later entries. */
export function mergeStationLists(
  lists: ReadonlyArray<readonly ClientSiteStation[]>,
): ClientSiteStation[] {
  const bySlug = new Map<string, ClientSiteStation>();
  for (const list of lists) {
    for (const st of list) {
      bySlug.set(st.slug, st);
    }
  }
  return Array.from(bySlug.values());
}

/**
 * Loads bounded network stations for a station board search query:
 * uses a single regional search shard when the station's reachable graph stays within one region,
 * or queries `GET /api/v1/stations` for cross-region / national-rail hubs.
 */
export async function fetchStationBoardSearchMatches(opts: {
  query: string;
  baseFeeds: readonly string[];
  feedGraph?: Readonly<Record<string, readonly string[]>>;
  signal: AbortSignal;
}): Promise<{
  stations: ClientSiteStation[];
  singleRegionComplete: boolean;
} | null> {
  const payload = await loadClientSiteIndex();
  if (opts.signal.aborted || !payload || payload.stations.length === 0) {
    return null;
  }

  const reachable = computeReachableFeeds(
    opts.baseFeeds,
    payload.feedGraph ?? opts.feedGraph,
    4,
  );
  const targetRegions = new Set<string>();
  let needsApiSearch = false;
  for (const fid of reachable) {
    if (fid === 'amtrak' || fid === 'via-rail') {
      needsApiSearch = true;
      break;
    }
    const metaRegion = payload.feedMeta?.[fid]?.region;
    if (metaRegion && payload.regions[metaRegion]) {
      targetRegions.add(metaRegion);
    } else if (metaRegion !== 'japan') {
      needsApiSearch = true;
      break;
    }
  }

  if (!needsApiSearch && targetRegions.size === 1) {
    const [singleRegion] = Array.from(targetRegions);
    const list = await loadRegionSearchStations(singleRegion);
    if (opts.signal.aborted || !list) {
      return null;
    }
    return {
      stations: mergeStationLists([payload.stations, list]),
      singleRegionComplete: true,
    };
  }

  const apiRes = await searchStationsApi(
    {q: opts.query.trim(), limit: 25},
    {signal: opts.signal},
  );
  if (opts.signal.aborted || !apiRes) {
    return null;
  }
  return {
    stations: mergeStationLists([payload.stations, apiRes.stations]),
    singleRegionComplete: false,
  };
}

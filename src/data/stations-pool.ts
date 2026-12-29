import {
  type IndexedStationEntry,
  compareStationsByTripsDesc,
  indexStationsForSearch,
} from '../core/stations-search.js';
import type {ClientSiteIndex, ClientSiteStation} from '../core/types.js';
import {ISOLATE_TTL_MS} from './edge-resource-io.js';
import {loadEdgeRegionSearch} from './edge.js';

const REGION_SCAN_BATCH_SIZE = 4;

const indexedByArray = new WeakMap<
  readonly ClientSiteStation[],
  readonly IndexedStationEntry[]
>();

/** Pre-indexed and pre-sorted merged station pool cached per isolate snapshot. */
export interface MergedStationPool {
  readonly entries: readonly IndexedStationEntry[];
  readonly byTripsDesc: readonly ClientSiteStation[];
}

interface CachedMergedPool {
  clientIndex: ClientSiteIndex;
  generatedAt: string;
  expiresAt: number;
  pool: MergedStationPool;
}

let cached: CachedMergedPool | null = null;
let generation = 0;

/**
 * Returns pre-normalized search entries for a station array, caching by array reference
 * so each isolate-cached shard is indexed once and garbage-collected on refresh.
 */
export function getIndexedStations(
  stations: readonly ClientSiteStation[],
): readonly IndexedStationEntry[] {
  const existing = indexedByArray.get(stations);
  if (existing) {
    return existing;
  }
  const indexed = indexStationsForSearch(stations);
  indexedByArray.set(stations, indexed);
  return indexed;
}

/** Merges multiple indexed station lists, deduplicating by station `id` or `slug`. */
export function mergeDeduplicatedIndexedStations(
  lists: ReadonlyArray<readonly IndexedStationEntry[]>,
): IndexedStationEntry[] {
  const byStationId = new Map<string, IndexedStationEntry>();
  for (const list of lists) {
    for (const entry of list) {
      const stationId = entry.station.id ?? entry.station.slug;
      if (!byStationId.has(stationId)) {
        byStationId.set(stationId, entry);
      }
    }
  }
  return Array.from(byStationId.values());
}

/**
 * Loads and deduplicates all regional station shards plus `clientIndex.stations`,
 * memoizing the resolved merged pool per isolate without cross-request Promise sharing.
 */
export async function loadMergedStationPool(
  request: Request,
  clientIndex: ClientSiteIndex,
): Promise<MergedStationPool> {
  const now = Date.now();
  if (
    cached &&
    cached.clientIndex === clientIndex &&
    cached.generatedAt === clientIndex.generatedAt &&
    cached.expiresAt > now
  ) {
    return cached.pool;
  }

  const loadGeneration = generation;
  const regionEntries = Object.entries(clientIndex.regions ?? {}).sort(
    (a, b) => (b[1]?.stationCount ?? 0) - (a[1]?.stationCount ?? 0),
  );
  const regionKeys = regionEntries.map(([reg]) => reg);

  const collected: Array<readonly IndexedStationEntry[]> = [];
  let allShardsLoaded = true;
  for (let i = 0; i < regionKeys.length; i += REGION_SCAN_BATCH_SIZE) {
    const batch = regionKeys.slice(i, i + REGION_SCAN_BATCH_SIZE);
    const results = await Promise.all(
      batch.map((reg) => loadEdgeRegionSearch(request, reg)),
    );
    for (const shard of results) {
      if (!shard) {
        allShardsLoaded = false;
      } else if (shard.stations.length > 0) {
        collected.push(getIndexedStations(shard.stations));
      }
    }
  }
  collected.push(getIndexedStations(clientIndex.stations));

  const entries = mergeDeduplicatedIndexedStations(collected);
  const byTripsDesc = entries
    .map((entry) => entry.station)
    .sort(compareStationsByTripsDesc);
  const pool: MergedStationPool = {entries, byTripsDesc};

  // Skip caching transient partial loads so a blip does not poison results for ISOLATE_TTL_MS.
  if (loadGeneration === generation && allShardsLoaded) {
    cached = {
      clientIndex,
      generatedAt: clientIndex.generatedAt,
      expiresAt: Date.now() + ISOLATE_TTL_MS,
      pool,
    };
  }
  return pool;
}

/** Clears the isolate-level merged station pool cache and invalidates in-flight loads. */
export function resetStationsPoolCache(): void {
  generation += 1;
  cached = null;
}

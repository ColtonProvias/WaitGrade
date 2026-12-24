import {isCanonicalEntityId} from '../core/ids.js';
import {regionSearchSchema} from '../core/snapshot-schemas.js';
import type {RegionSearchFile, SiteIndex} from '../core/types.js';
import {
  resolveAgencyInEntityIndex,
  resolveStationInIndex,
} from './edge-aliases.js';
import {loadEdgeEntityIndex} from './edge-entity-storage.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
import {
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  resolveEdgeAgency,
  resolveEdgeStation,
} from './edge-id-storage.js';
import {ISOLATE_TTL_MS, loadEdgeJson} from './edge-resource-io.js';
import {loadEdgeIndex, loadEdgeIndexWithMeta} from './edge-storage.js';

/** Returns `true` when either `v1/meta.json` or legacy `v1/index.json` is available. */
export async function hasEdgeSnapshotMeta(request: Request): Promise<boolean> {
  return Boolean(
    (await loadEdgeMeta(request)) ?? (await loadEdgeIndex(request)),
  );
}

/** Resolves a trip's endpoints and routing metadata using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeTripContext(
  request: Request,
  originSlug: string,
  destSlug: string,
): Promise<{
  origSt: SiteIndex['stations'][number];
  destSt: SiteIndex['stations'][number];
  featuredKeys: Set<string>;
  feedGraph: SiteIndex['feedGraph'];
  feedMeta: SiteIndex['feedMeta'];
  transferRegions?: string[];
} | null> {
  const meta = await loadEdgeMeta(request);
  if (meta) {
    const [origSt, destSt] = await Promise.all([
      resolveEdgeStation(request, originSlug),
      resolveEdgeStation(request, destSlug),
    ]);
    if (!origSt || !destSt || origSt.slug === destSt.slug) {
      return null;
    }
    return {
      origSt,
      destSt,
      featuredKeys: new Set(meta.featuredTripKeys ?? []),
      feedGraph: meta.feedGraph,
      feedMeta: meta.feedMeta,
      transferRegions: meta.transferRegions,
    };
  }
  const index = await loadEdgeIndex(request);
  if (!index) {
    return null;
  }
  const origSt = resolveStationInIndex(index, originSlug);
  const destSt = resolveStationInIndex(index, destSlug);
  if (!origSt || !destSt || origSt.slug === destSt.slug) {
    return null;
  }
  const featuredKeys = new Set<string>();
  for (const ft of index.featuredTrips) {
    featuredKeys.add(`${ft.originSlug}__${ft.destSlug}`);
    if (ft.tripSlug) {
      featuredKeys.add(ft.tripSlug);
    }
  }
  return {
    origSt,
    destSt,
    featuredKeys,
    feedGraph: index.feedGraph,
    feedMeta: index.feedMeta,
  };
}

/** Resolves a station entry and importance map using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeStationContext(
  request: Request,
  stationSlug: string,
): Promise<{
  station: SiteIndex['stations'][number];
  loadedAt: number;
  importance: Record<string, {isFeatured?: boolean; serviceCount: number}>;
} | null> {
  const metaEntry = await loadEdgeMetaWithTime(request);
  if (metaEntry) {
    const station = await resolveEdgeStation(request, stationSlug);
    if (!station) {
      return null;
    }
    return {
      station,
      loadedAt: metaEntry.loadedAt,
      importance: metaEntry.value.stationImportance ?? {},
    };
  }
  const indexEntry = await loadEdgeIndexWithMeta(request);
  if (!indexEntry) {
    return null;
  }
  const station = resolveStationInIndex(indexEntry.value, stationSlug);
  if (!station) {
    return null;
  }
  const importance: Record<
    string,
    {isFeatured?: boolean; serviceCount: number}
  > = {};
  for (const s of indexEntry.value.stations) {
    importance[s.slug] = {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    };
  }
  return {station, loadedAt: indexEntry.loadedAt, importance};
}

/** Resolves an agency slug/alias to its canonical feed ID using `meta.json`+buckets first, else `entity-index.json`. */
export async function resolveEdgeAgencyId(
  request: Request,
  agencyLow: string,
): Promise<string> {
  if (await loadEdgeMeta(request)) {
    const resolved = await resolveEdgeAgency(request, agencyLow);
    return resolved ? resolved.feedId.trim().toLowerCase() : agencyLow;
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  const resolved = entityIndex
    ? resolveAgencyInEntityIndex(entityIndex, agencyLow)
    : null;
  return resolved ? resolved.feedId.trim().toLowerCase() : agencyLow;
}

/** Resolves two station slugs using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeStationPair(
  request: Request,
  originSlug: string,
  destSlug: string,
): Promise<
  [SiteIndex['stations'][number] | null, SiteIndex['stations'][number] | null]
> {
  if (await loadEdgeMeta(request)) {
    return Promise.all([
      resolveEdgeStation(request, originSlug),
      resolveEdgeStation(request, destSlug),
    ]);
  }
  const index = await loadEdgeIndex(request);
  if (!index) {
    return [null, null];
  }
  return [
    index.stations.find((s) => s.slug === originSlug) ?? null,
    index.stations.find((s) => s.slug === destSlug) ?? null,
  ];
}

/** Filters candidate destination/stop slugs to indexed stations with 0 R2 reads for canonical IDs. */
export async function filterIndexedStationSlugs(
  request: Request,
  ownerSlug: string,
  candidates: readonly string[],
): Promise<string[]> {
  const unique = Array.from(new Set(candidates));
  if (isCanonicalEntityId(ownerSlug) && unique.every(isCanonicalEntityId)) {
    return unique;
  }
  const checked = await Promise.all(
    unique.map(async (slug) =>
      isCanonicalEntityId(slug) || (await resolveEdgeStation(request, slug))
        ? slug
        : null,
    ),
  );
  return checked.filter((slug): slug is string => slug !== null);
}

const cachedRegionSearch = new Map<
  string,
  {value: RegionSearchFile; expiresAt: number}
>();
const regionSearchInFlight = new Map<
  string,
  Promise<RegionSearchFile | null>
>();

/** Loads and isolate-caches `v1/regions/<region>.search.json`, validating with `zod/mini`. */
export async function loadEdgeRegionSearch(
  request: Request,
  region: string,
): Promise<RegionSearchFile | null> {
  const clean = region.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const now = Date.now();
  const hit = cachedRegionSearch.get(clean);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const pending = regionSearchInFlight.get(clean);
  if (pending) {
    return pending;
  }
  const path = `regions/${clean}.search.json`;
  const promise = (async () => {
    const raw = await loadEdgeJson<unknown>(request, path);
    if (raw === null) {
      return null;
    }
    const parsed = regionSearchSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path,
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const value = raw as RegionSearchFile;
    cachedRegionSearch.set(clean, {
      value,
      expiresAt: Date.now() + ISOLATE_TTL_MS,
    });
    return value;
  })().finally(() => {
    if (regionSearchInFlight.get(clean) === promise) {
      regionSearchInFlight.delete(clean);
    }
  });
  regionSearchInFlight.set(clean, promise);
  return promise;
}

/** Clears isolate-cached `regions/<region>.search.json` entries (primarily for tests). */
export function resetEdgeRegionSearchCache(): void {
  cachedRegionSearch.clear();
  regionSearchInFlight.clear();
}

import {
  ID_BUCKET_COUNT,
  computeIdBucketHex,
  isValidIdBucketCount,
} from '../core/id-buckets.js';
import {
  type EdgeMeta,
  type FeaturedTripsFile,
  type IdBucketFile,
  type StationImportanceFile,
  clientIndexSchema,
  edgeMetaSchema,
  featuredTripsFileSchema,
  idBucketSchema,
  stationImportanceFileSchema,
} from '../core/snapshot-schemas.js';
import type {ClientSiteIndex, SiteIndex} from '../core/types.js';
import {
  type ResolvedAgencyEntity,
  type ResolvedLineEntity,
  type ResolvedLocationEntity,
  resolveAgencyInEntityIndex,
  resolveLineInEntityIndex,
  resolveLocationInEntityIndex,
  resolveStationInIndex,
} from './edge-aliases.js';
import {loadEdgeEntityIndex} from './edge-entity-storage.js';
import {createKeyedLoader, createSingletonLoader} from './edge-resource-io.js';

export type {EdgeMeta, IdBucketFile};

type StationEntry = SiteIndex['stations'][number];

const BUCKET_HEX_RE = /^[0-9a-f]{2,3}$/;
const ID_BUCKET_CACHE_MAX_ENTRIES = 64;

let bucketCacheEpoch = '';

function metaEpoch(meta: EdgeMeta): string {
  return meta.contentSha256 ?? meta.generatedAt;
}

const idBucketLoader = createKeyedLoader<IdBucketFile>({
  pathForKey: (hex) => `ids/${hex}.json`,
  schema: idBucketSchema,
  validateKey: (hex) => BUCKET_HEX_RE.test(hex),
  maxEntries: ID_BUCKET_CACHE_MAX_ENTRIES,
});

const stationImportanceLoader = createSingletonLoader<StationImportanceFile>(
  'station-importance.json',
  stationImportanceFileSchema,
);

const featuredTripsLoader = createSingletonLoader<FeaturedTripsFile>(
  'featured-trips.json',
  featuredTripsFileSchema,
);

function syncBucketEpoch(epoch: string): void {
  if (epoch && bucketCacheEpoch && bucketCacheEpoch !== epoch) {
    idBucketLoader.clear();
    stationImportanceLoader.reset();
    featuredTripsLoader.reset();
  }
  if (epoch) {
    bucketCacheEpoch = epoch;
  }
}

const metaLoader = createSingletonLoader<EdgeMeta>(
  'meta.json',
  edgeMetaSchema,
  {onLoad: (value) => syncBucketEpoch(metaEpoch(value))},
);

const clientIndexLoader = createSingletonLoader<ClientSiteIndex>(
  'client-index.json',
  clientIndexSchema,
);

/**
 * Loads and isolate-caches `v1/meta.json` alongside its fetch timestamp and
 * snapshot epoch (`contentSha256 ?? generatedAt`), validating with `zod/mini`.
 */
export async function loadEdgeMetaWithTime(
  request: Request,
): Promise<{value: EdgeMeta; loadedAt: number; epoch: string} | null> {
  const entry = await metaLoader.load(request);
  if (!entry) {
    return null;
  }
  return {
    value: entry.value,
    loadedAt: entry.loadedAt,
    epoch: metaEpoch(entry.value),
  };
}

/** Loads and isolate-caches `v1/meta.json`, returning `null` when absent or invalid. */
export const loadEdgeMeta = metaLoader.loadValue;

/** Loads and isolate-caches `v1/station-importance.json` with its fetch timestamp. */
export async function loadEdgeStationImportanceWithTime(
  request: Request,
): Promise<{
  value: StationImportanceFile['stations'];
  loadedAt: number;
} | null> {
  const entry = await stationImportanceLoader.load(request);
  return entry ? {value: entry.value.stations, loadedAt: entry.loadedAt} : null;
}

/** Loads and isolate-caches `v1/featured-trips.json`, returning `null` when absent or invalid. */
export async function loadEdgeFeaturedTrips(
  request: Request,
): Promise<string[] | null> {
  const entry = await featuredTripsLoader.loadValue(request);
  return entry?.keys ?? null;
}

/** Loads and isolate-caches `v1/client-index.json`, validating with `zod/mini`. */
export const loadEdgeClientIndex = clientIndexLoader.loadValue;

/**
 * Loads and isolate-caches one partitioned ID bucket (`v1/ids/<00..3f>.json`)
 * in a bounded 64-entry LRU/TTL map, validating with `zod/mini`.
 */
export function loadEdgeIdBucket(
  request: Request,
  bucketHex: string,
): Promise<IdBucketFile | null> {
  return idBucketLoader.load(request, bucketHex);
}

/**
 * Resolves the active `idBucketCount` from `v1/meta.json` (validating
 * `1 << idBucketPrefixBits === idBucketCount` when present), falling back to
 * `ID_BUCKET_COUNT` (`256`) when `meta.json` is absent.
 */
async function resolveActiveBucketCount(request: Request): Promise<number> {
  const meta = await loadEdgeMeta(request);
  if (!meta || !isValidIdBucketCount(meta.idBucketCount)) {
    return ID_BUCKET_COUNT;
  }
  if (
    meta.idBucketPrefixBits !== undefined &&
    1 << meta.idBucketPrefixBits !== meta.idBucketCount
  ) {
    return ID_BUCKET_COUNT;
  }
  return meta.idBucketCount;
}

async function resolveBucketedEntity<T>(
  request: Request,
  clean: string,
  bucketCount: number,
  table: (b: IdBucketFile) => Record<string, T> | undefined,
  aliases: (b: IdBucketFile) => Record<string, string> | undefined,
): Promise<{bucket: IdBucketFile | null; id?: string; entry?: T}> {
  const bucketHex = computeIdBucketHex(clean, bucketCount);
  const bucket = await loadEdgeIdBucket(request, bucketHex);
  if (!bucket) {return {bucket: null};}
  const direct = table(bucket)?.[clean];
  if (direct) {return {bucket, id: clean, entry: direct};}
  const targetId = aliases(bucket)?.[clean];
  if (!targetId) {return {bucket};}
  const sameEntry = table(bucket)?.[targetId];
  if (sameEntry) {return {bucket, id: targetId, entry: sameEntry};}
  const targetHex = computeIdBucketHex(targetId, bucketCount);
  const targetBucket =
    targetHex === bucketHex ? bucket : await loadEdgeIdBucket(request, targetHex);
  const entry = targetBucket ? table(targetBucket)?.[targetId] : undefined;
  return entry ? {bucket, id: targetId, entry} : {bucket};
}

/**
 * Resolves a station slug, canonical ID, or legacy alias using partitioned
 * `ids/<hex>.json` buckets. Falls back to `loadEdgeIndex` only if the bucket
 * object itself is absent (`null`).
 */
export async function resolveEdgeStation(
  request: Request,
  rawQuery: string,
  fallbackIndexLoader?: (request: Request) => Promise<SiteIndex | null>,
): Promise<StationEntry | null> {
  const clean = rawQuery.trim().toLowerCase();
  if (!clean) {return null;}
  const bucketCount = await resolveActiveBucketCount(request);
  const hit = await resolveBucketedEntity(
    request,
    clean,
    bucketCount,
    (b) => b.stations,
    (b) => b.stationAliases,
  );
  if (hit.bucket) {return hit.entry ?? null;}
  if (!fallbackIndexLoader) {return null;}
  const index = await fallbackIndexLoader(request);
  return index ? resolveStationInIndex(index, clean) : null;
}

/**
 * Resolves an agency canonical ID or feed slug/alias via `ids/<hex>.json`.
 * Falls back to `entity-index.json` only when the bucket object is absent.
 */
export async function resolveEdgeAgency(
  request: Request,
  rawQuery: string,
): Promise<ResolvedAgencyEntity | null> {
  const raw = rawQuery.trim();
  const clean = raw.toLowerCase();
  if (!clean) {return null;}
  const bucketCount = await resolveActiveBucketCount(request);
  const hit = await resolveBucketedEntity(
    request,
    clean,
    bucketCount,
    (b) => b.agencies,
    (b) => b.agencyAliases,
  );
  if (hit.bucket) {
    if (!hit.entry || !hit.id) {return null;}
    return {
      entityId: hit.id,
      feedId: hit.entry.feedId,
      aliases: hit.entry.aliases,
      isCanonicalMatch: raw === hit.id,
    };
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  return entityIndex ? resolveAgencyInEntityIndex(entityIndex, raw) : null;
}

async function resolveLineAliasInBucket(
  request: Request,
  bucket: IdBucketFile,
  bucketHex: string,
  aliasKey: string,
  bucketCount: number,
): Promise<ResolvedLineEntity | null> {
  const targetId = bucket.lineAliases[aliasKey];
  if (!targetId) {
    return null;
  }
  const targetHex = computeIdBucketHex(targetId, bucketCount);
  const entry =
    targetHex === bucketHex
      ? bucket.lines[targetId]
      : (await loadEdgeIdBucket(request, targetHex))?.lines[targetId];
  if (!entry) {
    return null;
  }
  return {
    entityId: targetId,
    feedId: entry.feedId,
    lineSlug: entry.lineSlug,
    agencyId: entry.agencyId,
    aliases: entry.aliases,
    isCanonicalMatch: false,
  };
}

/**
 * Resolves a line canonical ID, line alias, or `(feedOrAgency, lineSlug)` pair
 * via `ids/<hex>.json`. In the 2-arg form, the first argument accepts a
 * `feedId`, canonical agency UUID, or agency alias (matching
 * `resolveLineInEntityIndex`). Falls back to `entity-index.json` only when the
 * bucket object is absent.
 */
export async function resolveEdgeLine(
  request: Request,
  feedOrLineId: string,
  lineSlug?: string,
): Promise<ResolvedLineEntity | null> {
  const raw = feedOrLineId.trim();
  if (lineSlug === undefined) {
    const cleanLineId = raw.toLowerCase();
    if (!cleanLineId) {
      return null;
    }
    const bucketCount = await resolveActiveBucketCount(request);
    const bucketHex = computeIdBucketHex(cleanLineId, bucketCount);
    const bucket = await loadEdgeIdBucket(request, bucketHex);
    if (!bucket) {
      const entityIndex = await loadEdgeEntityIndex(request);
      return entityIndex ? resolveLineInEntityIndex(entityIndex, raw) : null;
    }
    const direct = bucket.lines[cleanLineId];
    if (direct) {
      return {
        entityId: cleanLineId,
        feedId: direct.feedId,
        lineSlug: direct.lineSlug,
        agencyId: direct.agencyId,
        aliases: direct.aliases,
        isCanonicalMatch: raw === cleanLineId,
      };
    }
    return resolveLineAliasInBucket(
      request,
      bucket,
      bucketHex,
      cleanLineId,
      bucketCount,
    );
  }

  const cleanFeed = raw.toLowerCase();
  const cleanLine = lineSlug.trim().toLowerCase();
  if (!cleanFeed || !cleanLine) {
    return null;
  }
  const bucketCount = await resolveActiveBucketCount(request);
  const directKey = `${cleanFeed}/${cleanLine}`;
  const bucketHex = computeIdBucketHex(directKey, bucketCount);
  const bucket = await loadEdgeIdBucket(request, bucketHex);
  if (!bucket) {
    const entityIndex = await loadEdgeEntityIndex(request);
    return entityIndex
      ? resolveLineInEntityIndex(entityIndex, raw, lineSlug)
      : null;
  }
  const directHit = await resolveLineAliasInBucket(
    request,
    bucket,
    bucketHex,
    directKey,
    bucketCount,
  );
  if (directHit) {
    return directHit;
  }
  const resolvedAgency = await resolveEdgeAgency(request, cleanFeed);
  const canonicalFeed = resolvedAgency?.feedId.trim().toLowerCase();
  if (!canonicalFeed || canonicalFeed === cleanFeed) {
    return null;
  }
  const canonicalKey = `${canonicalFeed}/${cleanLine}`;
  const canonicalHex = computeIdBucketHex(canonicalKey, bucketCount);
  const canonicalBucket =
    canonicalHex === bucketHex
      ? bucket
      : await loadEdgeIdBucket(request, canonicalHex);
  if (!canonicalBucket) {
    return null;
  }
  return resolveLineAliasInBucket(
    request,
    canonicalBucket,
    canonicalHex,
    canonicalKey,
    bucketCount,
  );
}

/**
 * Resolves a location canonical ID, UN/LOCODE, or legacy city slug/alias via
 * `ids/<hex>.json`. Falls back to `entity-index.json` only when the bucket
 * object itself is absent.
 */
export async function resolveEdgeLocation(
  request: Request,
  rawQuery: string,
): Promise<ResolvedLocationEntity | null> {
  const raw = rawQuery.trim();
  const clean = raw.toLowerCase();
  if (!clean) {return null;}
  const bucketCount = await resolveActiveBucketCount(request);
  const hit = await resolveBucketedEntity(
    request,
    clean,
    bucketCount,
    (b) => b.locations,
    (b) => b.locationAliases,
  );
  if (hit.bucket) {
    if (!hit.entry || !hit.id) {return null;}
    return {
      entityId: hit.id,
      city: hit.entry.city,
      ...(hit.entry.locode !== undefined ? {locode: hit.entry.locode} : {}),
      ...(hit.entry.region !== undefined ? {region: hit.entry.region} : {}),
      aliases: hit.entry.aliases,
      isCanonicalMatch: raw === hit.id,
    };
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  return entityIndex ? resolveLocationInEntityIndex(entityIndex, raw) : null;
}

/** Clears isolate-cached `meta.json`, sidecars, `client-index.json`, and ID buckets (for tests). */
export function resetEdgeIdLookupCache(): void {
  metaLoader.reset();
  stationImportanceLoader.reset();
  featuredTripsLoader.reset();
  clientIndexLoader.reset();
  bucketCacheEpoch = '';
  idBucketLoader.reset();
}

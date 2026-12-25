import {
  ID_BUCKET_COUNT,
  computeIdBucketHex,
  idBucketRelPath,
} from '../core/id-buckets.js';
import {
  type EdgeMeta,
  type IdBucketFile,
  clientIndexSchema,
  edgeMetaSchema,
  idBucketSchema,
} from '../core/snapshot-schemas.js';
import type {ClientSiteIndex, SiteIndex} from '../core/types.js';
import {
  type ResolvedAgencyEntity,
  type ResolvedLineEntity,
  resolveAgencyInEntityIndex,
  resolveLineInEntityIndex,
  resolveStationInIndex,
} from './edge-aliases.js';
import {loadEdgeEntityIndex} from './edge-entity-storage.js';
import {createKeyedLoader, createSingletonLoader} from './edge-resource-io.js';

export type {EdgeMeta, IdBucketFile};

type StationEntry = SiteIndex['stations'][number];

const BUCKET_HEX_RE = /^[0-3][0-9a-f]$/;

let bucketCacheEpoch = '';

function metaEpoch(meta: EdgeMeta): string {
  return meta.contentSha256 ?? meta.generatedAt;
}

const idBucketLoader = createKeyedLoader<IdBucketFile>({
  pathForKey: idBucketRelPath,
  schema: idBucketSchema,
  validateKey: (hex) => BUCKET_HEX_RE.test(hex),
  maxEntries: ID_BUCKET_COUNT,
});

function syncBucketEpoch(epoch: string): void {
  if (epoch && bucketCacheEpoch && bucketCacheEpoch !== epoch) {
    idBucketLoader.clear();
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
 * Resolves a station slug, canonical ID, or legacy alias using partitioned
 * `ids/<bb>.json` buckets. Falls back to `loadEdgeIndex` only if the bucket
 * object itself is absent (`null`).
 */
export async function resolveEdgeStation(
  request: Request,
  rawQuery: string,
  fallbackIndexLoader?: (request: Request) => Promise<SiteIndex | null>,
): Promise<StationEntry | null> {
  const clean = rawQuery.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  const bucketHex = computeIdBucketHex(clean);
  const bucket = await loadEdgeIdBucket(request, bucketHex);
  if (bucket) {
    const direct = bucket.stations[clean];
    if (direct) {
      return direct;
    }
    const targetSlug = bucket.stationAliases[clean];
    if (targetSlug) {
      const sameBucket = bucket.stations[targetSlug];
      if (sameBucket) {
        return sameBucket;
      }
      const targetHex = computeIdBucketHex(targetSlug);
      if (targetHex !== bucketHex) {
        const targetBucket = await loadEdgeIdBucket(request, targetHex);
        return targetBucket?.stations[targetSlug] ?? null;
      }
    }
    return null;
  }
  if (!fallbackIndexLoader) {
    return null;
  }
  const index = await fallbackIndexLoader(request);
  return index ? resolveStationInIndex(index, clean) : null;
}

/**
 * Resolves an agency canonical ID or feed slug/alias via `ids/<bb>.json`.
 * Falls back to `entity-index.json` only when the bucket object is absent.
 */
export async function resolveEdgeAgency(
  request: Request,
  rawQuery: string,
): Promise<ResolvedAgencyEntity | null> {
  const raw = rawQuery.trim();
  const clean = raw.toLowerCase();
  if (!clean) {
    return null;
  }
  const bucketHex = computeIdBucketHex(clean);
  const bucket = await loadEdgeIdBucket(request, bucketHex);
  if (bucket) {
    const direct = bucket.agencies[clean];
    if (direct) {
      return {
        entityId: clean,
        feedId: direct.feedId,
        aliases: direct.aliases,
        isCanonicalMatch: raw === clean,
      };
    }
    const targetId = bucket.agencyAliases[clean];
    if (targetId) {
      const sameEntry = bucket.agencies[targetId];
      const entry =
        sameEntry ??
        (await loadEdgeIdBucket(request, computeIdBucketHex(targetId)))
          ?.agencies[targetId];
      if (entry) {
        return {
          entityId: targetId,
          feedId: entry.feedId,
          aliases: entry.aliases,
          isCanonicalMatch: raw === targetId,
        };
      }
    }
    return null;
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  return entityIndex ? resolveAgencyInEntityIndex(entityIndex, raw) : null;
}

/**
 * Resolves a line canonical ID or `feedId/lineSlug` alias via `ids/<bb>.json`.
 * Falls back to `entity-index.json` only when the bucket object is absent.
 */
export async function resolveEdgeLine(
  request: Request,
  feedOrLineId: string,
  lineSlug?: string,
): Promise<ResolvedLineEntity | null> {
  const raw = feedOrLineId.trim();
  const cleanKey =
    lineSlug !== undefined
      ? `${raw.toLowerCase()}/${lineSlug.trim().toLowerCase()}`
      : raw.toLowerCase();
  if (!cleanKey || cleanKey === '/') {
    return null;
  }
  const bucketHex = computeIdBucketHex(cleanKey);
  const bucket = await loadEdgeIdBucket(request, bucketHex);
  if (bucket) {
    if (lineSlug === undefined) {
      const direct = bucket.lines[cleanKey];
      if (direct) {
        return {
          entityId: cleanKey,
          feedId: direct.feedId,
          lineSlug: direct.lineSlug,
          agencyId: direct.agencyId,
          aliases: direct.aliases,
          isCanonicalMatch: raw === cleanKey,
        };
      }
    }
    const targetId = bucket.lineAliases[cleanKey];
    if (targetId) {
      const sameEntry = bucket.lines[targetId];
      const entry =
        sameEntry ??
        (await loadEdgeIdBucket(request, computeIdBucketHex(targetId)))?.lines[
          targetId
        ];
      if (entry) {
        return {
          entityId: targetId,
          feedId: entry.feedId,
          lineSlug: entry.lineSlug,
          agencyId: entry.agencyId,
          aliases: entry.aliases,
          isCanonicalMatch: lineSlug === undefined && raw === targetId,
        };
      }
    }
    return null;
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  return entityIndex
    ? resolveLineInEntityIndex(entityIndex, raw, lineSlug)
    : null;
}

/** Clears isolate-cached `meta.json`, `client-index.json`, and ID buckets (for tests). */
export function resetEdgeIdLookupCache(): void {
  metaLoader.reset();
  clientIndexLoader.reset();
  bucketCacheEpoch = '';
  idBucketLoader.reset();
}

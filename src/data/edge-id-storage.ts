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
import {logEdgeEvent} from './edge-http.js';
import {ISOLATE_TTL_MS, loadEdgeJson} from './edge-resource-io.js';

export type {EdgeMeta, IdBucketFile};

type StationEntry = SiteIndex['stations'][number];

const MAX_BUCKET_CACHE_SIZE = ID_BUCKET_COUNT;

let cachedMeta: {
  value: EdgeMeta;
  expiresAt: number;
  loadedAt: number;
  epoch: string;
} | null = null;
let metaInFlight: Promise<{
  value: EdgeMeta;
  loadedAt: number;
  epoch: string;
} | null> | null = null;

let cachedClientIndex: {
  value: ClientSiteIndex;
  expiresAt: number;
} | null = null;
let clientIndexInFlight: Promise<ClientSiteIndex | null> | null = null;

let bucketCacheEpoch = '';
const cachedBuckets = new Map<
  string,
  {value: IdBucketFile; expiresAt: number}
>();
const bucketInFlight = new Map<string, Promise<IdBucketFile | null>>();

function metaEpoch(meta: EdgeMeta): string {
  return meta.contentSha256 ?? meta.generatedAt;
}

function syncBucketEpoch(epoch: string): void {
  if (epoch && bucketCacheEpoch && bucketCacheEpoch !== epoch) {
    cachedBuckets.clear();
  }
  if (epoch) {
    bucketCacheEpoch = epoch;
  }
}

function touchBucketCache(hex: string, value: IdBucketFile): void {
  cachedBuckets.delete(hex);
  cachedBuckets.set(hex, {value, expiresAt: Date.now() + ISOLATE_TTL_MS});
  while (cachedBuckets.size > MAX_BUCKET_CACHE_SIZE) {
    const oldest = cachedBuckets.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    cachedBuckets.delete(oldest);
  }
}

/**
 * Loads and isolate-caches `v1/meta.json` alongside its fetch timestamp and
 * snapshot epoch (`contentSha256 ?? generatedAt`), validating with `zod/mini`.
 */
export async function loadEdgeMetaWithTime(
  request: Request,
): Promise<{value: EdgeMeta; loadedAt: number; epoch: string} | null> {
  const now = Date.now();
  if (cachedMeta && cachedMeta.expiresAt > now) {
    return cachedMeta;
  }
  if (metaInFlight) {
    return metaInFlight;
  }
  metaInFlight = (async () => {
    const raw = await loadEdgeJson<unknown>(request, 'meta.json');
    if (raw === null) {
      return null;
    }
    const parsed = edgeMetaSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path: 'meta.json',
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const value = raw as EdgeMeta;
    const loadedAt = Date.now();
    const epoch = metaEpoch(value);
    syncBucketEpoch(epoch);
    cachedMeta = {
      value,
      expiresAt: loadedAt + ISOLATE_TTL_MS,
      loadedAt,
      epoch,
    };
    return cachedMeta;
  })().finally(() => {
    metaInFlight = null;
  });
  return metaInFlight;
}

/** Loads and isolate-caches `v1/meta.json`, returning `null` when absent or invalid. */
export async function loadEdgeMeta(request: Request): Promise<EdgeMeta | null> {
  const entry = await loadEdgeMetaWithTime(request);
  return entry ? entry.value : null;
}

/** Loads and isolate-caches `v1/client-index.json`, validating with `zod/mini`. */
export async function loadEdgeClientIndex(
  request: Request,
): Promise<ClientSiteIndex | null> {
  const now = Date.now();
  if (cachedClientIndex && cachedClientIndex.expiresAt > now) {
    return cachedClientIndex.value;
  }
  if (clientIndexInFlight) {
    return clientIndexInFlight;
  }
  clientIndexInFlight = (async () => {
    const raw = await loadEdgeJson<unknown>(request, 'client-index.json');
    if (raw === null) {
      return null;
    }
    const parsed = clientIndexSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path: 'client-index.json',
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const value = raw as ClientSiteIndex;
    cachedClientIndex = {value, expiresAt: Date.now() + ISOLATE_TTL_MS};
    return value;
  })().finally(() => {
    clientIndexInFlight = null;
  });
  return clientIndexInFlight;
}

/**
 * Loads and isolate-caches one partitioned ID bucket (`v1/ids/<00..3f>.json`)
 * in a bounded 64-entry LRU/TTL map, validating with `zod/mini`.
 */
export async function loadEdgeIdBucket(
  request: Request,
  bucketHex: string,
): Promise<IdBucketFile | null> {
  const hex = bucketHex.trim().toLowerCase();
  if (!/^[0-3][0-9a-f]$/.test(hex)) {
    return null;
  }
  const now = Date.now();
  const hit = cachedBuckets.get(hex);
  if (hit && hit.expiresAt > now) {
    cachedBuckets.delete(hex);
    cachedBuckets.set(hex, hit);
    return hit.value;
  }
  const pending = bucketInFlight.get(hex);
  if (pending) {
    return pending;
  }
  const path = idBucketRelPath(hex);
  const promise = (async () => {
    const raw = await loadEdgeJson<unknown>(request, path);
    if (raw === null) {
      return null;
    }
    const parsed = idBucketSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path,
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const value = raw as IdBucketFile;
    touchBucketCache(hex, value);
    return value;
  })().finally(() => {
    if (bucketInFlight.get(hex) === promise) {
      bucketInFlight.delete(hex);
    }
  });
  bucketInFlight.set(hex, promise);
  return promise;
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
  cachedMeta = null;
  metaInFlight = null;
  cachedClientIndex = null;
  clientIndexInFlight = null;
  bucketCacheEpoch = '';
  cachedBuckets.clear();
  bucketInFlight.clear();
}

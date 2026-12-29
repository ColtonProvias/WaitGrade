import {computeIdBucketHex} from '../core/id-buckets.js';
import type {IdBucketFile} from '../core/snapshot-schemas.js';
import {
  type ResolvedAgencyEntity,
  type ResolvedLineEntity,
  resolveAgencyInEntityIndex,
  resolveLineInEntityIndex,
} from './edge-aliases.js';
import {loadEdgeEntityIndex} from './edge-entity-storage.js';
import {resolveBucketedEntityWith} from './edge-id-bucket-resolution.js';

/** Low-level bucket & meta accessors injected by `edge-id-storage.ts` to keep lookup pure and acyclic. */
export interface IdBucketLookupDeps {
  loadBucket: (request: Request, hex: string) => Promise<IdBucketFile | null>;
  resolveBucketCount: (request: Request) => Promise<number | null>;
}

/**
 * Resolves an agency canonical ID or feed slug/alias via `ids/<hex>.json`.
 * Falls back to `entity-index.json` only when the bucket object is absent.
 */
export async function resolveEdgeAgencyWith(
  deps: IdBucketLookupDeps,
  request: Request,
  rawQuery: string,
): Promise<ResolvedAgencyEntity | null> {
  const raw = rawQuery.trim();
  const clean = raw.toLowerCase();
  if (!clean) {
    return null;
  }
  const bucketCount = await deps.resolveBucketCount(request);
  if (bucketCount === null) {
    return null;
  }
  const hit = await resolveBucketedEntityWith(
    (hex) => deps.loadBucket(request, hex),
    clean,
    bucketCount,
    (b) => b.agencies,
    (b) => b.agencyAliases,
  );
  if (hit.bucket) {
    if (!hit.entry || !hit.id) {
      return null;
    }
    return {
      entityId: hit.id,
      feedId: hit.entry.feedId,
      ...(hit.entry.feedIds !== undefined ? {feedIds: hit.entry.feedIds} : {}),
      aliases: hit.entry.aliases,
      isCanonicalMatch: Boolean(hit.isDirect) && raw === hit.id,
    };
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  return entityIndex ? resolveAgencyInEntityIndex(entityIndex, raw) : null;
}

async function resolveLineAliasInBucket(
  deps: IdBucketLookupDeps,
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
      : (await deps.loadBucket(request, targetHex))?.lines[targetId];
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
 * via `ids/<hex>.json`. In the 2-arg form, probes all `resolvedAgency.feedIds`
 * when the first argument resolves to a multi-feed consolidated agency.
 * Falls back to `entity-index.json` only when the bucket object is absent.
 */
export async function resolveEdgeLineWith(
  deps: IdBucketLookupDeps,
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
    const bucketCount = await deps.resolveBucketCount(request);
    if (bucketCount === null) {
      return null;
    }
    const bucketHex = computeIdBucketHex(cleanLineId, bucketCount);
    const bucket = await deps.loadBucket(request, bucketHex);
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
      deps,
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
  const bucketCount = await deps.resolveBucketCount(request);
  if (bucketCount === null) {
    return null;
  }
  const directKey = `${cleanFeed}/${cleanLine}`;
  const bucketHex = computeIdBucketHex(directKey, bucketCount);
  const bucket = await deps.loadBucket(request, bucketHex);
  if (!bucket) {
    const entityIndex = await loadEdgeEntityIndex(request);
    return entityIndex
      ? resolveLineInEntityIndex(entityIndex, raw, lineSlug)
      : null;
  }
  const directHit = await resolveLineAliasInBucket(
    deps,
    request,
    bucket,
    bucketHex,
    directKey,
    bucketCount,
  );
  if (directHit) {
    return directHit;
  }
  const resolvedAgency = await resolveEdgeAgencyWith(deps, request, cleanFeed);
  if (!resolvedAgency) {
    return null;
  }
  const candidateFeeds = Array.from(
    new Set(
      (resolvedAgency.feedIds?.length
        ? resolvedAgency.feedIds
        : [resolvedAgency.feedId]
      )
        .map((fid) => fid.trim().toLowerCase())
        .filter((fid) => fid && fid !== cleanFeed),
    ),
  );
  for (const candidateFeed of candidateFeeds) {
    const candidateKey = `${candidateFeed}/${cleanLine}`;
    const candidateHex = computeIdBucketHex(candidateKey, bucketCount);
    const candidateBucket =
      candidateHex === bucketHex
        ? bucket
        : await deps.loadBucket(request, candidateHex);
    if (!candidateBucket) {
      continue;
    }
    const hit = await resolveLineAliasInBucket(
      deps,
      request,
      candidateBucket,
      candidateHex,
      candidateKey,
      bucketCount,
    );
    if (hit) {
      return hit;
    }
  }
  return null;
}

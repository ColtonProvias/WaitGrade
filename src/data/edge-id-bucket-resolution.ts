import {
  ID_BUCKET_COUNT,
  computeIdBucketHex,
  idBucketPrefixBits,
  isValidIdBucketCount,
} from '../core/id-buckets.js';
import type {EdgeMeta, IdBucketFile} from '../core/snapshot-schemas.js';

/**
 * Validates `idBucketCount` and optional `idBucketPrefixBits` from loaded `meta.json`.
 * Falls back to `ID_BUCKET_COUNT` (`256`) only when `meta` is absent; logs and returns
 * `null` when `meta` is present with invalid or inconsistent bucket metadata.
 */
export function resolveActiveBucketCountFromMeta(
  meta: EdgeMeta | null,
): number | null {
  if (!meta) {
    return ID_BUCKET_COUNT;
  }
  if (!isValidIdBucketCount(meta.idBucketCount)) {
    console.error(
      JSON.stringify({
        event: 'invalid_meta_id_bucket_count',
        idBucketCount: meta.idBucketCount,
      }),
    );
    return null;
  }
  const expectedBits = idBucketPrefixBits(meta.idBucketCount);
  if (
    meta.idBucketPrefixBits !== undefined &&
    meta.idBucketPrefixBits !== expectedBits
  ) {
    console.error(
      JSON.stringify({
        event: 'invalid_meta_id_bucket_prefix_bits',
        idBucketCount: meta.idBucketCount,
        idBucketPrefixBits: meta.idBucketPrefixBits,
        expectedBits,
      }),
    );
    return null;
  }
  return meta.idBucketCount;
}

/**
 * Resolves a direct entity or alias target across partitioned ID buckets.
 * Returns `{bucket: null}` when the bucket object is absent (triggering legacy index
 * fallback), or `{bucket}` when present (hit or miss). Sets `isDirect` to `true`
 * for direct entity hits and `false` for alias resolutions.
 */
export async function resolveBucketedEntityWith<T>(
  loadBucket: (hex: string) => Promise<IdBucketFile | null>,
  clean: string,
  bucketCount: number,
  table: (b: IdBucketFile) => Record<string, T> | undefined,
  aliases: (b: IdBucketFile) => Record<string, string> | undefined,
): Promise<{
  bucket: IdBucketFile | null;
  id?: string;
  entry?: T;
  isDirect?: boolean;
}> {
  const bucketHex = computeIdBucketHex(clean, bucketCount);
  const bucket = await loadBucket(bucketHex);
  if (!bucket) {
    return {bucket: null};
  }
  const direct = table(bucket)?.[clean];
  if (direct) {
    return {bucket, id: clean, entry: direct, isDirect: true};
  }
  const targetId = aliases(bucket)?.[clean];
  if (!targetId) {
    return {bucket};
  }
  const sameEntry = table(bucket)?.[targetId];
  if (sameEntry) {
    return {bucket, id: targetId, entry: sameEntry, isDirect: false};
  }
  const targetHex = computeIdBucketHex(targetId, bucketCount);
  const targetBucket =
    targetHex === bucketHex ? bucket : await loadBucket(targetHex);
  const entry = targetBucket ? table(targetBucket)?.[targetId] : undefined;
  return entry ? {bucket, id: targetId, entry, isDirect: false} : {bucket};
}

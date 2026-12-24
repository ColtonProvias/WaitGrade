import {parseCanonicalEntityId} from './ids.js';

/** Total number of deterministic ID lookup buckets (`00`..`3f`). */
export const ID_BUCKET_COUNT = 64;

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const textEncoder = new TextEncoder();

/** All 64 two-character lowercase hex bucket identifiers (`"00"`..`"3f"`). */
export const ALL_ID_BUCKETS: readonly string[] = Array.from(
  {length: ID_BUCKET_COUNT},
  (_, i) => i.toString(16).padStart(2, '0'),
);

/**
 * Computes the deterministic 64-bucket index (`0..63`) for a canonical entity ID
 * or legacy slug/alias. Canonical 26-char Crockford Base32 UUIDv4 IDs bucket on
 * the top 6 bits of the first byte (`bytes[0] >> 2`); all other inputs use the
 * low 6 bits of 32-bit FNV-1a over UTF-8 bytes of `raw.trim().toLowerCase()`.
 */
export function computeIdBucketIndex(raw: string): number {
  const clean = raw.trim().toLowerCase();
  const uuidBytes = parseCanonicalEntityId(clean);
  if (uuidBytes) {
    return uuidBytes[0] >> 2;
  }
  const utf8 = textEncoder.encode(clean);
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < utf8.length; i++) {
    hash ^= utf8[i];
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash & 0x3f;
}

/**
 * Formats the deterministic 64-bucket key for `raw` as a 2-character lowercase
 * hex string (`"00"`..`"3f"`).
 */
export function computeIdBucketHex(raw: string): string {
  return computeIdBucketIndex(raw).toString(16).padStart(2, '0');
}

/** Returns the relative R2/asset key for a partitioned ID lookup bucket (`ids/<bb>.json`). */
export function idBucketRelPath(rawOrBucket: string): string {
  const clean = rawOrBucket.trim().toLowerCase();
  const hex = /^[0-3][0-9a-f]$/.test(clean) ? clean : computeIdBucketHex(clean);
  return `ids/${hex}.json`;
}

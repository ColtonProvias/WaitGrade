import {parseCanonicalEntityId} from './ids.js';

/** Legacy fixed ID bucket count (`00`..`3f`). */
export const LEGACY_ID_BUCKET_COUNT = 64;

/** Default number of deterministic ID lookup buckets (`00`..`ff`). */
export const ID_BUCKET_COUNT = 256;

/** Maximum supported deterministic ID lookup bucket count (`000`..`fff`). */
export const MAX_ID_BUCKET_COUNT = 4096;

const MIN_PREFIX_BITS = 6;
const MAX_PREFIX_BITS = 12;
const BUCKET_HEX_RE = /^[0-9a-f]{2,3}$/;
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const textEncoder = new TextEncoder();

/** Returns `true` when `bucketCount` is a supported power of two (`64..=4096`). */
export function isValidIdBucketCount(bucketCount: number): boolean {
  return (
    Number.isInteger(bucketCount) &&
    bucketCount >= LEGACY_ID_BUCKET_COUNT &&
    bucketCount <= MAX_ID_BUCKET_COUNT &&
    (bucketCount & (bucketCount - 1)) === 0
  );
}

/** Returns the prefix bit count (`6..=12`) for a validated power-of-two `bucketCount`. */
export function idBucketPrefixBits(bucketCount: number): number {
  if (!isValidIdBucketCount(bucketCount)) {
    throw new RangeError(
      `Unsupported ID bucket count ${bucketCount}: expected power of two in ${LEGACY_ID_BUCKET_COUNT}..=${MAX_ID_BUCKET_COUNT}`,
    );
  }
  const bits = 31 - Math.clz32(bucketCount);
  if (bits < MIN_PREFIX_BITS || bits > MAX_PREFIX_BITS) {
    throw new RangeError(`ID bucket prefix bits ${bits} out of range`);
  }
  return bits;
}

/** Returns the lowercase hex width (`2` for `64..=256`, `3` for `512..=4096`). */
export function idBucketHexWidth(bucketCount: number): number {
  return Math.ceil(idBucketPrefixBits(bucketCount) / 4);
}

/** Returns `true` when `hex` is a valid lowercase bucket filename stem (`2` or `3` hex chars). */
export function isValidIdBucketHex(hex: string, bucketCount?: number): boolean {
  if (!BUCKET_HEX_RE.test(hex)) {
    return false;
  }
  if (bucketCount === undefined) {
    return true;
  }
  const width = idBucketHexWidth(bucketCount);
  if (hex.length !== width) {
    return false;
  }
  const idx = Number.parseInt(hex, 16);
  return idx >= 0 && idx < bucketCount;
}

/** Lists all lowercase zero-padded hex bucket keys for `bucketCount`. */
export function listIdBuckets(bucketCount = ID_BUCKET_COUNT): string[] {
  const width = idBucketHexWidth(bucketCount);
  return Array.from({length: bucketCount}, (_, i) =>
    i.toString(16).padStart(width, '0'),
  );
}

/** All default two-character lowercase hex bucket identifiers (`"00"`..`"ff"`). */
export const ALL_ID_BUCKETS: readonly string[] = listIdBuckets(ID_BUCKET_COUNT);

/**
 * Computes the deterministic bucket index (`0..bucketCount-1`) for a canonical entity ID
 * or legacy slug/alias. Canonical 26-char Crockford Base32 UUIDv4 IDs bucket on
 * the top `bits` bits of the first two bytes; all other inputs use the low `bits`
 * bits of 32-bit FNV-1a over UTF-8 bytes of `raw.trim().toLowerCase()`.
 */
export function computeIdBucketIndex(
  raw: string,
  bucketCount = ID_BUCKET_COUNT,
): number {
  const bits = idBucketPrefixBits(bucketCount);
  const clean = raw.trim().toLowerCase();
  const uuidBytes = parseCanonicalEntityId(clean);
  if (uuidBytes) {
    const top16 = (uuidBytes[0] << 8) | uuidBytes[1];
    return top16 >>> (16 - bits);
  }
  const utf8 = textEncoder.encode(clean);
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < utf8.length; i++) {
    hash ^= utf8[i];
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash & (bucketCount - 1);
}

/**
 * Formats the deterministic bucket key for `raw` as a zero-padded lowercase hex string.
 */
export function computeIdBucketHex(
  raw: string,
  bucketCount = ID_BUCKET_COUNT,
): string {
  const width = idBucketHexWidth(bucketCount);
  return computeIdBucketIndex(raw, bucketCount)
    .toString(16)
    .padStart(width, '0');
}

/** Returns the relative R2/asset key for a partitioned ID lookup bucket (`ids/<hex>.json`). */
export function idBucketRelPath(
  rawOrBucket: string,
  bucketCount = ID_BUCKET_COUNT,
): string {
  const clean = rawOrBucket.trim().toLowerCase();
  const hex = isValidIdBucketHex(clean, bucketCount)
    ? clean
    : computeIdBucketHex(clean, bucketCount);
  return `ids/${hex}.json`;
}

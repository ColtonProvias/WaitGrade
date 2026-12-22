import {base32crockford} from '@scure/base';

/**
 * Exact 26-character lowercase Crockford Base32 pattern for canonical Layer 1
 * WaitGrade entity IDs (UUIDv4, 128 bits, zero-padded to 130 bits).
 */
export const CANONICAL_ENTITY_ID_RE = /^[0-9a-hjkmnp-tv-z]{26}$/;

const HYPHENATED_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidV4Rfc4122(bytes: Uint8Array): boolean {
  return (
    bytes.length === 16 &&
    (bytes[6] & 0xf0) === 0x40 &&
    (bytes[8] & 0xc0) === 0x80
  );
}

/**
 * Parses and validates a canonical 26-character lowercase Crockford Base32
 * UUIDv4 entity ID, returning its 16 raw bytes or `null` if invalid.
 */
export function parseCanonicalEntityId(value: string): Uint8Array | null {
  if (!CANONICAL_ENTITY_ID_RE.test(value)) {
    return null;
  }
  let bytes: Uint8Array;
  try {
    bytes = base32crockford.decode(value.toUpperCase());
  } catch {
    return null;
  }
  if (!isUuidV4Rfc4122(bytes)) {
    return null;
  }
  if (base32crockford.encode(bytes).toLowerCase() !== value) {
    return null;
  }
  return bytes;
}

/**
 * Returns `true` when `value` is a syntactically and semantically valid
 * canonical WaitGrade entity ID (26-char lowercase Crockford Base32 UUIDv4
 * with RFC 4122 variant and canonical zero trailing bits).
 */
export function isCanonicalEntityId(value: string): boolean {
  return parseCanonicalEntityId(value) !== null;
}

/**
 * Encodes a hyphenated RFC 4122 UUIDv4 string as a canonical 26-character
 * lowercase Crockford Base32 entity ID. Throws if `uuid` is not a valid UUIDv4.
 */
export function formatUuidAsEntityId(uuid: string): string {
  const clean = uuid.trim();
  if (!HYPHENATED_UUID_RE.test(clean)) {
    throw new Error(`Invalid hyphenated UUID: ${uuid}`);
  }
  const hex = clean.replaceAll('-', '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  if (!isUuidV4Rfc4122(bytes)) {
    throw new Error(`UUID is not an RFC 4122 v4 UUID: ${uuid}`);
  }
  return base32crockford.encode(bytes).toLowerCase();
}

/**
 * Formats a canonical 26-character lowercase Crockford Base32 entity ID back
 * into a lowercase hyphenated UUIDv4 string, or returns `null` if invalid.
 */
export function formatEntityIdAsUuid(id: string): string | null {
  const bytes = parseCanonicalEntityId(id);
  if (!bytes) {
    return null;
  }
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Generates an ephemeral UUIDv4 entity ID using `crypto.randomUUID()` for
 * tests and temporary fixture keys ONLY.
 *
 * NEVER use this to mint canonical transit entity IDs; canonical ID minting
 * happens strictly in the Rust compiler against the append-only ID registry
 * (ADR 0010).
 */
export function createEphemeralTestEntityId(): string {
  return formatUuidAsEntityId(crypto.randomUUID());
}

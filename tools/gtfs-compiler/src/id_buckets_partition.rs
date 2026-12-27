//! Deterministic power-of-two bucket index computation and validation for `v1/ids/<hex>.json`.

use waitgrade_core::entity_id::decode_entity_id;

/// Legacy fixed ID bucket count (`00`..`3f`).
pub const LEGACY_ID_BUCKET_COUNT: usize = 64;
/// Default deterministic ID bucket count (`00`..`ff`).
pub const DEFAULT_ID_BUCKET_COUNT: usize = 256;
/// Active default ID bucket count alias.
pub const ID_BUCKET_COUNT: usize = DEFAULT_ID_BUCKET_COUNT;
/// Maximum supported deterministic ID bucket count (`000`..`fff`).
pub const MAX_ID_BUCKET_COUNT: usize = 4096;
/// Minimum supported prefix bit width (for 64 buckets).
pub const MIN_ID_BUCKET_BITS: u8 = 6;
/// Maximum supported prefix bit width (for 4096 buckets).
pub const MAX_ID_BUCKET_BITS: u8 = 12;

const FNV1A_OFFSET_BASIS: u32 = 0x811c_9dc5;
const FNV1A_PRIME: u32 = 0x0100_0193;

/// Returns `true` when `bucket_count` is a supported power of two (`64..=4096`).
pub const fn is_valid_id_bucket_count(bucket_count: usize) -> bool {
    bucket_count >= LEGACY_ID_BUCKET_COUNT
        && bucket_count <= MAX_ID_BUCKET_COUNT
        && bucket_count.is_power_of_two()
}

/// Returns the prefix bit count (`6..=12`) for a validated power-of-two `bucket_count`.
pub fn id_bucket_prefix_bits(bucket_count: usize) -> Result<u8, String> {
    if !is_valid_id_bucket_count(bucket_count) {
        return Err(format!(
            "unsupported ID bucket count {bucket_count}: expected power of two in {LEGACY_ID_BUCKET_COUNT}..={MAX_ID_BUCKET_COUNT}"
        ));
    }
    let bits = bucket_count.trailing_zeros() as u8;
    if !(MIN_ID_BUCKET_BITS..=MAX_ID_BUCKET_BITS).contains(&bits) {
        return Err(format!("ID bucket prefix bits {bits} out of range"));
    }
    Ok(bits)
}

/// Returns the lowercase hex width (`2` for `64..=256`, `3` for `512..=4096`).
pub fn id_bucket_hex_width(bucket_count: usize) -> Result<usize, String> {
    let bits = id_bucket_prefix_bits(bucket_count)?;
    Ok(usize::from(bits.div_ceil(4)))
}

/// Selects the target ID bucket count from total station count so buckets stay compact.
///
/// Thresholds keep expected per-bucket JSON payloads well under `256 KiB` at ~1 KiB/station
/// (~234 stations/bucket at 60k/256 and 240k/1024; ~122 stations/bucket at 500k/4096).
pub const fn select_id_bucket_count(station_count: usize) -> usize {
    if station_count <= 60_000 {
        DEFAULT_ID_BUCKET_COUNT
    } else if station_count <= 240_000 {
        1024
    } else {
        MAX_ID_BUCKET_COUNT
    }
}

/// Computes the deterministic bucket index (`0..bucket_count`) for a canonical entity ID,
/// slug, or alias.
///
/// Canonical 26-char lowercase Crockford Base32 UUIDv4 values use their top `bits` bits.
/// All other inputs use the lower `bits` bits of 32-bit FNV-1a over trimmed, ASCII-lowercased UTF-8 bytes.
pub fn id_bucket_index_for_count(raw: &str, bucket_count: usize) -> Result<usize, String> {
    let bits = id_bucket_prefix_bits(bucket_count)?;
    let clean = raw.trim().to_ascii_lowercase();
    if let Ok(bytes) = decode_entity_id(&clean) {
        let top16 = u16::from_be_bytes([bytes[0], bytes[1]]);
        return Ok(usize::from(top16 >> (16 - bits)));
    }
    let mut hash: u32 = FNV1A_OFFSET_BASIS;
    for &b in clean.as_bytes() {
        hash ^= u32::from(b);
        hash = hash.wrapping_mul(FNV1A_PRIME);
    }
    Ok((hash & (bucket_count as u32 - 1)) as usize)
}

/// Formats the deterministic bucket index for `bucket_count` as zero-padded lowercase hex.
pub fn id_bucket_hex_for_count(raw: &str, bucket_count: usize) -> Result<String, String> {
    let width = id_bucket_hex_width(bucket_count)?;
    let idx = id_bucket_index_for_count(raw, bucket_count)?;
    Ok(format!("{idx:0width$x}"))
}

/// Computes the deterministic bucket index (`0..ID_BUCKET_COUNT`) using the default count (`256`).
pub fn id_bucket_index(raw: &str) -> u8 {
    id_bucket_index_for_count(raw, ID_BUCKET_COUNT).unwrap_or(0) as u8
}

/// Formats the deterministic bucket index for `ID_BUCKET_COUNT` (`256`) as 2-char lowercase hex.
pub fn id_bucket_hex(raw: &str) -> String {
    format!("{:02x}", id_bucket_index(raw))
}

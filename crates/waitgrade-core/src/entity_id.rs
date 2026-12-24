//! Canonical Layer 1 transit entity IDs (ADR 0010).
//!
//! Each canonical entity ID is a 128-bit RFC 4122 UUIDv4 encoded in 26-character
//! lowercase Crockford Base32 (`^[0-9a-hjkmnp-tv-z]{26}$`), unpadded, MSB-first
//! 5-bit packing with 2 canonical trailing zero bits in the final symbol.
//!
//! `waitgrade-core` intentionally only parses, validates, encodes, and decodes
//! 16-byte UUID payloads; minting new UUIDv4 values is restricted to
//! `tools/gtfs-compiler` via the Cargo dependency graph.

use data_encoding::{Encoding, Specification};
use std::sync::OnceLock;

/// Exact string length of a canonical Crockford Base32-encoded 128-bit UUIDv4.
pub const CANONICAL_ENTITY_ID_LEN: usize = 26;

const CROCKFORD_LOWER_SYMBOLS: &str = "0123456789abcdefghjkmnpqrstvwxyz";

// The specification below is a constant, so `encoding()` can only fail if this code
// changes, and the round-trip and rejection tests in this file would catch that.
#[allow(clippy::expect_used)]
fn crockford_lower() -> &'static Encoding {
    static ENCODING: OnceLock<Encoding> = OnceLock::new();
    ENCODING.get_or_init(|| {
        let mut spec = Specification::new();
        spec.symbols.push_str(CROCKFORD_LOWER_SYMBOLS);
        spec.padding = None;
        spec.check_trailing_bits = true;
        spec.encoding()
            .expect("valid lowercase Crockford Base32 specification")
    })
}

/// Returns true iff `bytes` carry RFC 4122 UUID version 4 and variant 1 bits.
pub fn is_valid_uuid_v4_bytes(bytes: &[u8; 16]) -> bool {
    (bytes[6] & 0xf0) == 0x40 && (bytes[8] & 0xc0) == 0x80
}

/// Encodes a 16-byte UUID payload as a 26-character lowercase Crockford Base32 string.
pub fn encode_entity_id(bytes: [u8; 16]) -> String {
    crockford_lower().encode(&bytes)
}

/// Decodes and strictly validates a 26-character lowercase Crockford Base32 UUIDv4.
///
/// Rejects uppercase characters, excluded Crockford letters (`i`, `l`, `o`, `u`),
/// wrong lengths, non-zero trailing padding bits, and non-UUIDv4 / non-RFC-4122 payloads.
pub fn decode_entity_id(id: &str) -> Result<[u8; 16], String> {
    if id.len() != CANONICAL_ENTITY_ID_LEN {
        return Err(format!(
            "canonical entity ID must be {} characters, got {}",
            CANONICAL_ENTITY_ID_LEN,
            id.len()
        ));
    }
    let decoded = crockford_lower()
        .decode(id.as_bytes())
        .map_err(|err| format!("invalid lowercase Crockford Base32 entity ID: {err}"))?;
    let bytes: [u8; 16] = decoded
        .try_into()
        .map_err(|_| "decoded canonical entity ID must be exactly 16 bytes".to_string())?;
    if !is_valid_uuid_v4_bytes(&bytes) {
        return Err(format!(
            "entity ID {id} is not an RFC 4122 UUIDv4 (version nibble=0x{:x}, variant bits=0x{:x})",
            bytes[6] >> 4,
            bytes[8] >> 6
        ));
    }
    Ok(bytes)
}

/// Returns true iff `id` is a strictly valid canonical 26-char lowercase Crockford Base32 UUIDv4.
pub fn is_canonical_entity_id(id: &str) -> bool {
    decode_entity_id(id).is_ok()
}

/// Formats 16 UUID bytes in standard lowercase hyphenated 8-4-4-4-12 hex notation.
pub fn format_uuid_hyphenated(bytes: [u8; 16]) -> String {
    let hex = data_encoding::HEXLOWER.encode(&bytes);
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

/// Parses a standard hyphenated UUID string into 16 raw bytes (case-insensitive hex).
pub fn parse_uuid_hyphenated(uuid: &str) -> Result<[u8; 16], String> {
    let parts: Vec<&str> = uuid.split('-').collect();
    if parts.len() != 5
        || parts[0].len() != 8
        || parts[1].len() != 4
        || parts[2].len() != 4
        || parts[3].len() != 4
        || parts[4].len() != 12
    {
        return Err(format!("invalid hyphenated UUID format: {uuid}"));
    }
    let compact: String = parts.concat();
    let decoded = data_encoding::HEXLOWER_PERMISSIVE
        .decode(compact.as_bytes())
        .map_err(|err| format!("invalid hex in UUID {uuid}: {err}"))?;
    decoded
        .try_into()
        .map_err(|_| format!("UUID {uuid} did not decode to 16 bytes"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_uuid_v4_test_vectors_round_trip() {
        let vectors = [
            (
                "00000000-0000-4000-8000-000000000000",
                "00000000010010000000000000",
            ),
            (
                "550e8400-e29b-41d4-a716-446655440000",
                "am788072kd0x99rp8hk5ah0000",
            ),
            (
                "f47ac10b-58cc-4372-a567-0e02b2c3d479",
                "yhxc22trsh1q59b71r1b5gymf4",
            ),
            (
                "ffffffff-ffff-4fff-bfff-ffffffffffff",
                "zzzzzzzzzx7zzfzzzzzzzzzzzw",
            ),
        ];

        for (uuid_str, expected_id) in vectors {
            let bytes = parse_uuid_hyphenated(uuid_str).expect("valid hex uuid");
            assert!(is_valid_uuid_v4_bytes(&bytes));
            let encoded = encode_entity_id(bytes);
            assert_eq!(encoded, expected_id);
            assert_eq!(encoded.len(), CANONICAL_ENTITY_ID_LEN);
            assert!(is_canonical_entity_id(&encoded));
            let decoded = decode_entity_id(&encoded).expect("decode round-trip");
            assert_eq!(decoded, bytes);
            assert_eq!(format_uuid_hyphenated(decoded), uuid_str);
        }
    }

    #[test]
    fn rejects_uppercase_ambiguous_chars_non_zero_trailing_bits_and_non_v4() {
        let bytes = parse_uuid_hyphenated("550e8400-e29b-41d4-a716-446655440000").unwrap();
        let valid = encode_entity_id(bytes);
        assert!(is_canonical_entity_id(&valid));

        // Uppercase rejected
        assert!(!is_canonical_entity_id(&valid.to_uppercase()));

        // Wrong length rejected
        assert!(!is_canonical_entity_id(&valid[..25]));
        assert!(!is_canonical_entity_id(&format!("{valid}0")));

        // Ambiguous Crockford characters rejected
        for ch in ['i', 'l', 'o', 'u'] {
            let mut bad = valid.clone();
            bad.replace_range(0..1, &ch.to_string());
            assert!(!is_canonical_entity_id(&bad));
        }

        // Non-zero trailing padding bits in char 25 rejected (last char '0' -> '1' sets LSB)
        let zero_v4 = encode_entity_id(
            parse_uuid_hyphenated("00000000-0000-4000-8000-000000000000").unwrap(),
        );
        assert!(zero_v4.ends_with('0'));
        let mut bad_trailing = zero_v4.clone();
        bad_trailing.pop();
        bad_trailing.push('1');
        assert!(!is_canonical_entity_id(&bad_trailing));

        // Non-v4 UUID (version 7) rejected
        let mut v7 = bytes;
        v7[6] = (v7[6] & 0x0f) | 0x70;
        let v7_id = encode_entity_id(v7);
        assert!(!is_canonical_entity_id(&v7_id));

        // Non-RFC-4122 variant rejected
        let mut bad_var = bytes;
        bad_var[8] = (bad_var[8] & 0x3f) | 0xc0;
        let bad_var_id = encode_entity_id(bad_var);
        assert!(!is_canonical_entity_id(&bad_var_id));
    }
}

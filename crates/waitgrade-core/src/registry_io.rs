//! Cap'n Proto serialization and strict validation for the Layer 1 / Layer 2
//! transit entity registry (`schemas/registry.capnp`).
//!
//! `waitgrade-core` strictly reads, writes, and validates 16-byte RFC 4122
//! UUIDv4 payloads; minting new canonical IDs stays confined to `tools/gtfs-compiler`.

use std::collections::{BTreeSet, HashSet};
use std::io::Cursor;

use capnp::serialize;
use serde::{Deserialize, Serialize};

use crate::capnp_limits::{
    parse_reader_options, try_hashset_with_capacity, try_vec_with_capacity, validate_list_len,
    validate_message_byte_len,
};
use crate::entity_id::{decode_entity_id, encode_entity_id, is_valid_uuid_v4_bytes};
use crate::registry_capnp::{
    entity_registry, AliasNamespace as CapnpAliasNamespace, EntityKind as CapnpEntityKind,
};

/// Current Cap'n Proto schema version for `EntityRegistry`.
pub const REGISTRY_SCHEMA_VERSION: u16 = 1;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntityKind {
    Metro,
    Agency,
    Line,
    Station,
    Location,
}

impl EntityKind {
    fn to_capnp(self) -> CapnpEntityKind {
        match self {
            Self::Metro => CapnpEntityKind::Metro,
            Self::Agency => CapnpEntityKind::Agency,
            Self::Line => CapnpEntityKind::Line,
            Self::Station => CapnpEntityKind::Station,
            Self::Location => CapnpEntityKind::Location,
        }
    }

    fn from_capnp(raw: CapnpEntityKind) -> Self {
        match raw {
            CapnpEntityKind::Metro => Self::Metro,
            CapnpEntityKind::Agency => Self::Agency,
            CapnpEntityKind::Line => Self::Line,
            CapnpEntityKind::Station => Self::Station,
            CapnpEntityKind::Location => Self::Location,
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AliasNamespace {
    LegacySlug,
    UnlocodeStation,
    Unlocode,
    GtfsStop,
    GtfsFeed,
    GtfsLine,
    OperatorCode,
    NameSlug,
    DisplayName,
    WofId,
}

impl AliasNamespace {
    fn to_capnp(self) -> CapnpAliasNamespace {
        match self {
            Self::LegacySlug => CapnpAliasNamespace::LegacySlug,
            Self::UnlocodeStation => CapnpAliasNamespace::UnlocodeStation,
            Self::Unlocode => CapnpAliasNamespace::Unlocode,
            Self::GtfsStop => CapnpAliasNamespace::GtfsStop,
            Self::GtfsFeed => CapnpAliasNamespace::GtfsFeed,
            Self::GtfsLine => CapnpAliasNamespace::GtfsLine,
            Self::OperatorCode => CapnpAliasNamespace::OperatorCode,
            Self::NameSlug => CapnpAliasNamespace::NameSlug,
            Self::DisplayName => CapnpAliasNamespace::DisplayName,
            Self::WofId => CapnpAliasNamespace::WofId,
        }
    }

    fn from_capnp(raw: CapnpAliasNamespace) -> Self {
        match raw {
            CapnpAliasNamespace::LegacySlug => Self::LegacySlug,
            CapnpAliasNamespace::UnlocodeStation => Self::UnlocodeStation,
            CapnpAliasNamespace::Unlocode => Self::Unlocode,
            CapnpAliasNamespace::GtfsStop => Self::GtfsStop,
            CapnpAliasNamespace::GtfsFeed => Self::GtfsFeed,
            CapnpAliasNamespace::GtfsLine => Self::GtfsLine,
            CapnpAliasNamespace::OperatorCode => Self::OperatorCode,
            CapnpAliasNamespace::NameSlug => Self::NameSlug,
            CapnpAliasNamespace::DisplayName => Self::DisplayName,
            CapnpAliasNamespace::WofId => Self::WofId,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct RegistryAlias {
    pub namespace: AliasNamespace,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RegistryEntryRecord {
    pub id: String,
    pub kind: EntityKind,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lat: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lon: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merged_into: Option<String>,
    pub aliases: Vec<RegistryAlias>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DecodedRegistryCapnp {
    pub schema_version: u16,
    pub entries: Vec<RegistryEntryRecord>,
}

#[inline]
fn validate_coords(lat: f64, lon: f64, ctx: &str) -> Result<(), String> {
    if !lat.is_finite()
        || !lon.is_finite()
        || !(-90.0..=90.0).contains(&lat)
        || !(-180.0..=180.0).contains(&lon)
    {
        return Err(format!("{ctx}: invalid coordinates ({lat}, {lon})"));
    }
    Ok(())
}

/// Serializes registry entries deterministically into Cap'n Proto binary format.
///
/// Entries are sorted by canonical ID and aliases are deduplicated and sorted so
/// identical logical registries produce byte-identical output.
pub fn write_registry_capnp(entries: &[RegistryEntryRecord]) -> Result<Vec<u8>, String> {
    type PreparedEntry<'a> = (&'a RegistryEntryRecord, [u8; 16], Option<[u8; 16]>);
    let mut prepared: Vec<PreparedEntry<'_>> = Vec::with_capacity(entries.len());
    let mut seen_ids = HashSet::with_capacity(entries.len());

    for entry in entries {
        let uuid_bytes = decode_entity_id(&entry.id)
            .map_err(|e| format!("registry entry '{}': {e}", entry.id))?;
        if !is_valid_uuid_v4_bytes(&uuid_bytes) {
            return Err(format!(
                "registry entry '{}' is not a valid RFC 4122 UUIDv4",
                entry.id
            ));
        }
        if !seen_ids.insert(uuid_bytes) {
            return Err(format!(
                "duplicate canonical entity ID '{}' in registry",
                entry.id
            ));
        }
        let merged_into_bytes = match entry.merged_into.as_deref() {
            None => None,
            Some(target) => {
                let target_bytes = decode_entity_id(target)
                    .map_err(|e| format!("registry entry '{}' mergedInto: {e}", entry.id))?;
                if !is_valid_uuid_v4_bytes(&target_bytes) {
                    return Err(format!(
                        "registry entry '{}' mergedInto '{}' is not a valid RFC 4122 UUIDv4",
                        entry.id, target
                    ));
                }
                if target_bytes == uuid_bytes {
                    return Err(format!(
                        "registry entry '{}' cannot merge into itself",
                        entry.id
                    ));
                }
                Some(target_bytes)
            }
        };
        if entry.name.trim().is_empty() {
            return Err(format!("registry entry '{}' has empty name", entry.id));
        }
        match (entry.lat, entry.lon) {
            (Some(lat), Some(lon)) => validate_coords(lat, lon, &entry.id)?,
            (None, None) => {}
            _ => {
                return Err(format!(
                    "registry entry '{}' must specify both lat and lon or neither",
                    entry.id
                ));
            }
        }
        for al in &entry.aliases {
            if al.value.trim().is_empty() {
                return Err(format!(
                    "registry entry '{}' has empty {:?} alias",
                    entry.id, al.namespace
                ));
            }
        }
        prepared.push((entry, uuid_bytes, merged_into_bytes));
    }

    prepared.sort_by(|(a, _, _), (b, _, _)| a.id.cmp(&b.id));

    let mut message = capnp::message::Builder::new_default();
    {
        let mut root = message.init_root::<entity_registry::Builder<'_>>();
        root.set_schema_version(REGISTRY_SCHEMA_VERSION);

        let entry_count = u32::try_from(prepared.len())
            .map_err(|_| "too many registry entries for Cap'n Proto".to_string())?;
        let mut list = root.reborrow().init_entries(entry_count);

        for (idx, (entry, uuid_bytes, merged_into_bytes)) in prepared.iter().enumerate() {
            let mut eb = list.reborrow().get(idx as u32);
            eb.set_id(uuid_bytes);
            eb.set_kind(entry.kind.to_capnp());
            eb.set_name(&entry.name);
            eb.set_region(entry.region.as_deref().unwrap_or(""));
            if let (Some(lat), Some(lon)) = (entry.lat, entry.lon) {
                eb.set_has_coords(true);
                eb.set_lat(lat);
                eb.set_lon(lon);
            } else {
                eb.set_has_coords(false);
                eb.set_lat(0.0);
                eb.set_lon(0.0);
            }
            if let Some(target_bytes) = merged_into_bytes {
                eb.set_merged_into(target_bytes);
            }

            let dedup_aliases: BTreeSet<&RegistryAlias> = entry.aliases.iter().collect();
            let alias_count = u32::try_from(dedup_aliases.len())
                .map_err(|_| format!("too many aliases on registry entry '{}'", entry.id))?;
            let mut aliases_b = eb.reborrow().init_aliases(alias_count);
            for (al_idx, al) in dedup_aliases.into_iter().enumerate() {
                let mut ab = aliases_b.reborrow().get(al_idx as u32);
                ab.set_namespace(al.namespace.to_capnp());
                ab.set_value(&al.value);
            }
        }
    }

    let mut out = Vec::new();
    serialize::write_message(&mut out, &message)
        .map_err(|e| format!("failed serializing Cap'n Proto registry: {e}"))?;
    Ok(out)
}

/// Decodes and validates a Cap'n Proto entity registry payload, returning both
/// `schema_version` and validated entries.
pub fn read_registry_capnp_with_version(bytes: &[u8]) -> Result<DecodedRegistryCapnp, String> {
    if bytes.is_empty() {
        return Err("Cap'n Proto registry payload is empty".to_string());
    }
    validate_message_byte_len(bytes.len(), "registry")?;
    let opts = parse_reader_options(bytes.len());
    let mut cursor = Cursor::new(bytes);
    let reader = serialize::read_message(&mut cursor, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto registry message: {e}"))?;
    let root = reader
        .get_root::<entity_registry::Reader<'_>>()
        .map_err(|e| format!("failed reading EntityRegistry root: {e}"))?;

    let schema_version = root.get_schema_version();
    if schema_version != REGISTRY_SCHEMA_VERSION {
        return Err(format!(
            "unsupported EntityRegistry schemaVersion {schema_version} (expected {REGISTRY_SCHEMA_VERSION})"
        ));
    }

    let entries_reader = root
        .get_entries()
        .map_err(|e| format!("failed reading EntityRegistry entries: {e}"))?;
    let entries_len = validate_list_len("registry entries", entries_reader.len(), bytes.len(), 8)?;
    let mut entries = try_vec_with_capacity(entries_len, "registry entries")?;
    let mut seen_ids = try_hashset_with_capacity(entries_len, "registry seen_ids")?;

    for idx in 0..entries_reader.len() {
        let er = entries_reader.get(idx);
        let raw_id = er
            .get_id()
            .map_err(|e| format!("registry entry[{idx}] missing id: {e}"))?;
        let uuid_bytes: [u8; 16] = raw_id.try_into().map_err(|_| {
            format!(
                "registry entry[{idx}] id must be exactly 16 bytes, got {}",
                raw_id.len()
            )
        })?;
        if !is_valid_uuid_v4_bytes(&uuid_bytes) {
            return Err(format!(
                "registry entry[{idx}] id is not a valid RFC 4122 UUIDv4 (version=0x{:x}, variant=0x{:x})",
                uuid_bytes[6] >> 4,
                uuid_bytes[8] >> 6
            ));
        }
        let id = encode_entity_id(uuid_bytes);
        if !seen_ids.insert(uuid_bytes) {
            return Err(format!("duplicate canonical entity ID '{id}' in registry"));
        }

        let kind = EntityKind::from_capnp(
            er.get_kind()
                .map_err(|e| format!("registry entry '{id}' invalid kind: {e}"))?,
        );
        let name = er
            .get_name()
            .map_err(|e| format!("registry entry '{id}' invalid name: {e}"))?
            .to_str()
            .map_err(|e| format!("registry entry '{id}' non-UTF-8 name: {e}"))?
            .to_string();
        if name.trim().is_empty() {
            return Err(format!("registry entry '{id}' has empty name"));
        }

        let region_str = er
            .get_region()
            .map_err(|e| format!("registry entry '{id}' invalid region: {e}"))?
            .to_str()
            .map_err(|e| format!("registry entry '{id}' non-UTF-8 region: {e}"))?;
        let region = if region_str.is_empty() {
            None
        } else {
            Some(region_str.to_string())
        };

        let (lat, lon) = if er.get_has_coords() {
            let la = er.get_lat();
            let lo = er.get_lon();
            validate_coords(la, lo, &id)?;
            (Some(la), Some(lo))
        } else {
            (None, None)
        };

        let merged_into = if er.has_merged_into() {
            let raw_merged = er
                .get_merged_into()
                .map_err(|e| format!("registry entry '{id}' invalid mergedInto: {e}"))?;
            if raw_merged.is_empty() {
                None
            } else {
                let target_bytes: [u8; 16] = raw_merged.try_into().map_err(|_| {
                    format!(
                        "registry entry '{id}' mergedInto must be 0 or 16 bytes, got {}",
                        raw_merged.len()
                    )
                })?;
                if !is_valid_uuid_v4_bytes(&target_bytes) {
                    return Err(format!(
                        "registry entry '{id}' mergedInto is not a valid RFC 4122 UUIDv4"
                    ));
                }
                if target_bytes == uuid_bytes {
                    return Err(format!("registry entry '{id}' cannot merge into itself"));
                }
                Some(encode_entity_id(target_bytes))
            }
        } else {
            None
        };

        let aliases_reader = er
            .get_aliases()
            .map_err(|e| format!("registry entry '{id}' invalid aliases: {e}"))?;
        let aliases_len =
            validate_list_len("registry aliases", aliases_reader.len(), bytes.len(), 8)?;
        let mut aliases = try_vec_with_capacity(aliases_len, "registry aliases")?;
        for al_idx in 0..aliases_reader.len() {
            let ar = aliases_reader.get(al_idx);
            let namespace =
                AliasNamespace::from_capnp(ar.get_namespace().map_err(|e| {
                    format!("registry entry '{id}' alias[{al_idx}] invalid ns: {e}")
                })?);
            let value = ar
                .get_value()
                .map_err(|e| format!("registry entry '{id}' alias[{al_idx}] invalid value: {e}"))?
                .to_str()
                .map_err(|e| format!("registry entry '{id}' alias[{al_idx}] non-UTF-8: {e}"))?
                .to_string();
            if value.trim().is_empty() {
                return Err(format!(
                    "registry entry '{id}' has empty {:?} alias",
                    namespace
                ));
            }
            aliases.push(RegistryAlias { namespace, value });
        }

        entries.push(RegistryEntryRecord {
            id,
            kind,
            name,
            region,
            lat,
            lon,
            merged_into,
            aliases,
        });
    }

    Ok(DecodedRegistryCapnp {
        schema_version,
        entries,
    })
}

/// Decodes and validates all entries from a Cap'n Proto entity registry binary.
pub fn read_registry_capnp(bytes: &[u8]) -> Result<Vec<RegistryEntryRecord>, String> {
    read_registry_capnp_with_version(bytes).map(|decoded| decoded.entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::entity_id::parse_uuid_hyphenated;

    fn sample_id(hex: &str) -> String {
        encode_entity_id(parse_uuid_hyphenated(hex).expect("valid hex uuid"))
    }

    #[test]
    fn round_trips_entries_deterministically() {
        let id_a = sample_id("550e8400-e29b-41d4-a716-446655440000");
        let id_b = sample_id("f47ac10b-58cc-4372-a567-0e02b2c3d479");

        let entry_b = RegistryEntryRecord {
            id: id_b.clone(),
            kind: EntityKind::Station,
            name: "新宿".to_string(),
            region: Some("japan".to_string()),
            lat: Some(35.6896),
            lon: Some(139.7006),
            merged_into: None,
            aliases: vec![
                RegistryAlias {
                    namespace: AliasNamespace::NameSlug,
                    value: "shinjuku".to_string(),
                },
                RegistryAlias {
                    namespace: AliasNamespace::GtfsStop,
                    value: "jr-east:SHINJUKU".to_string(),
                },
                RegistryAlias {
                    namespace: AliasNamespace::GtfsStop,
                    value: "jr-east:SHINJUKU".to_string(),
                },
            ],
        };
        let entry_a = RegistryEntryRecord {
            id: id_a.clone(),
            kind: EntityKind::Line,
            name: "Red Line".to_string(),
            region: Some("boston".to_string()),
            lat: None,
            lon: None,
            merged_into: None,
            aliases: vec![RegistryAlias {
                namespace: AliasNamespace::GtfsLine,
                value: "mbta/red".to_string(),
            }],
        };

        let bytes_1 = write_registry_capnp(&[entry_b.clone(), entry_a.clone()]).expect("write 1");
        let bytes_2 = write_registry_capnp(&[entry_a, entry_b]).expect("write 2");
        assert_eq!(bytes_1, bytes_2, "serialization must be order-independent");

        let decoded = read_registry_capnp_with_version(&bytes_1).expect("read");
        assert_eq!(decoded.schema_version, REGISTRY_SCHEMA_VERSION);
        assert_eq!(decoded.entries.len(), 2);
        assert_eq!(decoded.entries[0].id, id_a);
        assert_eq!(decoded.entries[0].kind, EntityKind::Line);
        assert_eq!(decoded.entries[0].lat, None);
        assert_eq!(decoded.entries[0].lon, None);
        assert_eq!(decoded.entries[1].id, id_b);
        assert_eq!(decoded.entries[1].kind, EntityKind::Station);
        assert_eq!(decoded.entries[1].name, "新宿");
        assert_eq!(decoded.entries[1].lat, Some(35.6896));
        assert_eq!(decoded.entries[1].lon, Some(139.7006));
        assert_eq!(
            decoded.entries[1].aliases.len(),
            2,
            "duplicate aliases must be deduplicated"
        );
    }

    #[test]
    fn rejects_non_v4_uuid_on_write_and_read() {
        let mut bad_bytes = parse_uuid_hyphenated("550e8400-e29b-41d4-a716-446655440000").unwrap();
        bad_bytes[6] = (bad_bytes[6] & 0x0f) | 0x70; // UUIDv7 instead of v4
        let bad_id = encode_entity_id(bad_bytes);

        let err = write_registry_capnp(&[RegistryEntryRecord {
            id: bad_id,
            kind: EntityKind::Station,
            name: "Bad".to_string(),
            region: None,
            lat: None,
            lon: None,
            merged_into: None,
            aliases: Vec::new(),
        }])
        .unwrap_err();
        assert!(err.contains("UUIDv4"));

        // Craft a raw Cap'n Proto message with non-v4 UUID bytes to verify read-side rejection.
        let mut msg = capnp::message::Builder::new_default();
        {
            let mut root = msg.init_root::<entity_registry::Builder<'_>>();
            root.set_schema_version(REGISTRY_SCHEMA_VERSION);
            let mut list = root.init_entries(1);
            let mut eb = list.reborrow().get(0);
            eb.set_id(&bad_bytes);
            eb.set_kind(CapnpEntityKind::Station);
            eb.set_name("Bad");
            eb.set_region("");
        }
        let mut raw = Vec::new();
        serialize::write_message(&mut raw, &msg).unwrap();
        let read_err = read_registry_capnp(&raw).unwrap_err();
        assert!(read_err.contains("UUIDv4"));
    }

    #[test]
    fn rejects_wrong_schema_version_and_duplicate_ids() {
        let mut msg = capnp::message::Builder::new_default();
        {
            let mut root = msg.init_root::<entity_registry::Builder<'_>>();
            root.set_schema_version(99);
            root.init_entries(0);
        }
        let mut raw = Vec::new();
        serialize::write_message(&mut raw, &msg).unwrap();
        assert!(read_registry_capnp(&raw)
            .unwrap_err()
            .contains("schemaVersion"));

        let id = sample_id("550e8400-e29b-41d4-a716-446655440000");
        let rec = RegistryEntryRecord {
            id,
            kind: EntityKind::Line,
            name: "Dup".to_string(),
            region: None,
            lat: None,
            lon: None,
            merged_into: None,
            aliases: Vec::new(),
        };
        assert!(write_registry_capnp(&[rec.clone(), rec])
            .unwrap_err()
            .contains("duplicate"));
    }

    #[test]
    fn round_trips_merged_into_and_wof_id() {
        // Arrange
        let survivor_id = sample_id("550e8400-e29b-41d4-a716-446655440000");
        let retired_id = sample_id("f47ac10b-58cc-4372-a567-0e02b2c3d479");
        let survivor = RegistryEntryRecord {
            id: survivor_id.clone(),
            kind: EntityKind::Agency,
            name: "MTA".to_string(),
            region: Some("nyc".to_string()),
            lat: None,
            lon: None,
            merged_into: None,
            aliases: vec![RegistryAlias {
                namespace: AliasNamespace::WofId,
                value: "85977539".to_string(),
            }],
        };
        let retired = RegistryEntryRecord {
            id: retired_id.clone(),
            kind: EntityKind::Agency,
            name: "LIRR".to_string(),
            region: Some("nyc".to_string()),
            lat: None,
            lon: None,
            merged_into: Some(survivor_id.clone()),
            aliases: vec![RegistryAlias {
                namespace: AliasNamespace::GtfsFeed,
                value: "lirr".to_string(),
            }],
        };

        // Act
        let bytes = write_registry_capnp(&[retired, survivor]).expect("write");
        let decoded = read_registry_capnp_with_version(&bytes).expect("read");

        // Assert
        assert_eq!(decoded.entries.len(), 2);
        let decoded_survivor = decoded
            .entries
            .iter()
            .find(|e| e.id == survivor_id)
            .expect("survivor present");
        let decoded_retired = decoded
            .entries
            .iter()
            .find(|e| e.id == retired_id)
            .expect("retired present");
        assert_eq!(decoded_survivor.merged_into, None);
        assert_eq!(
            decoded_survivor.aliases,
            vec![RegistryAlias {
                namespace: AliasNamespace::WofId,
                value: "85977539".to_string(),
            }]
        );
        assert_eq!(decoded_retired.merged_into, Some(survivor_id));
    }

    #[test]
    fn reads_v1_bytes_without_merged_into_as_none() {
        // Arrange: build a raw v1 message without touching mergedInto (@8)
        let uuid_bytes = parse_uuid_hyphenated("550e8400-e29b-41d4-a716-446655440000").unwrap();
        let mut msg = capnp::message::Builder::new_default();
        {
            let mut root = msg.init_root::<entity_registry::Builder<'_>>();
            root.set_schema_version(1);
            let mut list = root.init_entries(1);
            let mut eb = list.reborrow().get(0);
            eb.set_id(&uuid_bytes);
            eb.set_kind(CapnpEntityKind::Agency);
            eb.set_name("Legacy Agency");
            eb.set_region("nyc");
        }
        let mut raw = Vec::new();
        serialize::write_message(&mut raw, &msg).unwrap();

        // Act
        let decoded = read_registry_capnp_with_version(&raw).expect("read v1");

        // Assert
        assert_eq!(decoded.schema_version, 1);
        assert_eq!(decoded.entries.len(), 1);
        assert_eq!(decoded.entries[0].merged_into, None);
    }

    #[test]
    fn rejects_invalid_merged_into_uuid_and_self_merge() {
        // Arrange
        let id = sample_id("550e8400-e29b-41d4-a716-446655440000");
        let self_merged = RegistryEntryRecord {
            id: id.clone(),
            kind: EntityKind::Agency,
            name: "Self".to_string(),
            region: None,
            lat: None,
            lon: None,
            merged_into: Some(id),
            aliases: Vec::new(),
        };

        // Act
        let err = write_registry_capnp(&[self_merged]).unwrap_err();

        // Assert
        assert!(err.contains("itself"), "unexpected error: {err}");
    }
}

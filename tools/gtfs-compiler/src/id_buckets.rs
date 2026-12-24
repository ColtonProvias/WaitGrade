//! Deterministic 64-bucket ID partitioning (`v1/ids/<00..3f>.json`) and compact
//! site metadata (`v1/meta.json`) emission for atomic R2 publishes.

use std::collections::BTreeMap;

use serde::Serialize;
use waitgrade_core::entity_id::decode_entity_id;
use waitgrade_core::shard_io::SHARD_SCHEMA_VERSION;
use waitgrade_core::transfer_graph_io::TRANSFER_GRAPH_SCHEMA_VERSION;
use waitgrade_core::transfer_policy::SPEC_VERSION;
use waitgrade_core::types::{DisplayGrade, DistanceTier, ModeCode, ServiceDates, SourceKind};

use crate::config::{FeedStopValue, RegionId};

pub const ID_BUCKET_COUNT: usize = 64;
pub const META_SCHEMA_VERSION: u8 = 1;
pub const ID_BUCKET_SCHEMA_VERSION: u8 = 1;
pub const META_MAX_BYTES: usize = 51_200;
pub const ID_BUCKET_MAX_BYTES: usize = 500 * 1024;

const FNV1A_OFFSET_BASIS: u32 = 0x811c_9dc5;
const FNV1A_PRIME: u32 = 0x0100_0193;

/// Computes the deterministic bucket index (`0..64`) for a canonical entity ID, slug, or alias.
///
/// Canonical 26-char lowercase Crockford Base32 UUIDv4 values use their top 6 bits (`bytes[0] >> 2`).
/// All other inputs use the lower 6 bits of 32-bit FNV-1a over the trimmed, ASCII-lowercased UTF-8 bytes.
pub fn id_bucket_index(raw: &str) -> u8 {
    let clean = raw.trim().to_ascii_lowercase();
    if let Ok(bytes) = decode_entity_id(&clean) {
        return bytes[0] >> 2;
    }
    let mut hash: u32 = FNV1A_OFFSET_BASIS;
    for &b in clean.as_bytes() {
        hash ^= u32::from(b);
        hash = hash.wrapping_mul(FNV1A_PRIME);
    }
    (hash & 0x3f) as u8
}

/// Formats the deterministic bucket index as a 2-character lowercase hex string (`"00"`..`"3f"`).
pub fn id_bucket_hex(raw: &str) -> String {
    format!("{:02x}", id_bucket_index(raw))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SiteIndexStationOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub code: String,
    pub slug: String,
    pub name: String,
    pub city: String,
    pub city_slug: String,
    pub location: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    pub services: Vec<String>,
    pub source_kind: SourceKind,
    pub modes: Vec<ModeCode>,
    pub destination_count: usize,
    pub weekday_trips: usize,
    pub weekend_trips: usize,
    pub feeds: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_stops: Option<BTreeMap<String, FeedStopValue>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aliases: Option<Vec<String>>,
    pub is_featured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wd_grade: Option<DisplayGrade>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub we_grade: Option<DisplayGrade>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SiteIndexTripOut {
    pub trip_slug: String,
    pub origin_code: String,
    pub origin_slug: String,
    pub origin_name: String,
    pub dest_code: String,
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fastest_dur_min: Option<f64>,
    pub tier: DistanceTier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    pub wd_grade: DisplayGrade,
    pub we_grade: DisplayGrade,
    pub operators: Vec<String>,
    pub has_tiers: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexAgencyEntryOut {
    pub feed_id: String,
    pub aliases: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexLineEntryOut {
    pub feed_id: String,
    pub line_slug: String,
    pub agency_id: String,
    pub aliases: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexOut {
    pub schema_version: u8,
    pub agencies: BTreeMap<String, EntityIndexAgencyEntryOut>,
    pub agency_aliases: BTreeMap<String, String>,
    pub lines: BTreeMap<String, EntityIndexLineEntryOut>,
    pub line_aliases: BTreeMap<String, String>,
}

#[inline]
fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationImportanceEntryOut {
    #[serde(skip_serializing_if = "is_false")]
    pub is_featured: bool,
    pub service_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FeedMetaEntry {
    pub name: String,
    pub dates: ServiceDates,
    pub stop_count: usize,
    pub trip_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<ModeCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terms_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribution_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_disclaimer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_kind: Option<String>,
}

/// Compact runtime-only projection of [`FeedMetaEntry`] written into `v1/meta.json`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlimFeedMetaEntryOut<'a> {
    pub name: &'a str,
    pub dates: &'a ServiceDates,
    pub stop_count: usize,
    pub trip_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<ModeCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_kind: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_name: Option<&'a str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteMetaOut<'a, C> {
    pub meta_schema_version: u8,
    pub schema_version: u16,
    pub transfer_graph_schema_version: u16,
    pub spec_version: &'static str,
    pub generated_at: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_sha256: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zip_sha256: Option<&'a str>,
    pub id_bucket_count: usize,
    pub station_count: usize,
    pub feed_meta: BTreeMap<&'a str, SlimFeedMetaEntryOut<'a>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub curated_meta: &'a Vec<C>,
    pub feed_graph: &'a BTreeMap<String, Vec<String>>,
    pub featured_trip_keys: Vec<String>,
    pub station_importance: BTreeMap<String, StationImportanceEntryOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IdBucketOut<'a> {
    pub schema_version: u8,
    pub bucket: String,
    pub stations: BTreeMap<&'a str, &'a SiteIndexStationOut>,
    pub station_aliases: BTreeMap<String, String>,
    pub agencies: BTreeMap<&'a str, &'a EntityIndexAgencyEntryOut>,
    pub agency_aliases: BTreeMap<String, String>,
    pub lines: BTreeMap<&'a str, &'a EntityIndexLineEntryOut>,
    pub line_aliases: BTreeMap<String, String>,
}

pub(crate) struct IdBucketBuildInput<'a, C> {
    pub generated_at: &'a str,
    pub content_sha256: Option<&'a str>,
    pub zip_sha256: Option<&'a str>,
    pub feed_meta: &'a BTreeMap<String, FeedMetaEntry>,
    pub curated_meta: &'a Vec<C>,
    pub feed_graph: &'a BTreeMap<String, Vec<String>>,
    pub stations: &'a [SiteIndexStationOut],
    pub featured_trips: &'a [SiteIndexTripOut],
    pub entity_index: &'a EntityIndexOut,
}

fn build_meta<'a, C>(input: &IdBucketBuildInput<'a, C>) -> SiteMetaOut<'a, C> {
    let featured_trip_keys = input
        .featured_trips
        .iter()
        .map(|tr| format!("{}__{}", tr.origin_slug, tr.dest_slug))
        .collect();

    let feed_meta = input
        .feed_meta
        .iter()
        .map(|(id, f)| {
            (
                id.as_str(),
                SlimFeedMetaEntryOut {
                    name: &f.name,
                    dates: &f.dates,
                    stop_count: f.stop_count,
                    trip_count: f.trip_count,
                    region: f.region,
                    mode: f.mode,
                    feed_kind: f.feed_kind.as_deref(),
                    agency_name: f.agency_name.as_deref(),
                },
            )
        })
        .collect();

    let mut station_importance = BTreeMap::new();
    for st in input.stations {
        let service_count = st.services.len();
        if st.is_featured || service_count >= 2 {
            station_importance.insert(
                st.slug.clone(),
                StationImportanceEntryOut {
                    is_featured: st.is_featured,
                    service_count,
                },
            );
        }
    }

    SiteMetaOut {
        meta_schema_version: META_SCHEMA_VERSION,
        schema_version: SHARD_SCHEMA_VERSION,
        transfer_graph_schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        spec_version: SPEC_VERSION,
        generated_at: input.generated_at,
        content_sha256: input.content_sha256,
        zip_sha256: input.zip_sha256,
        id_bucket_count: ID_BUCKET_COUNT,
        station_count: input.stations.len(),
        feed_meta,
        curated_meta: input.curated_meta,
        feed_graph: input.feed_graph,
        featured_trip_keys,
        station_importance,
    }
}

fn build_buckets<'a, C>(input: &IdBucketBuildInput<'a, C>) -> Vec<IdBucketOut<'a>> {
    let mut buckets: Vec<IdBucketOut<'a>> = (0..ID_BUCKET_COUNT)
        .map(|i| IdBucketOut {
            schema_version: ID_BUCKET_SCHEMA_VERSION,
            bucket: format!("{i:02x}"),
            stations: BTreeMap::new(),
            station_aliases: BTreeMap::new(),
            agencies: BTreeMap::new(),
            agency_aliases: BTreeMap::new(),
            lines: BTreeMap::new(),
            line_aliases: BTreeMap::new(),
        })
        .collect();

    for st in input.stations {
        let slug = st.slug.as_str();
        let st_idx = id_bucket_index(slug) as usize;
        buckets[st_idx].stations.insert(slug, st);

        if let Some(aliases) = st.aliases.as_deref() {
            for raw_alias in aliases {
                let alias = raw_alias.trim().to_ascii_lowercase();
                if alias.is_empty() || alias == slug {
                    continue;
                }
                let a_idx = id_bucket_index(&alias) as usize;
                buckets[a_idx]
                    .station_aliases
                    .entry(alias)
                    .or_insert_with(|| slug.to_string());
            }
        }
        if let Some(raw_id) = st.id.as_deref() {
            let id_key = raw_id.trim().to_ascii_lowercase();
            if !id_key.is_empty() && id_key != slug {
                let id_idx = id_bucket_index(&id_key) as usize;
                buckets[id_idx]
                    .station_aliases
                    .entry(id_key)
                    .or_insert_with(|| slug.to_string());
            }
        }
    }

    for (raw_alias, entity_id) in &input.entity_index.agency_aliases {
        let alias = raw_alias.trim().to_ascii_lowercase();
        if alias.is_empty() {
            continue;
        }
        let a_idx = id_bucket_index(&alias) as usize;
        buckets[a_idx]
            .agency_aliases
            .entry(alias)
            .or_insert_with(|| entity_id.clone());
    }
    for (entity_id, agency) in &input.entity_index.agencies {
        let e_idx = id_bucket_index(entity_id) as usize;
        buckets[e_idx].agencies.insert(entity_id.as_str(), agency);

        let feed_alias = agency.feed_id.trim().to_ascii_lowercase();
        if !feed_alias.is_empty() {
            let a_idx = id_bucket_index(&feed_alias) as usize;
            buckets[a_idx]
                .agency_aliases
                .entry(feed_alias)
                .or_insert_with(|| entity_id.clone());
        }
    }

    for (raw_alias, entity_id) in &input.entity_index.line_aliases {
        let alias = raw_alias.trim().to_ascii_lowercase();
        if alias.is_empty() {
            continue;
        }
        let a_idx = id_bucket_index(&alias) as usize;
        buckets[a_idx]
            .line_aliases
            .entry(alias)
            .or_insert_with(|| entity_id.clone());
    }
    for (entity_id, line) in &input.entity_index.lines {
        let e_idx = id_bucket_index(entity_id) as usize;
        buckets[e_idx].lines.insert(entity_id.as_str(), line);

        let line_alias = format!("{}/{}", line.feed_id, line.line_slug)
            .trim()
            .to_ascii_lowercase();
        if !line_alias.is_empty() {
            let a_idx = id_bucket_index(&line_alias) as usize;
            buckets[a_idx]
                .line_aliases
                .entry(line_alias)
                .or_insert_with(|| entity_id.clone());
        }
    }

    buckets
}

/// Serializes and writes `meta.json` and all 64 `ids/<00..3f>.json` files using the caller's
/// JSON serializer and bounded file writer.
pub(crate) fn write_meta_and_id_buckets<C, Ser, WriteFn>(
    input: &IdBucketBuildInput<'_, C>,
    serialize_json: Ser,
    write_json: &mut WriteFn,
) -> Result<(), String>
where
    C: Serialize,
    Ser: Fn(&serde_json::Value) -> Result<Vec<u8>, String>,
    WriteFn: FnMut(&str, &[u8], usize) -> Result<(), String>,
{
    let meta = build_meta(input);
    let meta_val = serde_json::to_value(&meta).map_err(|e| format!("serialize meta.json: {e}"))?;
    let meta_bytes = serialize_json(&meta_val)?;
    if meta_bytes.len() > META_MAX_BYTES {
        let mut parts = Vec::new();
        if let Some(obj) = meta_val.as_object() {
            for (k, v) in obj {
                let sz = serialize_json(v).map(|b| b.len()).unwrap_or(0);
                parts.push(format!("{k}={sz}"));
            }
        }
        return Err(format!(
            "Shard meta.json exceeds {} KB cap ({} bytes): {}",
            META_MAX_BYTES / 1024,
            meta_bytes.len(),
            parts.join(", ")
        ));
    }
    write_json("meta.json", &meta_bytes, META_MAX_BYTES)?;

    let buckets = build_buckets(input);
    for bucket in &buckets {
        let rel = format!("ids/{}.json", bucket.bucket);
        let val = serde_json::to_value(bucket).map_err(|e| format!("serialize {rel}: {e}"))?;
        let bytes = serialize_json(&val)?;
        write_json(&rel, &bytes, ID_BUCKET_MAX_BYTES)?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use waitgrade_core::entity_id::{encode_entity_id, parse_uuid_hyphenated};

    #[test]
    fn shared_id_bucket_vectors_match_contract() {
        let uuid_vectors = [
            ("00000000-0000-4000-8000-000000000000", "00"),
            ("ff000000-0000-4000-8000-000000000000", "3f"),
            ("ab000000-0000-4000-8000-000000000000", "2a"),
        ];
        for (uuid_str, expected_hex) in uuid_vectors {
            let bytes = parse_uuid_hyphenated(uuid_str).expect("valid UUIDv4");
            let entity_id = encode_entity_id(bytes);
            assert_eq!(id_bucket_hex(&entity_id), expected_hex, "uuid={uuid_str}");
            assert_eq!(
                id_bucket_hex(&format!("  {}  ", entity_id.to_ascii_uppercase())),
                expected_hex,
                "trimmed+lowercased uuid={uuid_str}"
            );
        }

        let legacy_vectors = [
            ("ussjc-snv", "29"),
            ("ussfo-mlbr", "29"),
            ("caltrain", "07"),
            ("caltrain/mainline", "17"),
            ("redwood city", "1c"),
            ("東京", "2f"),
        ];
        for (raw, expected_hex) in legacy_vectors {
            let idx = id_bucket_index(raw);
            assert!(idx < ID_BUCKET_COUNT as u8, "out of range for {raw}");
            let hex = id_bucket_hex(raw);
            assert_eq!(hex, expected_hex, "bucket mismatch for {raw}");
            assert_eq!(
                id_bucket_hex(&format!("  {}  ", raw.to_ascii_uppercase())),
                hex,
                "normalization invariance for {raw}"
            );
        }
    }

    #[test]
    fn compiled_meta_and_id_buckets_match_legacy_indexes() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(|p| p.parent())
            .expect("repo root");
        let v1_dir = root.join("public").join("data").join("v1");
        let meta_path = v1_dir.join("meta.json");
        let index_path = v1_dir.join("index.json");
        let entity_index_path = v1_dir.join("entity-index.json");
        if !meta_path.is_file() || !index_path.is_file() || !entity_index_path.is_file() {
            if std::env::var("WAITGRADE_REQUIRE_SNAPSHOTS").as_deref() == Ok("1") {
                panic!("missing compiled v1 outputs under {}", v1_dir.display());
            }
            return;
        }

        let meta_bytes = std::fs::read(&meta_path).expect("read meta.json");
        assert!(
            meta_bytes.len() < META_MAX_BYTES,
            "meta.json is {} bytes (hard cap < {META_MAX_BYTES})",
            meta_bytes.len()
        );
        let meta: serde_json::Value = serde_json::from_slice(&meta_bytes).expect("parse meta.json");
        let index: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&index_path).expect("read index.json"))
                .expect("parse index.json");
        let entity_index: serde_json::Value = serde_json::from_slice(
            &std::fs::read(&entity_index_path).expect("read entity-index.json"),
        )
        .expect("parse entity-index.json");

        assert_eq!(meta["metaSchemaVersion"], 1);
        assert_eq!(meta["schemaVersion"], SHARD_SCHEMA_VERSION);
        assert_eq!(
            meta["transferGraphSchemaVersion"],
            TRANSFER_GRAPH_SCHEMA_VERSION
        );
        assert_eq!(meta["specVersion"], SPEC_VERSION);
        assert_eq!(meta["idBucketCount"], ID_BUCKET_COUNT);
        let stations = index["stations"].as_array().expect("index.stations array");
        assert_eq!(meta["stationCount"], stations.len());

        let importance = meta["stationImportance"]
            .as_object()
            .expect("stationImportance object");
        for (slug, entry) in importance {
            let is_featured = entry
                .get("isFeatured")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let service_count = entry["serviceCount"].as_u64().expect("serviceCount");
            assert!(
                is_featured || service_count >= 2,
                "stationImportance unexpectedly included {slug}"
            );
        }

        let mut bucket_station_count = 0usize;
        let mut bucket_agency_count = 0usize;
        let mut bucket_line_count = 0usize;
        for i in 0..ID_BUCKET_COUNT {
            let expected_bucket = format!("{i:02x}");
            let b_path = v1_dir.join("ids").join(format!("{expected_bucket}.json"));
            let b: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&b_path).expect("read bucket"))
                    .expect("parse bucket");
            assert_eq!(b["schemaVersion"], 1);
            assert_eq!(b["bucket"], expected_bucket);
            bucket_station_count += b["stations"].as_object().expect("stations").len();
            bucket_agency_count += b["agencies"].as_object().expect("agencies").len();
            bucket_line_count += b["lines"].as_object().expect("lines").len();
        }
        assert_eq!(bucket_station_count, stations.len());
        assert_eq!(
            bucket_agency_count,
            entity_index["agencies"]
                .as_object()
                .expect("agencies")
                .len()
        );
        assert_eq!(
            bucket_line_count,
            entity_index["lines"].as_object().expect("lines").len()
        );
    }
}

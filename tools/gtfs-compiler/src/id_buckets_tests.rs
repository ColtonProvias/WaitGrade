//! Unit and snapshot parity tests for deterministic 64-bucket ID partitioning and `meta.json`.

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
    let entity_index: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&entity_index_path).expect("read entity-index.json"))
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
    let transfer_regions: Vec<&str> = meta["transferRegions"]
        .as_array()
        .expect("meta.transferRegions array")
        .iter()
        .map(|v| v.as_str().expect("transfer region string"))
        .collect();
    assert!(
        !transfer_regions.is_empty(),
        "expected non-empty transferRegions"
    );
    for region_key in &transfer_regions {
        let p = v1_dir
            .join("transfers")
            .join(format!("{region_key}.capnp.bin"));
        assert!(
            p.is_file(),
            "missing regional transfer file {}",
            p.display()
        );
    }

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

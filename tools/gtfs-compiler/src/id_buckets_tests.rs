//! Unit and snapshot parity tests for deterministic 64-bucket ID partitioning and `meta.json`.

use super::*;
use waitgrade_core::entity_id::{encode_entity_id, parse_uuid_hyphenated};

#[test]
fn shared_id_bucket_vectors_match_contract() {
    let uuid_vectors: &[(&str, &[(usize, &str)])] = &[
        (
            "00000000-0000-4000-8000-000000000000",
            &[(64, "00"), (256, "00"), (1024, "000"), (4096, "000")],
        ),
        (
            "ff000000-0000-4000-8000-000000000000",
            &[(64, "3f"), (256, "ff"), (1024, "3fc"), (4096, "ff0")],
        ),
        (
            "ab000000-0000-4000-8000-000000000000",
            &[(64, "2a"), (256, "ab"), (1024, "2ac"), (4096, "ab0")],
        ),
        (
            "abcdef01-2345-4678-89ab-cdef01234567",
            &[(64, "2a"), (256, "ab"), (1024, "2af"), (4096, "abc")],
        ),
    ];
    for &(uuid_str, expected_by_count) in uuid_vectors {
        let bytes = parse_uuid_hyphenated(uuid_str).expect("valid UUIDv4");
        let entity_id = encode_entity_id(bytes);
        for &(count, expected_hex) in expected_by_count {
            assert_eq!(
                id_bucket_hex_for_count(&entity_id, count).expect("bucket hex"),
                expected_hex,
                "uuid={uuid_str} count={count}"
            );
            assert_eq!(
                id_bucket_hex_for_count(&format!("  {}  ", entity_id.to_ascii_uppercase()), count)
                    .expect("normalized bucket hex"),
                expected_hex,
                "trimmed+lowercased uuid={uuid_str} count={count}"
            );
        }
    }

    let legacy_vectors = [
        ("ussjc-snv", "29"),
        ("ussfo-mlbr", "29"),
        ("caltrain", "07"),
        ("caltrain/mainline", "17"),
        ("redwood city", "1c"),
        ("東京", "2f"),
    ];
    for (raw, expected_64_hex) in legacy_vectors {
        assert_eq!(
            id_bucket_hex_for_count(raw, LEGACY_ID_BUCKET_COUNT).expect("legacy 64"),
            expected_64_hex,
            "legacy 64-bucket mismatch for {raw}"
        );
        for count in [64, 256, 1024, 4096] {
            let idx = id_bucket_index_for_count(raw, count).expect("bucket index");
            assert!(idx < count, "out of range for {raw} count={count}");
            let hex = id_bucket_hex_for_count(raw, count).expect("bucket hex");
            assert_eq!(hex.len(), id_bucket_hex_width(count).expect("hex width"));
            assert_eq!(
                id_bucket_hex_for_count(&format!("  {}  ", raw.to_ascii_uppercase()), count)
                    .expect("normalized bucket hex"),
                hex,
                "normalization invariance for {raw} count={count}"
            );
        }
    }

    assert_eq!(select_id_bucket_count(0), 256);
    assert_eq!(select_id_bucket_count(60_000), 256);
    assert_eq!(select_id_bucket_count(60_001), 1024);
    assert_eq!(select_id_bucket_count(240_000), 1024);
    assert_eq!(select_id_bucket_count(240_001), 4096);
    assert_eq!(select_id_bucket_count(500_000), 4096);
    assert!(!is_valid_id_bucket_count(32));
    assert!(!is_valid_id_bucket_count(100));
    assert!(!is_valid_id_bucket_count(8192));
    assert!(id_bucket_prefix_bits(100).is_err());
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
        meta_bytes.len() <= META_MAX_BYTES,
        "meta.json is {} bytes (expected <= {} after sidecar split)",
        meta_bytes.len(),
        META_MAX_BYTES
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
    let bucket_count = meta["idBucketCount"].as_u64().expect("meta.idBucketCount") as usize;
    assert!(is_valid_id_bucket_count(bucket_count));
    let hex_width = id_bucket_hex_width(bucket_count).expect("hex width");
    assert!(meta.get("stationImportance").is_none());
    assert!(meta.get("featuredTripKeys").is_none());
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

    let importance_bytes =
        std::fs::read(v1_dir.join("station-importance.json")).expect("read station-importance");
    assert!(importance_bytes.len() <= STATION_IMPORTANCE_MAX_BYTES);
    let importance_file: serde_json::Value =
        serde_json::from_slice(&importance_bytes).expect("parse station-importance.json");
    assert_eq!(
        importance_file["schemaVersion"],
        STATION_IMPORTANCE_SCHEMA_VERSION
    );
    let importance = importance_file["stations"]
        .as_object()
        .expect("station-importance.stations object");
    for (slug, entry) in importance {
        let is_featured = entry
            .get("isFeatured")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let service_count = entry["serviceCount"].as_u64().expect("serviceCount");
        assert!(
            is_featured || service_count >= 2,
            "station-importance unexpectedly included {slug}"
        );
    }

    let featured_bytes =
        std::fs::read(v1_dir.join("featured-trips.json")).expect("read featured-trips.json");
    assert!(featured_bytes.len() <= FEATURED_TRIPS_MAX_BYTES);
    let featured_file: serde_json::Value =
        serde_json::from_slice(&featured_bytes).expect("parse featured-trips.json");
    assert_eq!(
        featured_file["schemaVersion"],
        FEATURED_TRIPS_SCHEMA_VERSION
    );
    let featured_keys: Vec<&str> = featured_file["keys"]
        .as_array()
        .expect("featured-trips.keys array")
        .iter()
        .map(|k| k.as_str().expect("featured trip key string"))
        .collect();
    let expected_featured_keys: Vec<String> = index["featuredTrips"]
        .as_array()
        .expect("index.featuredTrips")
        .iter()
        .map(|t| {
            format!(
                "{}__{}",
                t["originSlug"].as_str().expect("originSlug"),
                t["destSlug"].as_str().expect("destSlug")
            )
        })
        .collect();
    assert_eq!(featured_keys, expected_featured_keys);

    let mut bucket_station_count = 0usize;
    let mut bucket_agency_count = 0usize;
    let mut bucket_line_count = 0usize;
    for i in 0..bucket_count {
        let expected_bucket = format!("{i:0hex_width$x}");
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

#[test]
fn write_meta_and_id_buckets_splits_sidecars_cleanly() {
    struct TempDirGuard(std::path::PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    let tmp = std::env::temp_dir().join(format!("waitgrade-id-buckets-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    let _guard = TempDirGuard(tmp.clone());
    std::fs::create_dir_all(tmp.join("ids")).expect("create temp ids dir");

    let make_station =
        |code: &str, slug: &str, services: &[&str], is_featured: bool| SiteIndexStationOut {
            id: None,
            code: code.to_string(),
            slug: slug.to_string(),
            name: slug.to_string(),
            city: "Bay Area".to_string(),
            city_slug: "usbay".to_string(),
            location: "Bay Area, CA".to_string(),
            region: None,
            services: services.iter().map(|s| (*s).to_string()).collect(),
            source_kind: SourceKind::Gtfs,
            modes: vec![ModeCode::Rail],
            destination_count: 1,
            weekday_trips: 100,
            weekend_trips: 80,
            feeds: vec!["caltrain".to_string()],
            feed_stops: None,
            aliases: None,
            is_featured,
            wd_grade: None,
            wd_247: false,
            we_grade: None,
            we_247: false,
        };

    let stations = vec![
        make_station("USSFO-SF", "sf-featured", &["Caltrain"], true),
        make_station("01234567", "auto-merged-two", &["A", "B"], false),
        make_station("USSJC-DIR", "crosswalk-two", &["A", "B"], false),
        make_station("01234568", "three-svc", &["A", "B", "C"], false),
    ];
    let featured_trips = vec![SiteIndexTripOut {
        trip_slug: "sf-to-dir".to_string(),
        origin_code: "USSFO-SF".to_string(),
        origin_slug: "sf-featured".to_string(),
        origin_name: "SF".to_string(),
        dest_code: "USSJC-DIR".to_string(),
        dest_slug: "crosswalk-two".to_string(),
        dest_name: "Diridon".to_string(),
        distance_km: 75.0,
        fastest_dur_min: Some(60.0),
        tier: DistanceTier::Regional,
        region: None,
        wd_grade: DisplayGrade::B,
        wd_247: false,
        we_grade: DisplayGrade::C,
        we_247: false,
        operators: vec!["caltrain".to_string()],
        has_tiers: false,
    }];
    let entity_index = EntityIndexOut {
        schema_version: 1,
        agencies: BTreeMap::new(),
        agency_aliases: BTreeMap::new(),
        lines: BTreeMap::new(),
        line_aliases: BTreeMap::new(),
        locations: BTreeMap::new(),
        location_aliases: BTreeMap::new(),
    };
    let feed_meta = BTreeMap::new();
    let curated_meta: Vec<serde_json::Value> = Vec::new();
    let feed_graph = BTreeMap::new();
    let transfer_regions = vec!["bay-area".to_string()];

    let input = IdBucketBuildInput {
        generated_at: "2026-12-27T00:00:00Z",
        content_sha256: Some("abc123"),
        zip_sha256: None,
        transfer_regions: &transfer_regions,
        feed_meta: &feed_meta,
        curated_meta: &curated_meta,
        feed_graph: &feed_graph,
        stations: &stations,
        featured_trips: &featured_trips,
        entity_index: &entity_index,
    };

    let sizes = write_meta_and_id_buckets(&input, &tmp).expect("write meta and sidecars");
    assert_eq!(sizes.len(), ID_BUCKET_COUNT + 3);

    let meta: serde_json::Value =
        serde_json::from_slice(&std::fs::read(tmp.join("meta.json")).expect("read meta"))
            .expect("parse meta");
    assert_eq!(meta["idBucketCount"], 256);
    assert_eq!(meta["idBucketPrefixBits"], 8);
    assert!(meta.get("stationImportance").is_none());
    assert!(meta.get("featuredTripKeys").is_none());

    let imp: serde_json::Value = serde_json::from_slice(
        &std::fs::read(tmp.join("station-importance.json")).expect("read station-importance"),
    )
    .expect("parse station-importance");
    assert_eq!(imp["schemaVersion"], 1);
    let imp_stations = imp["stations"].as_object().expect("stations object");
    assert_eq!(imp_stations.len(), 3);
    assert!(imp_stations.contains_key("sf-featured"));
    assert!(imp_stations.contains_key("crosswalk-two"));
    assert!(imp_stations.contains_key("three-svc"));
    assert!(!imp_stations.contains_key("auto-merged-two"));

    let ft: serde_json::Value = serde_json::from_slice(
        &std::fs::read(tmp.join("featured-trips.json")).expect("read featured-trips"),
    )
    .expect("parse featured-trips");
    assert_eq!(ft["schemaVersion"], 1);
    assert_eq!(
        ft["keys"],
        serde_json::json!(["sf-featured__crosswalk-two"])
    );

    let _ = std::fs::remove_dir_all(&tmp);
}

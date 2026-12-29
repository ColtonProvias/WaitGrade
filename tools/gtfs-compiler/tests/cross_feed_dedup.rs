//! Regression tests for cross-feed rail station deduplication, umlaut/diacritic
//! normalization, append-only retired-UUID redirects, and compiled EU snapshots.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashSet;
use std::fs;
use std::path::Path;

use indexmap::IndexMap;
use serde_json::{json, Value};
use waitgrade_core::entity_id::{encode_entity_id, parse_uuid_hyphenated};
use waitgrade_core::shard_io::write_shard_capnp;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::config::{
    CrosswalkStationConfig, FeedDataConfig, FeedStopValue, LoadedDataConfig, RegionDataConfig,
    RegionId, RegionMetaConfig,
};
use gtfs_compiler::cross_feed_dedup::{
    cross_feed_station_names_match, normalize_station_name_for_cross_feed,
};
use gtfs_compiler::id_buckets::id_bucket_hex;
use gtfs_compiler::registry::{
    normalize_station_name_for_match, verify_monotonic_extension, AliasNamespace, EntityAlias,
    EntityKind, EntityRegistry, RegistryRecord,
};

fn sample_id(hex: &str) -> String {
    encode_entity_id(parse_uuid_hyphenated(hex).expect("valid hex uuid"))
}

fn make_feed_cfg(
    id: &str,
    name: &str,
    mode: ModeCode,
    region: &str,
    city: &str,
    locode: &str,
) -> FeedDataConfig {
    let mode_str = match mode {
        ModeCode::Hsr => "HSR",
        ModeCode::Rail => "RAIL",
        ModeCode::Bus => "BUS",
        _ => "METRO",
    };
    serde_json::from_value(json!({
        "id": id,
        "agency": id,
        "file": format!("{id}.zip"),
        "name": name,
        "mode": mode_str,
        "region": region,
        "defaultCity": city,
        "defaultLocode": locode,
        "tzOffsetMin": 60,
        "railOnly": mode != ModeCode::Bus,
        "autoIndexRail": true,
        "defaultAllowTransfers": true,
        "defaultServiceClass": "regional",
        "agencyName": name,
        "agencyUrl": "https://example.org",
        "termsUrl": "https://example.org/terms",
        "licenseName": "CC BY 4.0",
        "attributionText": format!("Data provided by {name}."),
        "feedKind": "gtfs-static-regular",
        "coverage": {"includedSummary": "", "excludedSummary": ""}
    }))
    .unwrap()
}

fn write_shard(
    dir: &Path,
    feed_id: &str,
    name: &str,
    mode: ModeCode,
    stops: Vec<(&str, &str, f64, f64)>,
) {
    fs::create_dir_all(dir).unwrap();
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode: mode,
        allow_transfers: true,
        tz_offset_min: 60,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: stops
            .into_iter()
            .map(|(id, nm, lat, lon)| FeedStopRecord {
                id: id.to_string(),
                code: None,
                slug: String::new(),
                name: nm.to_string(),
                lat,
                lon,
                tz_offset_min: None,
            })
            .collect(),
        routes: vec![FeedRouteRecord {
            id: "R1".to_string(),
            short_name: "IC".to_string(),
            long_name: "InterCity".to_string(),
            mode,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("ic".to_string()),
            display_short_name: Some("IC".to_string()),
            display_long_name: None,
            color: Some("#0066CC".to_string()),
            text_color: Some("#FFFFFF".to_string()),
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 25.0]],
        weekday: (0..4)
            .map(|k| CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 360.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            })
            .collect(),
        saturday: vec![],
        sunday: vec![],
        transfers: Vec::new(),
    };
    let bytes = write_shard_capnp(&shard).unwrap();
    fs::write(dir.join(format!("{feed_id}.schedule.capnp.bin")), bytes).unwrap();
}

fn base_config(
    feeds: Vec<FeedDataConfig>,
    ch_crosswalks: Vec<CrosswalkStationConfig>,
) -> LoadedDataConfig {
    let ch = RegionId::parse("switzerland").unwrap();
    let fr = RegionId::parse("france").unwrap();
    let de = RegionId::parse("germany").unwrap();
    let mut region_meta = IndexMap::new();
    for (r, label, country, order) in [
        (&ch, "Switzerland", "CH", 1),
        (&fr, "France", "FR", 2),
        (&de, "Germany", "DE", 3),
    ] {
        region_meta.insert(
            r.clone(),
            RegionMetaConfig {
                label: label.into(),
                country: country.into(),
                order,
            },
        );
    }
    let mut city_locode_map = IndexMap::new();
    for (city, code) in [
        ("Zurich, Switzerland", "CHZRH"),
        ("Basel, Switzerland", "CHBSL"),
        ("Paris, France", "FRPAR"),
        ("Berlin, Germany", "DEBER"),
        ("Stuttgart, Germany", "DESTR"),
    ] {
        city_locode_map.insert(city.into(), code.into());
    }
    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        city_rollup_rules: Default::default(),
        country_fallback_cities: vec!["Switzerland".into(), "France".into(), "Germany".into()],
        feeds,
        regions: vec![
            RegionDataConfig {
                region: ch,
                crosswalks: ch_crosswalks,
                station_overrides: None,
                featured_trips: vec![],
            },
            RegionDataConfig {
                region: fr,
                crosswalks: vec![],
                station_overrides: None,
                featured_trips: vec![],
            },
            RegionDataConfig {
                region: de,
                crosswalks: vec![],
                station_overrides: None,
                featured_trips: vec![],
            },
        ],
        curated: vec![],
        transfers: vec![],
        agencies: Vec::new(),
    }
}

fn compile_to(cfg: &LoadedDataConfig, shards_dir: &Path, out_dir: &Path, reg_path: &Path) {
    run_compile_with_registry(
        cfg,
        CompileInput::FromShards(shards_dir),
        out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(reg_path),
            update_registry: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile synthetic fixture");
}

fn read_bucket_alias(out_dir: &Path, alias: &str) -> Option<String> {
    let path = out_dir.join(format!("ids/{}.json", id_bucket_hex(alias)));
    let doc: Value = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    doc["stationAliases"][alias.to_ascii_lowercase()]
        .as_str()
        .map(str::to_string)
}

#[test]
fn cross_feed_name_normalization_handles_umlauts_diacritics_and_cjk() {
    for (a, b) in [
        ("Zürich HB", "Zuerich HB"),
        ("Zürich HB", "Zurich HB"),
        ("Zuerich HB", "Zurich HB"),
        ("München Hbf", "Muenchen Hbf"),
        ("Köln Hbf", "Koeln Hbf"),
        ("Berlin Südkreuz", "Berlin Suedkreuz"),
        ("Friedrichstraße", "Friedrichstrasse"),
        ("Lyon Part-Dieu", "Lyon Part Dieu"),
        ("Lille-Europe", "Lille Europe"),
        ("Genève-Aéroport", "Geneve-Aeroport"),
    ] {
        assert!(cross_feed_station_names_match(a, b), "{a} should match {b}");
    }
    assert!(!cross_feed_station_names_match("新宿", "新宿三丁目"));
    assert_eq!(normalize_station_name_for_cross_feed("新宿"), "新宿");
    assert_ne!(
        normalize_station_name_for_match("Zürich HB"),
        normalize_station_name_for_match("Zuerich HB")
    );
}

#[test]
fn crosswalk_merge_preserves_monotonicity_and_redirects_retired_uuid() {
    let tmp = std::env::temp_dir().join(format!("wg_cross_merge_{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let (shards_dir, out_dir) = (tmp.join("shards"), tmp.join("out"));
    fs::create_dir_all(&out_dir).unwrap();

    let ch_id = sample_id("11111111-1111-4111-8111-111111111111");
    let fr_retired_id = sample_id("22222222-2222-4222-8222-222222222222");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(RegistryRecord {
            id: ch_id.clone(),
            kind: EntityKind::Station,
            name: "Zürich HB".into(),
            region: Some(RegionId::parse("switzerland").unwrap()),
            lat: Some(47.37818),
            lon: Some(8.54021),
            merged_into: None,
            aliases: vec![
                EntityAlias {
                    namespace: AliasNamespace::UnlocodeStation,
                    value: "CHZRH-HB".into(),
                },
                EntityAlias {
                    namespace: AliasNamespace::GtfsStop,
                    value: "ch-sbb:Parentch:1:sloid:3000".into(),
                },
            ],
        })
        .unwrap();
    baseline
        .insert_record(RegistryRecord {
            id: fr_retired_id.clone(),
            kind: EntityKind::Station,
            name: "Zuerich HB".into(),
            region: Some(RegionId::parse("france").unwrap()),
            lat: Some(47.37817),
            lon: Some(8.54019),
            merged_into: None,
            aliases: vec![EntityAlias {
                namespace: AliasNamespace::GtfsStop,
                value: "fr-sncf:StopArea:OCE85030007".into(),
            }],
        })
        .unwrap();
    let reg_path = out_dir.join("registry.capnp.bin");
    baseline.save_capnp_atomic(&reg_path).unwrap();

    write_shard(
        &shards_dir,
        "ch-sbb",
        "SBB",
        ModeCode::Rail,
        vec![
            ("Parentch:1:sloid:3000", "Zürich HB", 47.37818, 8.54021),
            ("Parentch:1:sloid:10", "Basel SBB", 47.54741, 7.58956),
        ],
    );
    write_shard(
        &shards_dir,
        "fr-sncf",
        "SNCF",
        ModeCode::Hsr,
        vec![
            ("StopArea:OCE85030007", "Zuerich HB", 47.37817, 8.54019),
            (
                "StopArea:OCE87686006",
                "Paris Gare de Lyon",
                48.84484,
                2.37407,
            ),
        ],
    );

    let mut feed_stops = IndexMap::new();
    feed_stops.insert(
        "ch-sbb".into(),
        FeedStopValue::One("Parentch:1:sloid:3000".into()),
    );
    feed_stops.insert(
        "fr-sncf".into(),
        FeedStopValue::One("StopArea:OCE85030007".into()),
    );
    let cfg = base_config(
        vec![
            make_feed_cfg(
                "ch-sbb",
                "SBB",
                ModeCode::Rail,
                "switzerland",
                "Zurich, Switzerland",
                "CHZRH",
            ),
            make_feed_cfg(
                "fr-sncf",
                "SNCF",
                ModeCode::Hsr,
                "france",
                "Paris, France",
                "FRPAR",
            ),
        ],
        vec![CrosswalkStationConfig {
            code: "CHZRH-HB".into(),
            name: "Zürich HB".into(),
            city: Some("Zurich, Switzerland".into()),
            subtitle: None,
            region: Some(RegionId::parse("switzerland").unwrap()),
            aliases: Some(vec!["zurich hb".into()]),
            is_featured: Some(true),
            feed_stops,
        }],
    );

    compile_to(&cfg, &shards_dir, &out_dir, &reg_path);
    let (_, updated) = EntityRegistry::load_capnp_file(&reg_path).unwrap();
    verify_monotonic_extension(&baseline, &updated).expect("monotonicity must hold");

    let idx: Value =
        serde_json::from_str(&fs::read_to_string(out_dir.join("index.json")).unwrap()).unwrap();
    let matches: Vec<&Value> = idx["stations"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["code"] == "CHZRH-HB")
        .collect();
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0]["slug"], ch_id);
    assert_eq!(matches[0]["city"], "Zurich, Switzerland");
    assert_eq!(matches[0]["region"], "switzerland");
    let feeds: HashSet<&str> = matches[0]["feeds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(feeds.contains("ch-sbb") && feeds.contains("fr-sncf"));
    assert_eq!(
        read_bucket_alias(&out_dir, &fr_retired_id).as_deref(),
        Some(ch_id.as_str())
    );
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn auto_cross_feed_rail_dedup_respects_distance_mode_name_and_domestic_winner() {
    let tmp = std::env::temp_dir().join(format!("wg_cross_auto_{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let (shards_dir, out_dir) = (tmp.join("shards"), tmp.join("out"));
    fs::create_dir_all(&out_dir).unwrap();

    write_shard(
        &shards_dir,
        "ch-sbb",
        "SBB",
        ModeCode::Rail,
        vec![
            ("Parentch:1:sloid:3000", "Zürich HB", 47.37818, 8.54021),
            ("8500010", "Far Junction", 47.50000, 8.50000),
        ],
    );
    write_shard(
        &shards_dir,
        "fr-sncf",
        "SNCF",
        ModeCode::Hsr,
        vec![
            ("StopArea:OCE85030007", "Zuerich HB", 47.37817, 8.54019),
            ("StopArea:OCE8700010", "Far Junction", 47.50300, 8.50000),
        ],
    );
    write_shard(
        &shards_dir,
        "bus-local",
        "LocalBus",
        ModeCode::Bus,
        vec![
            ("B1", "Zürich HB", 47.37818, 8.54021),
            ("B2", "Other Stop", 47.38000, 8.54000),
        ],
    );

    let cfg = base_config(
        vec![
            make_feed_cfg(
                "bus-local",
                "LocalBus",
                ModeCode::Bus,
                "switzerland",
                "Zurich, Switzerland",
                "CHZRH",
            ),
            make_feed_cfg(
                "ch-sbb",
                "SBB",
                ModeCode::Rail,
                "switzerland",
                "Zurich, Switzerland",
                "CHZRH",
            ),
            make_feed_cfg(
                "fr-sncf",
                "SNCF",
                ModeCode::Hsr,
                "france",
                "Paris, France",
                "FRPAR",
            ),
        ],
        vec![],
    );
    compile_to(
        &cfg,
        &shards_dir,
        &out_dir,
        &out_dir.join("registry.capnp.bin"),
    );

    let idx: Value =
        serde_json::from_str(&fs::read_to_string(out_dir.join("index.json")).unwrap()).unwrap();
    let stations = idx["stations"].as_array().unwrap();
    let zurich_rail: Vec<&Value> = stations
        .iter()
        .filter(|s| {
            normalize_station_name_for_cross_feed(s["name"].as_str().unwrap_or("")) == "zurich hb"
                && s["modes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|m| m == "RAIL" || m == "HSR")
        })
        .collect();
    assert_eq!(
        zurich_rail.len(),
        1,
        "expected single merged Zürich HB rail station"
    );
    assert_eq!(
        zurich_rail[0]["region"], "switzerland",
        "domestic UIC feed must win"
    );
    let feeds: HashSet<&str> = zurich_rail[0]["feeds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(feeds.contains("ch-sbb") && feeds.contains("fr-sncf"));
    assert!(
        !feeds.contains("bus-local"),
        "bus-only stop must never auto-merge with rail"
    );
    assert_eq!(
        stations
            .iter()
            .filter(|s| s["name"] == "Far Junction")
            .count(),
        2
    );
    let _ = fs::remove_dir_all(&tmp);
}

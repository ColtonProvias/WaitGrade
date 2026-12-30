//! Integration contract tests for Wave 4 region normalization:
//! - `stationOverrides` applies display/featured metadata without a crosswalk stub.
//! - `featuredTrips` resolves `{ feed, stop }` endpoints identically to crosswalk codes.
//! - Optional `crosswalk.city` falls back to spatial city assignment.
//! - Replacing a single-feed crosswalk with `stationOverrides` preserves canonical UUID
//!   and legacy `unlocode_station` / `legacy_slug` aliases in `registry.capnp.bin`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use indexmap::IndexMap;
use serde_json::Value;
use waitgrade_core::types::{DefaultServiceClass, ModeCode};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::config::{
    CoverageSummaryConfig, CrosswalkStationConfig, FeaturedTripObject, FeedDataConfig,
    FeedStopValue, LoadedDataConfig, RegionDataConfig, RegionId, RegionMetaConfig,
    StationOverrideConfig, TripEndpoint,
};
use gtfs_compiler::registry::{diff_registries, AliasNamespace, EntityKind, EntityRegistry};

static NEXT_TMP_ID: AtomicU64 = AtomicU64::new(0);

fn make_temp_dir(label: &str) -> PathBuf {
    let seq = NEXT_TMP_ID.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "waitgrade-region-overrides-{label}-{}-{seq}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_de_zip() -> Vec<u8> {
    let stops_csv = "\
stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
BER_S,Berlin Hbf,52.525604,13.369075,1,
BER_P,Berlin Hbf,52.525604,13.369075,0,BER_S
MUC_S,Muenchen Hbf,48.14029,11.559602,1,
MUC_P,Muenchen Hbf,48.14029,11.559602,0,MUC_S
HAM_S,Hamburg Hbf,53.55274,10.006905,1,
HAM_P,Hamburg Hbf,53.55274,10.006905,0,HAM_S
";
    let agency_csv = "\
agency_id,agency_name,agency_url,agency_timezone
DB,DB Fernverkehr,https://bahn.de,Europe/Berlin
";
    let routes_csv = "\
route_id,agency_id,route_short_name,route_long_name,route_type
R1,DB,ICE 1,Berlin - Munich,101
R2,DB,ICE 2,Berlin - Hamburg,101
";
    let calendar_csv = "\
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
SVC_ALL,1,1,1,1,1,1,1,20260101,20261231
";
    let mut trips_csv = String::from("route_id,service_id,trip_id,direction_id\n");
    let mut stop_times_csv =
        String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
    for hour in 6..20 {
        let t_bm = format!("T_BM_{hour:02}");
        trips_csv.push_str(&format!("R1,SVC_ALL,{t_bm},0\n"));
        stop_times_csv.push_str(&format!(
            "{t_bm},{hour:02}:00:00,{hour:02}:00:00,BER_P,1\n\
             {t_bm},{:02}:00:00,{:02}:00:00,MUC_P,2\n",
            hour + 4,
            hour + 4
        ));
        let t_bh = format!("T_BH_{hour:02}");
        trips_csv.push_str(&format!("R2,SVC_ALL,{t_bh},0\n"));
        stop_times_csv.push_str(&format!(
            "{t_bh},{hour:02}:15:00,{hour:02}:15:00,BER_P,1\n\
             {t_bh},{:02}:00:00,{:02}:00:00,HAM_P,2\n",
            hour + 2,
            hour + 2
        ));
    }
    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, content) in [
            ("agency.txt", agency_csv),
            ("stops.txt", stops_csv),
            ("routes.txt", routes_csv),
            ("calendar.txt", calendar_csv),
            ("trips.txt", trips_csv.as_str()),
            ("stop_times.txt", stop_times_csv.as_str()),
        ] {
            z.start_file(name, opts).unwrap();
            z.write_all(content.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

fn make_base_config(region_cfg: RegionDataConfig) -> LoadedDataConfig {
    let germany = RegionId::parse("germany").unwrap();
    let region_meta = IndexMap::from([(
        germany.clone(),
        RegionMetaConfig {
            label: "Germany".to_string(),
            country: "DE".to_string(),
            order: 1,
        },
    )]);
    let city_locode_map = IndexMap::from([
        ("Berlin, Germany".to_string(), "DEBER".to_string()),
        ("Munich, Germany".to_string(), "DEMUC".to_string()),
        ("Hamburg, Germany".to_string(), "DEHAM".to_string()),
    ]);
    let stop_cities = IndexMap::from([
        ("BER_S".to_string(), "Berlin, Germany".to_string()),
        ("MUC_S".to_string(), "Munich, Germany".to_string()),
        ("HAM_S".to_string(), "Hamburg, Germany".to_string()),
    ]);
    let feed = FeedDataConfig {
        id: "de-fernverkehr".to_string(),
        agency: "de-fernverkehr".to_string(),
        file: "de-fernverkehr.zip".to_string(),
        url: None,
        name: "DB Fernverkehr".to_string(),
        mode: ModeCode::Hsr,
        region: germany,
        default_city: "Berlin, Germany".to_string(),
        tz_offset_min: 60,
        code_prefix: Some("FV".to_string()),
        rail_only: true,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: None,
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
        frequent_buses: None,
        auth: None,
        merge_transfers: None,
        merge_directional_stops: None,
        stop_merges: None,
        auto_index_rail: true,
        default_allow_transfers: true,
        is_multi_timezone: None,
        default_service_class: Some(DefaultServiceClass::Intercity),
        transfer_class: None,
        min_guaranteed_conn_min: Some(30),
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        website_url: None,
        attribution_text: "Synthetic test fixture.".to_string(),
        license: gtfs_compiler::config::FeedLicense {
            name: "Open Data".to_string(),
            url: "https://example.org/terms".to_string(),
            spdx: None,
        },
        required_disclaimer: None,
        host_provider: None,
        feed_kind: "gtfs-static-regular".to_string(),
        coverage: CoverageSummaryConfig::default(),
        route_tiers: None,
        stop_cities: Some(stop_cities),
    };
    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        city_rollup_rules: Default::default(),
        country_fallback_cities: vec!["Germany".into()],
        feeds: vec![feed],
        regions: vec![region_cfg],
        transfers: Vec::new(),
        agencies: Vec::new(),
    }
}

fn read_index(out_dir: &Path) -> Value {
    let raw = fs::read_to_string(out_dir.join("index.json")).unwrap();
    serde_json::from_str(&raw).unwrap()
}

fn find_station<'a>(index: &'a Value, stop_id: &str) -> &'a Value {
    index["stations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|st| match &st["feedStops"]["de-fernverkehr"] {
            Value::String(s) => s == stop_id,
            Value::Array(arr) => arr.iter().any(|v| v.as_str() == Some(stop_id)),
            _ => false,
        })
        .expect("expected station with stop_id in index.json")
}

#[test]
fn station_overrides_apply_metadata_without_crosswalk_stub() {
    // Arrange
    let tmp = make_temp_dir("apply-metadata");
    let gtfs_dir = tmp.join("gtfs");
    let out_dir = tmp.join("out");
    fs::create_dir_all(&gtfs_dir).unwrap();
    fs::write(gtfs_dir.join("de-fernverkehr.zip"), make_de_zip()).unwrap();

    let feed_overrides = IndexMap::from([(
        "BER_S".to_string(),
        StationOverrideConfig {
            name: Some("Berlin Hauptbahnhof".to_string()),
            short_name: Some("BERLIN HBF".to_string()),
            subtitle: Some("ICE & S-Bahn Hub".to_string()),
            is_featured: Some(true),
        },
    )]);
    let config = make_base_config(RegionDataConfig {
        region: RegionId::parse("germany").unwrap(),
        crosswalks: Vec::new(),
        station_overrides: Some(IndexMap::from([(
            "de-fernverkehr".to_string(),
            feed_overrides,
        )])),
        featured_trips: Vec::new(),
    });

    // Act
    run_compile_with_registry(
        &config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions::default(),
    )
    .unwrap();

    // Assert
    let index = read_index(&out_dir);
    let berlin = find_station(&index, "BER_S");
    assert_eq!(berlin["name"], "Berlin Hauptbahnhof");
    assert_eq!(berlin["isFeatured"], true);
    assert_eq!(berlin["location"], "Berlin, Germany · ICE & S-Bahn Hub");

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn featured_trips_resolve_feed_stop_endpoints_identically_to_codes() {
    // Arrange
    let tmp = make_temp_dir("trip-endpoints");
    let gtfs_dir = tmp.join("gtfs");
    let out_dir = tmp.join("out");
    fs::create_dir_all(&gtfs_dir).unwrap();
    fs::write(gtfs_dir.join("de-fernverkehr.zip"), make_de_zip()).unwrap();

    let config = make_base_config(RegionDataConfig {
        region: RegionId::parse("germany").unwrap(),
        crosswalks: Vec::new(),
        station_overrides: None,
        featured_trips: vec![FeaturedTripObject {
            origin: TripEndpoint::FeedStop {
                feed: "de-fernverkehr".to_string(),
                stop: "BER_S".to_string(),
            },
            dest: TripEndpoint::FeedStop {
                feed: "de-fernverkehr".to_string(),
                stop: "MUC_S".to_string(),
            },
            comparisons: Some(vec![[
                TripEndpoint::FeedStop {
                    feed: "de-fernverkehr".to_string(),
                    stop: "BER_S".to_string(),
                },
                TripEndpoint::FeedStop {
                    feed: "de-fernverkehr".to_string(),
                    stop: "HAM_S".to_string(),
                },
            ]]),
        }],
    });

    // Act
    run_compile_with_registry(
        &config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions::default(),
    )
    .unwrap();

    // Assert
    let index = read_index(&out_dir);
    let berlin = find_station(&index, "BER_S");
    let munich = find_station(&index, "MUC_S");
    let trips = index["featuredTrips"].as_array().unwrap();
    assert_eq!(trips.len(), 1);
    assert_eq!(trips[0]["originSlug"], berlin["slug"]);
    assert_eq!(trips[0]["destSlug"], munich["slug"]);

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn crosswalk_without_city_falls_back_to_spatial_city_assignment() {
    // Arrange
    let tmp = make_temp_dir("crosswalk-spatial-city");
    let gtfs_dir = tmp.join("gtfs");
    let out_dir = tmp.join("out");
    fs::create_dir_all(&gtfs_dir).unwrap();
    fs::write(gtfs_dir.join("de-fernverkehr.zip"), make_de_zip()).unwrap();

    let config = make_base_config(RegionDataConfig {
        region: RegionId::parse("germany").unwrap(),
        crosswalks: vec![CrosswalkStationConfig {
            code: "DEBER-HBF".to_string(),
            name: "Berlin Hbf".to_string(),
            city: None,
            subtitle: Some("Central Hub".to_string()),
            region: None,
            aliases: None,
            is_featured: Some(true),
            feed_stops: IndexMap::from([(
                "de-fernverkehr".to_string(),
                FeedStopValue::One("BER_S".to_string()),
            )]),
        }],
        station_overrides: None,
        featured_trips: Vec::new(),
    });

    // Act
    run_compile_with_registry(
        &config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions::default(),
    )
    .unwrap();

    // Assert
    let index = read_index(&out_dir);
    let berlin = find_station(&index, "BER_S");
    assert_eq!(berlin["city"], "Berlin, Germany");
    assert_eq!(berlin["location"], "Berlin, Germany · Central Hub");

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn replacing_single_feed_crosswalk_with_station_overrides_preserves_registry_identity() {
    // Arrange
    let tmp = make_temp_dir("preserve-identity");
    let gtfs_dir = tmp.join("gtfs");
    let out_v1 = tmp.join("out-v1");
    let out_v2 = tmp.join("out-v2");
    let reg_path = tmp.join("registry.capnp.bin");
    fs::create_dir_all(&gtfs_dir).unwrap();
    fs::write(gtfs_dir.join("de-fernverkehr.zip"), make_de_zip()).unwrap();

    let v1_config = make_base_config(RegionDataConfig {
        region: RegionId::parse("germany").unwrap(),
        crosswalks: vec![CrosswalkStationConfig {
            code: "DEBER-HBF".to_string(),
            name: "Berlin Hbf".to_string(),
            city: Some("Berlin, Germany".to_string()),
            subtitle: Some("Central Hub".to_string()),
            region: None,
            aliases: Some(vec!["berlin-central".to_string()]),
            is_featured: Some(true),
            feed_stops: IndexMap::from([(
                "de-fernverkehr".to_string(),
                FeedStopValue::One("BER_S".to_string()),
            )]),
        }],
        station_overrides: None,
        featured_trips: Vec::new(),
    });
    run_compile_with_registry(
        &v1_config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_v1,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_path),
            update_registry: true,
            ..Default::default()
        },
    )
    .unwrap();
    let lookup_alias = |reg: &EntityRegistry, ns: AliasNamespace, val: &str| {
        reg.records()
            .find(|r| {
                r.kind == EntityKind::Station
                    && r.aliases
                        .iter()
                        .any(|a| a.namespace == ns && a.value == val)
            })
            .map(|r| r.id.clone())
    };
    let (_, v1_registry) = EntityRegistry::load_capnp_file(&reg_path).unwrap();
    let expected_uuid = lookup_alias(&v1_registry, AliasNamespace::UnlocodeStation, "DEBER-HBF")
        .expect("v1 crosswalk code must be registered");

    let feed_overrides = IndexMap::from([(
        "BER_S".to_string(),
        StationOverrideConfig {
            name: Some("Berlin Hauptbahnhof".to_string()),
            short_name: Some("BERLIN HBF".to_string()),
            subtitle: Some("Central Hub".to_string()),
            is_featured: Some(true),
        },
    )]);
    let v2_config = make_base_config(RegionDataConfig {
        region: RegionId::parse("germany").unwrap(),
        crosswalks: Vec::new(),
        station_overrides: Some(IndexMap::from([(
            "de-fernverkehr".to_string(),
            feed_overrides,
        )])),
        featured_trips: Vec::new(),
    });

    // Act
    run_compile_with_registry(
        &v2_config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_v2,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_path),
            update_registry: true,
            ..Default::default()
        },
    )
    .unwrap();

    // Assert
    let (_, v2_registry) = EntityRegistry::load_capnp_file(&reg_path).unwrap();
    let v2_index = read_index(&out_v2);
    let berlin = find_station(&v2_index, "BER_S");
    assert_eq!(berlin["slug"].as_str(), Some(expected_uuid.as_str()));
    assert_eq!(
        lookup_alias(&v2_registry, AliasNamespace::UnlocodeStation, "DEBER-HBF"),
        Some(expected_uuid.clone())
    );
    assert_eq!(
        lookup_alias(&v2_registry, AliasNamespace::LegacySlug, "berlin-central"),
        Some(expected_uuid)
    );

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn from_shards_re_assembly_preserves_name_selector_overrides_trips_and_stop_cities() {
    // Arrange: raw GTFS stop names differ from their stationOverrides display names
    let tmp = make_temp_dir("from-shards-name-overrides");
    let gtfs_dir = tmp.join("gtfs");
    let out_v1 = tmp.join("out-v1");
    let out_v2 = tmp.join("out-v2");
    fs::create_dir_all(&gtfs_dir).unwrap();

    let stops_csv = "\
stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
BER_S,S+U Berlin Hauptbahnhof,52.525604,13.369075,1,
BER_P,S+U Berlin Hauptbahnhof,52.525604,13.369075,0,BER_S
HAM_S,Hamburg Hbf Fernbahn,53.55274,10.006905,1,
HAM_P,Hamburg Hbf Fernbahn,53.55274,10.006905,0,HAM_S
HAN_S,Hannover Hauptbahnhof,52.37676,9.74102,1,
HAN_P,Hannover Hauptbahnhof,52.37676,9.74102,0,HAN_S
";
    let agency_csv = "\
agency_id,agency_name,agency_url,agency_timezone
DB,DB Fernverkehr,https://bahn.de,Europe/Berlin
";
    let routes_csv = "\
route_id,agency_id,route_short_name,route_long_name,route_type
R1,DB,ICE 1,Berlin - Hamburg,101
R2,DB,ICE 2,Berlin - Hannover,101
";
    let calendar_csv = "\
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
SVC_ALL,1,1,1,1,1,1,1,20260101,20261231
";
    let mut trips_csv = String::from("route_id,service_id,trip_id,direction_id\n");
    let mut stop_times_csv =
        String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
    for hour in 6..20 {
        let t_bh = format!("T_BH_{hour:02}");
        trips_csv.push_str(&format!("R1,SVC_ALL,{t_bh},0\n"));
        stop_times_csv.push_str(&format!(
            "{t_bh},{hour:02}:00:00,{hour:02}:00:00,BER_P,1\n\
             {t_bh},{:02}:45:00,{:02}:45:00,HAM_P,2\n",
            hour + 1,
            hour + 1
        ));
        let t_bn = format!("T_BN_{hour:02}");
        trips_csv.push_str(&format!("R2,SVC_ALL,{t_bn},0\n"));
        stop_times_csv.push_str(&format!(
            "{t_bn},{hour:02}:30:00,{hour:02}:30:00,BER_P,1\n\
             {t_bn},{:02}:10:00,{:02}:10:00,HAN_P,2\n",
            hour + 2,
            hour + 2
        ));
    }
    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, content) in [
            ("agency.txt", agency_csv),
            ("stops.txt", stops_csv),
            ("routes.txt", routes_csv),
            ("calendar.txt", calendar_csv),
            ("trips.txt", trips_csv.as_str()),
            ("stop_times.txt", stop_times_csv.as_str()),
        ] {
            z.start_file(name, opts).unwrap();
            z.write_all(content.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    fs::write(gtfs_dir.join("de-fernverkehr.zip"), buf.into_inner()).unwrap();

    let germany = RegionId::parse("germany").unwrap();
    let mut config = make_base_config(RegionDataConfig {
        region: germany,
        crosswalks: vec![CrosswalkStationConfig {
            code: "DEBER-HBF".to_string(),
            name: "Berlin Hauptbahnhof".to_string(),
            city: Some("Berlin, Germany".to_string()),
            subtitle: None,
            region: None,
            aliases: None,
            is_featured: Some(true),
            feed_stops: IndexMap::from([(
                "de-fernverkehr".to_string(),
                FeedStopValue::One("name:S+U Berlin Hauptbahnhof".to_string()),
            )]),
        }],
        station_overrides: Some(IndexMap::from([(
            "de-fernverkehr".to_string(),
            IndexMap::from([
                (
                    "name:Hamburg Hbf Fernbahn".to_string(),
                    StationOverrideConfig {
                        name: Some("Hamburg Hbf".to_string()),
                        short_name: Some("Hamburg Hbf".to_string()),
                        subtitle: None,
                        is_featured: Some(true),
                    },
                ),
                (
                    "name:Hannover Hauptbahnhof".to_string(),
                    StationOverrideConfig {
                        name: Some("Hannover Hbf".to_string()),
                        short_name: Some("Hannover Hbf".to_string()),
                        subtitle: None,
                        is_featured: Some(false),
                    },
                ),
            ]),
        )])),
        featured_trips: vec![FeaturedTripObject {
            origin: TripEndpoint::Code("DEBER-HBF".to_string()),
            dest: TripEndpoint::FeedStop {
                feed: "de-fernverkehr".to_string(),
                stop: "name:Hamburg Hbf Fernbahn".to_string(),
            },
            comparisons: None,
        }],
    });
    config
        .city_locode_map
        .insert("Hanover, Germany".to_string(), "DEHAJ".to_string());
    config.feeds[0].stop_cities = Some(IndexMap::from([
        (
            "name:S+U Berlin Hauptbahnhof".to_string(),
            "Berlin, Germany".to_string(),
        ),
        (
            "name:Hamburg Hbf Fernbahn".to_string(),
            "Hamburg, Germany".to_string(),
        ),
        (
            "name:Hannover Hauptbahnhof".to_string(),
            "Hanover, Germany".to_string(),
        ),
    ]));

    // Act: Pass 1 from GTFS zip, Pass 2 re-assembled from Pass 1's precompiled shards
    let reg_v1 = tmp.join("registry.capnp.bin");
    run_compile_with_registry(
        &config,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_v1,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_v1),
            update_registry: true,
            ..Default::default()
        },
    )
    .unwrap();

    run_compile_with_registry(
        &config,
        CompileInput::FromShards(&out_v1.join("feeds")),
        &out_v2,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&out_v1.join("registry.capnp.bin")),
            update_registry: false,
            ..Default::default()
        },
    )
    .unwrap();

    // Assert: Pass 2 preserves stationOverrides metadata, stopCities, featuredTrips, and shard bytes
    let idx_v1 = read_index(&out_v1);
    let idx_v2 = read_index(&out_v2);
    assert_eq!(
        idx_v1, idx_v2,
        "FromShards pass 2 index.json must match pass 1"
    );

    let hamburg = find_station(&idx_v2, "HAM_S");
    assert_eq!(hamburg["name"], "Hamburg Hbf");
    assert_eq!(hamburg["city"], "Hamburg, Germany");
    assert_eq!(hamburg["isFeatured"], true);

    let hannover = find_station(&idx_v2, "HAN_S");
    assert_eq!(hannover["name"], "Hannover Hbf");
    assert_eq!(hannover["city"], "Hanover, Germany");
    assert_eq!(hannover["isFeatured"], false);

    let trips = idx_v2["featuredTrips"].as_array().unwrap();
    assert_eq!(trips.len(), 1);
    assert_eq!(trips[0]["destSlug"], hamburg["slug"]);

    assert_eq!(
        fs::read(out_v1.join("feeds/de-fernverkehr.schedule.capnp.bin")).unwrap(),
        fs::read(out_v2.join("feeds/de-fernverkehr.schedule.capnp.bin")).unwrap(),
        "FromShards pass 2 schedule shard must be byte-for-byte identical to pass 1"
    );
    assert_eq!(
        fs::read(out_v1.join("registry.capnp.bin")).unwrap(),
        fs::read(out_v2.join("registry.capnp.bin")).unwrap(),
        "FromShards pass 2 registry.capnp.bin must be byte-for-byte identical to pass 1"
    );

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn from_shards_re_assembly_keeps_registry_bytes_identical_for_station_suffixed_override() {
    // Arrange: raw GTFS stop name lacks "Station", while stationOverrides appends "Station"
    let tmp = make_temp_dir("from-shards-station-suffix-override");
    let gtfs_dir = tmp.join("gtfs");
    let out_v1 = tmp.join("out-v1");
    let out_v2 = tmp.join("out-v2");
    fs::create_dir_all(&gtfs_dir).unwrap();

    let stops_csv = "\
stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
73758,Stockton - Robert J. Cabral,37.9453,-121.2856,0,
73757,Pleasanton,37.6584,-121.8755,0,
";
    let agency_csv = "\
agency_id,agency_name,agency_url,agency_timezone
ACE,Altamont Corridor Express,https://acerail.com,America/Los_Angeles
";
    let routes_csv = "\
route_id,agency_id,route_short_name,route_long_name,route_type
ACE1,ACE,ACE,Altamont Corridor Express,2
";
    let calendar_csv = "\
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
SVC_ALL,1,1,1,1,1,1,1,20260101,20261231
";
    let mut trips_csv = String::from("route_id,service_id,trip_id,direction_id\n");
    let mut stop_times_csv =
        String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
    for hour in 6..18 {
        let trip_id = format!("T_ACE_{hour:02}");
        trips_csv.push_str(&format!("ACE1,SVC_ALL,{trip_id},0\n"));
        stop_times_csv.push_str(&format!(
            "{trip_id},{hour:02}:00:00,{hour:02}:00:00,73758,1\n\
             {trip_id},{:02}:00:00,{:02}:00:00,73757,2\n",
            hour + 1,
            hour + 1
        ));
    }
    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, content) in [
            ("agency.txt", agency_csv),
            ("stops.txt", stops_csv),
            ("routes.txt", routes_csv),
            ("calendar.txt", calendar_csv),
            ("trips.txt", trips_csv.as_str()),
            ("stop_times.txt", stop_times_csv.as_str()),
        ] {
            z.start_file(name, opts).unwrap();
            z.write_all(content.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    fs::write(gtfs_dir.join("ace-rail.zip"), buf.into_inner()).unwrap();

    let bay_area = RegionId::parse("bay-area").unwrap();
    let region_meta = IndexMap::from([(
        bay_area.clone(),
        RegionMetaConfig {
            label: "Bay Area".to_string(),
            country: "US".to_string(),
            order: 1,
        },
    )]);
    let city_locode_map = IndexMap::from([
        ("Stockton, CA".to_string(), "USSCK".to_string()),
        ("Pleasanton, CA".to_string(), "USPLS".to_string()),
    ]);
    let mut base = make_base_config(RegionDataConfig {
        region: bay_area.clone(),
        crosswalks: Vec::new(),
        station_overrides: Some(IndexMap::from([(
            "ace-rail".to_string(),
            IndexMap::from([(
                "73758".to_string(),
                StationOverrideConfig {
                    name: Some("Stockton Cabral Station".to_string()),
                    short_name: None,
                    subtitle: Some("ACE Rail Eastern Terminus".to_string()),
                    is_featured: None,
                },
            )]),
        )])),
        featured_trips: Vec::new(),
    });
    base.region_meta = region_meta;
    base.city_locode_map = city_locode_map;
    base.country_fallback_cities = vec!["United States".into()];
    base.feeds[0].id = "ace-rail".to_string();
    base.feeds[0].agency = "ace-rail".to_string();
    base.feeds[0].file = "ace-rail.zip".to_string();
    base.feeds[0].name = "Altamont Corridor Express".to_string();
    base.feeds[0].mode = ModeCode::Rail;
    base.feeds[0].region = bay_area;
    base.feeds[0].default_city = "Stockton, CA".to_string();
    base.feeds[0].tz_offset_min = -480;
    base.feeds[0].stop_cities = Some(IndexMap::from([
        ("73758".to_string(), "Stockton, CA".to_string()),
        ("73757".to_string(), "Pleasanton, CA".to_string()),
    ]));

    // Act: Pass 1 from GTFS zip, Pass 2 re-assembled from Pass 1's shards + registry.capnp.bin
    let reg_v1_path = tmp.join("registry.capnp.bin");
    run_compile_with_registry(
        &base,
        CompileInput::FeedsDir(&gtfs_dir),
        &out_v1,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_v1_path),
            update_registry: true,
            ..Default::default()
        },
    )
    .unwrap();

    run_compile_with_registry(
        &base,
        CompileInput::FromShards(&out_v1.join("feeds")),
        &out_v2,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&out_v1.join("registry.capnp.bin")),
            update_registry: false,
            ..Default::default()
        },
    )
    .unwrap();

    // Assert: zero new aliases or byte drift on pass 2
    let bytes_v1 = fs::read(out_v1.join("registry.capnp.bin")).unwrap();
    let bytes_v2 = fs::read(out_v2.join("registry.capnp.bin")).unwrap();
    let (_, parsed_v1) = EntityRegistry::from_capnp_bytes(&bytes_v1, "v1").unwrap();
    let (_, parsed_v2) = EntityRegistry::from_capnp_bytes(&bytes_v2, "v2").unwrap();
    let reg_diff = diff_registries(&parsed_v1, &parsed_v2).unwrap();
    assert!(
        reg_diff.new_entities.is_empty(),
        "pass 2 must not mint new entities: {:?}",
        reg_diff.new_entities
    );
    assert!(
        reg_diff.appended_aliases.is_empty(),
        "pass 2 must not append stripped override NameSlug aliases: {:?}",
        reg_diff.appended_aliases
    );
    assert_eq!(
        bytes_v1, bytes_v2,
        "FromShards pass 2 registry.capnp.bin must be byte-for-byte identical to pass 1"
    );
    assert_eq!(
        read_index(&out_v1),
        read_index(&out_v2),
        "FromShards pass 2 index.json must match pass 1"
    );
    assert_eq!(
        fs::read(out_v1.join("feeds/ace-rail.schedule.capnp.bin")).unwrap(),
        fs::read(out_v2.join("feeds/ace-rail.schedule.capnp.bin")).unwrap(),
        "FromShards pass 2 schedule shard must be byte-for-byte identical to pass 1"
    );

    // Cleanup
    let _ = fs::remove_dir_all(&tmp);
}

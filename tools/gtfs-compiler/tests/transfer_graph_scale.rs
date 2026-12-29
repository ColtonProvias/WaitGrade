//! Integration tests for bus-scale R*-tree (`rstar`) transfers, 500 m local-bus walk cap,
//! regional transfer graph partitioning, Rayon 1-vs-4 thread determinism, international
//! postal prefix partitioning, and precompiled `v1/locations/<locode>.json` emission.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::config::{
    CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionId, RegionMetaConfig,
    RegistryEntityConfig,
};
use indexmap::IndexMap;
use serde_json::Value;
use waitgrade_core::registry_io::{AliasNamespace, EntityKind, RegistryAlias};
use waitgrade_core::shard_io::{read_transfer_graph_capnp, write_shard_capnp};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass,
};

mod fixture_support;

use fixture_support::TempDirGuard;

fn collect_files(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for ent in fs::read_dir(dir).expect("read_dir").flatten() {
            let p = ent.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else if p.is_file() {
                let rel = p
                    .strip_prefix(base)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                out.insert(rel, fs::read(&p).expect("read file"));
            }
        }
    }
    let mut map = BTreeMap::new();
    walk(root, root, &mut map);
    map
}

fn make_feed_cfg(
    id: &str,
    name: &str,
    mode: ModeCode,
    region: &str,
    city: &str,
    locode: &str,
    tz_offset_min: i16,
) -> FeedDataConfig {
    FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: name.to_string(),
        mode,
        region: RegionId::parse(region).expect("valid region"),
        default_city: city.to_string(),
        default_locode: locode.to_string(),
        tz_offset_min,
        code_prefix: None,
        rail_only: mode != ModeCode::Bus,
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
        default_service_class: None,
        transfer_class: None,
        min_guaranteed_conn_min: None,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: name.to_string(),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "Open Data".to_string(),
        attribution_text: format!("Data provided by {name}."),
        license: None,
        attribution: None,
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs-static-regular".to_string(),
        coverage: CoverageSummaryConfig {
            included_summary: format!("{name} service."),
            excluded_summary: "None.".to_string(),
            excludes_local_bus: mode != ModeCode::Bus,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    }
}

fn make_simple_shard(
    feed_id: &str,
    name: &str,
    mode: ModeCode,
    tz_offset_min: i16,
    stops: Vec<(&str, &str, f64, f64)>,
) -> FeedScheduleShard {
    let stop_recs: Vec<FeedStopRecord> = stops
        .iter()
        .map(|(id, sname, lat, lon)| FeedStopRecord {
            id: (*id).to_string(),
            code: None,
            slug: id.to_ascii_lowercase(),
            name: (*sname).to_string(),
            lat: *lat,
            lon: *lon,
            tz_offset_min: None,
        })
        .collect();
    let pat: Vec<usize> = (0..stops.len()).collect();
    let offs: Vec<f64> = (0..stops.len()).map(|i| (i * 5) as f64).collect();
    let weekday: Vec<CompactTripTuple> = (0..12)
        .map(|i| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 420.0 + (i * 30) as f64,
            arr_off_idx: None,
        })
        .collect();
    FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode: mode,
        allow_transfers: true,
        tz_offset_min,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: TransferClass::OpenTurnUpAndGo,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: Some("2027-01-01".to_string()),
        stops: stop_recs,
        routes: vec![FeedRouteRecord {
            id: "R1".to_string(),
            short_name: "1".to_string(),
            long_name: format!("{name} Line 1"),
            mode,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("1".to_string()),
            display_short_name: Some("1".to_string()),
            display_long_name: None,
            color: Some("#003688".to_string()),
            text_color: Some("#FFFFFF".to_string()),
            sort_rank: Some(1),
        }],
        patterns: vec![pat],
        pattern_flags: None,
        offsets: vec![offs],
        weekday: weekday.clone(),
        saturday: weekday.clone(),
        sunday: weekday,
        transfers: Vec::new(),
    }
}

fn reg_entry(
    seed: u8,
    kind: EntityKind,
    name: &str,
    region: &str,
    slug: &str,
) -> RegistryEntityConfig {
    let mut bytes = [0u8; 16];
    bytes[0] = seed;
    bytes[6] = 0x40;
    bytes[8] = 0x80;
    let id = waitgrade_core::entity_id::encode_entity_id(bytes);
    let mut aliases = vec![RegistryAlias {
        namespace: AliasNamespace::LegacySlug,
        value: slug.to_string(),
    }];
    if kind == EntityKind::Agency {
        aliases.push(RegistryAlias {
            namespace: AliasNamespace::GtfsFeed,
            value: slug.to_string(),
        });
    }
    RegistryEntityConfig {
        id,
        kind,
        name: name.to_string(),
        aliases,
        region: Some(RegionId::parse(region).expect("valid region")),
        lat: None,
        lon: None,
    }
}

fn build_london_paris_fixture(shards_dir: &Path, places_path: &Path) -> LoadedDataConfig {
    fs::create_dir_all(shards_dir).expect("mkdir shards_dir");

    // BUS_A1 at (51.5000, -0.1000)
    // BUS_B_400M at (51.5036, -0.1000) -> ~400 m (<= 500 m, kept)
    // BUS_B_600M at (51.5054, -0.1000) -> ~600 m (> 500 m, bus-to-bus dropped)
    // RAIL_C_600M at (51.5054, -0.1000) -> ~600 m (bus-to-rail retained)
    // EURO_LON at (51.5055, -0.1000) -> ~11 m from RAIL_C_600M (cross-region London <-> Paris)
    let shards = [
        make_simple_shard(
            "tfl-bus-a",
            "TfL Bus A",
            ModeCode::Bus,
            0,
            vec![
                ("BUS_A1", "Southwark Bus A", 51.5000, -0.1000),
                ("BUS_A2", "Far Southwark A", 51.4800, -0.1000),
            ],
        ),
        make_simple_shard(
            "tfl-bus-b",
            "TfL Bus B",
            ModeCode::Bus,
            0,
            vec![
                ("BUS_B_400M", "Near Bus B 400m", 51.5036, -0.1000),
                ("BUS_B_600M", "Far Bus B 600m", 51.5054, -0.1000),
            ],
        ),
        make_simple_shard(
            "thameslink",
            "Thameslink",
            ModeCode::Rail,
            0,
            vec![
                ("RAIL_C_600M", "Blackfriars Rail", 51.5054, -0.1000),
                ("RAIL_C_FAR", "St Pancras Rail", 51.5319, -0.1263),
            ],
        ),
        make_simple_shard(
            "eurostar",
            "Eurostar",
            ModeCode::Hsr,
            60,
            vec![
                ("EURO_LON", "London Bridge Link", 51.5055, -0.1000),
                ("EURO_PAR", "Paris Gare du Nord", 48.8809, 2.3553),
            ],
        ),
        make_simple_shard(
            "us-intercity",
            "US Intercity",
            ModeCode::Rail,
            -300,
            vec![
                ("US_UNMAP_1", "Unmapped Stop 1", 40.7500, -73.9900),
                ("US_UNMAP_2", "Unmapped Stop 2", 40.7600, -73.9900),
            ],
        ),
    ];

    for sh in &shards {
        let bytes = write_shard_capnp(sh).expect("encode shard");
        fs::write(
            shards_dir.join(format!("{}.schedule.capnp.bin", sh.feed_id)),
            bytes,
        )
        .expect("write shard");
    }

    fs::write(
        places_path,
        "kind\tkey\tlabel\tregion\tlat\tlon\taliases\n\
         postal\tSW1A\tWestminster SW1A\tlondon\t51.5010\t-0.1416\t\n\
         postal\t75001\tParis 1er\tparis\t48.8606\t2.3376\t\n\
         postal\t10115\tBerlin Mitte\tberlin\t52.5320\t13.3840\t\n",
    )
    .expect("write places.tsv");

    let mut region_meta = IndexMap::new();
    for (id, label, country, order) in [
        ("london", "London", "GB", 1),
        ("paris", "Paris", "FR", 2),
        ("national", "US National", "US", 3),
    ] {
        region_meta.insert(
            RegionId::parse(id).unwrap(),
            RegionMetaConfig {
                label: label.to_string(),
                country: country.to_string(),
                order,
            },
        );
    }

    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("London, UK".to_string(), "GBLON".to_string());
    city_locode_map.insert("Paris, France".to_string(), "FRPAR".to_string());
    city_locode_map.insert("United States".to_string(), "USAMR".to_string());

    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: Vec::new(),
        feeds: vec![
            make_feed_cfg(
                "tfl-bus-a",
                "TfL Bus A",
                ModeCode::Bus,
                "london",
                "London, UK",
                "GBLON",
                0,
            ),
            make_feed_cfg(
                "tfl-bus-b",
                "TfL Bus B",
                ModeCode::Bus,
                "london",
                "London, UK",
                "GBLON",
                0,
            ),
            make_feed_cfg(
                "thameslink",
                "Thameslink",
                ModeCode::Rail,
                "london",
                "London, UK",
                "GBLON",
                0,
            ),
            make_feed_cfg(
                "eurostar",
                "Eurostar",
                ModeCode::Hsr,
                "paris",
                "Paris, France",
                "FRPAR",
                60,
            ),
            make_feed_cfg(
                "us-intercity",
                "US Intercity",
                ModeCode::Rail,
                "national",
                "United States",
                "USAMR",
                -300,
            ),
        ],
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: vec![
            reg_entry(1, EntityKind::Metro, "London", "london", "london"),
            reg_entry(2, EntityKind::Metro, "Paris", "paris", "paris"),
            reg_entry(3, EntityKind::Metro, "US National", "national", "national"),
        ],
        registry_agencies: vec![
            reg_entry(11, EntityKind::Agency, "TfL Bus A", "london", "tfl-bus-a"),
            reg_entry(12, EntityKind::Agency, "TfL Bus B", "london", "tfl-bus-b"),
            reg_entry(13, EntityKind::Agency, "Thameslink", "london", "thameslink"),
            reg_entry(14, EntityKind::Agency, "Eurostar", "paris", "eurostar"),
            reg_entry(
                15,
                EntityKind::Agency,
                "US Intercity",
                "national",
                "us-intercity",
            ),
        ],
    }
}

#[test]
fn rstar_500m_bus_cap_regional_split_locations_postal_and_rayon_determinism() {
    let tmp = TempDirGuard::new("transfer-scale");
    let shards_dir = tmp.path().join("shards");
    let places_path = tmp.path().join("places.tsv");
    let cfg = build_london_paris_fixture(&shards_dir, &places_path);

    let reg_bin = tmp.path().join("registry.capnp.bin");
    let out_t1 = tmp.path().join("out-1-thread");
    let out_t4 = tmp.path().join("out-4-threads");

    for (threads, out_dir, update_reg) in [(1, &out_t1, true), (4, &out_t4, false)] {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build()
            .expect("rayon pool");
        pool.install(|| {
            run_compile_with_registry(
                &cfg,
                CompileInput::FromShards(&shards_dir),
                out_dir,
                &cfg.target_date,
                None,
                Some(&places_path),
                CompileRegistryOptions {
                    registry_bin: Some(&reg_bin),
                    update_registry: update_reg,
                    ..CompileRegistryOptions::default()
                },
            )
            .expect("compile shards");
        });
    }

    let files_t1 = collect_files(&out_t1);
    let files_t4 = collect_files(&out_t4);
    assert_eq!(
        files_t1.keys().collect::<Vec<_>>(),
        files_t4.keys().collect::<Vec<_>>(),
        "1-thread vs 4-thread emitted different file sets"
    );
    for (rel, bytes_1) in &files_t1 {
        assert_eq!(bytes_1, &files_t4[rel], "1-vs-4 thread divergence on {rel}");
    }

    // (a) Regional transfer graph split + 500 m bus-to-bus walk cap vs rail retention
    assert!(!files_t1.contains_key("transfers.capnp.bin"));
    let london_tg = read_transfer_graph_capnp(&files_t1["transfers/london.capnp.bin"])
        .expect("read london transfers");
    let cross_tg = read_transfer_graph_capnp(&files_t1["transfers/cross-region.capnp.bin"])
        .expect("read cross-region transfers");

    let has_london = |ff: &str, fs: &str, tf: &str, ts: &str| {
        london_tg.edges.iter().any(|e| {
            e.from_feed == ff && e.from_stop_id == fs && e.to_feed == tf && e.to_stop_id == ts
        })
    };
    assert!(has_london("tfl-bus-a", "BUS_A1", "tfl-bus-b", "BUS_B_400M"));
    assert!(!has_london(
        "tfl-bus-a",
        "BUS_A1",
        "tfl-bus-b",
        "BUS_B_600M"
    ));
    assert!(has_london(
        "tfl-bus-a",
        "BUS_A1",
        "thameslink",
        "RAIL_C_600M"
    ));
    assert!(cross_tg
        .edges
        .iter()
        .any(|e| e.from_feed == "thameslink" && e.to_feed == "eurostar"));
    assert!(!london_tg
        .edges
        .iter()
        .any(|e| e.from_feed == "eurostar" || e.to_feed == "eurostar"));

    let meta: Value = serde_json::from_slice(&files_t1["meta.json"]).expect("parse meta.json");
    assert_eq!(
        meta["transferRegions"],
        serde_json::json!(["cross-region", "london"])
    );

    // (c) International postalPrefixToRegions in geo/index.json
    let geo_idx: Value =
        serde_json::from_slice(&files_t1["geo/index.json"]).expect("parse geo/index.json");
    assert_eq!(
        geo_idx["postalPrefixToRegions"]["SW"],
        serde_json::json!(["london"])
    );
    assert_eq!(
        geo_idx["postalPrefixToRegions"]["75001"],
        serde_json::json!(["paris"])
    );

    // (d) v1/locations/<locationUuid>.json emission & omission of empty city_slug
    let ent_idx: Value =
        serde_json::from_slice(&files_t1["entity-index.json"]).expect("parse entity-index.json");
    let loc_aliases = ent_idx["locationAliases"]
        .as_object()
        .expect("locationAliases map");
    let lon_id = loc_aliases["gblon"].as_str().expect("gblon alias");
    let par_id = loc_aliases["frpar"].as_str().expect("frpar alias");
    assert!(waitgrade_core::entity_id::is_canonical_entity_id(lon_id));
    assert!(waitgrade_core::entity_id::is_canonical_entity_id(par_id));
    assert!(files_t1.contains_key(&format!("locations/{lon_id}.json")));
    assert!(files_t1.contains_key(&format!("locations/{par_id}.json")));
    assert!(!files_t1.contains_key("locations/gblon.json"));
    assert!(!files_t1.contains_key("locations/frpar.json"));
    assert!(!files_t1.contains_key("locations/usamr.json"));
    assert!(!files_t1.contains_key("locations/united-states.json"));

    let lon_loc: Value = serde_json::from_slice(&files_t1[&format!("locations/{lon_id}.json")])
        .expect("parse london location json");
    assert_eq!(lon_loc["entityId"], lon_id);
    assert_eq!(lon_loc["locationSlug"], lon_id);
    assert_eq!(lon_loc["locode"], "gblon");
    assert_eq!(lon_loc["city"], "London, UK");
    assert_eq!(lon_loc["primaryRegionId"], "london");
    assert_eq!(lon_loc["primaryRegionLabel"], "London");
    assert_eq!(lon_loc["stations"].as_array().unwrap().len(), 6);
    assert!(lon_loc["stations"][0].get("id").is_none());
    assert!(lon_loc["stations"][0].get("feedStops").is_none());
}

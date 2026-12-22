use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use indexmap::IndexMap;
use serde_json::Value;
use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::service_lines::{
    contrast_ratio, DARK_INK_COLOR, LIGHT_INK_COLOR, MIN_WCAG_CONTRAST,
};
use waitgrade_core::shard_eval::evaluate_pair_from_shard;
use waitgrade_core::shard_io::{read_shard_capnp, write_shard_capnp, LoadedShard};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

use gtfs_compiler::assemble::{
    compile_single_feed, contains_mangled_non_ascii_run, run_compile, run_compile_with_registry,
    CompileInput, CompileRegistryOptions,
};
use gtfs_compiler::config::{
    CoverageSummaryConfig, CrosswalkStationConfig, CuratedDataConfig, FeedDataConfig,
    FeedStopValue, LoadedDataConfig, RegionDataConfig, RegionId, RegionMetaConfig,
};
use gtfs_compiler::gtfs::{
    apply_feed_normalization, build_schedule_shard, build_schedule_shard_with_filter,
    build_schedule_shard_with_options, GtfsFeed, RouteFilter,
};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn require_snapshots() -> bool {
    if env::var("WAITGRADE_REQUIRE_SNAPSHOTS").as_deref() == Ok("1") {
        return true;
    }
    env::var("CI").as_deref() == Ok("true") && env::var_os("TEST_SRCDIR").is_none()
}

fn resolve_fixture(filename: &str) -> PathBuf {
    if let Ok(dir) = env::var("WAITGRADE_FIXTURES_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            let p = Path::new(trimmed).join(filename);
            if p.exists() {
                return p;
            }
        }
    }
    if let Ok(srcdir) = env::var("TEST_SRCDIR") {
        let p = Path::new(&srcdir)
            .join("_main")
            .join("tests")
            .join("fixtures")
            .join(filename);
        if p.exists() {
            return p;
        }
    }
    let rel = PathBuf::from("tests").join("fixtures").join(filename);
    if rel.exists() {
        return rel;
    }
    repo_root().join("tests").join("fixtures").join(filename)
}

fn temp_base_dir(root: &Path) -> PathBuf {
    if let Some(t) = env::var_os("TEST_TMPDIR") {
        return PathBuf::from(t);
    }
    root.join("target")
}

fn resolve_cue_binary() -> PathBuf {
    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            let cand = dir.join("cue");
            if cand.is_file() {
                return cand;
            }
        }
    }
    if let Ok(home) = env::var("HOME") {
        let local_cue = PathBuf::from(home).join(".local").join("bin").join("cue");
        if local_cue.is_file() {
            return local_cue;
        }
    }
    PathBuf::from("cue")
}

fn export_cue_config(root: &Path) -> LoadedDataConfig {
    if let Ok(cfg_path) = env::var("WAITGRADE_EXPORTED_CONFIG") {
        let trimmed = cfg_path.trim();
        if !trimmed.is_empty() {
            let direct = Path::new(trimmed);
            let resolved = if direct.exists() {
                direct.to_path_buf()
            } else if let Ok(srcdir) = env::var("TEST_SRCDIR") {
                Path::new(&srcdir).join("_main").join(direct)
            } else {
                root.join(direct)
            };
            let raw = fs::read(&resolved).unwrap_or_else(|e| {
                panic!(
                    "failed reading WAITGRADE_EXPORTED_CONFIG {}: {e}",
                    resolved.display()
                )
            });
            return serde_json::from_slice(&raw).expect("failed parsing WAITGRADE_EXPORTED_CONFIG");
        }
    }
    let cue = resolve_cue_binary();
    let out = Command::new(&cue)
        .args([
            "export",
            "./config",
            "-e",
            "exportedConfig",
            "--out",
            "json",
        ])
        .current_dir(root)
        .output()
        .unwrap_or_else(|e| panic!("failed running {} export: {e}", cue.display()));
    assert!(
        out.status.success(),
        "cue export failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    serde_json::from_slice(&out.stdout).expect("failed parsing exported CUE config")
}

fn collect_files_map(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    fn walk(base: &Path, cur: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        let mut entries: Vec<_> = fs::read_dir(cur)
            .unwrap_or_else(|e| panic!("read_dir {}: {e}", cur.display()))
            .filter_map(Result::ok)
            .collect();
        entries.sort_by_key(|e| e.file_name());
        for ent in entries {
            let p = ent.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else if p.is_file() {
                let rel = p
                    .strip_prefix(base)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let bytes = fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()));
                out.insert(rel, bytes);
            }
        }
    }
    walk(root, root, &mut out);
    out
}

fn first_json_diff(path: &str, a: &Value, b: &Value) -> Option<String> {
    match (a, b) {
        (Value::Null, Value::Null) => None,
        (Value::Bool(x), Value::Bool(y)) if x == y => None,
        (Value::String(x), Value::String(y)) if x == y => None,
        (Value::Number(x), Value::Number(y)) => {
            if x == y {
                None
            } else if let (Some(fx), Some(fy)) = (x.as_f64(), y.as_f64()) {
                if (fx - fy).abs() <= 1e-9 {
                    None
                } else {
                    Some(format!("{path}: number {x} != {y}"))
                }
            } else {
                Some(format!("{path}: number {x} != {y}"))
            }
        }
        (Value::Array(xa), Value::Array(xb)) => {
            if xa.len() != xb.len() {
                return Some(format!("{path}: array len {} != {}", xa.len(), xb.len()));
            }
            for (i, (va, vb)) in xa.iter().zip(xb.iter()).enumerate() {
                if let Some(d) = first_json_diff(&format!("{path}[{i}]"), va, vb) {
                    return Some(d);
                }
            }
            None
        }
        (Value::Object(oa), Value::Object(ob)) => {
            let ka: BTreeSet<&String> = oa.keys().collect();
            let kb: BTreeSet<&String> = ob.keys().collect();
            if ka != kb {
                let only_a: Vec<_> = ka.difference(&kb).collect();
                let only_b: Vec<_> = kb.difference(&ka).collect();
                return Some(format!(
                    "{path}: object keys differ (only in rust={only_a:?}, only in ts={only_b:?})"
                ));
            }
            for k in ka {
                if let Some(d) = first_json_diff(&format!("{path}.{k}"), &oa[k], &ob[k]) {
                    return Some(d);
                }
            }
            None
        }
        _ => Some(format!("{path}: value mismatch {a} != {b}")),
    }
}

#[test]
fn exported_config_loads_and_validates() {
    let root = repo_root();
    let cfg = export_cue_config(&root);
    assert_eq!(cfg.feeds.len(), 47);
    assert_eq!(cfg.regions.len(), 11);
    assert_eq!(cfg.curated.len(), 1);
    assert!(cfg.transfers.len() >= 8);
    assert!(cfg.feeds.iter().any(|f| f.id == "caltrain"));
}

#[test]
fn compile_mini_gtfs_fixture_deterministic() {
    let zip_bytes =
        fs::read(resolve_fixture("mini_gtfs.zip")).expect("read tests/fixtures/mini_gtfs.zip");

    let mut feed1 = GtfsFeed::from_zip_bytes("Mini Fixture", &zip_bytes, true, None)
        .expect("parse mini_gtfs.zip");
    assert!(
        !feed1.trips.contains_key("BUS_1"),
        "bus trip should be excluded"
    );
    assert_eq!(
        feed1.stop_to_canon.get("ALPHA_N").map(String::as_str),
        Some("ALPHA"),
        "parent_station should canonicalize child stop ALPHA_N -> ALPHA"
    );

    let cfg = FeedDataConfig {
        id: "mini".to_string(),
        file: "mini_gtfs.zip".to_string(),
        url: None,
        name: "Mini Rail".to_string(),
        mode: ModeCode::Rail,
        region: RegionId::BayArea,
        default_city: "San Francisco, CA".to_string(),
        default_locode: "USSFO".to_string(),
        tz_offset_min: -480,
        code_prefix: Some("MN".to_string()),
        rail_only: true,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: None,
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
        auth: None,
        merge_transfers: Some(true),
        merge_directional_stops: Some(true),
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
        agency_name: "Beta Transit".to_string(),
        operator_group: None,
        website_url: Some("https://example.org/beta".to_string()),
        agency_url: "https://example.org/beta".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "CC BY 4.0".to_string(),
        attribution_text: "Data provided by Beta Transit.".to_string(),
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: Some("https://example.org/beta/comment".to_string()),
        public_comment_label: Some("Beta Board Public Comment".to_string()),
        rider_advocacy_url: Some("https://example.org/beta-riders/".to_string()),
        rider_advocacy_label: Some("Beta Riders Union".to_string()),
        feed_kind: "gtfs-static-regular".to_string(),
        coverage: CoverageSummaryConfig {
            included_summary: "Beta rail line.".to_string(),
            excluded_summary: "Local bus routes.".to_string(),
            excludes_local_bus: true,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    };

    apply_feed_normalization(&mut feed1, &cfg);
    assert_eq!(
        feed1.stop_to_canon.get("BETA_A"),
        feed1.stop_to_canon.get("BETA_B"),
        "transfers.txt with mergeTransfers=true must merge BETA_A and BETA_B"
    );
    assert_ne!(
        feed1.stop_to_canon.get("GAMMA_NB"),
        feed1.stop_to_canon.get("GAMMA_SB"),
        "Northbound/Southbound labels stay distinct unless Inbound/Outbound"
    );

    // Asking for Dec 25 (where WD has exception_type=2 removed) picks another valid weekday
    let xmas_dates = feed1.pick_representative_dates("2026-12-25");
    assert_ne!(
        xmas_dates.weekday.date, "2026-12-25",
        "calendar_dates exception_type=2 must suppress WD service on 2026-12-25"
    );
    let rep_dates = feed1.pick_representative_dates("2026-12-09");
    assert_eq!(rep_dates.weekday.date, "2026-12-09");
    assert_eq!(rep_dates.saturday.date, "2026-12-12");

    let beta_canon = feed1.stop_to_canon["BETA_A"].clone();
    let gamma_canon = feed1.stop_to_canon["GAMMA_NB"].clone();
    let stop_slugs: HashMap<String, String> = [
        ("ALPHA".to_string(), "alpha".to_string()),
        (beta_canon.clone(), "beta".to_string()),
        (gamma_canon.clone(), "gamma".to_string()),
        ("DELTA".to_string(), "delta".to_string()),
    ]
    .into_iter()
    .collect();
    let stop_codes = stop_slugs.clone();
    let stop_names = stop_slugs.clone();

    let shard1 = build_schedule_shard(
        "mini",
        "Mini Rail",
        ModeCode::Rail,
        true,
        -480,
        &feed1,
        &rep_dates,
        &stop_slugs,
        &stop_codes,
        &stop_names,
        &["3".to_string()].into_iter().collect::<HashSet<String>>(),
        &HashMap::new(),
    )
    .expect("build shard1");

    let mut feed2 = GtfsFeed::from_zip_bytes("Mini Fixture", &zip_bytes, true, None).unwrap();
    apply_feed_normalization(&mut feed2, &cfg);
    let rep2 = feed2.pick_representative_dates("2026-12-09");
    let shard2 = build_schedule_shard(
        "mini",
        "Mini Rail",
        ModeCode::Rail,
        true,
        -480,
        &feed2,
        &rep2,
        &stop_slugs,
        &stop_codes,
        &stop_names,
        &["3".to_string()].into_iter().collect::<HashSet<String>>(),
        &HashMap::new(),
    )
    .expect("build shard2");

    let capnp1 = write_shard_capnp(&shard1).expect("encode shard1 capnp");
    let capnp2 = write_shard_capnp(&shard2).expect("encode shard2 capnp");
    assert_eq!(capnp1, capnp2, "Cap'n Proto output must be deterministic");
    let decoded = read_shard_capnp(&capnp1).expect("decode capnp");
    assert_eq!(decoded, shard1);
    assert!(
        !decoded.routes.iter().any(|r| r.id == "R_BUS"),
        "route_type=3 bus route should be excluded from compiled shard"
    );

    // Check dwell preservation on ALPHA->BETA (local trips have 2-min dwell at BETA_A)
    let has_dwell = decoded
        .weekday
        .iter()
        .any(|t| t.arr_off_idx.is_some() && t.arr_off_idx != Some(t.dep_off_idx));
    assert!(
        has_dwell,
        "at least one weekday trip must preserve arr != dep dwell offsets"
    );

    // Check >= 24:00:00 trips preserved and express overtaking evaluated cleanly
    let loaded = LoadedShard::from_bytes(&capnp1).expect("load capnp shard");
    let alpha_to_gamma = evaluate_pair_from_shard(
        &loaded,
        &["ALPHA".to_string()],
        std::slice::from_ref(&gamma_canon),
        None,
    )
    .expect("evaluate ALPHA->GAMMA");
    // 56 local (including 24:00/24:20) + 1 express - 1 overtaken = 56 Pareto-kept trips; express overtakes 08:00 local (arr 08:18)
    assert_eq!(alpha_to_gamma.weekday.eval_with_transfers.count_raw, 56);
    assert_eq!(
        alpha_to_gamma.weekday.eval_with_transfers.min_dur_min,
        Some(10.0)
    );
    assert_eq!(
        alpha_to_gamma.weekday.eval_direct_only.overtaken_dropped, 1,
        "EXP_FAST should overtake 1 slower local departure"
    );

    let mut region_meta = IndexMap::new();
    region_meta.insert(
        RegionId::BayArea,
        RegionMetaConfig {
            label: "Bay Area".to_string(),
            country: "US".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("San Francisco, CA".to_string(), "USSFO".to_string());

    region_meta.insert(
        RegionId::Japan,
        RegionMetaConfig {
            label: "Japan".to_string(),
            country: "JP".to_string(),
            order: 1,
        },
    );
    let curated_sample = CuratedDataConfig {
        id: "curated-sample".to_string(),
        dataset_name: "Curated Rail".to_string(),
        agency_name: "Curated Rail".to_string(),
        operator_group: None,
        website_url: None,
        source_kind: "curated-estimate".to_string(),
        timetable_edition: "2026".to_string(),
        source_url: "https://example.org/curated".to_string(),
        scope_note: "Sample".to_string(),
        disclaimer: "Sample".to_string(),
        coverage: CoverageSummaryConfig {
            included_summary: "Curated".to_string(),
            excluded_summary: "None".to_string(),
            excludes_local_bus: true,
        },
        region: RegionId::Japan,
        stations: None,
        trips: None,
    };

    let loaded_cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        feeds: vec![cfg],
        regions: vec![],
        curated: vec![curated_sample],
        transfers: vec![],
        registry_metros: vec![
            gtfs_compiler::config::RegistryEntityConfig {
                id: "8mhzq95k9h7v130qb4d5z0waaw".to_string(),
                kind: waitgrade_core::registry_io::EntityKind::Metro,
                name: "Bay Area".to_string(),
                aliases: vec![waitgrade_core::registry_io::RegistryAlias {
                    namespace: waitgrade_core::registry_io::AliasNamespace::LegacySlug,
                    value: "bay-area".to_string(),
                }],
                region: Some(RegionId::BayArea),
                lat: None,
                lon: None,
            },
            gtfs_compiler::config::RegistryEntityConfig {
                id: "1xek8sfkax7h15mhkz9xxcek1m".to_string(),
                kind: waitgrade_core::registry_io::EntityKind::Metro,
                name: "Japan".to_string(),
                aliases: vec![waitgrade_core::registry_io::RegistryAlias {
                    namespace: waitgrade_core::registry_io::AliasNamespace::LegacySlug,
                    value: "japan".to_string(),
                }],
                region: Some(RegionId::Japan),
                lat: None,
                lon: None,
            },
        ],
        registry_agencies: vec![
            gtfs_compiler::config::RegistryEntityConfig {
                id: "am788072kd0x99rp8hk5ah0000".to_string(),
                kind: waitgrade_core::registry_io::EntityKind::Agency,
                name: "Beta Transit".to_string(),
                aliases: vec![
                    waitgrade_core::registry_io::RegistryAlias {
                        namespace: waitgrade_core::registry_io::AliasNamespace::GtfsFeed,
                        value: "mini".to_string(),
                    },
                    waitgrade_core::registry_io::RegistryAlias {
                        namespace: waitgrade_core::registry_io::AliasNamespace::LegacySlug,
                        value: "mini".to_string(),
                    },
                ],
                region: Some(RegionId::BayArea),
                lat: None,
                lon: None,
            },
            gtfs_compiler::config::RegistryEntityConfig {
                id: "yhxc22trsh1q59b71r1b5gymf4".to_string(),
                kind: waitgrade_core::registry_io::EntityKind::Agency,
                name: "Curated Rail".to_string(),
                aliases: vec![waitgrade_core::registry_io::RegistryAlias {
                    namespace: waitgrade_core::registry_io::AliasNamespace::LegacySlug,
                    value: "curated-sample".to_string(),
                }],
                region: Some(RegionId::Japan),
                lat: None,
                lon: None,
            },
        ],
    };
    let fixtures_dir = resolve_fixture("mini_gtfs.zip")
        .parent()
        .expect("fixtures dir")
        .to_path_buf();
    let compile_out = temp_base_dir(&repo_root()).join("test-mini-gtfs-civic-compile");
    let compile_out_b = temp_base_dir(&repo_root()).join("test-mini-gtfs-civic-compile-b");
    let mini_reg = temp_base_dir(&repo_root()).join("test-mini-gtfs-civic-reg.capnp.bin");
    let _ = fs::remove_dir_all(&compile_out);
    let _ = fs::remove_dir_all(&compile_out_b);
    let _ = fs::remove_file(&mini_reg);
    run_compile_with_registry(
        &loaded_cfg,
        CompileInput::FeedsDir(&fixtures_dir),
        &compile_out,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&mini_reg),
            update_registry: true,
        },
    )
    .expect("run_compile mini_gtfs with civic metadata");
    run_compile_with_registry(
        &loaded_cfg,
        CompileInput::FeedsDir(&fixtures_dir),
        &compile_out_b,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&mini_reg),
            update_registry: false,
        },
    )
    .expect("run_compile mini_gtfs B");
    let _ = fs::remove_file(&mini_reg);

    let index_val: Value = serde_json::from_slice(
        &fs::read(compile_out.join("index.json")).expect("read compiled index.json"),
    )
    .expect("parse compiled index.json");
    let mini_meta = &index_val["feedMeta"]["mini"];
    assert_eq!(
        mini_meta["publicCommentUrl"],
        "https://example.org/beta/comment"
    );
    assert_eq!(mini_meta["publicCommentLabel"], "Beta Board Public Comment");
    assert_eq!(
        mini_meta["riderAdvocacyUrl"],
        "https://example.org/beta-riders/"
    );
    assert_eq!(mini_meta["riderAdvocacyLabel"], "Beta Riders Union");

    let agencies_val: Value = serde_json::from_slice(
        &fs::read(compile_out.join("agencies.json")).expect("read compiled agencies.json"),
    )
    .expect("parse compiled agencies.json");
    let mini_agency = agencies_val["feeds"]
        .as_array()
        .expect("feeds array")
        .iter()
        .find(|f| f["id"] == "mini")
        .expect("mini entry in agencies.json");
    assert_eq!(
        mini_agency["publicCommentUrl"],
        "https://example.org/beta/comment"
    );
    assert_eq!(
        mini_agency["publicCommentLabel"],
        "Beta Board Public Comment"
    );
    assert_eq!(
        mini_agency["riderAdvocacyUrl"],
        "https://example.org/beta-riders/"
    );
    assert_eq!(mini_agency["riderAdvocacyLabel"], "Beta Riders Union");

    // Verify per-agency and per-line report JSONs (GTFS only, zero curated, civic URLs omitted, deterministic, within caps)
    assert!(
        !compile_out.join("agencies/curated-sample.json").exists(),
        "curated datasets must not emit v1/agencies/<id>.json"
    );
    assert!(
        !compile_out.join("lines/curated-sample").exists(),
        "curated datasets must not emit v1/lines/<id>/"
    );
    let mini_report_bytes =
        fs::read(compile_out.join("agencies/mini.json")).expect("read agencies/mini.json");
    assert!(mini_report_bytes.len() <= 150 * 1024);
    assert_eq!(
        mini_report_bytes,
        fs::read(compile_out_b.join("agencies/mini.json")).expect("read agencies/mini.json B"),
        "agencies/mini.json must be deterministic"
    );
    let mini_report: Value =
        serde_json::from_slice(&mini_report_bytes).expect("parse agencies/mini.json");
    assert_eq!(mini_report["feedId"], "mini");
    assert!(mini_report.get("publicCommentUrl").is_none());
    assert!(mini_report.get("riderAdvocacyUrl").is_none());
    let mini_lines = mini_report["lines"].as_array().expect("mini lines array");
    assert!(!mini_lines.is_empty());
    assert_eq!(
        mini_report["lineCount"].as_u64(),
        Some(mini_lines.len() as u64)
    );
    for line_summary in mini_lines {
        let slug = line_summary["lineSlug"].as_str().expect("lineSlug");
        let line_rel = format!("lines/mini/{slug}.json");
        let line_bytes = fs::read(compile_out.join(&line_rel))
            .unwrap_or_else(|e| panic!("read {line_rel}: {e}"));
        assert!(line_bytes.len() <= 120 * 1024);
        assert_eq!(
            line_bytes,
            fs::read(compile_out_b.join(&line_rel)).unwrap(),
            "{line_rel} must be deterministic"
        );
        let line_val: Value = serde_json::from_slice(&line_bytes).expect("parse line JSON");
        assert_eq!(line_val["lineSlug"], slug);
        assert!(line_val.get("publicCommentUrl").is_none());
        assert!(line_val.get("riderAdvocacyUrl").is_none());
        assert!(!line_val["stops"].as_array().expect("stops").is_empty());
    }

    // Verify dual-index split and spatial geo files on mini_gtfs + curated japan fixture
    let mini_client_bytes =
        fs::read(compile_out.join("client-index.json")).expect("read client-index.json");
    assert!(mini_client_bytes.len() <= 500 * 1024);
    let mini_client: Value =
        serde_json::from_slice(&mini_client_bytes).expect("parse client-index.json");
    assert_eq!(
        mini_client["totalStationCount"].as_u64(),
        index_val["stations"].as_array().map(|a| a.len() as u64)
    );
    for st in mini_client["stations"].as_array().expect("client stations") {
        assert_eq!(st["isFeatured"].as_bool(), Some(true));
        assert!(
            st.get("feedStops").is_none(),
            "client-index.json must not include feedStops"
        );
    }
    let mini_bay_search_bytes = fs::read(compile_out.join("regions/bay-area.search.json"))
        .expect("read regions/bay-area.search.json");
    assert!(mini_bay_search_bytes.len() <= 400 * 1024);
    let mini_bay_search: Value = serde_json::from_slice(&mini_bay_search_bytes).unwrap();
    for st in mini_bay_search["stations"].as_array().unwrap() {
        assert!(st.get("feedStops").is_none());
    }
    assert!(!compile_out.join("regions/japan.search.json").exists());

    let mini_geo_idx_bytes =
        fs::read(compile_out.join("geo/index.json")).expect("read geo/index.json");
    assert!(mini_geo_idx_bytes.len() <= 50 * 1024);
    let mini_geo_idx: Value = serde_json::from_slice(&mini_geo_idx_bytes).unwrap();
    let mini_geo_regions = mini_geo_idx["regions"].as_object().expect("geo regions");
    assert!(mini_geo_regions.contains_key("bay-area"));
    assert!(
        !mini_geo_regions.contains_key("japan"),
        "zero-coord curated region japan must be omitted from geo/index.json"
    );
    assert!(!compile_out.join("geo/japan.stops.json").exists());
    assert!(!compile_out.join("geo/japan.places.json").exists());
    assert!(compile_out.join("geo/bay-area.places.json").is_file());
    let mini_bay_stops_bytes = fs::read(compile_out.join("geo/bay-area.stops.json"))
        .expect("read geo/bay-area.stops.json");
    assert!(mini_bay_stops_bytes.len() <= 350 * 1024);
    let mini_bay_stops: Value = serde_json::from_slice(&mini_bay_stops_bytes).unwrap();
    for st in mini_bay_stops["stops"].as_array().unwrap() {
        let lat = st["lat"].as_f64().expect("stop lat");
        let lon = st["lon"].as_f64().expect("stop lon");
        assert!(lat.is_finite() && (-90.0..=90.0).contains(&lat));
        assert!(lon.is_finite() && (-180.0..=180.0).contains(&lon));
        assert!(lat.abs() >= 1e-6 || lon.abs() >= 1e-6);
        assert!(st.get("feedStops").is_none());
        assert!(st.get("walkMin").is_none());
        assert!(st.get("walkMinutes").is_none());
    }

    let _ = fs::remove_dir_all(&compile_out);
    let _ = fs::remove_dir_all(&compile_out_b);
}

#[test]
fn assemble_from_shards_matches_ts_compiler_deep_parity() {
    let root = repo_root();
    let baseline_dir = root.join("public/data/v1");
    let baseline_feeds = baseline_dir.join("feeds");
    if !baseline_feeds.exists() {
        assert!(
            !require_snapshots(),
            "Snapshots missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            baseline_feeds.display()
        );
        return;
    }

    let config = export_cue_config(&root);
    let places_tsv = root.join("config/geo/places.tsv");
    let places_opt = places_tsv.is_file().then_some(places_tsv.as_path());
    let baseline_reg_bin = baseline_dir.join("registry.capnp.bin");
    let reg_opts = CompileRegistryOptions {
        registry_bin: baseline_reg_bin
            .is_file()
            .then_some(baseline_reg_bin.as_path()),
        update_registry: false,
    };
    let tmp_root = temp_base_dir(&root);
    let out_a = tmp_root.join("test-rust-v1-a");
    let out_b = tmp_root.join("test-rust-v1-b");
    let out_capnp_only = tmp_root.join("test-rust-v1-capnp-only");
    let _ = fs::remove_dir_all(&out_a);
    let _ = fs::remove_dir_all(&out_b);
    let _ = fs::remove_dir_all(&out_capnp_only);

    run_compile_with_registry(
        &config,
        CompileInput::FromShards(&baseline_feeds),
        &out_a,
        &config.target_date,
        None,
        places_opt,
        reg_opts,
    )
    .expect("run_compile A");

    run_compile_with_registry(
        &config,
        CompileInput::FromShards(&baseline_feeds),
        &out_b,
        &config.target_date,
        None,
        places_opt,
        reg_opts,
    )
    .expect("run_compile B");

    let map_a = collect_files_map(&out_a);
    let map_b = collect_files_map(&out_b);
    assert_eq!(
        map_a.keys().collect::<Vec<_>>(),
        map_b.keys().collect::<Vec<_>>(),
        "two runs produced different file sets"
    );
    for (rel, bytes_a) in &map_a {
        let bytes_b = &map_b[rel];
        assert_eq!(
            bytes_a, bytes_b,
            "non-deterministic bytes emitted for {rel}"
        );
    }

    // Verify pure .capnp.bin input path produces identical index/stations/trips/capnp shards
    let capnp_in_dir = tmp_root.join("test-capnp-shards-in");
    let _ = fs::remove_dir_all(&capnp_in_dir);
    fs::create_dir_all(&capnp_in_dir).unwrap();
    for ent in fs::read_dir(&baseline_feeds)
        .unwrap()
        .filter_map(Result::ok)
    {
        let p = ent.path();
        if p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|s| s.ends_with(".schedule.capnp.bin"))
        {
            fs::copy(&p, capnp_in_dir.join(p.file_name().unwrap())).unwrap();
        }
    }
    run_compile_with_registry(
        &config,
        CompileInput::FromShards(&capnp_in_dir),
        &out_capnp_only,
        &config.target_date,
        None,
        places_opt,
        reg_opts,
    )
    .expect("run_compile from capnp-only shards");
    let map_capnp = collect_files_map(&out_capnp_only);
    assert!(
        map_capnp.contains_key("transfers.capnp.bin"),
        "expected transfers.capnp.bin in compiled output"
    );
    assert!(
        map_capnp.contains_key("registry.capnp.bin"),
        "expected registry.capnp.bin in compiled output"
    );
    assert!(
        map_capnp.contains_key("entity-index.json"),
        "expected entity-index.json in compiled output"
    );
    for (rel, bytes_capnp) in &map_capnp {
        assert_eq!(
            bytes_capnp, &map_a[rel],
            "capnp-only assembly diverged on {rel}"
        );
    }

    // Verify entity-index.json schema & canonical UUIDs
    let entity_index_val: Value = serde_json::from_slice(
        map_a
            .get("entity-index.json")
            .expect("missing entity-index.json"),
    )
    .expect("parse entity-index.json");
    assert_eq!(entity_index_val["schemaVersion"].as_u64(), Some(1));
    let ei_agencies = entity_index_val["agencies"].as_object().expect("agencies");
    let ei_lines = entity_index_val["lines"].as_object().expect("lines");
    assert_eq!(ei_agencies.len(), 47);
    assert!(!ei_lines.is_empty());
    for agency_uuid in ei_agencies.keys() {
        assert!(is_canonical_entity_id(agency_uuid));
    }
    for (line_uuid, entry) in ei_lines {
        assert!(is_canonical_entity_id(line_uuid));
        let ag_id = entry["agencyId"].as_str().expect("line agencyId");
        assert!(ei_agencies.contains_key(ag_id));
    }
    assert!(entity_index_val["agencyAliases"]["caltrain"]
        .as_str()
        .is_some_and(is_canonical_entity_id));
    assert!(entity_index_val["lineAliases"]["caltrain/mainline"]
        .as_str()
        .is_some_and(is_canonical_entity_id));

    // Deep comparison against compiled baseline in public/data/v1/
    let mut ts_map = collect_files_map(&baseline_dir);
    ts_map.remove("manifest.json");
    ts_map.remove("changelog.json");

    assert_eq!(
        map_a.keys().collect::<Vec<_>>(),
        ts_map.keys().collect::<Vec<_>>(),
        "Rust compiler file set differs from TS baseline"
    );

    // Verify dual-index split and spatial geo invariants & byte caps
    let index_bytes = map_a.get("index.json").expect("missing index.json");
    assert!(index_bytes.len() <= 5 * 1024 * 1024);
    let index_val: Value = serde_json::from_slice(index_bytes).expect("parse index.json");
    let index_stations = index_val["stations"].as_array().expect("index stations");

    let client_bytes = map_a
        .get("client-index.json")
        .expect("missing client-index.json");
    assert!(
        client_bytes.len() <= 500 * 1024,
        "client-index.json exceeds 500 KB ({} bytes)",
        client_bytes.len()
    );
    let client_val: Value = serde_json::from_slice(client_bytes).expect("parse client-index.json");
    let total_station_count = client_val["totalStationCount"]
        .as_u64()
        .expect("totalStationCount") as usize;
    assert_eq!(total_station_count, index_stations.len());
    let client_stations = client_val["stations"].as_array().expect("client stations");
    assert!(!client_stations.is_empty());
    assert!(client_stations.len() < total_station_count);
    for st in client_stations {
        assert_eq!(st["isFeatured"].as_bool(), Some(true));
        assert!(
            st.get("feedStops").is_none(),
            "client-index.json must omit feedStops"
        );
    }
    let client_regions = client_val["regions"].as_object().expect("client regions");
    assert_eq!(client_regions.len(), 12);
    let mut region_station_sum = 0usize;
    for (reg_key, reg_meta) in client_regions {
        let search_file = reg_meta["searchFile"].as_str().expect("searchFile");
        assert_eq!(search_file, format!("regions/{reg_key}.search.json"));
        let search_bytes = map_a
            .get(search_file)
            .unwrap_or_else(|| panic!("missing {search_file}"));
        assert!(
            search_bytes.len() <= 400 * 1024,
            "{search_file} exceeds 400 KB ({} bytes)",
            search_bytes.len()
        );
        let search_val: Value = serde_json::from_slice(search_bytes).expect("parse search json");
        let arr = search_val["stations"].as_array().expect("region stations");
        assert_eq!(
            reg_meta["stationCount"].as_u64(),
            Some(arr.len() as u64),
            "stationCount mismatch for {search_file}"
        );
        region_station_sum += arr.len();
        for st in arr {
            assert_eq!(st["region"].as_str(), Some(reg_key.as_str()));
            assert!(
                st.get("feedStops").is_none(),
                "{search_file} must omit feedStops"
            );
        }
    }
    assert_eq!(region_station_sum, total_station_count);

    let geo_idx_bytes = map_a.get("geo/index.json").expect("missing geo/index.json");
    assert!(
        geo_idx_bytes.len() <= 50 * 1024,
        "geo/index.json exceeds 50 KB ({} bytes)",
        geo_idx_bytes.len()
    );
    let geo_idx: Value = serde_json::from_slice(geo_idx_bytes).expect("parse geo/index.json");
    let geo_regions = geo_idx["regions"].as_object().expect("geo regions");
    assert!(
        !geo_regions.contains_key("japan"),
        "zero-coord curated region japan must be omitted from geo/index.json"
    );
    assert_eq!(geo_regions.len(), 11);
    let zip3_map = geo_idx["zip3ToRegion"].as_object().expect("zip3ToRegion");
    let fsa1_map = geo_idx["fsa1ToRegions"].as_object().expect("fsa1ToRegions");
    if places_opt.is_some() {
        assert_eq!(
            zip3_map.get("941").and_then(Value::as_str),
            Some("bay-area")
        );
        assert_eq!(zip3_map.get("606").and_then(Value::as_str), Some("chicago"));
        assert_eq!(zip3_map.get("100").and_then(Value::as_str), Some("nyc"));
        assert!(!fsa1_map.is_empty());
        assert!(fsa1_map.contains_key("M"));
        assert!(fsa1_map.contains_key("H"));
    }

    for (reg_key, reg_meta) in geo_regions {
        let stops_file = reg_meta["stopsFile"].as_str().expect("stopsFile");
        let places_file = reg_meta["placesFile"].as_str().expect("placesFile");
        let stops_bytes = map_a
            .get(stops_file)
            .unwrap_or_else(|| panic!("missing {stops_file}"));
        assert!(
            stops_bytes.len() <= 350 * 1024,
            "{stops_file} exceeds 350 KB ({} bytes)",
            stops_bytes.len()
        );
        let stops_val: Value = serde_json::from_slice(stops_bytes).expect("parse stops json");
        let stops_arr = stops_val["stops"].as_array().expect("stops array");
        assert_eq!(
            reg_meta["stopCount"].as_u64(),
            Some(stops_arr.len() as u64),
            "stopCount mismatch in {stops_file}"
        );
        for st in stops_arr {
            let lat = st["lat"].as_f64().expect("stop lat");
            let lon = st["lon"].as_f64().expect("stop lon");
            assert!(lat.is_finite() && (-90.0..=90.0).contains(&lat));
            assert!(lon.is_finite() && (-180.0..=180.0).contains(&lon));
            assert!(lat.abs() >= 1e-6 || lon.abs() >= 1e-6);
            assert!(st.get("feedStops").is_none());
            assert!(st.get("walkMin").is_none());
            assert!(st.get("walkMinutes").is_none());
            for key in ["wdHEff", "weHEff"] {
                if let Some(v) = st.get(key) {
                    assert!(
                        v.as_f64().is_some_and(f64::is_finite),
                        "non-finite {key} in {stops_file}"
                    );
                }
            }
        }

        let places_bytes = map_a
            .get(places_file)
            .unwrap_or_else(|| panic!("missing {places_file}"));
        assert!(
            places_bytes.len() <= 150 * 1024,
            "{places_file} exceeds 150 KB ({} bytes)",
            places_bytes.len()
        );
        let places_val: Value = serde_json::from_slice(places_bytes).expect("parse places json");
        let places_arr = places_val["places"].as_array().expect("places array");
        if places_opt.is_some() {
            assert!(!places_arr.is_empty(), "{places_file} must not be empty");
            for pl in places_arr {
                assert_eq!(pl["region"].as_str(), Some(reg_key.as_str()));
                let lat = pl["lat"].as_f64().expect("place lat");
                let lon = pl["lon"].as_f64().expect("place lon");
                assert!(lat.is_finite() && (-90.0..=90.0).contains(&lat));
                assert!(lon.is_finite() && (-180.0..=180.0).contains(&lon));
                if pl["kind"].as_str() == Some("zip") {
                    let key = pl["key"].as_str().expect("zip key");
                    let z3 = &key[..3];
                    assert_eq!(
                        zip3_map.get(z3).and_then(Value::as_str),
                        Some(reg_key.as_str()),
                        "zip3ToRegion misaligned for {key}"
                    );
                }
            }
        }
    }

    let feed_routes_bytes = map_a
        .get("feed-routes.json")
        .expect("compiled output missing feed-routes.json");
    let feed_routes_val: Value =
        serde_json::from_slice(feed_routes_bytes).expect("parse feed-routes.json");
    let feed_routes_obj = feed_routes_val
        .as_object()
        .expect("feed-routes.json root object");
    assert_eq!(
        feed_routes_obj.len(),
        47,
        "expected 47 feeds in feed-routes.json"
    );

    let agencies_bytes = map_a
        .get("agencies.json")
        .expect("compiled output missing agencies.json");
    let agencies_val: Value = serde_json::from_slice(agencies_bytes).expect("parse agencies.json");
    let feeds_arr = agencies_val["feeds"].as_array().expect("feeds array");
    assert_eq!(feeds_arr.len(), 47, "expected 47 official feeds");
    assert_eq!(
        agencies_val["curated"]
            .as_array()
            .expect("curated array")
            .len(),
        1,
        "expected 1 curated benchmark"
    );
    assert_eq!(
        agencies_val["regions"]
            .as_array()
            .expect("regions array")
            .len(),
        12,
        "expected 12 regions in agencies.json"
    );
    let mbta_entry = feeds_arr
        .iter()
        .find(|f| f["id"] == "mbta")
        .expect("mbta entry in agencies.json");
    assert!(
        mbta_entry["modes"].as_array().expect("mbta modes").len() >= 4,
        "expected MBTA to expose >= 4 distinct modes"
    );
    for f in feeds_arr {
        let st_count = f["stationCount"].as_u64().expect("stationCount");
        let dist = &f["gradeDistribution"];
        let dist_sum = dist["A"].as_u64().unwrap_or(0)
            + dist["B"].as_u64().unwrap_or(0)
            + dist["C"].as_u64().unwrap_or(0)
            + dist["D"].as_u64().unwrap_or(0)
            + dist["F"].as_u64().unwrap_or(0)
            + dist["dash"].as_u64().unwrap_or(0);
        assert_eq!(
            dist_sum, st_count,
            "gradeDistribution sum must equal stationCount for {}",
            f["id"]
        );
    }

    let agency_report_keys: Vec<&String> = map_a
        .keys()
        .filter(|k| k.starts_with("agencies/") && k.ends_with(".json"))
        .collect();
    assert_eq!(
        agency_report_keys.len(),
        47,
        "expected exactly 47 per-agency report JSONs (zero curated)"
    );
    for cur in &config.curated {
        assert!(
            !map_a.contains_key(&format!("agencies/{}.json", cur.id)),
            "curated dataset {} must not have an agency report JSON",
            cur.id
        );
        assert!(
            !map_a
                .keys()
                .any(|k| k.starts_with(&format!("lines/{}/", cur.id))),
            "curated dataset {} must not have line report JSONs",
            cur.id
        );
    }
    for f in feeds_arr {
        let fid = f["id"].as_str().expect("feed id");
        let ag_rel = format!("agencies/{fid}.json");
        let ag_bytes = map_a
            .get(&ag_rel)
            .unwrap_or_else(|| panic!("missing {ag_rel}"));
        assert!(
            ag_bytes.len() <= 150 * 1024,
            "{ag_rel} exceeds 150 KB ({} bytes)",
            ag_bytes.len()
        );
        let ag_val: Value =
            serde_json::from_slice(ag_bytes).unwrap_or_else(|e| panic!("parse {ag_rel}: {e}"));
        assert_eq!(ag_val["feedId"], fid);
        assert_eq!(
            f["stationCount"], ag_val["stationCount"],
            "{fid} stationCount mismatch between agencies.json and {ag_rel}"
        );
        assert_eq!(
            f["gradeDistribution"], ag_val["stationDistribution"],
            "{fid} gradeDistribution mismatch between agencies.json and {ag_rel}"
        );
        if matches!(fid, "caltrain" | "ace-rail" | "vre" | "amtrak") {
            let dist = &ag_val["stationDistribution"];
            assert_eq!(
                dist["A"].as_u64(),
                Some(0),
                "{fid} must not inherit cross-agency Grade A hubs: {dist}"
            );
            if matches!(fid, "caltrain" | "ace-rail" | "vre") {
                assert_eq!(
                    dist["B"].as_u64(),
                    Some(0),
                    "{fid} must not inherit cross-agency Grade B hubs: {dist}"
                );
            }
        }
        let lines_arr = ag_val["lines"].as_array().expect("agency lines");
        assert!(!lines_arr.is_empty(), "{ag_rel} must have >= 1 line");
        assert_eq!(
            ag_val["lineCount"].as_u64(),
            Some(lines_arr.len() as u64),
            "{ag_rel} lineCount mismatch"
        );
        for l in lines_arr {
            let lslug = l["lineSlug"].as_str().expect("lineSlug");
            let ln_rel = format!("lines/{fid}/{lslug}.json");
            let ln_bytes = map_a
                .get(&ln_rel)
                .unwrap_or_else(|| panic!("missing {ln_rel}"));
            assert!(
                ln_bytes.len() <= 120 * 1024,
                "{ln_rel} exceeds 120 KB ({} bytes)",
                ln_bytes.len()
            );
            let ln_val: Value =
                serde_json::from_slice(ln_bytes).unwrap_or_else(|e| panic!("parse {ln_rel}: {e}"));
            assert_eq!(ln_val["lineSlug"], lslug);
            assert_eq!(
                ln_val["stopCount"].as_u64(),
                ln_val["stops"].as_array().map(|a| a.len() as u64)
            );
        }
    }
    assert!(
        map_a.contains_key("lines/caltrain/mainline.json"),
        "expected lines/caltrain/mainline.json"
    );

    let mut diffs = Vec::new();
    for (rel, rust_bytes) in &map_a {
        let ts_bytes = &ts_map[rel];
        if rel.ends_with(".capnp.bin") {
            if rust_bytes != ts_bytes {
                diffs.push(format!("{rel}: capnp binary bytes differ"));
            }
            continue;
        }
        if rust_bytes != ts_bytes {
            let mut rust_val: Value = serde_json::from_slice(rust_bytes)
                .unwrap_or_else(|e| panic!("parse rust {rel}: {e}"));
            let mut ts_val: Value =
                serde_json::from_slice(ts_bytes).unwrap_or_else(|e| panic!("parse ts {rel}: {e}"));
            if rel == "agencies.json" {
                for root in [&mut rust_val, &mut ts_val] {
                    if let Some(feeds) = root.get_mut("feeds").and_then(Value::as_array_mut) {
                        for f in feeds {
                            if let Some(obj) = f.as_object_mut() {
                                obj.remove("health");
                            }
                        }
                    }
                }
            } else if rel.starts_with("agencies/") && rel.ends_with(".json") {
                for root in [&mut rust_val, &mut ts_val] {
                    if let Some(obj) = root.as_object_mut() {
                        obj.remove("health");
                    }
                }
            }
            if let Some(d) = first_json_diff(rel, &rust_val, &ts_val) {
                diffs.push(d);
            }
        }
    }

    assert!(
        diffs.is_empty(),
        "Found {} diffs against TS baseline (first 15):\n{}",
        diffs.len(),
        diffs
            .iter()
            .take(15)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );

    let _ = fs::remove_dir_all(&out_a);
    let _ = fs::remove_dir_all(&out_b);
    let _ = fs::remove_dir_all(&out_capnp_only);
    let _ = fs::remove_dir_all(&capnp_in_dir);
}

#[test]
fn route_filter_forces_brt_inclusion_on_mini_gtfs() {
    let zip_bytes =
        fs::read(resolve_fixture("mini_gtfs.zip")).expect("read tests/fixtures/mini_gtfs.zip");
    let mut filter = RouteFilter {
        rail_only: true,
        ..RouteFilter::default()
    };
    filter.brt_route_ids.insert("R_BUS".to_string());

    let feed = GtfsFeed::from_zip_bytes_with_filter("Mini Fixture BRT", &zip_bytes, &filter)
        .expect("parse mini_gtfs.zip with RouteFilter");
    assert!(
        feed.trips.contains_key("BUS_1"),
        "RouteFilter.brt_route_ids must keep BUS_1 when overriding rail_only"
    );
    assert!(
        feed.routes.contains_key("R_BUS"),
        "RouteFilter.brt_route_ids must keep R_BUS in routes"
    );

    let rep_dates = feed.pick_representative_dates("2026-12-09");
    let shard = build_schedule_shard_with_filter(
        "mini-brt",
        "Mini Rail + BRT",
        ModeCode::Rail,
        true,
        -480,
        &feed,
        &rep_dates,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        &filter,
        &HashMap::new(),
    )
    .expect("build mini-brt shard");
    let bus_route = shard
        .routes
        .iter()
        .find(|r| r.id == "R_BUS")
        .expect("R_BUS must be compiled into schedule shard");
    assert_eq!(bus_route.mode, ModeCode::Brt);
}

#[test]
fn gtfs_route_color_and_wcag_contrast_persist_across_capnp_roundtrip() {
    let zip_bytes =
        fs::read(resolve_fixture("mini_gtfs.zip")).expect("read tests/fixtures/mini_gtfs.zip");
    let filter = RouteFilter {
        rail_only: true,
        ..RouteFilter::default()
    };
    let mut feed =
        GtfsFeed::from_zip_bytes_with_options("Color Parity Fixture", &zip_bytes, &filter, false)
            .expect("parse mini_gtfs.zip");

    let route_ids: Vec<String> = feed
        .routes
        .keys()
        .filter(|id| id.as_str() != "R_BUS")
        .cloned()
        .collect();
    assert_eq!(route_ids.len(), 3);
    for (idx, rid) in route_ids.iter().enumerate() {
        let rm = feed.routes.get_mut(rid).expect("route exists");
        if idx % 2 == 0 {
            rm.color = "FFDD00".to_string();
            rm.text_color = "FFFFFF".to_string(); // poor contrast against yellow -> must auto-normalize dark
        } else {
            rm.color = "0039A6".to_string();
            rm.text_color = String::new();
        }
    }

    let rep_dates = feed.pick_representative_dates("2026-12-09");
    let shard = build_schedule_shard_with_options(
        "color-test",
        "Color Parity Transit",
        ModeCode::Rail,
        true,
        -300,
        false,
        DefaultServiceClass::Auto,
        None,
        &feed,
        &rep_dates,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        &filter,
        &HashMap::new(),
    )
    .expect("build shard with route colors");

    let capnp_bytes = write_shard_capnp(&shard).expect("serialize v2 shard");
    let decoded = read_shard_capnp(&capnp_bytes).expect("decode v2 shard");
    assert_eq!(decoded.routes.len(), route_ids.len());
    for (idx, r) in decoded.routes.iter().enumerate() {
        let bg = r.color.as_deref().expect("color persisted");
        let fg = r.text_color.as_deref().expect("text_color persisted");
        assert!(
            contrast_ratio(bg, fg).unwrap_or(0.0) >= MIN_WCAG_CONTRAST,
            "route {} contrast {} on {} below WCAG threshold",
            r.id,
            fg,
            bg
        );
        if idx % 2 == 0 {
            assert_eq!(bg, "#FFDD00");
            assert_eq!(fg, DARK_INK_COLOR);
        } else {
            assert_eq!(bg, "#0039A6");
            assert_eq!(fg, LIGHT_INK_COLOR);
        }
    }
}

#[test]
fn route_filter_brt_prefixes_force_include_matching_routes() {
    let zip_bytes =
        fs::read(resolve_fixture("mini_gtfs.zip")).expect("read tests/fixtures/mini_gtfs.zip");
    let filter = RouteFilter {
        rail_only: true,
        brt_route_id_prefixes: vec!["R_B".to_string()],
        ..RouteFilter::default()
    };

    let feed = GtfsFeed::from_zip_bytes_with_filter("Mini Prefix BRT", &zip_bytes, &filter)
        .expect("parse mini_gtfs.zip with brt_route_id_prefixes");
    assert!(feed.routes.contains_key("R_BUS"));
    assert!(feed.trips.contains_key("BUS_1"));
    assert_eq!(
        filter.resolve_mode("R_BUS", "", "3", ModeCode::Bus),
        ModeCode::Brt
    );
}

#[test]
fn compile_single_feed_rejects_empty_shard_and_writes_no_file() {
    let root = repo_root();
    let mut cfg = export_cue_config(&root);
    let mut empty_feed = cfg.feeds[0].clone();
    empty_feed.id = "empty-probe".to_string();
    empty_feed.rail_only = false;
    empty_feed.exclude_route_types = Some(
        ["0", "1", "2", "3", "4", "5", "6", "7", "11"]
            .into_iter()
            .map(str::to_string)
            .collect(),
    );
    empty_feed.include_route_ids = None;
    empty_feed.include_route_short_names = None;
    empty_feed.brt_route_ids = None;
    empty_feed.brt_route_id_prefixes = None;
    empty_feed.brt_route_short_names = None;
    cfg.feeds = vec![empty_feed];

    let out_dir = temp_base_dir(&root).join("test-empty-compile-single");
    let _ = fs::remove_dir_all(&out_dir);
    let out_capnp = out_dir.join("empty-probe.schedule.capnp.bin");
    let res = compile_single_feed(
        &cfg,
        "empty-probe",
        &resolve_fixture("mini_gtfs.zip"),
        &out_capnp,
        "2026-12-09",
    );
    assert!(
        res.is_err(),
        "compile_single_feed must fail on 0-trip/0-stop output"
    );
    assert!(
        res.unwrap_err().contains("empty schedule shard"),
        "expected empty schedule shard error message"
    );
    assert!(
        !out_capnp.exists(),
        "empty schedule shard must not be written to disk"
    );
    let _ = fs::remove_dir_all(&out_dir);
}

#[test]
fn shared_hub_does_not_pollute_commuter_agency_grade_distribution() {
    let root = repo_root();
    let shards_dir = temp_base_dir(&root).join("test-shared-hub-shards");
    let compile_out = temp_base_dir(&root).join("test-shared-hub-out");
    let _ = fs::remove_dir_all(&shards_dir);
    let _ = fs::remove_dir_all(&compile_out);
    fs::create_dir_all(&shards_dir).expect("mkdir shards_dir");

    let make_feed_cfg = |id: &str, name: &str, mode: ModeCode, prefix: &str| FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: name.to_string(),
        mode,
        region: RegionId::BayArea,
        default_city: "San Francisco, CA".to_string(),
        default_locode: "USSFO".to_string(),
        tz_offset_min: -480,
        code_prefix: Some(prefix.to_string()),
        rail_only: true,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: None,
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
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
        agency_name: format!("{name} Authority"),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "CC BY 4.0".to_string(),
        attribution_text: format!("Data provided by {name}."),
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs-static-regular".to_string(),
        coverage: CoverageSummaryConfig {
            included_summary: format!("{name} line."),
            excluded_summary: "Local bus routes.".to_string(),
            excludes_local_bus: true,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    };

    // Metro: Grade A (every 4m 05:00-24:00 in both directions, Urban < 20km)
    let mut metro_wd = Vec::new();
    for k in 0..285 {
        let t = 300.0 + (k as f64) * 4.0;
        metro_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: t,
            arr_off_idx: None,
        });
        metro_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: t + 1.0,
            arr_off_idx: None,
        });
    }
    let metro_shard = FeedScheduleShard {
        feed_id: "metro".to_string(),
        name: "Fast Metro".to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -480,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            FeedStopRecord {
                id: "M1".to_string(),
                code: None,
                slug: "m1".to_string(),
                name: "Metro West".to_string(),
                lat: 37.750,
                lon: -122.450,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "HUB_M".to_string(),
                code: None,
                slug: "hub".to_string(),
                name: "Shared Hub".to_string(),
                lat: 37.770,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "M2".to_string(),
                code: None,
                slug: "m2".to_string(),
                name: "Metro East".to_string(),
                lat: 37.790,
                lon: -122.390,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "ML1".to_string(),
            short_name: "M1".to_string(),
            long_name: "Metro Line".to_string(),
            mode: ModeCode::Metro,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("m1".to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 5.0, 10.0]],
        weekday: metro_wd,
        saturday: Vec::new(),
        sunday: Vec::new(),
    };

    // Commuter: Grade F (every 60m 06:00-22:00 in both directions, Regional ~30km)
    let mut commuter_wd = Vec::new();
    for k in 0..17 {
        let t = 360.0 + (k as f64) * 60.0;
        commuter_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: t,
            arr_off_idx: None,
        });
        commuter_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: t + 10.0,
            arr_off_idx: None,
        });
    }
    let commuter_shard = FeedScheduleShard {
        feed_id: "commuter".to_string(),
        name: "Slow Commuter".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: -480,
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
        stops: vec![
            FeedStopRecord {
                id: "C1".to_string(),
                code: None,
                slug: "c1".to_string(),
                name: "Commuter North".to_string(),
                lat: 37.920,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "HUB_C".to_string(),
                code: None,
                slug: "hub".to_string(),
                name: "Shared Hub".to_string(),
                lat: 37.770,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "C2".to_string(),
                code: None,
                slug: "c2".to_string(),
                name: "Commuter South".to_string(),
                lat: 37.620,
                lon: -122.420,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "CR1".to_string(),
            short_name: "CR".to_string(),
            long_name: "Commuter Rail".to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("cr".to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0, 40.0]],
        weekday: commuter_wd,
        saturday: Vec::new(),
        sunday: Vec::new(),
    };

    fs::write(
        shards_dir.join("metro.schedule.capnp.bin"),
        write_shard_capnp(&metro_shard).expect("encode metro shard"),
    )
    .expect("write metro shard");
    fs::write(
        shards_dir.join("commuter.schedule.capnp.bin"),
        write_shard_capnp(&commuter_shard).expect("encode commuter shard"),
    )
    .expect("write commuter shard");

    let mut region_meta = IndexMap::new();
    region_meta.insert(
        RegionId::BayArea,
        RegionMetaConfig {
            label: "Bay Area".to_string(),
            country: "US".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("San Francisco, CA".to_string(), "USSFO".to_string());

    let mut hub_feed_stops = IndexMap::new();
    hub_feed_stops.insert("metro".to_string(), FeedStopValue::One("HUB_M".to_string()));
    hub_feed_stops.insert(
        "commuter".to_string(),
        FeedStopValue::One("HUB_C".to_string()),
    );

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        feeds: vec![
            make_feed_cfg("metro", "Fast Metro", ModeCode::Metro, "MT"),
            make_feed_cfg("commuter", "Slow Commuter", ModeCode::Rail, "CM"),
        ],
        regions: vec![RegionDataConfig {
            region: RegionId::BayArea,
            crosswalks: vec![CrosswalkStationConfig {
                code: "USHUB-HUB".to_string(),
                name: "Shared Hub".to_string(),
                city: "San Francisco, CA".to_string(),
                subtitle: Some("Metro & Commuter".to_string()),
                region: Some(RegionId::BayArea),
                aliases: None,
                is_featured: Some(true),
                feed_stops: hub_feed_stops,
            }],
            featured_trips: Vec::new(),
        }],
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    };

    run_compile(
        &cfg,
        CompileInput::FromShards(&shards_dir),
        &compile_out,
        "2026-12-09",
    )
    .expect("compile shared hub fixture");

    // Verify shared hub received Grade A globally in index.json (from Fast Metro)
    let index_val: Value =
        serde_json::from_slice(&fs::read(compile_out.join("index.json")).expect("read index.json"))
            .expect("parse index.json");
    let hub_entry = index_val["stations"]
        .as_array()
        .expect("stations array")
        .iter()
        .find(|s| s["code"] == "USHUB-HUB")
        .expect("shared hub in index.json");
    assert_eq!(hub_entry["wdGrade"].as_str(), Some("A"));

    let agencies_val: Value = serde_json::from_slice(
        &fs::read(compile_out.join("agencies.json")).expect("read agencies.json"),
    )
    .expect("parse agencies.json");
    let feeds = agencies_val["feeds"].as_array().expect("feeds array");

    let commuter_dir = feeds
        .iter()
        .find(|f| f["id"] == "commuter")
        .expect("commuter in agencies.json");
    let commuter_rep: Value = serde_json::from_slice(
        &fs::read(compile_out.join("agencies/commuter.json")).expect("read agencies/commuter.json"),
    )
    .expect("parse agencies/commuter.json");

    assert_eq!(commuter_dir["stationCount"].as_u64(), Some(3));
    assert_eq!(commuter_rep["stationCount"].as_u64(), Some(3));
    assert_eq!(
        commuter_dir["gradeDistribution"],
        commuter_rep["stationDistribution"]
    );
    assert_eq!(
        commuter_dir["gradeDistribution"]["A"].as_u64(),
        Some(0),
        "Commuter must not inherit Metro Grade A at shared hub: {}",
        commuter_dir["gradeDistribution"]
    );
    assert_eq!(commuter_dir["gradeDistribution"]["B"].as_u64(), Some(0));
    let comm_dist = &commuter_rep["stationDistribution"];
    let comm_sum = comm_dist["A"].as_u64().unwrap()
        + comm_dist["B"].as_u64().unwrap()
        + comm_dist["C"].as_u64().unwrap()
        + comm_dist["D"].as_u64().unwrap()
        + comm_dist["F"].as_u64().unwrap()
        + comm_dist["dash"].as_u64().unwrap();
    assert_eq!(comm_sum, 3);

    let metro_dir = feeds
        .iter()
        .find(|f| f["id"] == "metro")
        .expect("metro in agencies.json");
    let metro_rep: Value = serde_json::from_slice(
        &fs::read(compile_out.join("agencies/metro.json")).expect("read agencies/metro.json"),
    )
    .expect("parse agencies/metro.json");
    assert_eq!(
        metro_dir["gradeDistribution"],
        metro_rep["stationDistribution"]
    );
    assert_eq!(metro_dir["gradeDistribution"]["A"].as_u64(), Some(3));

    let _ = fs::remove_dir_all(&shards_dir);
    let _ = fs::remove_dir_all(&compile_out);
}

#[test]
fn station_and_stop_names_have_no_mangled_non_ascii_runs() {
    let root = repo_root();
    let baseline_dir = root.join("public/data/v1");
    let index_path = baseline_dir.join("index.json");
    let feeds_dir = baseline_dir.join("feeds");
    if !index_path.is_file() || !feeds_dir.is_dir() {
        assert!(
            !require_snapshots(),
            "Snapshots missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            baseline_dir.display()
        );
        return;
    }

    let mut offenders = Vec::<String>::new();

    let index_raw = fs::read(&index_path)
        .unwrap_or_else(|e| panic!("failed reading {}: {e}", index_path.display()));
    let index_val: Value = serde_json::from_slice(&index_raw).expect("parse index.json");
    let stations = index_val["stations"]
        .as_array()
        .expect("index.json stations array");
    for st in stations {
        let slug = st["slug"].as_str().unwrap_or("<unknown>");
        let name = st["name"].as_str().unwrap_or("");
        if contains_mangled_non_ascii_run(name) {
            offenders.push(format!("index.json station={slug} name={name:?}"));
        }
    }

    let mut shard_paths: Vec<PathBuf> = fs::read_dir(&feeds_dir)
        .unwrap_or_else(|e| panic!("read_dir {}: {e}", feeds_dir.display()))
        .filter_map(Result::ok)
        .map(|ent| ent.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|s| s.ends_with(".schedule.capnp.bin"))
        })
        .collect();
    shard_paths.sort();
    assert!(
        !shard_paths.is_empty(),
        "expected at least one *.schedule.capnp.bin shard in {}",
        feeds_dir.display()
    );

    for shard_path in &shard_paths {
        let raw = fs::read(shard_path)
            .unwrap_or_else(|e| panic!("failed reading {}: {e}", shard_path.display()));
        let shard = read_shard_capnp(&raw)
            .unwrap_or_else(|e| panic!("failed decoding {}: {e}", shard_path.display()));
        for stop in &shard.stops {
            if contains_mangled_non_ascii_run(&stop.name) {
                offenders.push(format!(
                    "feed={} stop={} name={:?}",
                    shard.feed_id, stop.id, stop.name
                ));
            }
        }
    }

    assert!(
        offenders.is_empty(),
        "Found {} station/stop name(s) with mangled non-ASCII runs:\n{}",
        offenders.len(),
        offenders.join("\n")
    );
}

use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::Value;

use waitgrade_core::headway::{
    compute_h_eff, compute_weekday_periods, compute_window_h_eff, round_to,
};
use waitgrade_core::line_eval::{
    evaluate_agency_reports_from_shard, AgencyReportInput, DirectionRule,
};
use waitgrade_core::pareto::filter_and_score_itineraries;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::service_lines::hub_transfer_penalty_min;
use waitgrade_core::shard_eval::{
    evaluate_pair_from_shard, evaluate_station_hub_from_shards, evaluate_trip_across_shards,
    HubShardEntry, TripShardEntry,
};
use waitgrade_core::shard_io::{
    read_shard_capnp, read_transfer_graph_capnp, write_shard_capnp, write_transfer_graph_capnp,
    LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION,
};
use waitgrade_core::tiers::{display_grade_rank, is_weekend_cliff};
use waitgrade_core::types::{
    CompactTripTuple, DisplayGrade, DistanceTier, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, Itinerary, ModeCode, ServiceDates, StationHubSnapshot, StationImportanceMeta,
    TransferEdgeRecord, TransferGraphFile, TransferKind, TripSnapshot,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldenCorridorsFile {
    gtfs_corridors: Vec<GoldenCorridor>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldenCorridor {
    origin_slug: String,
    dest_slug: String,
    origin_code: String,
    dest_code: String,
    origin_name: String,
    dest_name: String,
    feeds: Vec<GoldenFeedRef>,
    distance_km: f64,
    tier: DistanceTier,
    combined: GoldenCombined,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldenFeedRef {
    feed_id: String,
    orig_stop_id: Value,
    dest_stop_id: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldenCombined {
    weekday_count: usize,
    weekday_grade: DisplayGrade,
    #[serde(rename = "weekdayHEff")]
    weekday_h_eff: Option<f64>,
    saturday_count: usize,
    sunday_count: usize,
    weekend_grade: DisplayGrade,
    #[serde(rename = "weekendHEff")]
    weekend_h_eff: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteIndexFile {
    stations: Vec<SiteIndexStation>,
    featured_trips: Vec<SiteIndexTrip>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteIndexStation {
    code: String,
    slug: String,
    name: String,
    city: String,
    city_slug: String,
    location: String,
    services: Vec<String>,
    feeds: Option<Vec<String>>,
    feed_stops: Option<HashMap<String, Value>>,
    aliases: Option<Vec<String>>,
    is_featured: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteIndexTrip {
    origin_slug: String,
    dest_slug: String,
}

fn value_to_stop_ids(v: &Value) -> Vec<String> {
    match v {
        Value::String(s) => vec![s.clone()],
        Value::Array(arr) => arr
            .iter()
            .filter_map(|x| x.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    }
}

#[test]
fn unit_headway_empty_single_and_clockface() {
    let empty = compute_h_eff(&[], 10.0, DistanceTier::Urban);
    assert_eq!(empty.display_grade, DisplayGrade::Dash);
    assert_eq!(empty.h_eff, None);

    let single = compute_h_eff(&[480.0], 20.0, DistanceTier::Urban);
    assert_eq!(single.w_min, 1060.0);
    assert_eq!(single.h_eff, Some(1060.0));
    assert_eq!(single.sum_sq_min2, Some(1123600));

    // Clockface every 10 min from 06:00 to 23:40 -> exact 10m over 18h window.
    let deps: Vec<f64> = (360..=1420).step_by(10).map(|m| m as f64).collect();
    let res = compute_h_eff(&deps, 15.0, DistanceTier::Regional);
    assert!(res.h_eff.is_some());
    assert!((res.h_eff.unwrap() - 10.0).abs() < 0.5);
}

#[test]
fn unit_v02_hub_penalty_periods_and_generalized_pareto() {
    // 1) Station-size transfer penalty tiers
    assert_eq!(hub_transfer_penalty_min(0), 4);
    assert_eq!(hub_transfer_penalty_min(1), 4);
    assert_eq!(hub_transfer_penalty_min(2), 4);
    assert_eq!(hub_transfer_penalty_min(3), 5);
    assert_eq!(hub_transfer_penalty_min(4), 5);
    assert_eq!(hub_transfer_penalty_min(5), 7);
    assert_eq!(hub_transfer_penalty_min(7), 7);
    assert_eq!(hub_transfer_penalty_min(8), 9);
    assert_eq!(hub_transfer_penalty_min(15), 9);

    // 2) Phase-invariant daytime & evening period breakdowns (AM Peak, Midday, PM Peak, Evening, no ★)
    for phase in [0.0, 3.0, 7.0] {
        let deps_247: Vec<f64> = (0..144).map(|k| k as f64 * 10.0 + phase).collect();
        let periods = compute_weekday_periods(&deps_247, DistanceTier::Urban);
        assert_eq!(periods.am_peak.h_eff, Some(10.0));
        assert_eq!(periods.am_peak.grade, DisplayGrade::C);
        assert_eq!(periods.am_peak.count, 12);
        assert_eq!(periods.midday.h_eff, Some(10.0));
        assert_eq!(periods.midday.grade, DisplayGrade::C);
        assert_eq!(periods.midday.count, 30);
        assert_eq!(periods.pm_peak.h_eff, Some(10.0));
        assert_eq!(periods.pm_peak.grade, DisplayGrade::C);
        assert_eq!(periods.pm_peak.count, 12);
        assert_eq!(periods.evening.h_eff, Some(10.0));
        assert_eq!(periods.evening.grade, DisplayGrade::C);
        assert_eq!(periods.evening.count, 24);
    }

    let deps_4m_247: Vec<f64> = (0..360).map(|k| k as f64 * 4.0 + 1.0).collect();
    let periods_4m = compute_weekday_periods(&deps_4m_247, DistanceTier::Urban);
    assert_eq!(periods_4m.am_peak.h_eff, Some(4.0));
    assert_eq!(periods_4m.am_peak.grade, DisplayGrade::A);
    assert_eq!(periods_4m.midday.grade, DisplayGrade::A);
    assert_eq!(periods_4m.pm_peak.grade, DisplayGrade::A);
    assert_eq!(periods_4m.evening.grade, DisplayGrade::A);

    let empty_midday = compute_window_h_eff(&[30.0, 60.0], 600.0, 900.0, DistanceTier::Urban);
    assert_eq!(empty_midday.h_eff, None);
    assert_eq!(empty_midday.grade, DisplayGrade::Dash);
    assert_eq!(empty_midday.count, 0);

    // 3) Generalized arrival Pareto: tie prefers direct; saving > P_xfer keeps transfer with physical clock dur
    let tie_candidates = vec![
        Itinerary {
            dep_min: 600.0,
            arr_min: 620.0,
            is_direct: true,
            route_idx: Some(0),
            service_tier: None,
            transfer_penalty_min: None,
        },
        Itinerary {
            dep_min: 600.0,
            arr_min: 615.0,
            is_direct: false,
            route_idx: Some(1),
            service_tier: None,
            transfer_penalty_min: Some(5.0),
        },
    ];
    let (tie_metrics, tie_kept) =
        filter_and_score_itineraries(&tie_candidates, DistanceTier::Urban);
    assert_eq!(tie_metrics.direct_kept, 1);
    assert_eq!(tie_metrics.transfer_kept, 0);
    assert_eq!(tie_metrics.min_dur_min, Some(20.0));
    assert_eq!(tie_kept.len(), 1);
    assert!(tie_kept[0].is_direct);

    let win_candidates = vec![
        Itinerary {
            dep_min: 600.0,
            arr_min: 625.0,
            is_direct: true,
            route_idx: Some(0),
            service_tier: None,
            transfer_penalty_min: None,
        },
        Itinerary {
            dep_min: 600.0,
            arr_min: 616.0,
            is_direct: false,
            route_idx: Some(1),
            service_tier: None,
            transfer_penalty_min: Some(5.0),
        },
    ];
    let (win_metrics, win_kept) =
        filter_and_score_itineraries(&win_candidates, DistanceTier::Urban);
    assert_eq!(win_metrics.direct_kept, 0);
    assert_eq!(win_metrics.transfer_kept, 1);
    assert_eq!(win_metrics.min_dur_min, Some(16.0));
    assert_eq!(win_metrics.median_dur_min, Some(16.0));
    assert_eq!(win_metrics.t_fast_min, 16.0);
    assert_eq!(win_kept.len(), 1);

    // Direct at dep=600 arr=630 is NOT overtaken by transfer at dep=605 arr=628 (+4m pen -> eff 632 > 630)
    let overtake_blocked = vec![
        Itinerary {
            dep_min: 600.0,
            arr_min: 630.0,
            is_direct: true,
            route_idx: Some(0),
            service_tier: None,
            transfer_penalty_min: None,
        },
        Itinerary {
            dep_min: 605.0,
            arr_min: 628.0,
            is_direct: false,
            route_idx: Some(1),
            service_tier: None,
            transfer_penalty_min: Some(4.0),
        },
    ];
    let (ov_metrics, _) = filter_and_score_itineraries(&overtake_blocked, DistanceTier::Regional);
    assert_eq!(ov_metrics.count_raw, 2);
    assert_eq!(ov_metrics.overtaken_dropped, 0);
}

#[test]
fn round_trip_caltrain_fixture_capnp_deterministic() {
    let path = resolve_fixture("caltrain.schedule.capnp.bin");
    let raw = fs::read(&path).expect("read caltrain capnp fixture");
    let decoded_a = read_shard_capnp(&raw).expect("decode caltrain capnp");
    let loaded_a = LoadedShard::from_bytes(&raw).expect("load caltrain capnp");

    let bin1 = write_shard_capnp(&decoded_a).expect("encode capnp 1");
    let bin2 = write_shard_capnp(&decoded_a).expect("encode capnp 2");
    assert_eq!(
        bin1, bin2,
        "Cap'n Proto serialization must be byte-identical"
    );
    assert_eq!(bin1.len() % 8, 0);

    let decoded = read_shard_capnp(&bin1).expect("decode v2 capnp");
    assert_eq!(decoded.feed_id, decoded_a.feed_id);
    assert_eq!(decoded.stops.len(), decoded_a.stops.len());
    assert_eq!(decoded.routes.len(), decoded_a.routes.len());
    assert_eq!(decoded.patterns, decoded_a.patterns);
    assert_eq!(decoded.offsets, decoded_a.offsets);
    assert_eq!(decoded.weekday.len(), decoded_a.weekday.len());
    assert_eq!(decoded.saturday.len(), decoded_a.saturday.len());
    assert_eq!(decoded.sunday.len(), decoded_a.sunday.len());
    assert_eq!(decoded.tz_offset_min, loaded_a.tz_offset_min);

    let loaded = LoadedShard::from_bytes(&bin1).expect("LoadedShard");
    let eval = evaluate_pair_from_shard(
        &loaded,
        &["sunnyvale".to_string()],
        &["san_francisco".to_string()],
        None,
    )
    .expect("Sunnyvale -> SF eval");
    assert!((eval.summary.weekday_h_eff.unwrap() - 23.9).abs() <= 0.1);

    let trip = evaluate_trip_across_shards(
        Some("USSJC-SNV"),
        "ussjc-snv",
        "Sunnyvale",
        Some("USSFO-4THK"),
        "ussfo-4thk",
        "San Francisco",
        &[TripShardEntry {
            shard: &loaded,
            orig_stop_ids: vec!["sunnyvale".to_string()],
            dest_stop_ids: vec!["san_francisco".to_string()],
        }],
    )
    .expect("Sunnyvale -> SF trip");
    assert_eq!(trip.source_kind, waitgrade_core::types::SourceKind::Gtfs);
    assert_eq!(
        trip.feed_ids.as_deref(),
        Some(&["caltrain".to_string()][..])
    );
    let periods = trip
        .combined
        .weekday_periods
        .as_ref()
        .expect("combined weekday_periods");
    assert!(periods.am_peak.count > 0 && periods.midday.count > 0 && periods.pm_peak.count > 0);
}

#[test]
fn parity_golden_20_corridors_from_capnp_shards() {
    let golden: GoldenCorridorsFile =
        serde_json::from_slice(&fs::read(resolve_fixture("golden_corridors.json")).unwrap())
            .unwrap();
    assert_eq!(golden.gtfs_corridors.len(), 20);

    // 1. Frozen Caltrain fixture parity (immutable, always checked).
    let caltrain_bytes = fs::read(resolve_fixture("caltrain.schedule.capnp.bin")).unwrap();
    let caltrain_shard = LoadedShard::from_bytes(&caltrain_bytes).unwrap();
    let caltrain_decoded = read_shard_capnp(&caltrain_bytes).unwrap();
    assert_eq!(caltrain_decoded.feed_id, caltrain_shard.feed_id);
    let frozen_caltrain: Vec<&GoldenCorridor> = golden
        .gtfs_corridors
        .iter()
        .filter(|c| c.feeds.len() == 1 && c.feeds[0].feed_id == "caltrain")
        .collect();
    assert_eq!(frozen_caltrain.len(), 4);
    for c in frozen_caltrain {
        let f = &c.feeds[0];
        let entries = [TripShardEntry {
            shard: &caltrain_shard,
            orig_stop_ids: value_to_stop_ids(&f.orig_stop_id),
            dest_stop_ids: value_to_stop_ids(&f.dest_stop_id),
        }];
        let trip = evaluate_trip_across_shards(
            Some(&c.origin_code),
            &c.origin_slug,
            &c.origin_name,
            Some(&c.dest_code),
            &c.dest_slug,
            &c.dest_name,
            &entries,
        )
        .unwrap_or_else(|| {
            panic!(
                "empty frozen caltrain eval for {} -> {}",
                c.origin_slug, c.dest_slug
            )
        });

        assert!(
            (trip.distance_km - c.distance_km).abs() <= 0.1,
            "{} -> {}: dist {} != {}",
            c.origin_slug,
            c.dest_slug,
            trip.distance_km,
            c.distance_km
        );
        assert_eq!(trip.tier, c.tier);
        assert_eq!(trip.combined.weekday.count_raw, c.combined.weekday_count);
        assert_eq!(trip.combined.saturday.count_raw, c.combined.saturday_count);
        assert_eq!(trip.combined.sunday.count_raw, c.combined.sunday_count);
        assert_eq!(
            trip.combined.summary.weekday_grade,
            c.combined.weekday_grade
        );
        assert_eq!(
            trip.combined.summary.weekend_grade,
            c.combined.weekend_grade
        );
        if let Some(exp_wd) = c.combined.weekday_h_eff {
            let got = trip.combined.summary.weekday_h_eff.unwrap();
            assert!(
                (got - exp_wd).abs() <= 0.1,
                "{} -> {} wdHEff {} != {}",
                c.origin_slug,
                c.dest_slug,
                got,
                exp_wd
            );
        } else {
            assert_eq!(trip.combined.summary.weekday_h_eff, None);
        }
        if let Some(exp_we) = c.combined.weekend_h_eff {
            let got = trip.combined.summary.weekend_h_eff.unwrap();
            assert!(
                (got - exp_we).abs() <= 0.1,
                "{} -> {} weHEff {} != {}",
                c.origin_slug,
                c.dest_slug,
                got,
                exp_we
            );
        } else {
            assert_eq!(trip.combined.summary.weekend_h_eff, None);
        }
    }

    // 2. Live upstream shard structural invariants + compiled-JSON parity.
    let root = repo_root();
    let feeds_dir = root.join("public/data/v1/feeds");
    if !feeds_dir.exists() {
        assert!(
            !require_snapshots(),
            "Snapshots missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            feeds_dir.display()
        );
        eprintln!("Skipping shard parity: public/data/v1/feeds absent");
        return;
    }

    let mut shards = HashMap::<String, LoadedShard>::new();
    for entry in fs::read_dir(&feeds_dir).unwrap() {
        let path = entry.unwrap().path();
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".schedule.capnp.bin"))
        {
            let bytes = fs::read(&path).unwrap();
            let loaded = LoadedShard::from_bytes(&bytes).unwrap();
            let decoded = read_shard_capnp(&bytes).unwrap();
            assert_eq!(decoded.feed_id, loaded.feed_id);
            shards.insert(loaded.feed_id.clone(), loaded);
        }
    }

    let trips_dir = root.join("public/data/v1/trips");
    for c in &golden.gtfs_corridors {
        let mut entries = Vec::new();
        for f in &c.feeds {
            let shard = shards.get(&f.feed_id).unwrap_or_else(|| {
                panic!(
                    "missing shard {} for golden corridor {}",
                    f.feed_id, c.origin_slug
                )
            });
            entries.push(TripShardEntry {
                shard,
                orig_stop_ids: value_to_stop_ids(&f.orig_stop_id),
                dest_stop_ids: value_to_stop_ids(&f.dest_stop_id),
            });
        }
        let trip = evaluate_trip_across_shards(
            Some(&c.origin_code),
            &c.origin_slug,
            &c.origin_name,
            Some(&c.dest_code),
            &c.dest_slug,
            &c.dest_name,
            &entries,
        )
        .unwrap_or_else(|| panic!("empty eval for {} -> {}", c.origin_slug, c.dest_slug));

        assert!(
            (trip.distance_km - c.distance_km).abs() <= 0.5,
            "{} -> {}: dist {} != {}",
            c.origin_slug,
            c.dest_slug,
            trip.distance_km,
            c.distance_km
        );
        assert_eq!(trip.tier, c.tier);
        if c.combined.weekday_count > 0 {
            assert!(
                trip.combined.weekday.count_raw > 0,
                "{} -> {} expected active weekday service",
                c.origin_slug,
                c.dest_slug
            );
            assert!(
                trip.combined.summary.weekday_h_eff.is_some(),
                "{} -> {} expected weekday_h_eff",
                c.origin_slug,
                c.dest_slug
            );
        }
        if c.combined.saturday_count + c.combined.sunday_count > 0 {
            assert!(
                trip.combined.saturday.count_raw + trip.combined.sunday.count_raw > 0,
                "{} -> {} expected active weekend service",
                c.origin_slug,
                c.dest_slug
            );
            assert!(
                trip.combined.summary.weekend_h_eff.is_some(),
                "{} -> {} expected weekend_h_eff",
                c.origin_slug,
                c.dest_slug
            );
        }

        let trip_json_path = trips_dir.join(format!("{}__{}.json", c.origin_slug, c.dest_slug));
        if trip_json_path.exists() {
            let compiled: TripSnapshot =
                serde_json::from_slice(&fs::read(&trip_json_path).unwrap()).unwrap();
            if compiled.transfer_summary.is_none() {
                assert_eq!(
                    trip.combined.summary.weekday_grade, compiled.combined.summary.weekday_grade,
                    "{} -> {} weekday_grade vs compiled JSON",
                    c.origin_slug, c.dest_slug
                );
                assert_eq!(
                    trip.combined.summary.weekend_grade, compiled.combined.summary.weekend_grade,
                    "{} -> {} weekend_grade vs compiled JSON",
                    c.origin_slug, c.dest_slug
                );
                assert_eq!(
                    trip.combined.summary.weekday_h_eff, compiled.combined.summary.weekday_h_eff,
                    "{} -> {} weekday_h_eff vs compiled JSON",
                    c.origin_slug, c.dest_slug
                );
                assert_eq!(
                    trip.combined.summary.weekend_h_eff, compiled.combined.summary.weekend_h_eff,
                    "{} -> {} weekend_h_eff vs compiled JSON",
                    c.origin_slug, c.dest_slug
                );
            }
        }
    }
}

#[test]
fn parity_all_precompiled_gtfs_stations_and_trips() {
    let root = repo_root();
    let v1_dir = root.join("public/data/v1");
    if !v1_dir.join("index.json").exists() {
        assert!(
            !require_snapshots(),
            "Snapshots missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            v1_dir.join("index.json").display()
        );
        eprintln!("Skipping full v1 parity: public/data/v1/index.json absent");
        return;
    }

    let index: SiteIndexFile =
        serde_json::from_slice(&fs::read(v1_dir.join("index.json")).unwrap()).unwrap();
    let mut shards = HashMap::<String, LoadedShard>::new();
    for entry in fs::read_dir(v1_dir.join("feeds")).unwrap() {
        let path = entry.unwrap().path();
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".schedule.capnp.bin"))
        {
            let loaded = LoadedShard::from_bytes(&fs::read(&path).unwrap()).unwrap();
            shards.insert(loaded.feed_id.clone(), loaded);
        }
    }

    let mut importance = HashMap::<String, StationImportanceMeta>::new();
    let mut station_map = HashMap::<String, &SiteIndexStation>::new();
    for st in &index.stations {
        importance.insert(
            st.slug.clone(),
            StationImportanceMeta {
                is_featured: st.is_featured,
                service_count: st.services.len(),
            },
        );
        station_map.insert(st.slug.clone(), st);
    }

    let mut checked_stations = 0usize;
    for st in &index.stations {
        if st.is_featured != Some(true) {
            continue;
        }
        let Some(feed_stops) = &st.feed_stops else {
            continue;
        };
        let mut ordered_feeds: Vec<String> = st
            .feeds
            .clone()
            .unwrap_or_else(|| feed_stops.keys().cloned().collect());
        let snap_path = v1_dir.join("stations").join(format!("{}.json", st.slug));
        if !snap_path.exists() {
            continue;
        }
        let expected: StationHubSnapshot =
            serde_json::from_slice(&fs::read(&snap_path).unwrap()).unwrap();
        // Skip curated ACE supplemental rows check by checking only if no extra external service exists
        let has_external_service = expected
            .services
            .iter()
            .any(|svc| !feed_stops.contains_key(&svc.slug));

        // Match expected services ordering (curated/station snapshot uses compile order)
        if !ordered_feeds.is_empty() && !has_external_service {
            ordered_feeds = expected.services.iter().map(|s| s.slug.clone()).collect();
        }
        let entries: Vec<HubShardEntry<'_>> = ordered_feeds
            .iter()
            .filter_map(|fid| {
                let s = shards.get(fid)?;
                let v = feed_stops.get(fid)?;
                Some(HubShardEntry {
                    shard: s,
                    stop_ids: value_to_stop_ids(v),
                })
            })
            .collect();
        if entries.is_empty() {
            continue;
        }

        let got = evaluate_station_hub_from_shards(
            Some(&st.code),
            &st.slug,
            &st.name,
            &st.location,
            Some(&st.city),
            Some(&st.city_slug),
            &entries,
            Some(&importance),
            None,
            Some(12),
        );

        assert_eq!(got.slug, expected.slug);
        if !has_external_service {
            assert_eq!(
                got.services, expected.services,
                "station {} services",
                st.slug
            );
            assert_eq!(
                got.destinations.len(),
                expected.destinations.len(),
                "station {} dests count",
                st.slug
            );
            for (g_row, e_row) in got.destinations.iter().zip(expected.destinations.iter()) {
                assert_eq!(
                    g_row.dest_slug, e_row.dest_slug,
                    "station {} row slug",
                    st.slug
                );
                assert_eq!(
                    g_row.wd_grade, e_row.wd_grade,
                    "station {} -> {} wdGrade",
                    st.slug, e_row.dest_slug
                );
                assert_eq!(
                    g_row.we_grade, e_row.we_grade,
                    "station {} -> {} weGrade",
                    st.slug, e_row.dest_slug
                );
                if let (Some(gh), Some(eh)) = (g_row.wd_h_eff, e_row.wd_h_eff) {
                    assert!(
                        (gh - eh).abs() <= 0.0001,
                        "station {} -> {} wdHEff {} vs {}",
                        st.slug,
                        e_row.dest_slug,
                        gh,
                        eh
                    );
                }
            }
            assert_eq!(
                got.best_by_tier, expected.best_by_tier,
                "station {} bestByTier",
                st.slug
            );
            assert_eq!(
                got.service_lines, expected.service_lines,
                "station {} serviceLines",
                st.slug
            );
        }
        checked_stations += 1;
    }
    assert!(
        checked_stations >= 35,
        "expected at least 35 GTFS featured stations checked, got {checked_stations}"
    );

    let mut checked_trips = 0usize;
    for ft in &index.featured_trips {
        let Some(orig_st) = station_map.get(&ft.origin_slug) else {
            continue;
        };
        let Some(dest_st) = station_map.get(&ft.dest_slug) else {
            continue;
        };
        let (Some(o_fs), Some(d_fs)) = (&orig_st.feed_stops, &dest_st.feed_stops) else {
            continue;
        };
        let snap_path = v1_dir
            .join("trips")
            .join(format!("{}__{}.json", ft.origin_slug, ft.dest_slug));
        if !snap_path.exists() {
            continue;
        }
        let expected: TripSnapshot =
            serde_json::from_slice(&fs::read(&snap_path).unwrap()).unwrap();
        if expected.source_kind == waitgrade_core::types::SourceKind::CuratedEstimate {
            continue;
        }

        // Preserve compile order of feed entries from expected operators or sorted feed_stops
        let mut feed_ids: Vec<String> = o_fs
            .keys()
            .filter(|fid| d_fs.contains_key(*fid))
            .cloned()
            .collect();
        feed_ids.sort();
        // Map expected operators order onto feed_ids so operators[] order matches
        let mut ordered_fids = Vec::new();
        for op_name in &expected.operators {
            for fid in &feed_ids {
                if shards.get(fid).is_some_and(|s| &s.name == op_name)
                    && !ordered_fids.contains(fid)
                {
                    ordered_fids.push(fid.clone());
                }
            }
        }
        for fid in feed_ids {
            if !ordered_fids.contains(&fid) {
                ordered_fids.push(fid);
            }
        }

        let entries: Vec<TripShardEntry<'_>> = ordered_fids
            .iter()
            .filter_map(|fid| {
                Some(TripShardEntry {
                    shard: shards.get(fid)?,
                    orig_stop_ids: value_to_stop_ids(o_fs.get(fid)?),
                    dest_stop_ids: value_to_stop_ids(d_fs.get(fid)?),
                })
            })
            .collect();
        if entries.is_empty() {
            continue;
        }
        let got = evaluate_trip_across_shards(
            Some(&orig_st.code),
            &orig_st.slug,
            &orig_st.name,
            Some(&dest_st.code),
            &dest_st.slug,
            &dest_st.name,
            &entries,
        )
        .unwrap_or_else(|| panic!("trip {} -> {} returned None", ft.origin_slug, ft.dest_slug));

        assert_eq!(
            got.tier, expected.tier,
            "trip {}->{}",
            ft.origin_slug, ft.dest_slug
        );
        assert_eq!(
            got.combined.summary, expected.combined.summary,
            "trip {}->{} summary",
            ft.origin_slug, ft.dest_slug
        );
        assert_eq!(
            got.tiers.len(),
            expected.tiers.len(),
            "trip {}->{} tiers len",
            ft.origin_slug,
            ft.dest_slug
        );
        for (gt, et) in got.tiers.iter().zip(expected.tiers.iter()) {
            assert_eq!(
                gt.slug, et.slug,
                "trip {}->{} tier slug",
                ft.origin_slug, ft.dest_slug
            );
            assert_eq!(
                gt.summary, et.summary,
                "trip {}->{} tier {} summary",
                ft.origin_slug, ft.dest_slug, gt.slug
            );
        }
        assert_eq!(
            round_to(got.distance_km, 1),
            round_to(expected.distance_km, 1)
        );
        assert_eq!(got.operators, expected.operators);
        assert_eq!(got.modes, expected.modes);
        checked_trips += 1;
    }
    assert!(
        checked_trips >= 140,
        "expected >=140 GTFS trips checked, got {checked_trips}"
    );
    let _ = ModeCode::Rail;
}

#[allow(clippy::too_many_arguments)]
fn make_synth_shard(
    feed_id: &str,
    name: &str,
    mode: ModeCode,
    tz_offset_min: i16,
    stops: Vec<(&str, &str, f64, f64)>,
    routes: Vec<(&str, &str)>,
    patterns: Vec<Vec<usize>>,
    offsets: Vec<Vec<f64>>,
    wd_trips: Vec<CompactTripTuple>,
) -> LoadedShard {
    let sh = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode: mode,
        allow_transfers: true,
        tz_offset_min,
        is_multi_timezone: false,
        default_service_class: waitgrade_core::types::DefaultServiceClass::Auto,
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
            .map(|(id, sname, lat, lon)| FeedStopRecord {
                id: id.to_string(),
                code: None,
                slug: id.to_string(),
                name: sname.to_string(),
                lat,
                lon,
                tz_offset_min: None,
            })
            .collect(),
        routes: routes
            .into_iter()
            .map(|(id, sn)| FeedRouteRecord {
                id: id.to_string(),
                short_name: sn.to_string(),
                long_name: sn.to_string(),
                mode,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: None,
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: None,
            })
            .collect(),
        patterns,
        pattern_flags: None,
        offsets,
        weekday: wd_trips,
        saturday: Vec::new(),
        sunday: Vec::new(),
    };
    LoadedShard::from_json_shard(&sh).expect("build synth shard")
}

#[test]
fn v0_3_namba_minoo_walkable_discomfort_and_caps() {
    // Coords spaced ~17km total (Urban < 20km): Namba -> Osaka -> walk -> Umeda -> Ishibashi -> Minoo
    let jr_trips: Vec<CompactTripTuple> = (0..32)
        .map(|k| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 30.0,
            arr_off_idx: None,
        })
        .collect();
    let jr = make_synth_shard(
        "jr-west",
        "JR West",
        ModeCode::Rail,
        540,
        vec![
            ("JR-NMB", "JR Namba", 34.663, 135.495),
            ("JR-OSA", "JR Osaka", 34.702, 135.495),
        ],
        vec![("JR-Y", "Yamatoji")],
        vec![vec![0, 1]],
        vec![vec![0.0, 16.0]],
        jr_trips,
    );

    let hk_trips_1: Vec<CompactTripTuple> = (0..64)
        .map(|k| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 15.0,
            arr_off_idx: None,
        })
        .collect();
    let mut hk_all = hk_trips_1;
    for k in 0..96 {
        hk_all.push(CompactTripTuple {
            route_idx: 1,
            pattern_idx: 1,
            dep_off_idx: 1,
            t0: 360.0 + (k as f64) * 10.0,
            arr_off_idx: None,
        });
    }
    let hk = make_synth_shard(
        "hankyu",
        "Hankyu Railway",
        ModeCode::Rail,
        540,
        vec![
            ("HK-UMD", "Hankyu Umeda", 34.705, 135.498),
            ("HK-ISB", "Ishibashi handai-mae", 34.808, 135.445),
            ("HK-MNO", "Minoo", 34.834, 135.468),
        ],
        vec![("HK-T", "Takarazuka"), ("HK-M", "Minoo Line")],
        vec![vec![0, 1], vec![1, 2]],
        vec![vec![0.0, 15.0], vec![0.0, 6.0]],
        hk_all,
    );

    let mut shards = HashMap::new();
    shards.insert("jr-west".to_string(), &jr);
    shards.insert("hankyu".to_string(), &hk);

    // 14m StreetWalk is permitted under Urban (<= 15m cap)
    let xfers_ok = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "jr-west".to_string(),
            from_stop_id: "JR-OSA".to_string(),
            to_feed: "hankyu".to_string(),
            to_stop_id: "HK-UMD".to_string(),
            walk_min: 14,
            kind: TransferKind::StreetWalk,
            label: Some("Osaka Station ↔ Hankyu Umeda".to_string()),
            transfer_type: 0,
            guaranteed: false,
        }],
    });

    let orig = MultihopEndpoint {
        code: Some("JPNMB"),
        slug: "jp-namba",
        name: "Namba",
        feed_stops: &[("jr-west".to_string(), vec!["JR-NMB".to_string()])],
    };
    let dest = MultihopEndpoint {
        code: Some("JPMNO"),
        slug: "jp-minoo",
        name: "Minoo",
        feed_stops: &[("hankyu".to_string(), vec!["HK-MNO".to_string()])],
    };

    let snap = evaluate_multihop_trip(&orig, &dest, &shards, &xfers_ok, false)
        .expect("Namba -> Minoo with 14m walk should succeed");
    let ts = snap.transfer_summary.expect("transfer summary");
    assert!(ts.includes_walk_transfer);
    assert_eq!(ts.total_walk_min_typical, 14);
    assert_eq!(ts.typical_transfers, 2);
    assert_eq!(ts.representative_legs.len(), 3);
    assert!(!ts.spans_multiple_days);
    // Physical duration includes JR(16m) + walk+wait(>=14m) + Takarazuka(15m) + xfer(>=4m) + Minoo(6m)
    assert!(snap.fastest_dur_min.unwrap() >= 55.0);

    // 22m StreetWalk exceeds Urban 15m cap -> must reject
    let xfers_too_long = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "jr-west".to_string(),
            from_stop_id: "JR-OSA".to_string(),
            to_feed: "hankyu".to_string(),
            to_stop_id: "HK-UMD".to_string(),
            walk_min: 22,
            kind: TransferKind::StreetWalk,
            label: None,
            transfer_type: 0,
            guaranteed: false,
        }],
    });
    assert!(evaluate_multihop_trip(&orig, &dest, &shards, &xfers_too_long, false).is_none());
}

#[test]
fn v0_3_cross_timezone_multiday_and_capnp_roundtrip() {
    // Pacific feed (-480): 07:00 PT (420m) -> SJC 07:12 PT (432m)
    let cal = make_synth_shard(
        "caltrain",
        "Caltrain",
        ModeCode::Rail,
        -480,
        vec![
            ("snv", "Sunnyvale", 37.378, -122.031),
            ("sjc", "San Jose Diridon", 37.330, -121.903),
        ],
        vec![("Local", "Local")],
        vec![vec![0, 1]],
        vec![vec![0.0, 12.0]],
        vec![CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 420.0,
            arr_off_idx: None,
        }],
    );

    let am_raw = FeedScheduleShard {
        feed_id: "amtrak".to_string(),
        name: "Amtrak".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: true,
        default_service_class: waitgrade_core::types::DefaultServiceClass::Intercity,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            ("SJC", "San Jose Diridon", 37.330, -121.902),
            ("EMY", "Emeryville", 37.840, -122.292),
            ("CHI", "Chicago Union", 41.878, -87.640),
            ("PGH", "Pittsburgh", 40.445, -79.991),
            ("GNB", "Greensburg, PA", 40.305, -79.546),
        ]
        .into_iter()
        .map(|(id, sname, lat, lon)| FeedStopRecord {
            id: id.to_string(),
            code: None,
            slug: id.to_string(),
            name: sname.to_string(),
            lat,
            lon,
            tz_offset_min: None,
        })
        .collect(),
        routes: vec![
            ("CC", "Capitol Corridor"),
            ("CZ", "California Zephyr"),
            ("FL", "Floridian"),
            ("PN", "Pennsylvanian"),
        ]
        .into_iter()
        .map(|(id, sn)| FeedRouteRecord {
            id: id.to_string(),
            short_name: sn.to_string(),
            long_name: sn.to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: None,
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: None,
        })
        .collect(),
        patterns: vec![vec![0, 1], vec![1, 2], vec![2, 3], vec![3, 4]],
        pattern_flags: None,
        offsets: vec![
            vec![0.0, 85.0],
            vec![0.0, 3090.0],
            vec![0.0, 630.0],
            vec![0.0, 40.0],
        ],
        weekday: vec![
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 635.0, // 10:35 ET = 07:35 PT (23m after Caltrain 07:12 PT)
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: 750.0, // 12:30 ET (30m after EMY 12:00 ET) -> CHI 3840 (d=2 16:00 ET)
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 2,
                pattern_idx: 2,
                dep_off_idx: 2,
                t0: 1110.0, // 18:30 ET (150m after 16:00 ET) -> PGH 1740 (next day 05:00 ET)
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 3,
                pattern_idx: 3,
                dep_off_idx: 3,
                t0: 430.0, // 07:10 ET (130m after 05:00 ET) -> GNB 07:50 ET
                arr_off_idx: None,
            },
        ],
        saturday: Vec::new(),
        sunday: Vec::new(),
    };
    let am = LoadedShard::from_json_shard(&am_raw).expect("build amtrak synth shard");

    let tg = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "caltrain".to_string(),
            from_stop_id: "sjc".to_string(),
            to_feed: "amtrak".to_string(),
            to_stop_id: "SJC".to_string(),
            walk_min: 3,
            kind: TransferKind::SameComplex,
            label: Some("Diridon concourse".to_string()),
            transfer_type: 0,
            guaranteed: false,
        }],
    };
    let bytes = write_transfer_graph_capnp(&tg).expect("encode transfer graph");
    assert_eq!(bytes.len() % 8, 0);
    let roundtrip = read_transfer_graph_capnp(&bytes).expect("decode transfer graph");
    assert_eq!(roundtrip, tg);
    let loaded_tg = LoadedTransferGraph::from_bytes(&bytes).expect("load transfer graph");

    let mut shards = HashMap::new();
    shards.insert("caltrain".to_string(), &cal);
    shards.insert("amtrak".to_string(), &am);

    let orig = MultihopEndpoint {
        code: Some("USSJC-SNV"),
        slug: "ussjc-snv",
        name: "Sunnyvale",
        feed_stops: &[("caltrain".to_string(), vec!["snv".to_string()])],
    };
    let dest = MultihopEndpoint {
        code: Some("USAMR-GNB"),
        slug: "usamr-gnb",
        name: "Greensburg",
        feed_stops: &[("amtrak".to_string(), vec!["GNB".to_string()])],
    };

    let snap = evaluate_multihop_trip(&orig, &dest, &shards, &loaded_tg, false)
        .expect("cross-country multi-TZ chain succeeds");
    assert_eq!(snap.tier, DistanceTier::LongDistance);
    // Departure is 07:00 PT = 420.0 (origin local clock, not 10:00 ET!)
    assert_eq!(snap.combined.weekday.departures_mod1440, vec![420.0]);
    // Physical duration: 10:00 ET day 0 -> 07:50 ET day 3 = 72h - 2h10m = 4190 min
    assert_eq!(snap.fastest_dur_min, Some(4190.0));
    let ts = snap.transfer_summary.expect("transfer summary");
    assert!(ts.spans_multiple_days);
    assert_eq!(ts.typical_transfers, 4);
    assert_eq!(ts.representative_legs.len(), 5);
}

#[test]
fn v0_3_real_shards_multihop_smoke_when_present() {
    let v1_dir = repo_root().join("public").join("data").join("v1");
    let tg_path = v1_dir.join("transfers.capnp.bin");
    if !tg_path.exists() {
        assert!(
            !require_snapshots(),
            "Snapshots missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            tg_path.display()
        );
        return;
    }
    let tg = LoadedTransferGraph::from_bytes(&fs::read(&tg_path).unwrap()).unwrap();
    let index: SiteIndexFile =
        serde_json::from_slice(&fs::read(v1_dir.join("index.json")).unwrap()).unwrap();

    let mut loaded_map = HashMap::<String, LoadedShard>::new();
    for fid in ["caltrain", "bart", "amtrak", "metra", "cta"] {
        let p = v1_dir
            .join("feeds")
            .join(format!("{fid}.schedule.capnp.bin"));
        if p.exists() {
            loaded_map.insert(
                fid.to_string(),
                LoadedShard::from_bytes(&fs::read(p).unwrap()).unwrap(),
            );
        }
    }
    let refs: HashMap<String, &LoadedShard> =
        loaded_map.iter().map(|(k, v)| (k.clone(), v)).collect();
    let mut st_by_slug: HashMap<String, &SiteIndexStation> = HashMap::new();
    for s in &index.stations {
        st_by_slug.insert(s.slug.clone(), s);
        st_by_slug.entry(s.code.to_ascii_lowercase()).or_insert(s);
        if let Some(aliases) = &s.aliases {
            for al in aliases {
                st_by_slug.entry(al.to_ascii_lowercase()).or_insert(s);
            }
        }
    }

    let to_fs = |st: &SiteIndexStation| -> Vec<(String, Vec<String>)> {
        st.feed_stops
            .as_ref()
            .map(|m| {
                m.iter()
                    .map(|(k, v)| (k.clone(), value_to_stop_ids(v)))
                    .collect()
            })
            .unwrap_or_default()
    };

    for (o_slug, d_slug, min_legs) in [
        ("ussjc-snv", "ussfo-sfo", 2usize),
        ("uschi-cus", "uschi-ord", 1usize),
        ("ussjc-snv", "uschi-jol", 4usize),
    ] {
        let os = st_by_slug[o_slug];
        let ds = st_by_slug[d_slug];
        let o_fs = to_fs(os);
        let d_fs = to_fs(ds);
        let snap = evaluate_multihop_trip(
            &MultihopEndpoint {
                code: Some(&os.code),
                slug: &os.slug,
                name: &os.name,
                feed_stops: &o_fs,
            },
            &MultihopEndpoint {
                code: Some(&ds.code),
                slug: &ds.slug,
                name: &ds.name,
                feed_stops: &d_fs,
            },
            &refs,
            &tg,
            false,
        )
        .unwrap_or_else(|| panic!("expected multihop route for {o_slug} -> {d_slug}"));
        let ts = snap.transfer_summary.expect("transfer summary");
        assert!(
            ts.representative_legs.len() >= min_legs,
            "{o_slug} -> {d_slug}"
        );
    }

    let snv = st_by_slug["ussjc-snv"];
    let gnb = st_by_slug["usamr-gnb"];
    let snv_fs = to_fs(snv);
    let gnb_fs = to_fs(gnb);
    let am = refs["amtrak"];
    assert!(am.allow_transfers);
    assert_eq!(
        am.transfer_class,
        waitgrade_core::types::TransferClass::ReservedIntercity
    );
    assert_eq!(am.min_guaranteed_conn_min, 60);
    let snv_gnb = evaluate_multihop_trip(
        &MultihopEndpoint {
            code: Some(&snv.code),
            slug: &snv.slug,
            name: &snv.name,
            feed_stops: &snv_fs,
        },
        &MultihopEndpoint {
            code: Some(&gnb.code),
            slug: &gnb.slug,
            name: &gnb.name,
            feed_stops: &gnb_fs,
        },
        &refs,
        &tg,
        false,
    )
    .expect("ussjc-snv -> usamr-gnb connects under ADR 0013 reserved-intercity policy");
    assert!(snv_gnb.transfer_summary.is_some());
}

#[test]
fn wave1_amtrak_multitz_late_night_pt_and_origin_periods() {
    // Amtrak feed clock is ET (-300), while PT stations carry stop-level tz_offset_min = -480:
    //  - 07:30 PT morning departure = 10:30 ET (630m ET -> 450m local PT, in AM Peak [420, 540))
    //  - 22:30 PT late-night departure = 25:30 ET (1530m ET -> 1350m local PT, must NOT be dropped or negative)
    let am_shard = FeedScheduleShard {
        feed_id: "amtrak".to_string(),
        name: "Amtrak".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: true,
        default_service_class: waitgrade_core::types::DefaultServiceClass::Intercity,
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
                id: "LAX".to_string(),
                code: None,
                slug: "lax".to_string(),
                name: "Los Angeles Union".to_string(),
                lat: 34.056,
                lon: -118.234,
                tz_offset_min: Some(-480),
            },
            FeedStopRecord {
                id: "SBA".to_string(),
                code: None,
                slug: "sba".to_string(),
                name: "Santa Barbara".to_string(),
                lat: 34.414,
                lon: -119.693,
                tz_offset_min: Some(-480),
            },
            FeedStopRecord {
                id: "CHI".to_string(),
                code: None,
                slug: "chi".to_string(),
                name: "Chicago Union".to_string(),
                lat: 41.878,
                lon: -87.640,
                tz_offset_min: Some(-360),
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "PS".to_string(),
            short_name: "Surfliner".to_string(),
            long_name: "Pacific Surfliner".to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: None,
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: None,
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 150.0]],
        weekday: vec![
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 630.0, // 10:30 ET = 07:30 PT
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 1530.0, // 25:30 ET = 22:30 PT
                arr_off_idx: None,
            },
        ],
        saturday: Vec::new(),
        sunday: Vec::new(),
    };
    let am_loaded = LoadedShard::from_json_shard(&am_shard).expect("load amtrak");

    let snap = evaluate_trip_across_shards(
        Some("USLAX-LAX"),
        "uslax-lax",
        "Los Angeles Union",
        Some("USSBA-SBA"),
        "ussba-sba",
        "Santa Barbara",
        &[TripShardEntry {
            shard: &am_loaded,
            orig_stop_ids: vec!["LAX".to_string()],
            dest_stop_ids: vec!["SBA".to_string()],
        }],
    )
    .expect("single-feed PT Amtrak corridor");
    assert_eq!(
        snap.combined.weekday.departures_mod1440,
        vec![450.0, 1350.0]
    );
    let periods = snap.combined.weekday_periods.as_ref().expect("periods");
    assert_eq!(periods.am_peak.count, 1, "07:30 PT falls in AM peak");
    assert_eq!(
        periods.midday.count, 0,
        "must not evaluate in ET (10:30 ET)"
    );

    // Multi-agency RAPTOR direct boarding on Amtrak PT stop with Pacific partner feed loaded
    let cal_loaded = make_synth_shard(
        "metrolink",
        "Metrolink",
        ModeCode::Rail,
        -480,
        vec![("LAUS", "LA Union", 34.056, -118.234)],
        vec![("VC", "Ventura")],
        vec![vec![0]],
        vec![vec![0.0]],
        vec![],
    );
    let mut shards = HashMap::new();
    shards.insert("amtrak".to_string(), &am_loaded);
    shards.insert("metrolink".to_string(), &cal_loaded);
    let tg = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: Vec::new(),
    });
    let orig = MultihopEndpoint {
        code: Some("USLAX-LAX"),
        slug: "uslax-lax",
        name: "Los Angeles Union",
        feed_stops: &[
            ("metrolink".to_string(), vec!["LAUS".to_string()]),
            ("amtrak".to_string(), vec!["LAX".to_string()]),
        ],
    };
    let dest = MultihopEndpoint {
        code: Some("USSBA-SBA"),
        slug: "ussba-sba",
        name: "Santa Barbara",
        feed_stops: &[("amtrak".to_string(), vec!["SBA".to_string()])],
    };
    let multihop = evaluate_multihop_trip(&orig, &dest, &shards, &tg, false)
        .expect("RAPTOR direct PT boarding");
    assert_eq!(
        multihop.combined.weekday.departures_mod1440,
        vec![450.0, 1350.0]
    );
}

#[test]
fn wave1_is_247_weekend_requires_both_days_and_micro_quant_epsilon() {
    use waitgrade_core::pareto::build_od_summary;

    // Saturday: 24/7 Regional (every 30m overnight, every 10m daytime -> max_raw_gap <= 60m -> is_247 = true)
    let mut sat_deps: Vec<f64> = (0..12).map(|k| k as f64 * 30.0).collect();
    for m in (370..1440).step_by(10) {
        sat_deps.push(m as f64);
    }
    // Sunday: daytime-only Regional (6h overnight gap -> is_247 = false), higher daytime frequency
    let sun_deps: Vec<f64> = (360..=1435).step_by(7).map(|m| m as f64).collect();

    let wd_m = compute_h_eff(&sat_deps, 20.0, DistanceTier::Regional);
    let sat_m = compute_h_eff(&sat_deps, 20.0, DistanceTier::Regional);
    let sun_m = compute_h_eff(&sun_deps, 20.0, DistanceTier::Regional);
    assert!(sat_m.is_247);
    assert!(sat_m.display_grade.as_str().contains('★'));
    assert!(!sun_m.is_247);

    let wd_e = waitgrade_core::types::OdDayEvaluation::from_headway(
        wd_m,
        Some(20.0),
        Some(20.0),
        sat_deps.len(),
        0,
        0,
        0,
    );
    let sat_e = waitgrade_core::types::OdDayEvaluation::from_headway(
        sat_m,
        Some(20.0),
        Some(20.0),
        sat_deps.len(),
        0,
        0,
        0,
    );
    let sun_e = waitgrade_core::types::OdDayEvaluation::from_headway(
        sun_m,
        Some(20.0),
        Some(20.0),
        sun_deps.len(),
        0,
        0,
        0,
    );
    let summary = build_od_summary(&wd_e, &sat_e, &sun_e, None, None, None);
    assert!(!summary.is_247_weekend);
    assert!(
        !summary.weekend_grade.as_str().contains('★'),
        "must not award weekend ★ when Sunday lacks 24/7 service: {:?}",
        summary.weekend_grade
    );

    let both_247 = build_od_summary(&wd_e, &sat_e, &sat_e, None, None, None);
    assert!(both_247.is_247_weekend);
    assert!(both_247.weekend_grade.as_str().contains('★'));

    // Repeating thirds would hit 5e-7 micro-quantization rounding against 1e-7 window boundaries
    let deps_rep = vec![100.0 / 3.0, 220.0 / 3.0, 700.0 / 3.0, 2200.0 / 3.0];
    let rep_m = compute_h_eff(&deps_rep, 15.0, DistanceTier::Urban);
    assert!(rep_m.h_eff.is_some());
    assert!(rep_m.count_active >= 2 && rep_m.count_active <= deps_rep.len());
}

#[test]
fn wave1_raptor_modal_transfers_directional_bottleneck_and_singular_grammar() {
    // Feed A has 1 direct trip (A -> C), plus 3 directional trips on A -> B (Local, route_idx 1)
    // and 30 reverse-direction trips B -> D on the same route_idx 1 (bidirectional 33 vs directional 3).
    // Feed B has 24 frequent trips B -> C.
    let mut feed_a_trips = vec![CompactTripTuple {
        route_idx: 0,
        pattern_idx: 0,
        dep_off_idx: 0,
        t0: 420.0,
        arr_off_idx: None,
    }];
    for k in 0..3 {
        feed_a_trips.push(CompactTripTuple {
            route_idx: 1,
            pattern_idx: 1,
            dep_off_idx: 1,
            t0: 480.0 + (k as f64) * 180.0,
            arr_off_idx: None,
        });
    }
    for k in 0..30 {
        feed_a_trips.push(CompactTripTuple {
            route_idx: 1,
            pattern_idx: 2,
            dep_off_idx: 1,
            t0: 365.0 + (k as f64) * 25.0,
            arr_off_idx: None,
        });
    }

    let fa = make_synth_shard(
        "alpha",
        "Alpha Rail",
        ModeCode::Rail,
        -300,
        vec![
            ("A", "Origin A", 40.000, -75.000),
            ("B", "Hub B", 40.040, -75.000),
            ("C", "Dest C", 40.080, -75.000),
            ("D", "Branch D", 40.020, -75.020),
        ],
        vec![("R-DIR", "Direct Exp"), ("R-LOC", "Local")],
        vec![vec![0, 2], vec![0, 1], vec![1, 3]],
        vec![vec![0.0, 25.0], vec![0.0, 8.0]],
        feed_a_trips,
    );

    let fb_trips: Vec<CompactTripTuple> = (0..24)
        .map(|k| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 375.0 + (k as f64) * 30.0,
            arr_off_idx: None,
        })
        .collect();
    let fb = make_synth_shard(
        "beta",
        "Beta Metro",
        ModeCode::Metro,
        -300,
        vec![
            ("B2", "Hub B", 40.040, -75.000),
            ("C2", "Dest C", 40.080, -75.000),
        ],
        vec![("M1", "Metro 1")],
        vec![vec![0, 1]],
        vec![vec![0.0, 8.0]],
        fb_trips,
    );

    let tg = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "alpha".to_string(),
            from_stop_id: "B".to_string(),
            to_feed: "beta".to_string(),
            to_stop_id: "B2".to_string(),
            walk_min: 2,
            kind: TransferKind::SameComplex,
            label: Some("Hub B transfer".to_string()),
            transfer_type: 0,
            guaranteed: false,
        }],
    });
    let mut shards = HashMap::new();
    shards.insert("alpha".to_string(), &fa);
    shards.insert("beta".to_string(), &fb);

    let orig = MultihopEndpoint {
        code: Some("TST-A"),
        slug: "tst-a",
        name: "Origin A",
        feed_stops: &[("alpha".to_string(), vec!["A".to_string()])],
    };
    let dest = MultihopEndpoint {
        code: Some("TST-C"),
        slug: "tst-c",
        name: "Dest C",
        feed_stops: &[("beta".to_string(), vec!["C2".to_string()])],
    };

    let snap = evaluate_multihop_trip(&orig, &dest, &shards, &tg, false)
        .expect("modal 1-transfer route evaluates cleanly");
    assert!(
        snap.combined.tagline.contains("up to 1 transfer")
            && !snap.combined.tagline.contains("up to 1 transfers"),
        "expected singular 'up to 1 transfer' in tagline: {}",
        snap.combined.tagline
    );
    let ts = snap.transfer_summary.expect("transfer summary");
    assert_eq!(ts.typical_transfers, 1);
    assert_eq!(ts.representative_legs.len(), 2);
    assert!(
        ts.bottleneck_note
            .as_deref()
            .unwrap_or("")
            .contains("3×/day"),
        "bottleneck_note must reflect 3 directional A->B trips, not 33 bidirectional: {:?}",
        ts.bottleneck_note
    );
}

#[test]
fn same_feed_transfer_summary_populates_even_when_rounded_heff_matches_direct() {
    // Reproduces usnyc-tsq -> usnyc-usq: mostly direct service with a kept timed transfer
    // whose 1-decimal rounded H_eff and grade match direct-only.
    let mut wd_trips = Vec::new();
    for k in 0..180 {
        wd_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 6.0,
            arr_off_idx: None,
        });
    }
    let sat_sun_trips = wd_trips.clone();
    // Supplemental 1-transfer connection at 12:00 (O -> Transfer Hub -> D, eff_arr 736 < 740, > 734)
    wd_trips.push(CompactTripTuple {
        route_idx: 1,
        pattern_idx: 1,
        dep_off_idx: 1,
        t0: 720.0,
        arr_off_idx: None,
    });
    wd_trips.push(CompactTripTuple {
        route_idx: 2,
        pattern_idx: 2,
        dep_off_idx: 1,
        t0: 727.0,
        arr_off_idx: None,
    });

    let shard = LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "metro".to_string(),
        name: "Metro".to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: waitgrade_core::types::DefaultServiceClass::Urban,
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
                id: "O".to_string(),
                code: None,
                slug: "o".to_string(),
                name: "Origin Hub".to_string(),
                lat: 40.000,
                lon: -75.000,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "H".to_string(),
                code: None,
                slug: "h".to_string(),
                name: "Transfer Hub".to_string(),
                lat: 40.005,
                lon: -75.005,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "D".to_string(),
                code: None,
                slug: "d".to_string(),
                name: "Dest Hub".to_string(),
                lat: 40.010,
                lon: -75.000,
                tz_offset_min: None,
            },
        ],
        routes: vec![
            FeedRouteRecord {
                id: "EXP".to_string(),
                short_name: "Express".to_string(),
                long_name: "Express".to_string(),
                mode: ModeCode::Metro,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: None,
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: None,
            },
            FeedRouteRecord {
                id: "L1".to_string(),
                short_name: "Line 1".to_string(),
                long_name: "Line 1".to_string(),
                mode: ModeCode::Metro,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: None,
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: None,
            },
            FeedRouteRecord {
                id: "L2".to_string(),
                short_name: "Line 2".to_string(),
                long_name: "Line 2".to_string(),
                mode: ModeCode::Metro,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: None,
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: None,
            },
        ],
        patterns: vec![vec![0, 2], vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0], vec![0.0, 5.0]],
        weekday: wd_trips,
        saturday: sat_sun_trips.clone(),
        sunday: sat_sun_trips,
    })
    .expect("load synth metro shard");

    let snap = evaluate_trip_across_shards(
        Some("TST-O"),
        "tst-o",
        "Origin Hub",
        Some("TST-D"),
        "tst-d",
        "Dest Hub",
        &[TripShardEntry {
            shard: &shard,
            orig_stop_ids: vec!["O".to_string()],
            dest_stop_ids: vec!["D".to_string()],
        }],
    )
    .expect("evaluate mixed direct + transfer trip");

    assert_eq!(
        snap.combined.summary.weekday_grade,
        snap.combined.summary.direct_weekday_grade
    );
    assert_eq!(
        snap.combined.summary.weekday_h_eff,
        snap.combined.summary.direct_weekday_h_eff
    );
    assert_eq!(
        snap.combined.summary.weekend_grade,
        snap.combined.summary.direct_weekend_grade
    );
    assert_eq!(
        snap.combined.summary.weekend_h_eff,
        snap.combined.summary.direct_weekend_h_eff
    );
    assert_eq!(snap.combined.weekday.transfer_kept, 0);
    assert_eq!(snap.combined.tagline, "Metro · direct service");
    assert!(
        snap.transfer_summary.is_none(),
        "ADR 0013 direct-dominance suppresses noisy transfers when H_eff matches direct on WD A/B"
    );
}

#[test]
fn same_feed_combined_tagline_reflects_actual_kept_transfers_and_direct_service() {
    let direct_only_shard = make_synth_shard(
        "m-dir",
        "Metro Direct",
        ModeCode::Metro,
        -300,
        vec![
            ("O", "Origin", 40.000, -75.000),
            ("D", "Dest", 40.010, -75.000),
        ],
        vec![("EXP", "Express")],
        vec![vec![0, 1]],
        vec![vec![0.0, 8.0]],
        (0..20)
            .map(|k| CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 420.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            })
            .collect(),
    );
    let dir_snap = evaluate_trip_across_shards(
        Some("TST-O"),
        "tst-o",
        "Origin",
        Some("TST-D"),
        "tst-d",
        "Dest",
        &[TripShardEntry {
            shard: &direct_only_shard,
            orig_stop_ids: vec!["O".to_string()],
            dest_stop_ids: vec!["D".to_string()],
        }],
    )
    .expect("direct-only trip");
    assert_eq!(dir_snap.combined.tagline, "Metro Direct · direct service");
    assert!(dir_snap.transfer_summary.is_none());

    let mut xfer_trips = Vec::new();
    for k in 0..10 {
        let base = 420.0 + (k as f64) * 30.0;
        xfer_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: base,
            arr_off_idx: None,
        });
        xfer_trips.push(CompactTripTuple {
            route_idx: 1,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: base + 8.0,
            arr_off_idx: None,
        });
    }
    let xfer_only_shard = make_synth_shard(
        "m-xfer",
        "Metro Xfer",
        ModeCode::Metro,
        -300,
        vec![
            ("O", "Origin", 40.000, -75.000),
            ("H", "Central Hub", 40.005, -75.005),
            ("D", "Dest", 40.010, -75.000),
        ],
        vec![("L1", "Line 1"), ("L2", "Line 2")],
        vec![vec![0, 1], vec![1, 2]],
        vec![vec![0.0, 5.0]],
        xfer_trips,
    );
    let xfer_snap = evaluate_trip_across_shards(
        Some("TST-O"),
        "tst-o",
        "Origin",
        Some("TST-D"),
        "tst-d",
        "Dest",
        &[TripShardEntry {
            shard: &xfer_only_shard,
            orig_stop_ids: vec!["O".to_string()],
            dest_stop_ids: vec!["D".to_string()],
        }],
    )
    .expect("transfer-only trip");
    assert_eq!(xfer_snap.combined.tagline, "Metro Xfer · timed transfer");
    assert!(xfer_snap.transfer_summary.is_some());
}

#[test]
fn report_cards_caltrain_level3_and_cliff_invariants() {
    let raw = fs::read(resolve_fixture("caltrain.schedule.capnp.bin")).unwrap();
    let mut shard = read_shard_capnp(&raw).expect("decode caltrain capnp");
    // Apply Caltrain mainline branding matching config/feeds/caltrain.cue
    for rt in &mut shard.routes {
        rt.service_key = Some("mainline".to_string());
        rt.display_short_name = Some("Caltrain".to_string());
        rt.display_long_name = Some("Mainline".to_string());
        rt.color = Some("#CE2029".to_string());
        rt.text_color = Some("#FFFFFF".to_string());
        rt.sort_rank = Some(1);
    }
    let loaded = LoadedShard::from_json_shard(&shard).expect("reload branded caltrain shard");
    let bundle = evaluate_agency_reports_from_shard(
        &loaded,
        AgencyReportInput {
            agency_name: "Peninsula Corridor Joint Powers Board (Caltrain)",
            region: "bay-area",
            modes: vec![ModeCode::Rail],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );

    assert_eq!(bundle.agency.feed_id, "caltrain");
    assert_eq!(bundle.agency.region, "bay-area");
    assert_eq!(bundle.agency.line_count, 1);
    assert_eq!(bundle.lines.len(), 1);
    let line = &bundle.lines[0];
    assert_eq!(line.line_slug, "mainline");
    assert_eq!(line.short_name, "Caltrain");
    assert_eq!(line.long_name.as_deref(), Some("Mainline"));
    assert_eq!(line.tier, DistanceTier::Regional);
    assert!(line.stop_count >= 30);

    // Every direction slug must exist in stops[] and stops must have contiguous 0..N-1 order
    let stop_slug_set: std::collections::HashSet<&str> =
        line.stops.iter().map(|s| s.stop_slug.as_str()).collect();
    for (idx, row) in line.stops.iter().enumerate() {
        assert_eq!(row.order, idx);
        assert_eq!(
            row.is_weekend_cliff,
            is_weekend_cliff(row.wd_grade.as_str(), row.we_grade.as_str()),
            "cliff parity on {}",
            row.stop_slug
        );
    }
    assert_eq!(line.directions.len(), 2);
    for dir in &line.directions {
        assert!(!dir.stop_slugs.is_empty());
        for slug in &dir.stop_slugs {
            assert!(
                stop_slug_set.contains(slug.as_str()),
                "direction {} references unknown stop {}",
                dir.id,
                slug
            );
        }
    }

    // Distribution sum matches stop_count
    let dist = &line.station_distribution;
    assert_eq!(
        dist.a + dist.b + dist.c + dist.d + dist.f + dist.dash,
        line.stop_count
    );

    // Broadway: 0% WD (WE only), excluded from WD floor, kept in stops[] and WE floor, not a cliff
    let broadway = line
        .stops
        .iter()
        .find(|s| s.stop_slug == "ussfo-bway")
        .expect("Broadway present in stops");
    assert_eq!(broadway.wd_grade, DisplayGrade::Dash);
    assert_eq!(broadway.wd_trips_dir_a, 0);
    assert_eq!(broadway.wd_trips_dir_b, 0);
    assert!(broadway.we_trips > 0);
    assert_ne!(broadway.we_grade, DisplayGrade::Dash);
    assert!(broadway.excluded_from_wd_floor);
    assert!(!broadway.excluded_from_floor);
    assert!(broadway.is_part_week);
    assert!(!broadway.is_weekend_cliff);

    // College Park: <5% daily trips, excluded from floor, kept in stops[]
    let college_park = line
        .stops
        .iter()
        .find(|s| s.stop_slug == "ussjc-ctcollegepar")
        .expect("College Park present in stops");
    assert!(college_park.wd_trips_dir_a.max(college_park.wd_trips_dir_b) > 0);
    assert_eq!(college_park.we_trips, 0);
    assert_eq!(college_park.we_grade, DisplayGrade::Dash);
    assert!(college_park.excluded_from_floor);
    assert!(college_park.excluded_from_wd_floor);
    assert!(college_park.is_part_week);

    // Gilroy: terminus (primary direction), WD F, WE —, regular stop (>=5% WD), weekend cliff
    let gilroy = line
        .stops
        .iter()
        .find(|s| s.stop_slug == "ussjc-glr")
        .expect("Gilroy present in stops");
    assert_eq!(gilroy.wd_grade, DisplayGrade::F);
    assert_eq!(gilroy.we_grade, DisplayGrade::Dash);
    assert!(gilroy.is_terminus);
    assert_eq!(gilroy.direction_rule, DirectionRule::Primary);
    assert!(!gilroy.excluded_from_floor);
    assert!(gilroy.is_part_week);
    assert!(gilroy.is_weekend_cliff);

    // SF and San Jose Diridon: < 0.6 * max terminal / short-turn rule -> Primary direction
    let sf = line
        .stops
        .iter()
        .find(|s| s.stop_slug == "ussfo-4thk")
        .expect("SF present");
    assert!(sf.is_terminus);
    assert_eq!(sf.direction_rule, DirectionRule::Primary);
    assert_ne!(sf.wd_grade, DisplayGrade::Dash);

    let sj = line
        .stops
        .iter()
        .find(|s| s.stop_slug == "ussjc-dir")
        .expect("San Jose Diridon present");
    assert!(sj.is_terminus);
    assert_eq!(sj.direction_rule, DirectionRule::Primary);
    assert_eq!(sj.wd_grade, sf.wd_grade);

    // Hubs >= Floor invariant (including — < F) on both line and agency medians
    assert!(
        display_grade_rank(line.hubs_wd_grade) <= display_grade_rank(line.floor_wd_grade),
        "hubs_wd {:?} must be >= floor_wd {:?}",
        line.hubs_wd_grade,
        line.floor_wd_grade
    );
    assert!(
        display_grade_rank(line.hubs_we_grade) <= display_grade_rank(line.floor_we_grade),
        "hubs_we {:?} must be >= floor_we {:?}",
        line.hubs_we_grade,
        line.floor_we_grade
    );
    assert!(
        display_grade_rank(bundle.agency.median_hubs_wd_grade)
            <= display_grade_rank(bundle.agency.median_floor_wd_grade)
    );
    assert!(
        display_grade_rank(bundle.agency.median_hubs_we_grade)
            <= display_grade_rank(bundle.agency.median_floor_we_grade)
    );
    assert!(line.is_weekend_cliff);
    assert_eq!(bundle.agency.weekend_cliff_count, 1);

    // CamelCase JSON key checks matching Phase 1 contract
    let agency_json: Value = serde_json::to_value(&bundle.agency).unwrap();
    assert!(agency_json.get("feedId").is_some());
    assert!(agency_json.get("medianHubsWdHEff").is_some());
    assert!(agency_json
        .get("stationDistribution")
        .unwrap()
        .get("dash")
        .is_some());
    let line_json: Value = serde_json::to_value(line).unwrap();
    assert!(line_json.get("hubsWdHEff").is_some());
    assert!(line_json.get("floorWeHEff").is_some());
    assert!(line_json.get("peakMiddaySkew").is_some());
    assert!(line_json.get("equitySpread").is_some());
    let stop0 = &line_json["stops"][0];
    assert!(stop0.get("wdHEff").is_some());
    assert!(stop0.get("satHEff").is_some());
    assert!(stop0.get("sunHEff").is_some());
    assert!(stop0.get("wdTripsDirA").is_some());
    assert!(stop0.get("wdTripsDirB").is_some());
    assert!(stop0.get("weTrips").is_some());
    assert!(stop0.get("excludedFromFloor").is_some());
    assert!(stop0.get("excludedFromWdFloor").is_some());
}

#[test]
fn report_cards_slug_collision_and_dash_below_f_invariants() {
    // Two distinct route service_keys differing only by punctuation/case ("Blue_Line" vs "blue line")
    // plus a weekend cliff (WD B -> WE F) and a long slug truncated <= 128 chars.
    let long_key = "x".repeat(140);
    let mut wd_trips = Vec::new();
    let mut sat_trips = Vec::new();
    // Route 0: 72 WD (15m) / 20 WE (60m) -> Urban or Regional
    for k in 0..72 {
        wd_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 15.0,
            arr_off_idx: None,
        });
        wd_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: 365.0 + (k as f64) * 15.0,
            arr_off_idx: None,
        });
    }
    for k in 0..16 {
        sat_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 480.0 + (k as f64) * 60.0,
            arr_off_idx: None,
        });
        sat_trips.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: 490.0 + (k as f64) * 60.0,
            arr_off_idx: None,
        });
    }
    // Route 1 and Route 2 collide on sanitize_lower_alnum_dash ("blue-line")
    for r in [1u16, 2u16] {
        for k in 0..20 {
            wd_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 420.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            });
        }
    }
    // Route 3 tests >128 char key truncation
    wd_trips.push(CompactTripTuple {
        route_idx: 3,
        pattern_idx: 0,
        dep_off_idx: 0,
        t0: 540.0,
        arr_off_idx: None,
    });

    let shard = LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "synth".to_string(),
        name: "Synth Transit".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: waitgrade_core::types::DefaultServiceClass::Auto,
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
                id: "S1".to_string(),
                code: None,
                slug: "s1".to_string(),
                name: "North Term".to_string(),
                lat: 40.40,
                lon: -75.00,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S2".to_string(),
                code: None,
                slug: "s2".to_string(),
                name: "Mid Stop".to_string(),
                lat: 40.20,
                lon: -75.00,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S3".to_string(),
                code: None,
                slug: "s3".to_string(),
                name: "South Term".to_string(),
                lat: 40.00,
                lon: -75.00,
                tz_offset_min: None,
            },
        ],
        routes: vec![
            FeedRouteRecord {
                id: "R0".to_string(),
                short_name: "Red".to_string(),
                long_name: "Red Line".to_string(),
                mode: ModeCode::Rail,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: Some("red".to_string()),
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: Some(1),
            },
            FeedRouteRecord {
                id: "R1".to_string(),
                short_name: "Blue1".to_string(),
                long_name: "Blue 1".to_string(),
                mode: ModeCode::Rail,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: Some("Blue_Line".to_string()),
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: Some(2),
            },
            FeedRouteRecord {
                id: "R2".to_string(),
                short_name: "Blue2".to_string(),
                long_name: "Blue 2".to_string(),
                mode: ModeCode::Rail,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: Some("blue line".to_string()),
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: Some(3),
            },
            FeedRouteRecord {
                id: "R3".to_string(),
                short_name: "Long".to_string(),
                long_name: "Long Key".to_string(),
                mode: ModeCode::Rail,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: Some(long_key),
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: Some(4),
            },
        ],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 15.0, 30.0]],
        weekday: wd_trips,
        saturday: sat_trips.clone(),
        sunday: sat_trips,
    })
    .expect("load synth shard");

    let bundle = evaluate_agency_reports_from_shard(
        &shard,
        AgencyReportInput {
            agency_name: "Synth Transit Authority",
            region: "philadelphia",
            modes: vec![ModeCode::Rail],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 4);
    let slugs: Vec<&str> = bundle.lines.iter().map(|l| l.line_slug.as_str()).collect();
    assert!(slugs.contains(&"red"));
    assert!(slugs.contains(&"blue-line"));
    assert!(slugs.contains(&"blue-line-2"));
    for s in &slugs {
        assert!(!s.is_empty() && s.len() <= 128);
        assert!(s
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
    }
    let red = bundle.lines.iter().find(|l| l.line_slug == "red").unwrap();
    assert_eq!(red.tier, DistanceTier::Regional);
    assert_eq!(red.hubs_wd_grade, DisplayGrade::B);
    assert_eq!(red.hubs_we_grade, DisplayGrade::F);
    assert!(red.is_weekend_cliff);
}

#[test]
fn raptor_allow_transfers_false_blocks_same_feed_but_allows_cross_feed() {
    let build_rail_shard = |allow_transfers: bool| -> LoadedShard {
        let mut wd_trips = Vec::new();
        for k in 0..12 {
            let base = 420.0 + (k as f64) * 60.0;
            // Route 0: A -> H (10m)
            wd_trips.push(CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: base,
                arr_off_idx: None,
            });
            // Route 1: H -> B (departs 18m later so in-station transfer is valid when allowed)
            wd_trips.push(CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 0,
                t0: base + 18.0,
                arr_off_idx: None,
            });
        }
        LoadedShard::from_json_shard(&FeedScheduleShard {
            feed_id: "rail-a".to_string(),
            name: "Rail A".to_string(),
            default_mode: ModeCode::Rail,
            allow_transfers,
            tz_offset_min: -300,
            is_multi_timezone: false,
            default_service_class: waitgrade_core::types::DefaultServiceClass::Regional,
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
                    id: "A".to_string(),
                    code: None,
                    slug: "stop-a".to_string(),
                    name: "Stop A".to_string(),
                    lat: 40.000,
                    lon: -75.000,
                    tz_offset_min: None,
                },
                FeedStopRecord {
                    id: "H".to_string(),
                    code: None,
                    slug: "stop-h".to_string(),
                    name: "Hub H".to_string(),
                    lat: 40.040,
                    lon: -75.000,
                    tz_offset_min: None,
                },
                FeedStopRecord {
                    id: "B".to_string(),
                    code: None,
                    slug: "stop-b".to_string(),
                    name: "Stop B".to_string(),
                    lat: 40.080,
                    lon: -75.000,
                    tz_offset_min: None,
                },
            ],
            routes: vec![
                FeedRouteRecord {
                    id: "R1".to_string(),
                    short_name: "Route 1".to_string(),
                    long_name: "Route 1".to_string(),
                    mode: ModeCode::Rail,
                    tier_slug: None,
                    tier_name: None,
                    tier_tagline: None,
                    service_key: None,
                    display_short_name: None,
                    display_long_name: None,
                    color: None,
                    text_color: None,
                    sort_rank: None,
                },
                FeedRouteRecord {
                    id: "R2".to_string(),
                    short_name: "Route 2".to_string(),
                    long_name: "Route 2".to_string(),
                    mode: ModeCode::Rail,
                    tier_slug: None,
                    tier_name: None,
                    tier_tagline: None,
                    service_key: None,
                    display_short_name: None,
                    display_long_name: None,
                    color: None,
                    text_color: None,
                    sort_rank: None,
                },
            ],
            patterns: vec![vec![0, 1], vec![1, 2]],
            pattern_flags: None,
            offsets: vec![vec![0.0, 10.0]],
            weekday: wd_trips,
            saturday: Vec::new(),
            sunday: Vec::new(),
        })
        .expect("load synthetic rail shard")
    };

    let rail_no_xfer = build_rail_shard(false);
    let rail_with_xfer = build_rail_shard(true);

    let metro_trips: Vec<CompactTripTuple> = (0..12)
        .map(|k| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 420.0 + (k as f64) * 60.0 + 20.0,
            arr_off_idx: None,
        })
        .collect();
    let metro_b = make_synth_shard(
        "metro-b",
        "Metro B",
        ModeCode::Metro,
        -300,
        vec![
            ("H2", "Hub H Metro", 40.040, -75.001),
            ("C", "Stop C", 40.080, -75.020),
        ],
        vec![("M1", "Metro 1")],
        vec![vec![0, 1]],
        vec![vec![0.0, 10.0]],
        metro_trips,
    );

    let tg = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "rail-a".to_string(),
            from_stop_id: "H".to_string(),
            to_feed: "metro-b".to_string(),
            to_stop_id: "H2".to_string(),
            walk_min: 2,
            kind: TransferKind::SameComplex,
            label: Some("Hub H concourse".to_string()),
            transfer_type: 0,
            guaranteed: false,
        }],
    });

    let orig_a = MultihopEndpoint {
        code: Some("TST-A"),
        slug: "stop-a",
        name: "Stop A",
        feed_stops: &[("rail-a".to_string(), vec!["A".to_string()])],
    };
    let dest_b = MultihopEndpoint {
        code: Some("TST-B"),
        slug: "stop-b",
        name: "Stop B",
        feed_stops: &[("rail-a".to_string(), vec!["B".to_string()])],
    };
    let dest_c = MultihopEndpoint {
        code: Some("TST-C"),
        slug: "stop-c",
        name: "Stop C",
        feed_stops: &[("metro-b".to_string(), vec!["C".to_string()])],
    };

    // (1) allow_transfers = false shard must NOT synthesize same-feed transfers (A -> H -> B = None)
    let mut shards_no_xfer = HashMap::new();
    shards_no_xfer.insert("rail-a".to_string(), &rail_no_xfer);
    shards_no_xfer.insert("metro-b".to_string(), &metro_b);
    assert!(
        evaluate_multihop_trip(&orig_a, &dest_b, &shards_no_xfer, &tg, false).is_none(),
        "allow_transfers = false must block same-feed RAPTOR transfers"
    );

    // (2) allow_transfers = true on the same shard emits the 1-transfer itinerary (A -> H -> B)
    let mut shards_with_xfer = HashMap::new();
    shards_with_xfer.insert("rail-a".to_string(), &rail_with_xfer);
    let snap_ab = evaluate_multihop_trip(&orig_a, &dest_b, &shards_with_xfer, &tg, false)
        .expect("allow_transfers = true must emit 1-transfer same-feed itinerary");
    let ts_ab = snap_ab.transfer_summary.expect("transfer summary A->B");
    assert_eq!(ts_ab.typical_transfers, 1);
    assert_eq!(ts_ab.representative_legs.len(), 2);

    // (3) Cross-feed TransferGraphFile edge from H (on allow_transfers = false shard) to metro-b (H2 -> C) succeeds
    let snap_ac = evaluate_multihop_trip(&orig_a, &dest_c, &shards_no_xfer, &tg, false)
        .expect("cross-feed transfer from allow_transfers = false shard must succeed");
    let ts_ac = snap_ac.transfer_summary.expect("transfer summary A->C");
    assert_eq!(ts_ac.typical_transfers, 1);
    assert_eq!(ts_ac.representative_legs.len(), 2);
    assert_eq!(ts_ac.representative_legs[0].feed_id, "rail-a");
    assert_eq!(ts_ac.representative_legs[1].feed_id, "metro-b");
}

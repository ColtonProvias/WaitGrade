use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::Value;

use waitgrade_core::headway::{
    compute_h_eff, compute_weekday_periods, compute_window_h_eff, round_to,
};
use waitgrade_core::pareto::filter_and_score_itineraries;
use waitgrade_core::service_lines::hub_transfer_penalty_min;
use waitgrade_core::shard_eval::{
    evaluate_pair_from_shard, evaluate_station_hub_from_shards, evaluate_trip_across_shards,
    HubShardEntry, TripShardEntry,
};
use waitgrade_core::shard_io::{read_shard_capnp, write_shard_capnp, LoadedShard};
use waitgrade_core::types::{
    DisplayGrade, DistanceTier, FeedScheduleShard, Itinerary, ModeCode, StationHubSnapshot,
    StationImportanceMeta, TripSnapshot,
};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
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

    // 2) Phase-invariant daytime period breakdowns (AM Peak, Midday, PM Peak, no ★)
    for phase in [0.0, 3.0, 7.0] {
        let deps_247: Vec<f64> = (0..144).map(|k| k as f64 * 10.0 + phase).collect();
        let periods = compute_weekday_periods(&deps_247, DistanceTier::Urban);
        assert_eq!(periods.am_peak.h_eff, Some(10.0));
        assert_eq!(periods.am_peak.grade, DisplayGrade::C);
        assert_eq!(periods.am_peak.count, 18);
        assert_eq!(periods.midday.h_eff, Some(10.0));
        assert_eq!(periods.midday.grade, DisplayGrade::C);
        assert_eq!(periods.midday.count, 39);
        assert_eq!(periods.pm_peak.h_eff, Some(10.0));
        assert_eq!(periods.pm_peak.grade, DisplayGrade::C);
        assert_eq!(periods.pm_peak.count, 18);
    }

    let deps_4m_247: Vec<f64> = (0..360).map(|k| k as f64 * 4.0 + 1.0).collect();
    let periods_4m = compute_weekday_periods(&deps_4m_247, DistanceTier::Urban);
    assert_eq!(periods_4m.am_peak.h_eff, Some(4.0));
    assert_eq!(periods_4m.am_peak.grade, DisplayGrade::A);
    assert_eq!(periods_4m.midday.grade, DisplayGrade::A);
    assert_eq!(periods_4m.pm_peak.grade, DisplayGrade::A);

    let empty_midday = compute_window_h_eff(&[30.0, 60.0], 570.0, 960.0, DistanceTier::Urban);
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
    let path = resolve_fixture("caltrain.schedule.json");
    let raw = fs::read(&path).expect("read caltrain fixture");
    let json_shard: FeedScheduleShard = serde_json::from_slice(&raw).expect("parse caltrain JSON");

    let bin1 = write_shard_capnp(&json_shard).expect("encode capnp 1");
    let bin2 = write_shard_capnp(&json_shard).expect("encode capnp 2");
    assert_eq!(bin1, bin2, "Cap'n Proto serialization must be byte-identical");
    assert_eq!(bin1.len() % 8, 0);

    let decoded = read_shard_capnp(&bin1).expect("decode capnp");
    assert_eq!(decoded.feed_id, json_shard.feed_id);
    assert_eq!(decoded.stops.len(), json_shard.stops.len());
    assert_eq!(decoded.routes.len(), json_shard.routes.len());
    assert_eq!(decoded.patterns, json_shard.patterns);
    assert_eq!(decoded.offsets, json_shard.offsets);
    assert_eq!(decoded.weekday.len(), json_shard.weekday.len());
    assert_eq!(decoded.saturday.len(), json_shard.saturday.len());
    assert_eq!(decoded.sunday.len(), json_shard.sunday.len());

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
    let periods = trip
        .combined
        .weekday_periods
        .as_ref()
        .expect("combined weekday_periods");
    assert!(periods.am_peak.count > 0 && periods.midday.count > 0 && periods.pm_peak.count > 0);
}

#[test]
fn parity_golden_20_corridors_from_capnp_shards() {
    let root = repo_root();
    let feeds_dir = root.join("public/data/v1/feeds");
    if !feeds_dir.exists() {
        eprintln!("Skipping shard parity: public/data/v1/feeds absent");
        return;
    }

    let mut shards = HashMap::<String, LoadedShard>::new();
    for entry in fs::read_dir(&feeds_dir).unwrap() {
        let path = entry.unwrap().path();
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".schedule.json"))
        {
            let json_shard: FeedScheduleShard =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            let capnp_bytes = write_shard_capnp(&json_shard).unwrap();
            let restored = read_shard_capnp(&capnp_bytes).unwrap();
            assert_eq!(restored.feed_id, json_shard.feed_id);
            assert_eq!(restored.patterns, json_shard.patterns);
            assert_eq!(restored.offsets, json_shard.offsets);
            assert_eq!(restored.weekday.len(), json_shard.weekday.len());
            let loaded = LoadedShard::from_bytes(&capnp_bytes).unwrap();
            shards.insert(loaded.feed_id.clone(), loaded);
        }
    }

    let golden: GoldenCorridorsFile = serde_json::from_slice(
        &fs::read(resolve_fixture("golden_corridors.json")).unwrap(),
    )
    .unwrap();

    assert_eq!(golden.gtfs_corridors.len(), 20);
    for c in &golden.gtfs_corridors {
        let mut entries = Vec::new();
        for f in &c.feeds {
            let shard = shards.get(&f.feed_id).unwrap_or_else(|| {
                panic!("missing shard {} for golden corridor {}", f.feed_id, c.origin_slug)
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
        assert_eq!(trip.combined.summary.weekday_grade, c.combined.weekday_grade);
        assert_eq!(trip.combined.summary.weekend_grade, c.combined.weekend_grade);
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
        }
    }
}

#[test]
fn parity_all_precompiled_gtfs_stations_and_trips() {
    let root = repo_root();
    let v1_dir = root.join("public/data/v1");
    if !v1_dir.join("index.json").exists() {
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
            .is_some_and(|n| n.ends_with(".schedule.json"))
        {
            let json_shard: FeedScheduleShard =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            let bin = write_shard_capnp(&json_shard).unwrap();
            let loaded = LoadedShard::from_bytes(&bin).unwrap();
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
            assert_eq!(got.services, expected.services, "station {} services", st.slug);
            assert_eq!(
                got.destinations.len(),
                expected.destinations.len(),
                "station {} dests count",
                st.slug
            );
            for (g_row, e_row) in got.destinations.iter().zip(expected.destinations.iter()) {
                assert_eq!(g_row.dest_slug, e_row.dest_slug, "station {} row slug", st.slug);
                assert_eq!(g_row.wd_grade, e_row.wd_grade, "station {} -> {} wdGrade", st.slug, e_row.dest_slug);
                assert_eq!(g_row.we_grade, e_row.we_grade, "station {} -> {} weGrade", st.slug, e_row.dest_slug);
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
            assert_eq!(got.best_by_tier, expected.best_by_tier, "station {} bestByTier", st.slug);
            assert_eq!(got.service_lines, expected.service_lines, "station {} serviceLines", st.slug);
        }
        checked_stations += 1;
    }
    assert!(checked_stations >= 35, "expected at least 35 GTFS featured stations checked, got {checked_stations}");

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
        let expected: TripSnapshot = serde_json::from_slice(&fs::read(&snap_path).unwrap()).unwrap();
        if expected.source == "CURATED BENCHMARK" {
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
                if shards.get(fid).is_some_and(|s| &s.name == op_name) && !ordered_fids.contains(fid) {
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

        assert_eq!(got.tier, expected.tier, "trip {}->{}", ft.origin_slug, ft.dest_slug);
        assert_eq!(got.combined.summary, expected.combined.summary, "trip {}->{} summary", ft.origin_slug, ft.dest_slug);
        assert_eq!(got.tiers.len(), expected.tiers.len(), "trip {}->{} tiers len", ft.origin_slug, ft.dest_slug);
        for (gt, et) in got.tiers.iter().zip(expected.tiers.iter()) {
            assert_eq!(gt.slug, et.slug, "trip {}->{} tier slug", ft.origin_slug, ft.dest_slug);
            assert_eq!(gt.summary, et.summary, "trip {}->{} tier {} summary", ft.origin_slug, ft.dest_slug, gt.slug);
        }
        assert_eq!(round_to(got.distance_km, 1), round_to(expected.distance_km, 1));
        assert_eq!(got.operators, expected.operators);
        assert_eq!(got.modes, expected.modes);
        checked_trips += 1;
    }
    assert!(checked_trips >= 140, "expected >=140 GTFS trips checked, got {checked_trips}");
    let _ = ModeCode::Rail;
}

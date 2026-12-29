#![allow(clippy::unwrap_used, clippy::expect_used)]

#[path = "synthetic_corridor/mod.rs"]
mod synthetic_corridor;

use waitgrade_core::line_eval::{
    evaluate_agency_reports_from_shard, evaluate_line_report_from_shard, AgencyReportInput,
    LineReportInput,
};
use waitgrade_core::shard_io::{LoadedShard, STOP_FLAG_NO_PICKUP};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, DisplayGrade, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, ModeCode, ServiceDates,
};

#[test]
fn line_report_matches_agency_bundle_on_synthetic_skip_stop_and_part_week() {
    let loaded = synthetic_corridor::load_corridor_shard();
    let agency_name = synthetic_corridor::SYNTH_AGENCY_NAME;
    let region = synthetic_corridor::SYNTH_REGION;
    let feed_kind = synthetic_corridor::SYNTH_FEED_KIND;

    let bundle = evaluate_agency_reports_from_shard(
        &loaded,
        AgencyReportInput {
            agency_name,
            region,
            modes: vec![ModeCode::Rail],
            feed_kind,
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 1);
    let mut expected = bundle.lines[0].clone();
    expected.entity_id = "ln000000000000000000000001".to_string();
    expected.agency_entity_id = "ag000000000000000000000001".to_string();

    let single = evaluate_line_report_from_shard(
        &loaded,
        LineReportInput {
            entity_id: "ln000000000000000000000001",
            agency_entity_id: "ag000000000000000000000001",
            line_slug: "mainline",
            agency_name,
            region,
            feed_kind,
        },
    )
    .expect("mainline line report");

    assert_eq!(single, expected);
    assert_eq!(
        serde_json::to_vec(&single).unwrap(),
        serde_json::to_vec(&expected).unwrap(),
        "serialized JSON must match bit-for-bit"
    );
    assert!(single
        .stops
        .iter()
        .any(|s| s.stop_slug == synthetic_corridor::SLUG_COLLEGE_PARK && s.excluded_from_floor));
    assert!(single
        .stops
        .iter()
        .any(|s| s.stop_slug == synthetic_corridor::SLUG_BROADWAY_WE && s.is_part_week));

    let missing = evaluate_line_report_from_shard(
        &loaded,
        LineReportInput {
            entity_id: "ln000000000000000000000002",
            agency_entity_id: "ag000000000000000000000001",
            line_slug: "no-such-line",
            agency_name,
            region,
            feed_kind,
        },
    );
    assert!(missing.is_none());
}

#[test]
fn line_report_matches_agency_bundle_for_bus_and_colliding_slugs() {
    let mut wd_trips = Vec::new();
    let mut sat_trips = Vec::new();
    let mut sun_trips = Vec::new();
    for r in [0u32, 1u32, 2u32] {
        for k in 0..24 {
            wd_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 360.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            });
            wd_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 1,
                dep_off_idx: 0,
                t0: 375.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            });
        }
        for k in 0..12 {
            sat_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0 + (k as f64) * 60.0,
                arr_off_idx: None,
            });
            if r != 2 {
                sun_trips.push(CompactTripTuple {
                    route_idx: r,
                    pattern_idx: 0,
                    dep_off_idx: 0,
                    t0: 480.0 + (k as f64) * 60.0,
                    arr_off_idx: None,
                });
            }
        }
    }

    let make_route =
        |id: &str, short: &str, key: &str, mode: ModeCode, rank: u16| FeedRouteRecord {
            id: id.to_string(),
            short_name: short.to_string(),
            long_name: format!("{short} Line"),
            mode,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some(key.to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(rank),
        };

    let shard = LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "synth-bus".to_string(),
        name: "Synth Bus".to_string(),
        default_mode: ModeCode::Bus,
        allow_transfers: false,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Auto,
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
                name: "West End".to_string(),
                lat: 40.0,
                lon: -75.2,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S2".to_string(),
                code: None,
                slug: "s2".to_string(),
                name: "Midtown".to_string(),
                lat: 40.0,
                lon: -75.1,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S3".to_string(),
                code: None,
                slug: "s3".to_string(),
                name: "East End".to_string(),
                lat: 40.0,
                lon: -75.0,
                tz_offset_min: None,
            },
        ],
        routes: vec![
            make_route("R0", "10", "Blue_Line", ModeCode::Bus, 1),
            make_route("R1", "11", "blue line", ModeCode::Bus, 2),
            make_route("R2", "12", "sat-only-bus", ModeCode::Bus, 3),
        ],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0, 20.0]],
        weekday: wd_trips,
        saturday: sat_trips,
        sunday: sun_trips,
        transfers: Vec::new(),
    })
    .expect("load synth bus shard");

    let bundle = evaluate_agency_reports_from_shard(
        &shard,
        AgencyReportInput {
            agency_name: "Synth Bus Authority",
            region: "philadelphia",
            modes: vec![ModeCode::Bus],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 3);

    for (idx, line) in bundle.lines.iter().enumerate() {
        let eid = format!("ln00000000000000000000000{idx}");
        let ag_eid = "ag000000000000000000000099";
        let mut expected = line.clone();
        expected.entity_id = eid.clone();
        expected.agency_entity_id = ag_eid.to_string();

        let single = evaluate_line_report_from_shard(
            &shard,
            LineReportInput {
                entity_id: &eid,
                agency_entity_id: ag_eid,
                line_slug: &line.line_slug,
                agency_name: "Synth Bus Authority",
                region: "philadelphia",
                feed_kind: "gtfs-static-regular",
            },
        )
        .unwrap_or_else(|| panic!("expected line {}", line.line_slug));

        assert_eq!(single.mode, ModeCode::Bus);
        assert_eq!(single, expected);
        assert_eq!(
            serde_json::to_vec(&single).unwrap(),
            serde_json::to_vec(&expected).unwrap()
        );
    }

    assert!(bundle.lines.iter().any(|l| l.line_slug == "blue-line"));
    assert!(bundle.lines.iter().any(|l| l.line_slug == "blue-line-2"));
    assert!(bundle
        .lines
        .iter()
        .find(|l| l.line_slug == "sat-only-bus")
        .unwrap()
        .stops
        .iter()
        .all(|s| s.is_part_week));
}

fn zero_service_fixture_shard(
    routes: Vec<FeedRouteRecord>,
    patterns: Vec<Vec<usize>>,
    pattern_flags: Vec<Vec<u8>>,
    offsets: Vec<Vec<f64>>,
    weekday: Vec<CompactTripTuple>,
    saturday: Vec<CompactTripTuple>,
    sunday: Vec<CompactTripTuple>,
) -> LoadedShard {
    let stop = |id: &str, slug: &str, name: &str, lon: f64| FeedStopRecord {
        id: id.to_string(),
        code: None,
        slug: slug.to_string(),
        name: name.to_string(),
        lat: 42.35,
        lon,
        tz_offset_min: None,
    };
    LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "synth-zero".to_string(),
        name: "Synth Zero".to_string(),
        default_mode: ModeCode::Bus,
        allow_transfers: false,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Auto,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            stop("Z0", "origin", "Origin", -71.10),
            stop("Z1", "weekday-only", "Weekday Only", -71.08),
            stop("Z2", "dropoff-only", "Dropoff Only", -71.06),
            stop("Z3", "terminus", "One-Way Terminus", -71.04),
        ],
        routes,
        patterns,
        pattern_flags: Some(pattern_flags),
        offsets,
        weekday,
        saturday,
        sunday,
        transfers: Vec::new(),
    })
    .expect("load synth zero shard")
}

fn zero_service_route(id: &str, short: &str, key: &str, rank: u16) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: short.to_string(),
        long_name: format!("{short} Line"),
        mode: ModeCode::Bus,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(key.to_string()),
        display_short_name: None,
        display_long_name: None,
        color: None,
        text_color: None,
        sort_rank: Some(rank),
    }
}

fn trip_series(
    route_idx: u32,
    pattern_idx: u32,
    count: usize,
    start: f64,
    step: f64,
) -> Vec<CompactTripTuple> {
    (0..count)
        .map(|k| CompactTripTuple {
            route_idx,
            pattern_idx,
            dep_off_idx: pattern_idx,
            t0: start + (k as f64) * step,
            arr_off_idx: None,
        })
        .collect()
}

fn assert_zero_service_stop(s: &waitgrade_core::line_eval::LineStopGradeRow) {
    assert_eq!(s.wd_grade, DisplayGrade::Dash, "{} wd_grade", s.stop_slug);
    assert_eq!(s.we_grade, DisplayGrade::Dash, "{} we_grade", s.stop_slug);
    assert_eq!(s.wd_trips_dir_a, 0, "{} wd_trips_dir_a", s.stop_slug);
    assert_eq!(s.wd_trips_dir_b, 0, "{} wd_trips_dir_b", s.stop_slug);
    assert_eq!(s.we_trips, 0, "{} we_trips", s.stop_slug);
    assert_eq!(s.sat_trips, 0, "{} sat_trips", s.stop_slug);
    assert_eq!(s.sun_trips, 0, "{} sun_trips", s.stop_slug);
    assert!(s.excluded_from_floor, "{} excluded_from_floor", s.stop_slug);
    assert!(!s.is_part_week, "{} is_part_week", s.stop_slug);
}

#[test]
fn zero_service_stops_are_not_marked_part_week() {
    let shard = zero_service_fixture_shard(
        vec![zero_service_route("R0", "SL1", "silver-one", 1)],
        vec![vec![0, 1, 2, 3], vec![0, 2, 3]],
        vec![
            vec![0, 0, STOP_FLAG_NO_PICKUP, 0],
            vec![0, STOP_FLAG_NO_PICKUP, 0],
        ],
        vec![vec![0.0, 5.0, 10.0, 15.0], vec![0.0, 10.0, 15.0]],
        trip_series(0, 0, 24, 360.0, 30.0),
        trip_series(0, 1, 12, 480.0, 60.0),
        trip_series(0, 1, 12, 480.0, 60.0),
    );
    let bundle = evaluate_agency_reports_from_shard(
        &shard,
        AgencyReportInput {
            agency_name: "Synth Zero Authority",
            region: "boston",
            modes: vec![ModeCode::Bus],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 1);
    let mut expected = bundle.lines[0].clone();
    expected.entity_id = "ln000000000000000000000010".to_string();
    expected.agency_entity_id = "ag000000000000000000000010".to_string();

    let single = evaluate_line_report_from_shard(
        &shard,
        LineReportInput {
            entity_id: "ln000000000000000000000010",
            agency_entity_id: "ag000000000000000000000010",
            line_slug: "silver-one",
            agency_name: "Synth Zero Authority",
            region: "boston",
            feed_kind: "gtfs-static-regular",
        },
    )
    .expect("silver-one report");

    assert_eq!(single, expected);
    assert_eq!(
        serde_json::to_vec(&single).unwrap(),
        serde_json::to_vec(&expected).unwrap()
    );
    let by_slug = |slug: &str| {
        single
            .stops
            .iter()
            .find(|s| s.stop_slug == slug)
            .unwrap_or_else(|| panic!("missing stop {slug}"))
    };
    assert!(!by_slug("origin").is_part_week);
    assert!(by_slug("weekday-only").is_part_week);
    assert_zero_service_stop(by_slug("dropoff-only"));
    assert_zero_service_stop(by_slug("terminus"));
    assert_eq!(single.part_week_stop_count, 1);
    assert_eq!(bundle.agency.lines[0].part_week_stop_count, 1);
}

#[test]
fn all_zero_service_line_is_not_marked_part_week() {
    let shard = zero_service_fixture_shard(
        vec![zero_service_route("R0", "DO", "dropoff-only-line", 1)],
        vec![vec![2, 3]],
        vec![vec![STOP_FLAG_NO_PICKUP, STOP_FLAG_NO_PICKUP]],
        vec![vec![0.0, 5.0]],
        trip_series(0, 0, 10, 360.0, 30.0),
        trip_series(0, 0, 6, 480.0, 60.0),
        trip_series(0, 0, 6, 480.0, 60.0),
    );
    let bundle = evaluate_agency_reports_from_shard(
        &shard,
        AgencyReportInput {
            agency_name: "Synth Zero Authority",
            region: "boston",
            modes: vec![ModeCode::Bus],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 1);
    let summary = &bundle.agency.lines[0];
    assert!(!summary.is_part_week);
    assert_eq!(summary.part_week_stop_count, 0);
    assert_eq!(bundle.lines[0].part_week_stop_count, 0);
    for stop in &bundle.lines[0].stops {
        assert_zero_service_stop(stop);
    }
}

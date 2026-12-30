#![allow(clippy::unwrap_used, clippy::expect_used)]

use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_trip_across_shards, HubShardEntry, TripShardEntry,
    DEFAULT_TRANSFER_UPGRADE_LIMIT,
};
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::transfer_policy::{apply_station_transfer_eval, station_row_has_transfer_lift};
use waitgrade_core::types::{
    CompactTripTuple, DisplayGrade, DistanceTier, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, GradeLetter, ModeCode, OdDayEvaluation, OdSummary, ServiceDates,
    StationDestinationRow,
};

fn build_shard(
    wd_trips: Vec<CompactTripTuple>,
    sat_trips: Vec<CompactTripTuple>,
    sun_trips: Vec<CompactTripTuple>,
) -> LoadedShard {
    // O -> H (~10km), H -> D (~10km), O -> D (~20km) => Regional/Urban range
    let stops = vec![
        FeedStopRecord {
            id: "O".to_string(),
            code: None,
            slug: "origin".to_string(),
            name: "Origin".to_string(),
            lat: 37.70,
            lon: -122.40,
            tz_offset_min: None,
        },
        FeedStopRecord {
            id: "H".to_string(),
            code: None,
            slug: "hub".to_string(),
            name: "Hub".to_string(),
            lat: 37.74,
            lon: -122.35,
            tz_offset_min: None,
        },
        FeedStopRecord {
            id: "D".to_string(),
            code: None,
            slug: "dest".to_string(),
            name: "Dest".to_string(),
            lat: 37.78,
            lon: -122.30,
            tz_offset_min: None,
        },
    ];
    let routes = vec![
        FeedRouteRecord {
            id: "R_DIR".to_string(),
            short_name: "DIR".to_string(),
            long_name: "Direct".to_string(),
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
            id: "R_LEG1".to_string(),
            short_name: "L1".to_string(),
            long_name: "Leg 1".to_string(),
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
            id: "R_LEG2".to_string(),
            short_name: "L2".to_string(),
            long_name: "Leg 2".to_string(),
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
    ];
    let raw = FeedScheduleShard {
        feed_id: "test-rail".to_string(),
        name: "Test Rail".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -480,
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
        stops,
        routes,
        patterns: vec![vec![0, 2], vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0], vec![0.0, 8.0], vec![0.0, 8.0]],
        weekday: wd_trips,
        saturday: sat_trips,
        sunday: sun_trips,
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&raw).expect("valid synthetic shard")
}

fn trip_tuple(route_idx: u32, pat_idx: u32, t0: f64) -> CompactTripTuple {
    CompactTripTuple {
        route_idx,
        pattern_idx: pat_idx,
        dep_off_idx: pat_idx,
        t0,
        arr_off_idx: None,
    }
}

fn trips_every(
    route_idx: u32,
    pat_idx: u32,
    start_min: i32,
    end_min: i32,
    step_min: i32,
) -> Vec<CompactTripTuple> {
    let mut out = Vec::new();
    let mut t = start_min;
    while t <= end_min {
        out.push(trip_tuple(route_idx, pat_idx, t as f64));
        t += step_min;
    }
    out
}

fn eval_pair_and_hub(
    shard: &LoadedShard,
) -> (waitgrade_core::types::TripSnapshot, StationDestinationRow) {
    let trip = evaluate_trip_across_shards(
        Some("O"),
        "origin",
        "Origin",
        Some("D"),
        "dest",
        "Dest",
        &[TripShardEntry {
            shard,
            orig_stop_ids: vec!["O".to_string()],
            dest_stop_ids: vec!["D".to_string()],
        }],
    )
    .expect("trip should evaluate");
    let hub = evaluate_station_hub_from_shards(
        Some("O"),
        "origin",
        "Origin",
        "Test City",
        Some("Test City"),
        Some("test-city"),
        &[HubShardEntry {
            shard,
            stop_ids: vec!["O".to_string()],
        }],
        None,
        None,
        Some(DEFAULT_TRANSFER_UPGRADE_LIMIT),
    );
    let row = hub
        .destinations
        .into_iter()
        .find(|r| r.dest_slug == "dest")
        .expect("hub should contain dest row");
    (trip, row)
}

fn make_day_eval(
    display_grade: DisplayGrade,
    h_eff: Option<f64>,
    direct_kept: usize,
    transfer_kept: usize,
) -> OdDayEvaluation {
    let letter = match display_grade {
        DisplayGrade::A => GradeLetter::A,
        DisplayGrade::B => GradeLetter::B,
        DisplayGrade::C => GradeLetter::C,
        DisplayGrade::D => GradeLetter::D,
        DisplayGrade::F | DisplayGrade::Dash => GradeLetter::F,
    };
    OdDayEvaluation {
        count_raw: direct_kept + transfer_kept,
        count_active: direct_kept + transfer_kept,
        t_fast_min: 20.0,
        w_min: 18.0,
        m_min: 20.0,
        h_eff,
        sum_sq_min2: None,
        grade: letter,
        display_grade,
        is_247: false,
        max_raw_gap_min: h_eff.unwrap_or(0.0),
        excised_window: None,
        departures_mod1440: Vec::new(),
        min_dur_min: Some(20.0),
        median_dur_min: Some(20.0),
        direct_kept,
        transfer_kept,
        overtaken_dropped: 0,
        dur_cap_dropped: 0,
    }
}

fn make_summary(
    direct_wd: (DisplayGrade, Option<f64>),
    wd: (DisplayGrade, Option<f64>),
    direct_we: (DisplayGrade, Option<f64>),
    we: (DisplayGrade, Option<f64>),
) -> OdSummary {
    OdSummary {
        weekday_grade: wd.0,
        weekday_h_eff: wd.1,
        weekend_grade: we.0,
        weekend_h_eff: we.1,
        direct_weekday_grade: direct_wd.0,
        direct_weekday_h_eff: direct_wd.1,
        direct_weekend_grade: direct_we.0,
        direct_weekend_h_eff: direct_we.1,
        is_247_weekday: false,
        is_247_weekend: false,
        direct_is_247_weekday: false,
        direct_is_247_weekend: false,
        condense_daily: false,
    }
}

fn make_base_row(wd_grade: DisplayGrade, wd_h_eff: Option<f64>) -> StationDestinationRow {
    StationDestinationRow {
        dest_slug: "dest".to_string(),
        dest_name: "Dest".to_string(),
        distance_km: 12.0,
        tier: DistanceTier::Urban,
        dur_min: Some(20),
        operator: "Test Rail".to_string(),
        operator_slug: "test-rail".to_string(),
        mode: ModeCode::Rail,
        route_label: Some("DIR".to_string()),
        note: None,
        wd_grade,
        wd_247: false,
        wd_h_eff,
        we_grade: wd_grade,
        we_247: false,
        we_h_eff: wd_h_eff,
        sat_h_eff: wd_h_eff,
        sun_h_eff: wd_h_eff,
        wd_count: 20,
        we_count: 20,
        is_part_week: false,
        direct_wd_grade: None,
        direct_wd_247: false,
        direct_wd_h_eff: None,
        direct_we_grade: None,
        direct_we_247: false,
    }
}

#[test]
fn default_transfer_upgrade_limit_matches_web_evaluator() {
    assert_eq!(DEFAULT_TRANSFER_UPGRADE_LIMIT, 40);
}

#[test]
fn station_hub_suppresses_marginal_transfer_gain_like_trip() {
    // Frequent direct service every 10m (Grade A), plus a single timed transfer
    // leaving 2m after a direct departure (marginal gain < 1m / < 5%).
    let mut wd = trips_every(0, 0, 360, 1380, 10);
    wd.push(trip_tuple(1, 1, 362.0));
    wd.push(trip_tuple(2, 2, 373.0));
    let sat = trips_every(0, 0, 420, 1320, 15);
    let sun = trips_every(0, 0, 420, 1320, 15);

    let shard = build_shard(wd, sat, sun);
    let (trip, row) = eval_pair_and_hub(&shard);

    assert_eq!(row.wd_grade, trip.combined.summary.weekday_grade);
    assert_eq!(row.wd_h_eff, trip.combined.summary.weekday_h_eff);
    assert_eq!(row.we_grade, trip.combined.summary.weekend_grade);
    assert_eq!(row.we_h_eff, trip.combined.summary.weekend_h_eff);
    assert_eq!(row.direct_wd_grade, None);
    assert_eq!(row.direct_wd_h_eff, None);
    assert_eq!(row.direct_we_grade, None);
}

#[test]
fn station_hub_surfaces_letter_grade_transfer_lift() {
    // Sparse direct (every 120m -> Grade F), frequent 1-transfer (every 10m -> Grade A/B).
    let mut wd = trips_every(0, 0, 300, 1380, 120);
    wd.extend(trips_every(1, 1, 245, 1405, 10));
    wd.extend(trips_every(2, 2, 261, 1421, 10));
    let sat = wd.clone();
    let sun = wd.clone();

    let shard = build_shard(wd, sat, sun);
    let (trip, row) = eval_pair_and_hub(&shard);

    assert_ne!(
        trip.combined.summary.direct_weekday_grade,
        trip.combined.summary.weekday_grade,
        "direct={:?} ({:?}) combined={:?} ({:?})",
        trip.combined.summary.direct_weekday_grade,
        trip.combined.summary.direct_weekday_h_eff,
        trip.combined.summary.weekday_grade,
        trip.combined.summary.weekday_h_eff,
    );
    assert_eq!(row.wd_grade, trip.combined.summary.weekday_grade);
    assert_eq!(row.wd_h_eff, trip.combined.summary.weekday_h_eff);
    assert_eq!(row.we_grade, trip.combined.summary.weekend_grade);
    assert_eq!(row.we_h_eff, trip.combined.summary.weekend_h_eff);
    assert_eq!(
        row.direct_wd_grade,
        Some(trip.combined.summary.direct_weekday_grade)
    );
    assert_eq!(
        row.direct_wd_h_eff,
        Some(trip.combined.summary.direct_weekday_h_eff)
    );
    let expected_we = (trip.combined.summary.direct_weekend_grade
        != trip.combined.summary.weekend_grade)
        .then_some(trip.combined.summary.direct_weekend_grade);
    assert_eq!(row.direct_we_grade, expected_we);
}

#[test]
fn station_hub_surfaces_weekend_only_grade_lift() {
    // Weekday: frequent direct only (every 10m -> Grade A/B) so WD is unchanged.
    let wd = trips_every(0, 0, 240, 1420, 10);
    // Weekend: sparse direct (every 120m) + frequent 1-transfer (every 10m).
    let mut we = trips_every(0, 0, 300, 1380, 120);
    we.extend(trips_every(1, 1, 245, 1405, 10));
    we.extend(trips_every(2, 2, 261, 1421, 10));

    let shard = build_shard(wd, we.clone(), we);
    let (trip, row) = eval_pair_and_hub(&shard);

    assert_eq!(
        trip.combined.summary.direct_weekday_grade,
        trip.combined.summary.weekday_grade
    );
    assert_ne!(
        trip.combined.summary.direct_weekend_grade,
        trip.combined.summary.weekend_grade,
        "direct_we={:?} ({:?}) combined_we={:?} ({:?})",
        trip.combined.summary.direct_weekend_grade,
        trip.combined.summary.direct_weekend_h_eff,
        trip.combined.summary.weekend_grade,
        trip.combined.summary.weekend_h_eff,
    );
    assert_eq!(row.wd_grade, trip.combined.summary.weekday_grade);
    assert_eq!(row.we_grade, trip.combined.summary.weekend_grade);
    assert_eq!(
        row.direct_wd_grade,
        Some(trip.combined.summary.direct_weekday_grade)
    );
    assert_eq!(
        row.direct_we_grade,
        Some(trip.combined.summary.direct_weekend_grade)
    );
}

#[test]
fn station_row_transfer_lift_threshold_checks() {
    let sat = make_day_eval(DisplayGrade::C, Some(25.0), 10, 0);
    let sun = make_day_eval(DisplayGrade::C, Some(25.0), 10, 0);

    // Same letter grade C, 20% H_eff reduction (25m -> 20m), 20% transfer share => lift
    let wd_dir = make_day_eval(DisplayGrade::C, Some(25.0), 8, 0);
    let wd_lift = make_day_eval(DisplayGrade::C, Some(20.0), 8, 2);
    let sum_lift = make_summary(
        (DisplayGrade::C, Some(25.0)),
        (DisplayGrade::C, Some(20.0)),
        (DisplayGrade::C, Some(25.0)),
        (DisplayGrade::C, Some(25.0)),
    );
    assert!(station_row_has_transfer_lift(
        &sum_lift, &wd_lift, &sat, &sun
    ));
    let mut row = make_base_row(DisplayGrade::C, Some(25.0));
    apply_station_transfer_eval(&mut row, &sum_lift, &wd_dir, &wd_lift, &sat, &sun);
    assert_eq!(row.direct_wd_grade, Some(DisplayGrade::C));
    assert_eq!(row.direct_wd_h_eff, Some(Some(25.0)));
    assert_eq!(row.direct_we_grade, None);

    // Same letter grade C, only 12% H_eff reduction (25m -> 22m) => no lift
    let wd_small = make_day_eval(DisplayGrade::C, Some(22.0), 8, 2);
    let sum_small = make_summary(
        (DisplayGrade::C, Some(25.0)),
        (DisplayGrade::C, Some(22.0)),
        (DisplayGrade::C, Some(25.0)),
        (DisplayGrade::C, Some(25.0)),
    );
    assert!(!station_row_has_transfer_lift(
        &sum_small, &wd_small, &sat, &sun
    ));

    // Same letter grade C, 20% H_eff reduction, only 5% transfer share (1/20) => no lift
    let wd_low_share = make_day_eval(DisplayGrade::C, Some(20.0), 19, 1);
    assert!(!station_row_has_transfer_lift(
        &sum_lift,
        &wd_low_share,
        &sat,
        &sun
    ));

    // Direct-dominance suppression leaves base row untouched and clears lift metadata
    let wd_dom_dir = make_day_eval(DisplayGrade::B, Some(12.0), 20, 0);
    let wd_dom_xfer = make_day_eval(DisplayGrade::B, Some(11.6), 20, 5);
    let sum_dom = make_summary(
        (DisplayGrade::B, Some(12.0)),
        (DisplayGrade::B, Some(11.6)),
        (DisplayGrade::B, Some(12.0)),
        (DisplayGrade::B, Some(11.6)),
    );
    let mut dom_row = make_base_row(DisplayGrade::B, Some(12.0));
    apply_station_transfer_eval(
        &mut dom_row,
        &sum_dom,
        &wd_dom_dir,
        &wd_dom_xfer,
        &sat,
        &sun,
    );
    assert_eq!(dom_row.wd_h_eff, Some(12.0));
    assert_eq!(dom_row.wd_count, 20);
    assert_eq!(dom_row.direct_wd_grade, None);
    assert_eq!(dom_row.direct_wd_h_eff, None);
    assert_eq!(dom_row.direct_we_grade, None);
}

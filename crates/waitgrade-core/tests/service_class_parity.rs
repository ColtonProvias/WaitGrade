#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_eval::{evaluate_trip_across_shards, TripShardEntry};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::transfer_policy::{
    compute_transfer_edge_penalty_tenths, effective_board_buffer_min,
    missed_connection_risk_tenths, resolve_route_service_class, same_feed_route_pair_window,
    same_feed_transfer_window_bounds, should_suppress_transfers_for_direct_dominance, ServiceClass,
    TransferEdgePenaltyInput, LONG_DISTANCE_SPAN_THRESHOLD_TENTHS,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, DisplayGrade, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, ModeCode, ServiceDates, TransferClass, TransferGraphFile, TripSnapshot,
};

fn dates() -> ServiceDates {
    ServiceDates {
        weekday: "2026-10-14".into(),
        saturday: "2026-10-17".into(),
        sunday: "2026-10-18".into(),
    }
}

fn mk_stop(id: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.into(),
        code: None,
        slug: id.into(),
        name: id.to_uppercase(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

fn mk_route(id: &str, mode: ModeCode) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.into(),
        short_name: id.into(),
        long_name: format!("Line {id}"),
        mode,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(id.into()),
        display_short_name: None,
        display_long_name: None,
        color: None,
        text_color: None,
        sort_rank: Some(1),
    }
}

fn mk_trip(route_idx: u32, t0: f64) -> CompactTripTuple {
    CompactTripTuple {
        route_idx,
        pattern_idx: route_idx,
        dep_off_idx: route_idx,
        t0,
        arr_off_idx: None,
    }
}

#[allow(clippy::too_many_arguments)]
fn build_shard(
    feed_id: &str,
    default_mode: ModeCode,
    default_service_class: DefaultServiceClass,
    transfer_class: TransferClass,
    min_conn: u16,
    stops: Vec<FeedStopRecord>,
    routes: Vec<FeedRouteRecord>,
    offsets: Vec<Vec<f64>>,
    leg1_starts: &[f64],
    wait_min: f64,
    leg1_dur: f64,
) -> LoadedShard {
    let mut weekday = Vec::new();
    for &t0 in leg1_starts {
        weekday.push(mk_trip(0, t0));
        weekday.push(mk_trip(1, t0 + leg1_dur + wait_min));
    }
    let shard = FeedScheduleShard {
        feed_id: feed_id.into(),
        name: feed_id.into(),
        default_mode,
        allow_transfers: true,
        tz_offset_min: -480,
        is_multi_timezone: false,
        default_service_class,
        transfer_class,
        min_guaranteed_conn_min: min_conn,
        dates: dates(),
        calendar_end_date: None,
        stops,
        routes,
        patterns: vec![vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets,
        weekday: weekday.clone(),
        saturday: weekday.clone(),
        sunday: weekday,
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).expect("load synthetic shard")
}

fn eval_both_opt(
    feed_id: &str,
    shard: &LoadedShard,
) -> (Option<TripSnapshot>, Option<TripSnapshot>) {
    let orig_ids = vec!["orig".to_string()];
    let dest_ids = vec!["dest".to_string()];
    let entries = [TripShardEntry {
        shard,
        orig_stop_ids: orig_ids.clone(),
        dest_stop_ids: dest_ids.clone(),
    }];
    let single =
        evaluate_trip_across_shards(None, "orig", "Origin", None, "dest", "Dest", &entries);
    let mut map = HashMap::new();
    map.insert(feed_id.to_string(), shard);
    let graph = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: Vec::new(),
    });
    let orig = MultihopEndpoint {
        code: None,
        slug: "orig",
        name: "Origin",
        feed_stops: &[(feed_id.to_string(), orig_ids)],
    };
    let dest = MultihopEndpoint {
        code: None,
        slug: "dest",
        name: "Dest",
        feed_stops: &[(feed_id.to_string(), dest_ids)],
    };
    let raptor = evaluate_multihop_trip(&orig, &dest, &map, &graph, false);
    (single, raptor)
}

fn eval_both(feed_id: &str, shard: &LoadedShard) -> (TripSnapshot, TripSnapshot) {
    let (single, raptor) = eval_both_opt(feed_id, shard);
    (
        single.expect("single-feed eval"),
        raptor.expect("raptor eval"),
    )
}

fn assert_parity(single: &TripSnapshot, raptor: &TripSnapshot, expected_note: &str) {
    assert_eq!(
        single.combined.summary.weekday_grade,
        raptor.combined.summary.weekday_grade
    );
    assert_eq!(
        single.combined.summary.weekday_h_eff,
        raptor.combined.summary.weekday_h_eff
    );
    assert_eq!(
        single.combined.weekday.transfer_kept,
        raptor.combined.weekday.transfer_kept
    );
    let note = single
        .transfer_summary
        .as_ref()
        .and_then(|s| s.calculation_note.as_deref())
        .unwrap_or("");
    assert!(
        note.contains(expected_note),
        "expected `{expected_note}` in `{note}`"
    );
}

#[test]
fn test_service_class_buffers_and_slack() {
    assert_eq!(ServiceClass::Urban.max_slack_min(), 10.0);
    assert_eq!(ServiceClass::Regional.max_slack_min(), 40.0);
    assert_eq!(ServiceClass::InterCity.max_slack_min(), 120.0);
    assert_eq!(ServiceClass::LongDistance.max_slack_min(), 300.0);
    let gated = TransferClass::GatedCrossAgency;
    assert_eq!(
        effective_board_buffer_min(ServiceClass::Regional, false, gated, gated, 0, 0, 1),
        0.0
    );
    let res = TransferClass::ReservedIntercity;
    assert_eq!(
        effective_board_buffer_min(ServiceClass::InterCity, true, res, res, 60, 60, 0),
        60.0
    );
}

#[test]
fn test_penalties_risk_and_direct_dominance() {
    let open = TransferClass::OpenTurnUpAndGo;
    let gated = TransferClass::GatedCrossAgency;
    assert_eq!(
        compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
            hub_pen_u: 5,
            hub_pen_v: 4,
            walk_min: 4,
            is_cross_feed: true,
            from_class: open,
            to_class: open,
            transfer_type: 0,
            hop_index_1based: 1,
        }),
        140
    );
    assert_eq!(
        compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
            hub_pen_u: 5,
            hub_pen_v: 4,
            walk_min: 4,
            is_cross_feed: true,
            from_class: open,
            to_class: gated,
            transfer_type: 0,
            hop_index_1based: 2,
        }),
        220
    );
    assert_eq!(
        compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
            hub_pen_u: 3,
            hub_pen_v: 3,
            walk_min: 0,
            is_cross_feed: false,
            from_class: open,
            to_class: open,
            transfer_type: 1,
            hop_index_1based: 1,
        }),
        20
    );
    assert_eq!(missed_connection_risk_tenths(2.0, Some(60.0), true), 0);
    assert_eq!(missed_connection_risk_tenths(8.0, Some(60.0), false), 0);
    assert_eq!(missed_connection_risk_tenths(2.0, Some(10.0), false), 0);
    assert_eq!(missed_connection_risk_tenths(2.0, Some(40.0), false), 75);
    assert_eq!(missed_connection_risk_tenths(0.0, Some(120.0), false), 150);
    assert!(should_suppress_transfers_for_direct_dominance(
        DisplayGrade::AStar,
        Some(3.5),
        Some(3.4)
    ));
    assert!(should_suppress_transfers_for_direct_dominance(
        DisplayGrade::B,
        Some(12.0),
        Some(11.5)
    ));
    assert!(!should_suppress_transfers_for_direct_dominance(
        DisplayGrade::B,
        Some(12.0),
        Some(10.5)
    ));
    assert!(!should_suppress_transfers_for_direct_dominance(
        DisplayGrade::C,
        Some(25.0),
        Some(24.5)
    ));
}

#[test]
fn resolve_route_service_class_matrix() {
    let modes = [
        ModeCode::Metro,
        ModeCode::Lrt,
        ModeCode::Brt,
        ModeCode::Bus,
        ModeCode::Ferry,
        ModeCode::Rail,
        ModeCode::Hsr,
    ];
    let thr = LONG_DISTANCE_SPAN_THRESHOLD_TENTHS;
    for mode in modes {
        for span in [0, thr - 1, thr] {
            assert_eq!(
                resolve_route_service_class(DefaultServiceClass::Urban, mode, span),
                ServiceClass::Urban
            );
            assert_eq!(
                resolve_route_service_class(DefaultServiceClass::Regional, mode, span),
                ServiceClass::Regional
            );
            assert_eq!(
                resolve_route_service_class(DefaultServiceClass::LongDistance, mode, span),
                ServiceClass::LongDistance
            );
            let ic = if span >= thr {
                ServiceClass::LongDistance
            } else {
                ServiceClass::InterCity
            };
            assert_eq!(
                resolve_route_service_class(DefaultServiceClass::Intercity, mode, span),
                ic
            );
            let auto = match mode {
                ModeCode::Hsr => ic,
                ModeCode::Rail => ServiceClass::Regional,
                _ => ServiceClass::Urban,
            };
            assert_eq!(
                resolve_route_service_class(DefaultServiceClass::Auto, mode, span),
                auto
            );
        }
    }
}

#[test]
fn auto_metro_regional_distance_parity() {
    // ~30 km (Regional distance tier), Auto + Metro => Urban (2-12m window).
    let stops = vec![
        mk_stop("orig", 37.7749, -122.4194),
        mk_stop("hub", 37.8044, -122.2712),
        mk_stop("dest", 37.8715, -122.1000),
    ];
    let starts: Vec<f64> = (0..12).map(|i| 420.0 + (i as f64) * 60.0).collect();
    let routes = vec![
        mk_route("M1", ModeCode::Metro),
        mk_route("M2", ModeCode::Metro),
    ];
    let offs = vec![vec![0.0, 20.0], vec![0.0, 20.0]];

    let ok = build_shard(
        "bart-like",
        ModeCode::Metro,
        DefaultServiceClass::Auto,
        TransferClass::OpenTurnUpAndGo,
        0,
        stops.clone(),
        routes.clone(),
        offs.clone(),
        &starts,
        8.0,
        20.0,
    );
    let (s_ok, r_ok) = eval_both("bart-like", &ok);
    assert!(s_ok.combined.weekday.transfer_kept > 0);
    assert_parity(&s_ok, &r_ok, "2–12 min");

    let no = build_shard(
        "bart-like",
        ModeCode::Metro,
        DefaultServiceClass::Auto,
        TransferClass::OpenTurnUpAndGo,
        0,
        stops,
        routes,
        offs,
        &starts,
        25.0,
        20.0,
    );
    let (s_no, r_no) = eval_both_opt("bart-like", &no);
    assert!(s_no.is_none());
    assert!(r_no.is_none());
}

#[test]
fn intercity_and_auto_hsr_span_upgrade_parity() {
    let stops = vec![
        mk_stop("orig", 40.0, -74.0),
        mk_stop("hub", 41.0, -74.0),
        mk_stop("dest", 42.0, -74.0),
    ];
    let starts = [420.0, 780.0];
    let cases = [
        (
            ModeCode::Rail,
            DefaultServiceClass::Intercity,
            0_u16,
            "20–320 min",
        ),
        (
            ModeCode::Rail,
            DefaultServiceClass::Intercity,
            60_u16,
            "60–360 min",
        ),
        (
            ModeCode::Hsr,
            DefaultServiceClass::Auto,
            0_u16,
            "20–320 min",
        ),
    ];
    for (mode, dcls, min_conn, note) in cases {
        let routes = vec![mk_route("R1", mode), mk_route("R2", mode)];
        let ld = build_shard(
            "ld",
            mode,
            dcls,
            TransferClass::ReservedIntercity,
            min_conn,
            stops.clone(),
            routes.clone(),
            vec![vec![0.0, 360.0], vec![0.0, 360.0]],
            &starts,
            200.0,
            360.0,
        );
        let (s_ld, r_ld) = eval_both("ld", &ld);
        assert!(s_ld.combined.weekday.transfer_kept > 0);
        assert_parity(&s_ld, &r_ld, note);

        let ic = build_shard(
            "ic",
            mode,
            dcls,
            TransferClass::ReservedIntercity,
            min_conn,
            stops.clone(),
            routes,
            vec![vec![0.0, 180.0], vec![0.0, 180.0]],
            &starts,
            200.0,
            180.0,
        );
        let (s_ic, r_ic) = eval_both_opt("ic", &ic);
        assert!(s_ic.is_none());
        assert!(r_ic.is_none());
    }
}

#[test]
fn mixed_route_asymmetric_windows_match_raptor() {
    let stops = vec![
        mk_stop("orig", 40.0, -74.0),
        mk_stop("hub", 40.1, -74.0),
        mk_stop("dest", 40.2, -74.0),
    ];
    let auto_mix = build_shard(
        "auto-mix",
        ModeCode::Metro,
        DefaultServiceClass::Auto,
        TransferClass::OpenTurnUpAndGo,
        0,
        stops.clone(),
        vec![
            mk_route("M", ModeCode::Metro),
            mk_route("R", ModeCode::Rail),
        ],
        vec![vec![0.0, 20.0], vec![0.0, 20.0]],
        &[420.0, 480.0, 540.0, 600.0],
        35.0,
        20.0,
    );
    assert_eq!(same_feed_route_pair_window(&auto_mix, 0, 1), (2.0, 42.0));
    assert_eq!(same_feed_route_pair_window(&auto_mix, 1, 0), (2.0, 42.0));
    assert_eq!(same_feed_route_pair_window(&auto_mix, 0, 0), (2.0, 12.0));
    let (s_m, r_m) = eval_both("auto-mix", &auto_mix);
    assert!(s_m.combined.weekday.transfer_kept > 0);
    assert_parity(&s_m, &r_m, "2–42 min");

    let ic_s_l = build_shard(
        "ic-sl",
        ModeCode::Rail,
        DefaultServiceClass::Intercity,
        TransferClass::ReservedIntercity,
        0,
        stops.clone(),
        vec![mk_route("S", ModeCode::Rail), mk_route("L", ModeCode::Rail)],
        vec![vec![0.0, 180.0], vec![0.0, 360.0]],
        &[420.0, 780.0],
        200.0,
        180.0,
    );
    assert_eq!(same_feed_route_pair_window(&ic_s_l, 0, 1), (20.0, 320.0));
    assert_eq!(same_feed_route_pair_window(&ic_s_l, 1, 0), (10.0, 310.0));
    let (s1, r1) = eval_both("ic-sl", &ic_s_l);
    assert!(s1.combined.weekday.transfer_kept > 0);
    assert_parity(&s1, &r1, "20–320 min");

    let ic_l_s = build_shard(
        "ic-ls",
        ModeCode::Rail,
        DefaultServiceClass::Intercity,
        TransferClass::ReservedIntercity,
        0,
        stops,
        vec![mk_route("L", ModeCode::Rail), mk_route("S", ModeCode::Rail)],
        vec![vec![0.0, 360.0], vec![0.0, 180.0]],
        &[420.0, 780.0],
        15.0,
        360.0,
    );
    let (s2, r2) = eval_both("ic-ls", &ic_l_s);
    assert!(s2.combined.weekday.transfer_kept > 0);
    assert_parity(&s2, &r2, "10–310 min");
}

#[test]
fn empty_routes_window_fallback_is_safe() {
    let shard = FeedScheduleShard {
        feed_id: "empty".into(),
        name: "Empty".into(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: 0,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Auto,
        transfer_class: TransferClass::GatedCrossAgency,
        min_guaranteed_conn_min: 0,
        dates: dates(),
        calendar_end_date: None,
        stops: vec![mk_stop("s0", 40.0, -74.0)],
        routes: Vec::new(),
        patterns: Vec::new(),
        pattern_flags: None,
        offsets: Vec::new(),
        weekday: Vec::new(),
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    let loaded = LoadedShard::from_json_shard(&shard).expect("load empty shard");
    assert!(loaded.derived.route_service_classes.is_empty());
    assert_eq!(same_feed_transfer_window_bounds(&loaded), (2.0, 42.0));
    assert_eq!(same_feed_route_pair_window(&loaded, 0, 1), (2.0, 42.0));
}

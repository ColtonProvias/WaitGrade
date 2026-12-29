#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use waitgrade_core::headway::js_round;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_eval::{
    evaluate_pair_from_shard, evaluate_trip_across_shards, TripShardEntry,
};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::transfer_policy::{
    compute_transfer_edge_penalty_tenths, missed_connection_risk_tenths, TransferEdgePenaltyInput,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass, TransferEdgeRecord, TransferGraphFile, TransferKind,
    TripSnapshot,
};

fn mk_stop(id: &str, lat: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.into(),
        code: None,
        slug: id.into(),
        name: id.to_uppercase(),
        lat,
        lon: -74.0,
        tz_offset_min: None,
    }
}

fn mk_route(id: &str, mode: ModeCode) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.into(),
        short_name: id.into(),
        long_name: format!("Route {id}"),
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

fn mk_shard_with_class(
    feed_id: &str,
    default_service_class: DefaultServiceClass,
    leg1_deps: &[f64],
    leg2_deps: &[(u32, f64)],
    direct_arr: Option<f64>,
) -> LoadedShard {
    // Route 0: a->b (Metro, 11m)
    // Route 1: b->c (Metro / Urban, 20m)
    // Route 2: b->c (Rail / Regional, 24m)
    // Route 3: b->c (Hsr / InterCity, 28m)
    // Route 4 (optional): a->c direct (Metro)
    let mut routes = vec![
        mk_route("R1", ModeCode::Metro),
        mk_route("R2", ModeCode::Metro),
        mk_route("R3", ModeCode::Rail),
        mk_route("R4", ModeCode::Hsr),
    ];
    let mut patterns = vec![vec![0, 1], vec![1, 2], vec![1, 2], vec![1, 2]];
    let mut offsets = vec![
        vec![0.0, 11.0],
        vec![0.0, 20.0],
        vec![0.0, 24.0],
        vec![0.0, 28.0],
    ];
    let mut weekday: Vec<_> = leg1_deps.iter().map(|&dep| mk_trip(0, dep)).collect();
    weekday.extend(leg2_deps.iter().map(|&(ri, dep)| mk_trip(ri, dep)));
    if let Some(arr_min) = direct_arr {
        routes.push(mk_route("D", ModeCode::Metro));
        patterns.push(vec![0, 2]);
        offsets.push(vec![0.0, arr_min - 470.0]);
        weekday.push(mk_trip(4, 470.0));
    }
    let shard = FeedScheduleShard {
        feed_id: feed_id.into(),
        name: feed_id.into(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class,
        transfer_class: TransferClass::OpenTurnUpAndGo,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-10-14".into(),
            saturday: "2026-10-17".into(),
            sunday: "2026-10-18".into(),
        },
        calendar_end_date: None,
        stops: vec![mk_stop("a", 40.0), mk_stop("b", 40.1), mk_stop("c", 40.2)],
        routes,
        patterns,
        pattern_flags: None,
        offsets,
        weekday,
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).expect("load synthetic shard")
}

/// Builds a 3-stop (a -> b -> c) shard with `default_service_class: Auto` so tied
/// leg-2 departures on distinct modes (`Metro`/`Rail`/`Hsr`) map to distinct
/// `ServiceClass` values and are all retained in `offers_by_round[0][b]`.
fn mk_shard(feed_id: &str, leg2_deps: &[(u32, f64)], direct_arr: Option<f64>) -> LoadedShard {
    mk_shard_with_class(
        feed_id,
        DefaultServiceClass::Auto,
        &[470.0],
        leg2_deps,
        direct_arr,
    )
}

fn eval_raptor(feed_id: &str, shard: &LoadedShard, graph: &LoadedTransferGraph) -> TripSnapshot {
    let mut map = HashMap::new();
    map.insert(feed_id.to_string(), shard);
    let orig_fs = vec![(feed_id.to_string(), vec!["a".to_string()])];
    let dest_fs = vec![(feed_id.to_string(), vec!["c".to_string()])];
    let orig = MultihopEndpoint {
        code: None,
        slug: "a",
        name: "A",
        feed_stops: &orig_fs,
    };
    let dest = MultihopEndpoint {
        code: None,
        slug: "c",
        name: "C",
        feed_stops: &dest_fs,
    };
    evaluate_multihop_trip(&orig, &dest, &map, graph, false).expect("raptor snapshot")
}

fn hub_pen_b(shard: &LoadedShard) -> u8 {
    let idx = *shard.derived.stop_idx_by_id.get("b").expect("stop b index");
    shard.derived.hub_transfer_penalty[idx]
}

fn shard_pen(shard: &LoadedShard) -> f64 {
    let pair = evaluate_pair_from_shard(shard, &["a".to_string()], &["c".to_string()], None)
        .expect("pair eval");
    assert_eq!(pair.weekday.transfer_itins.len(), 1);
    pair.weekday.transfer_itins[0]
        .transfer_penalty_min
        .expect("transfer penalty")
}

fn reported_pen_min(snap: &TripSnapshot) -> u8 {
    snap.transfer_summary
        .as_ref()
        .expect("transfer summary")
        .representative_legs[0]
        .transfer_after
        .as_ref()
        .expect("transfer step")
        .penalty_min
        .expect("penalty_min")
}

fn assert_near(actual: f64, expected: f64, label: &str) {
    assert!(
        (actual - expected).abs() <= 1e-6,
        "{label}: actual={actual}, expected={expected}"
    );
}

fn assert_u8_min(actual: u8, expected_min: f64, label: &str) {
    let expected = expected_min.round() as u8;
    assert_eq!(
        actual, expected,
        "{label}: expected {expected_min}m -> {expected}m"
    );
}

#[test]
fn shard_eval_skips_tied_departures_for_h_next() {
    // 08:05 Metro (arr 08:25), 08:05 Rail (arr 08:29), 09:05 Metro
    let tied = mk_shard("s_tied", &[(1, 485.0), (2, 485.0), (1, 545.0)], None);
    let untied = mk_shard("s_untied", &[(1, 485.0), (1, 545.0)], None);
    let tied_hub = hub_pen_b(&tied) as f64;
    let untied_hub = hub_pen_b(&untied) as f64;
    let risk_min = missed_connection_risk_tenths(4.0, Some(60.0), false) as f64 / 10.0;
    assert_near(risk_min, 7.5, "risk for wait=4m, h_next=60m");

    let tied_p = shard_pen(&tied);
    let untied_p = shard_pen(&untied);
    assert_near(tied_p, tied_hub + risk_min, "shard tied penalty");
    assert_near(
        tied_p - tied_hub,
        untied_p - untied_hub,
        "shard tied risk matches untied baseline",
    );
}

#[test]
fn raptor_multi_class_tied_offers_include_risk_and_pareto_dominance() {
    // Under Auto + OpenTurnUpAndGo, Metro (Urban, arr 08:25) and Rail (Regional, arr 08:29)
    // both survive finalize_round_offers at dep_t=08:05 in offers_by_round[0][b], followed by
    // Metro 09:05. Pre-fix, Metro 08:05 inspected Rail 08:05 and got h_next=None (risk=0).
    let tied = mk_shard("r_tied", &[(1, 485.0), (2, 485.0), (1, 545.0)], None);
    let hub_pen = hub_pen_b(&tied);
    let risk_min = missed_connection_risk_tenths(4.0, Some(60.0), false) as f64 / 10.0;
    let expected_pen = compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
        hub_pen_u: hub_pen,
        hub_pen_v: hub_pen,
        walk_min: 0,
        is_cross_feed: false,
        from_class: TransferClass::OpenTurnUpAndGo,
        to_class: TransferClass::OpenTurnUpAndGo,
        transfer_type: 0,
        hop_index_1based: 1,
    }) as f64
        / 10.0
        + risk_min;

    let snap = eval_raptor("r_tied", &tied, &LoadedTransferGraph::empty());
    assert_u8_min(reported_pen_min(&snap), expected_pen, "raptor tied penalty");

    // A direct train arriving between (505 + hub_pen) and (505 + hub_pen + risk) wins
    // Pareto dominance, proving eff_arr_t itself includes the h_next=60m risk penalty.
    let direct_arr = 505.0 + hub_pen as f64 + 4.0;
    let with_direct = mk_shard(
        "r_dom",
        &[(1, 485.0), (2, 485.0), (1, 545.0)],
        Some(direct_arr),
    );
    let dom_snap = eval_raptor("r_dom", &with_direct, &LoadedTransferGraph::empty());
    assert_eq!(dom_snap.combined.weekday.direct_kept, 1);
    assert_eq!(dom_snap.combined.weekday.transfer_kept, 0);
}

#[test]
fn raptor_three_class_ties_skip_all_ties_in_same_target_list() {
    // Metro (Urban), Rail (Regional), and Hsr (InterCity) at 08:05 all stay in
    // offers_by_round[0][b]; both shard_eval and RAPTOR must skip all ties to 09:05.
    let triple_tie = mk_shard(
        "t3",
        &[(1, 485.0), (2, 485.0), (3, 485.0), (1, 545.0)],
        None,
    );
    let hub_pen = hub_pen_b(&triple_tie) as f64;
    let risk_min = missed_connection_risk_tenths(4.0, Some(60.0), false) as f64 / 10.0;

    assert_near(
        shard_pen(&triple_tie),
        hub_pen + risk_min,
        "shard 3-way tie skips all ties",
    );
    let snap = eval_raptor("t3", &triple_tie, &LoadedTransferGraph::empty());
    assert_u8_min(
        reported_pen_min(&snap),
        hub_pen + risk_min,
        "raptor 3-way tie skips all ties",
    );
}

#[test]
fn ties_at_end_of_schedule_shard_zero_raptor_next_day() {
    let end_ties = mk_shard("end", &[(1, 485.0), (2, 485.0)], None);
    let hub_pen = hub_pen_b(&end_ties) as f64;

    assert_near(
        shard_pen(&end_ties),
        hub_pen,
        "shard end-of-schedule ties have zero risk",
    );
    // RAPTOR expands weekday across day_shift = 1 (+1440m), so tied 08:05 skips the
    // same-minute tie and sees next-day 08:05 (h_next = 1440m -> capped 15.0m risk).
    let next_day_risk = missed_connection_risk_tenths(4.0, Some(1440.0), false) as f64 / 10.0;
    let snap = eval_raptor("end", &end_ties, &LoadedTransferGraph::empty());
    assert_u8_min(
        reported_pen_min(&snap),
        hub_pen + next_day_risk,
        "raptor end-of-schedule ties wrap to next-day weekday departure",
    );
}

#[test]
fn ties_followed_by_frequent_departure_have_zero_risk() {
    // 08:05 Metro, 08:05 Rail, 08:13 Metro -> h_next = 8m <= 10m threshold -> risk = 0.0
    let freq = mk_shard("freq", &[(1, 485.0), (2, 485.0), (1, 493.0)], None);
    let hub_pen = hub_pen_b(&freq) as f64;

    assert_near(
        shard_pen(&freq),
        hub_pen,
        "shard frequent next departure has zero risk",
    );
    let entry = [TripShardEntry {
        shard: &freq,
        orig_stop_ids: vec!["a".into()],
        dest_stop_ids: vec!["c".into()],
    }];
    let shard_snap =
        evaluate_trip_across_shards(None, "a", "A", None, "c", "C", &entry).expect("shard snap");
    assert_eq!(
        reported_pen_min(&shard_snap),
        hub_pen_b(&freq),
        "shard_eval frequent next departure reports bare hub penalty"
    );
    let snap = eval_raptor("freq", &freq, &LoadedTransferGraph::empty());
    assert_u8_min(
        reported_pen_min(&snap),
        hub_pen,
        "raptor frequent next departure has zero risk",
    );
}

#[test]
fn guaranteed_timed_transfer_with_ties_has_zero_risk() {
    let tied = mk_shard("guar", &[(1, 485.0), (2, 485.0), (1, 545.0)], None);
    let timed = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "guar".into(),
            from_stop_id: "b".into(),
            to_feed: "guar".into(),
            to_stop_id: "b".into(),
            walk_min: 0,
            kind: TransferKind::InStation,
            label: None,
            transfer_type: 1,
            guaranteed: true,
        }],
    });
    let hub_pen = hub_pen_b(&tied);
    let expected_pen = compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
        hub_pen_u: hub_pen,
        hub_pen_v: hub_pen,
        walk_min: 0,
        is_cross_feed: false,
        from_class: TransferClass::OpenTurnUpAndGo,
        to_class: TransferClass::OpenTurnUpAndGo,
        transfer_type: 1,
        hop_index_1based: 1,
    }) as f64
        / 10.0;

    let snap = eval_raptor("guar", &tied, &timed);
    assert_u8_min(
        reported_pen_min(&snap),
        expected_pen,
        "guaranteed timed transfer with ties has zero risk",
    );
}

#[test]
fn cross_engine_parity_on_tied_departures() {
    let tied = mk_shard("parity", &[(1, 485.0), (2, 485.0), (1, 545.0)], None);
    let entry = [TripShardEntry {
        shard: &tied,
        orig_stop_ids: vec!["a".into()],
        dest_stop_ids: vec!["c".into()],
    }];
    let shard_snap =
        evaluate_trip_across_shards(None, "a", "A", None, "c", "C", &entry).expect("shard snap");
    let raptor_snap = eval_raptor("parity", &tied, &LoadedTransferGraph::empty());

    assert_eq!(
        shard_snap.combined.weekday.transfer_kept,
        raptor_snap.combined.weekday.transfer_kept
    );
    assert_eq!(
        shard_snap.combined.weekday.direct_kept,
        raptor_snap.combined.weekday.direct_kept
    );
    let shard_reported = reported_pen_min(&shard_snap);
    let raptor_reported = reported_pen_min(&raptor_snap);
    let expected_pen = shard_pen(&tied);
    assert_eq!(
        shard_reported, raptor_reported,
        "shard_eval and RAPTOR JourneyTransfer.penalty_min parity"
    );
    assert_eq!(
        shard_reported,
        js_round(expected_pen) as u8,
        "shard_eval JourneyTransfer.penalty_min matches rounded transfer_penalty_min"
    );
    assert!(
        shard_reported > hub_pen_b(&tied),
        "shard_eval JourneyTransfer.penalty_min ({shard_reported}) must exceed hub penalty ({})",
        hub_pen_b(&tied)
    );
    assert_u8_min(
        raptor_reported,
        expected_pen,
        "cross-engine tied penalty parity",
    );
}

#[test]
fn multi_shard_reporting_uses_winning_shard_window_and_full_penalty() {
    // evals[0] (Urban, 2–12m window) has 1 transfer and loses to evals[1] (Regional,
    // 2–42m window) with 2 transfers, both wait=4m and h_next=60m (risk=7.5m).
    let shard0 = mk_shard_with_class(
        "s0_urban",
        DefaultServiceClass::Urban,
        &[470.0],
        &[(1, 485.0), (1, 545.0)],
        None,
    );
    let shard1 = mk_shard_with_class(
        "s1_regional",
        DefaultServiceClass::Regional,
        &[470.0, 530.0],
        &[(1, 485.0), (1, 545.0), (1, 605.0)],
        None,
    );
    let entries = [
        TripShardEntry {
            shard: &shard0,
            orig_stop_ids: vec!["a".into()],
            dest_stop_ids: vec!["c".into()],
        },
        TripShardEntry {
            shard: &shard1,
            orig_stop_ids: vec!["a".into()],
            dest_stop_ids: vec!["c".into()],
        },
    ];
    let shard_snap =
        evaluate_trip_across_shards(None, "a", "A", None, "c", "C", &entries).expect("shard snap");

    let note = shard_snap
        .transfer_summary
        .as_ref()
        .expect("transfer summary")
        .calculation_note
        .as_deref()
        .expect("calculation note");
    assert!(
        note.contains("2–42 min"),
        "expected winning shard window 2–42 min, got: {note}"
    );
    assert!(
        !note.contains("2–12 min"),
        "unexpected losing shard window 2–12 min, got: {note}"
    );

    let hub_pen = hub_pen_b(&shard1);
    let risk_min = missed_connection_risk_tenths(4.0, Some(60.0), false) as f64 / 10.0;
    let actual_pen = reported_pen_min(&shard_snap);
    assert_eq!(
        actual_pen,
        js_round(hub_pen as f64 + risk_min) as u8,
        "multi-shard winning penalty includes missed-connection risk"
    );
    assert!(
        actual_pen > hub_pen,
        "multi-shard reported penalty ({actual_pen}) must exceed hub penalty ({hub_pen})"
    );
}

use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, DisplayGrade, DistanceTier, FeedRouteRecord,
    FeedScheduleShard, FeedStopRecord, ModeCode, ServiceDates, TransferEdgeRecord,
    TransferGraphFile, TransferKind,
};

fn make_dates() -> ServiceDates {
    ServiceDates {
        weekday: "2026-10-14".to_string(),
        saturday: "2026-10-17".to_string(),
        sunday: "2026-10-18".to_string(),
    }
}

fn make_stop(id: &str, name: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.to_string(),
        code: None,
        slug: id.to_string(),
        name: name.to_string(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

fn make_route(id: &str, mode: ModeCode) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: id.to_string(),
        long_name: format!("Route {id}"),
        mode,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(id.to_string()),
        display_short_name: None,
        display_long_name: None,
        color: None,
        text_color: None,
        sort_rank: Some(1),
    }
}

fn make_trips(
    route_idx: u32,
    pattern_idx: u32,
    off_idx: u32,
    start_min: f64,
    headway_min: f64,
    count: usize,
) -> Vec<CompactTripTuple> {
    (0..count)
        .map(|k| CompactTripTuple {
            route_idx,
            pattern_idx,
            dep_off_idx: off_idx,
            t0: start_min + k as f64 * headway_min,
            arr_off_idx: None,
        })
        .collect()
}

fn build_shard(
    feed_id: &str,
    stops: Vec<FeedStopRecord>,
    routes: Vec<FeedRouteRecord>,
    patterns: Vec<Vec<usize>>,
    offsets: Vec<Vec<f64>>,
    trips: Vec<CompactTripTuple>,
) -> LoadedShard {
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: format!("Feed {feed_id}"),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: waitgrade_core::transfer_policy::default_transfer_class(
            ModeCode::Metro,
            DefaultServiceClass::Urban,
        ),
        min_guaranteed_conn_min: 0,
        dates: make_dates(),
        calendar_end_date: None,
        stops,
        routes,
        patterns,
        pattern_flags: None,
        offsets,
        weekday: trips.clone(),
        saturday: trips.clone(),
        sunday: trips,
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).unwrap_or_else(|e| panic!("build synthetic shard: {e}"))
}

fn build_graph(edges: Vec<TransferEdgeRecord>) -> LoadedTransferGraph {
    let tg = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges,
    };
    LoadedTransferGraph::from_file(&tg)
}

fn walk_edge(
    from_feed: &str,
    from_stop: &str,
    to_feed: &str,
    to_stop: &str,
    walk_min: u8,
) -> TransferEdgeRecord {
    TransferEdgeRecord {
        from_feed: from_feed.to_string(),
        from_stop_id: from_stop.to_string(),
        to_feed: to_feed.to_string(),
        to_stop_id: to_stop.to_string(),
        walk_min,
        kind: TransferKind::StreetWalk,
        label: None,
        transfer_type: 0,
        guaranteed: false,
    }
}

fn endpoint<'a>(
    slug: &'a str,
    name: &'a str,
    feed_stops: &'a [(String, Vec<String>)],
) -> MultihopEndpoint<'a> {
    MultihopEndpoint {
        code: None,
        slug,
        name,
        feed_stops,
    }
}

#[test]
fn direct_trip_preserved_when_intermediate_egress_walk_is_faster() {
    // O (08:00) -> H (08:15) -> D (08:30) with a 2m egress walk H -> D.
    // Even with a hub penalty at H (e.g. crossing routes), eff_arr <= 08:23 < 08:30.
    let trips = make_trips(0, 0, 0, 480.0, 60.0, 8);
    let shard = build_shard(
        "f1",
        vec![
            make_stop("O", "Origin", 40.70, -74.00),
            make_stop("H", "Hub", 40.72, -74.00),
            make_stop("D", "Dest", 40.722, -74.00),
        ],
        vec![make_route("R1", ModeCode::Metro)],
        vec![vec![0, 1, 2]],
        vec![vec![0.0, 15.0, 30.0]],
        trips,
    );
    let graph = build_graph(vec![walk_edge("f1", "H", "f1", "D", 2)]);

    let mut shards = HashMap::new();
    shards.insert("f1".to_string(), &shard);
    let orig_stops = vec![("f1".to_string(), vec!["O".to_string()])];
    let dest_stops = vec![("f1".to_string(), vec!["D".to_string()])];
    let orig = endpoint("origin", "Origin", &orig_stops);
    let dest = endpoint("dest", "Dest", &dest_stops);

    let snap = evaluate_multihop_trip(&orig, &dest, &shards, &graph, false)
        .unwrap_or_else(|| panic!("expected trip snapshot"));

    assert_ne!(snap.direct_only_summary.weekday_grade, DisplayGrade::Dash);
    assert_eq!(
        snap.combined.summary.direct_weekday_grade,
        snap.direct_only_summary.weekday_grade
    );
    assert!(snap.direct_only_summary.weekday_h_eff.is_some());
}

#[test]
fn direct_dominance_suppression_preserves_metadata_with_faster_egress_walk() {
    // Frequent 4m service O -> H -> D (WD A★) where every departure has a faster
    // egress walk H -> D. Suppression must keep direct traces so metadata stays populated.
    let trips = make_trips(0, 0, 0, 0.0, 4.0, 360);
    let shard = build_shard(
        "f1",
        vec![
            make_stop("O", "Origin", 40.70, -74.00),
            make_stop("H", "Hub", 40.72, -74.00),
            make_stop("D", "Dest", 40.722, -74.00),
        ],
        vec![make_route("R1", ModeCode::Metro)],
        vec![vec![0, 1, 2]],
        vec![vec![0.0, 15.0, 30.0]],
        trips,
    );
    let graph = build_graph(vec![walk_edge("f1", "H", "f1", "D", 2)]);

    let mut shards = HashMap::new();
    shards.insert("f1".to_string(), &shard);
    let orig_stops = vec![("f1".to_string(), vec!["O".to_string()])];
    let dest_stops = vec![("f1".to_string(), vec!["D".to_string()])];
    let orig = endpoint("origin", "Origin", &orig_stops);
    let dest = endpoint("dest", "Dest", &dest_stops);

    let snap = evaluate_multihop_trip(&orig, &dest, &shards, &graph, false)
        .unwrap_or_else(|| panic!("expected trip snapshot"));

    assert!(snap.transfer_summary.is_none());
    assert!(matches!(
        snap.direct_only_summary.weekday_grade,
        DisplayGrade::A | DisplayGrade::AStar
    ));
    assert!(!snap.operators.is_empty());
    assert!(!snap.modes.is_empty());
    assert!(snap.feed_ids.as_ref().is_some_and(|ids| !ids.is_empty()));
}

#[test]
fn max_transfers_budget_preserved_with_faster_egress_on_final_leg() {
    // Urban corridor (max_transfers = 2).
    // Final leg B -> H -> D takes 15m to H and 30m to D, with a 2m egress walk H -> D.
    // The egress variant uses transfers_rem = 1; the direct B -> D variant uses transfers_rem = 0.
    // Both paths below require transfers_rem = 0 on the final leg to stay within max_transfers = 2:
    //   1. O --access_walk--> A --transit(r=1)--> B --transit(r=0)--> D  (2 transfers)
    //   2. O --transit(r=2)--> A --transit(r=1)--> B --transit(r=0)--> D  (2 transfers)
    let mut trips = Vec::new();
    trips.extend(make_trips(0, 0, 0, 480.0, 60.0, 6)); // O -> A (10m)
    trips.extend(make_trips(1, 1, 0, 495.0, 60.0, 6)); // A -> B (10m)
    trips.extend(make_trips(2, 2, 1, 510.0, 60.0, 6)); // B -> H (15m) -> D (30m)

    let stops = vec![
        make_stop("O", "Origin", 40.700, -74.000),
        make_stop("A", "Stop A", 40.705, -74.000),
        make_stop("B", "Stop B", 40.715, -74.000),
        make_stop("H", "Hub", 40.725, -74.000),
        make_stop("D", "Dest", 40.727, -74.000),
    ];
    let routes = vec![
        make_route("R_OA", ModeCode::Metro),
        make_route("R_AB", ModeCode::Metro),
        make_route("R_BHD", ModeCode::Metro),
    ];
    let patterns = vec![vec![0, 1], vec![1, 2], vec![2, 3, 4]];
    let offsets = vec![vec![0.0, 10.0], vec![0.0, 15.0, 30.0]];

    // Case 1: O --access_walk--> A --transit(r=1)--> B --transit(r=0)--> D
    let shard_access = build_shard(
        "f1",
        stops.clone(),
        routes[1..].to_vec(),
        vec![vec![1, 2], vec![2, 3, 4]],
        offsets.clone(),
        {
            let mut t = Vec::new();
            t.extend(make_trips(0, 0, 0, 495.0, 60.0, 6)); // A -> B (10m)
            t.extend(make_trips(1, 1, 1, 510.0, 60.0, 6)); // B -> H (15m) -> D (30m)
            t
        },
    );
    let graph_access = build_graph(vec![
        walk_edge("f1", "O", "f1", "A", 5),
        walk_edge("f1", "H", "f1", "D", 2),
    ]);
    let mut shards_access = HashMap::new();
    shards_access.insert("f1".to_string(), &shard_access);
    let orig_stops = vec![("f1".to_string(), vec!["O".to_string()])];
    let dest_stops = vec![("f1".to_string(), vec!["D".to_string()])];
    let orig = endpoint("origin", "Origin", &orig_stops);
    let dest = endpoint("dest", "Dest", &dest_stops);

    let snap_access = evaluate_multihop_trip(&orig, &dest, &shards_access, &graph_access, false)
        .unwrap_or_else(|| panic!("expected access_walk + 2 transit legs route"));
    assert_eq!(snap_access.tier, DistanceTier::Urban);
    assert_ne!(
        snap_access.combined.summary.weekday_grade,
        DisplayGrade::Dash
    );
    assert_eq!(
        snap_access
            .transfer_summary
            .as_ref()
            .map(|t| t.typical_transfers),
        Some(2)
    );
    assert!(snap_access
        .transfer_summary
        .as_ref()
        .is_some_and(|t| t.egress_walk.is_none()));

    // Case 2: O --transit(r=2)--> A --transit(r=1)--> B --transit(r=0)--> D
    let shard_transit = build_shard("f1", stops, routes, patterns, offsets, trips);
    let graph_transit = build_graph(vec![walk_edge("f1", "H", "f1", "D", 2)]);
    let mut shards_transit = HashMap::new();
    shards_transit.insert("f1".to_string(), &shard_transit);

    let snap_transit = evaluate_multihop_trip(&orig, &dest, &shards_transit, &graph_transit, false)
        .unwrap_or_else(|| panic!("expected 3 transit legs (2 transfers) route"));
    assert_eq!(snap_transit.tier, DistanceTier::Urban);
    assert_ne!(
        snap_transit.combined.summary.weekday_grade,
        DisplayGrade::Dash
    );
    assert_eq!(
        snap_transit
            .transfer_summary
            .as_ref()
            .map(|t| t.typical_transfers),
        Some(2)
    );
    assert!(snap_transit
        .transfer_summary
        .as_ref()
        .is_some_and(|t| t.egress_walk.is_none()));
}

fn sum_step_penalties(ts: &waitgrade_core::types::TransferSummary) -> u16 {
    let walk = |o: &Option<waitgrade_core::types::JourneyTransfer>| {
        u16::from(o.as_ref().and_then(|s| s.penalty_min).unwrap_or(0))
    };
    let legs: u16 = ts
        .representative_legs
        .iter()
        .map(|l| walk(&l.transfer_after))
        .sum();
    walk(&ts.access_walk) + legs + walk(&ts.egress_walk)
}

fn eval_single_shard(
    shard: &LoadedShard,
    edges: Vec<TransferEdgeRecord>,
    disable_penalty: bool,
) -> Option<waitgrade_core::types::TripSnapshot> {
    let graph = build_graph(edges);
    let mut shards = HashMap::new();
    shards.insert("f1".to_string(), shard);
    let orig_stops = vec![("f1".to_string(), vec!["O".to_string()])];
    let dest_stops = vec![("f1".to_string(), vec!["D".to_string()])];
    let (orig, dest) = (
        endpoint("origin", "Origin", &orig_stops),
        endpoint("dest", "Dest", &dest_stops),
    );
    evaluate_multihop_trip(&orig, &dest, &shards, &graph, disable_penalty)
}

fn chain_shard(
    lats: &[f64],
    ride_min: f64,
    headway_min: f64,
    count: usize,
    access_walk: bool,
    direct_dur: Option<f64>,
) -> LoadedShard {
    let names = ["O", "S1", "S2", "S3", "D"];
    let last = lats.len() - 1;
    let stops: Vec<_> = lats
        .iter()
        .enumerate()
        .map(|(i, &lat)| {
            let id = if i == last { "D" } else { names[i] };
            make_stop(id, id, lat, -74.0)
        })
        .collect();
    let leg_count = lats.len() - 2;
    let first_leg = usize::from(access_walk);
    let base_dep = if access_walk { 482.0 } else { 480.0 };
    let mut routes: Vec<_> = (0..leg_count)
        .map(|i| make_route(&format!("R{}", i + 1), ModeCode::Metro))
        .collect();
    let mut patterns: Vec<_> = (0..leg_count)
        .map(|i| vec![first_leg + i, first_leg + i + 1])
        .collect();
    let mut offsets = vec![vec![0.0, ride_min]];
    let mut trips = Vec::new();
    for i in 0..leg_count {
        let dep = base_dep + i as f64 * (ride_min + 10.0);
        trips.extend(make_trips(i as u32, i as u32, 0, dep, headway_min, count));
    }
    if let Some(dur) = direct_dur {
        routes.push(make_route("RD", ModeCode::Metro));
        patterns.push(vec![0, last]);
        offsets.push(vec![0.0, dur]);
        trips.extend(make_trips(
            leg_count as u32,
            leg_count as u32,
            1,
            480.0,
            headway_min,
            count,
        ));
    }
    build_shard("f1", stops, routes, patterns, offsets, trips)
}

#[test]
fn two_transfer_access_walk_matches_egress_hop_penalty_and_pareto() {
    let lats = [40.700, 40.705, 40.715, 40.725];
    let acc_shard = chain_shard(&lats, 10.0, 60.0, 6, true, None);
    let acc_snap = eval_single_shard(&acc_shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], false)
        .unwrap_or_else(|| panic!("expected 2-transfer access-walk snapshot"));
    let acc_ts = acc_snap
        .transfer_summary
        .as_ref()
        .unwrap_or_else(|| panic!("expected transfer summary"));
    assert_eq!(acc_snap.tier, DistanceTier::Urban);
    assert_eq!(acc_ts.typical_transfers, 2);
    // base_pen(walk=2m, hub=4m) = 6m; hop 2 adds +4m -> 10m; transit hop 1 = 4m (total 14m).
    assert_eq!(
        acc_ts.access_walk.as_ref().and_then(|a| a.penalty_min),
        Some(10)
    );
    assert_eq!(sum_step_penalties(acc_ts), 14);

    let egr_shard = chain_shard(&lats, 10.0, 60.0, 6, false, None);
    let egr_snap = eval_single_shard(&egr_shard, vec![walk_edge("f1", "S2", "f1", "D", 2)], false)
        .unwrap_or_else(|| panic!("expected 2-transfer egress-walk snapshot"));
    let egr_ts = egr_snap
        .transfer_summary
        .as_ref()
        .unwrap_or_else(|| panic!("expected egress transfer summary"));
    assert_eq!(egr_ts.typical_transfers, 2);
    assert_eq!(sum_step_penalties(acc_ts), sum_step_penalties(egr_ts));

    // Phys = 32m. Without +4m eff = 42m, with +4m eff = 46m; direct at 44m dominates.
    let cmp_shard = chain_shard(&lats, 10.0, 60.0, 6, true, Some(44.0));
    let cmp_snap = eval_single_shard(&cmp_shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], false)
        .unwrap_or_else(|| panic!("expected Pareto comparison snapshot"));
    assert_eq!(
        cmp_snap
            .transfer_summary
            .as_ref()
            .map(|t| (t.typical_transfers, t.access_walk.is_none())),
        Some((0, true))
    );
    assert_eq!(
        cmp_snap.combined.summary.weekday_grade,
        cmp_snap.direct_only_summary.weekday_grade
    );
}

#[test]
fn three_transfer_intercity_access_walk_matches_egress_and_pareto() {
    let lats = [40.700, 40.710, 41.100, 41.600, 42.000];
    let acc_shard = chain_shard(&lats, 30.0, 120.0, 4, true, None);
    let acc_snap = eval_single_shard(&acc_shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], false)
        .unwrap_or_else(|| panic!("expected 3-transfer access-walk snapshot"));
    let acc_ts = acc_snap
        .transfer_summary
        .as_ref()
        .unwrap_or_else(|| panic!("expected transfer summary"));
    assert_eq!(acc_snap.tier, DistanceTier::InterCity);
    assert_eq!(acc_ts.typical_transfers, 3);
    // base_pen(walk=2m, hub=4m) = 6m; hop 3 adds +8m -> 14m; transit hops 8m + 4m (total 26m).
    assert_eq!(
        acc_ts.access_walk.as_ref().and_then(|a| a.penalty_min),
        Some(14)
    );
    assert_eq!(sum_step_penalties(acc_ts), 26);

    let egr_shard = chain_shard(
        &[40.700, 41.100, 41.600, 41.990, 42.000],
        30.0,
        120.0,
        4,
        false,
        None,
    );
    let egr_snap = eval_single_shard(&egr_shard, vec![walk_edge("f1", "S3", "f1", "D", 2)], false)
        .unwrap_or_else(|| panic!("expected 3-transfer egress-walk snapshot"));
    let egr_ts = egr_snap
        .transfer_summary
        .as_ref()
        .unwrap_or_else(|| panic!("expected egress transfer summary"));
    assert_eq!(egr_ts.typical_transfers, 3);
    assert_eq!(sum_step_penalties(acc_ts), sum_step_penalties(egr_ts));

    // Phys = 112m. Without +8m eff = 130m, with +8m eff = 138m; direct at 134m dominates.
    let cmp_shard = chain_shard(&lats, 30.0, 120.0, 4, true, Some(134.0));
    let cmp_snap = eval_single_shard(&cmp_shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], false)
        .unwrap_or_else(|| panic!("expected InterCity Pareto comparison snapshot"));
    assert_eq!(
        cmp_snap
            .transfer_summary
            .as_ref()
            .map(|t| (t.typical_transfers, t.access_walk.is_none())),
        Some((0, true))
    );
    assert_eq!(
        cmp_snap.combined.summary.weekday_grade,
        cmp_snap.direct_only_summary.weekday_grade
    );
}

#[test]
fn one_transfer_access_walk_baseline_and_disable_penalty_guard() {
    let one_shard = chain_shard(&[40.700, 40.705, 40.725], 15.0, 60.0, 6, true, None);
    let one_snap = eval_single_shard(&one_shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], false)
        .unwrap_or_else(|| panic!("expected 1-transfer access-walk snapshot"));
    let one_ts = one_snap
        .transfer_summary
        .as_ref()
        .unwrap_or_else(|| panic!("expected transfer summary"));
    assert_eq!(one_ts.typical_transfers, 1);
    assert_eq!(
        one_ts.access_walk.as_ref().and_then(|a| a.penalty_min),
        Some(6)
    );

    for (lats, ride, hw, count) in [
        (&[40.700, 40.705, 40.715, 40.725][..], 10.0, 60.0, 6),
        (
            &[40.700, 40.710, 41.100, 41.600, 42.000][..],
            30.0,
            120.0,
            4,
        ),
    ] {
        let shard = chain_shard(lats, ride, hw, count, true, None);
        let snap = eval_single_shard(&shard, vec![walk_edge("f1", "O", "f1", "S1", 2)], true)
            .unwrap_or_else(|| panic!("expected disabled-penalty snapshot"));
        assert_eq!(
            snap.transfer_summary
                .as_ref()
                .and_then(|t| t.access_walk.as_ref())
                .and_then(|a| a.penalty_min),
            Some(0)
        );
    }
}

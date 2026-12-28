#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::transfer_policy::missed_connection_risk_tenths;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

fn dates() -> ServiceDates {
    ServiceDates {
        weekday: "2026-10-14".to_string(),
        saturday: "2026-10-17".to_string(),
        sunday: "2026-10-18".to_string(),
    }
}

fn stop(id: &str, name: &str, lat: f64, lon: f64) -> FeedStopRecord {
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

fn route(id: &str, mode: ModeCode) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: id.to_string(),
        long_name: format!("Line {id}"),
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

fn single_transfer_shard(feed_id: &str, leg2_dep_min: f64, cross_stop: bool) -> LoadedShard {
    let mid_idx = if cross_stop { 2 } else { 1 };
    let dest_idx = if cross_stop { 3 } else { 2 };
    let stops = if cross_stop {
        vec![
            stop("a", "A", 40.0, -74.0),
            stop("b1", "B1", 40.1, -74.0),
            stop("b2", "B2", 40.1005, -74.0),
            stop("c", "C", 40.2, -74.0),
        ]
    } else {
        vec![
            stop("a", "A", 40.0, -74.0),
            stop("b", "B", 40.1, -74.0),
            stop("c", "C", 40.2, -74.0),
        ]
    };
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: feed_id.to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: TransferClass::GatedCrossAgency,
        min_guaranteed_conn_min: 0,
        dates: dates(),
        calendar_end_date: None,
        stops,
        routes: vec![route("R1", ModeCode::Rail), route("R2", ModeCode::Rail)],
        patterns: vec![vec![0, 1], vec![mid_idx, dest_idx]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0], vec![0.0, 10.0]],
        weekday: vec![
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0, // arrives at 490.0
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: leg2_dep_min,
                arr_off_idx: None,
            },
        ],
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).expect("load synthetic shard")
}

#[test]
fn same_stop_type_1_connects_on_1m_layover() {
    let loaded = single_transfer_shard("t1", 491.0, false); // 1m layover
    let mut map = HashMap::new();
    map.insert("t1".to_string(), &loaded);
    let orig_fs = vec![("t1".to_string(), vec!["a".to_string()])];
    let dest_fs = vec![("t1".to_string(), vec!["c".to_string()])];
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
    assert!(
        evaluate_multihop_trip(&orig, &dest, &map, &LoadedTransferGraph::empty(), false).is_none()
    );
    let timed = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "t1".to_string(),
            from_stop_id: "b".to_string(),
            to_feed: "t1".to_string(),
            to_stop_id: "b".to_string(),
            walk_min: 0,
            kind: TransferKind::InStation,
            label: None,
            transfer_type: 1,
            guaranteed: true,
        }],
    });
    let trip = evaluate_multihop_trip(&orig, &dest, &map, &timed, false).expect("type 1 connects");
    let xfer = trip.transfer_summary.expect("summary").representative_legs[0]
        .transfer_after
        .clone()
        .expect("transfer step");
    assert_eq!(xfer.wait_min_typical, 1);
    assert_eq!(missed_connection_risk_tenths(1.0, Some(60.0), true), 0);
}

#[test]
fn same_stop_type_2_enforces_walk_min_floor() {
    let short_shard = single_transfer_shard("t2", 495.0, false); // 5m layover < 10m
    let ok_shard = single_transfer_shard("t2", 502.0, false); // 12m layover >= 10m
    let g = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "t2".to_string(),
            from_stop_id: "b".to_string(),
            to_feed: "t2".to_string(),
            to_stop_id: "b".to_string(),
            walk_min: 10,
            kind: TransferKind::InStation,
            label: None,
            transfer_type: 2,
            guaranteed: false,
        }],
    });
    let orig_fs = vec![("t2".to_string(), vec!["a".to_string()])];
    let dest_fs = vec![("t2".to_string(), vec!["c".to_string()])];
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
    let mut map_short = HashMap::new();
    map_short.insert("t2".to_string(), &short_shard);
    assert!(evaluate_multihop_trip(&orig, &dest, &map_short, &g, false).is_none());
    let mut map_ok = HashMap::new();
    map_ok.insert("t2".to_string(), &ok_shard);
    assert!(evaluate_multihop_trip(&orig, &dest, &map_ok, &g, false).is_some());
}

#[test]
fn cross_stop_type_3_blocks_walk_edge_from_other_graph() {
    let loaded = single_transfer_shard("xs", 495.0, true);
    let mut map = HashMap::new();
    map.insert("xs".to_string(), &loaded);
    let walk = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "xs".to_string(),
            from_stop_id: "b1".to_string(),
            to_feed: "xs".to_string(),
            to_stop_id: "b2".to_string(),
            walk_min: 2,
            kind: TransferKind::SameComplex,
            label: None,
            transfer_type: 0,
            guaranteed: false,
        }],
    };
    let block = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "xs".to_string(),
            from_stop_id: "b1".to_string(),
            to_feed: "xs".to_string(),
            to_stop_id: "b2".to_string(),
            walk_min: 0,
            kind: TransferKind::SameComplex,
            label: None,
            transfer_type: 3,
            guaranteed: false,
        }],
    };
    let orig_fs = vec![("xs".to_string(), vec!["a".to_string()])];
    let dest_fs = vec![("xs".to_string(), vec!["c".to_string()])];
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
    assert!(evaluate_multihop_trip(
        &orig,
        &dest,
        &map,
        &LoadedTransferGraph::from_file(&walk),
        false
    )
    .is_some());
    let both = LoadedTransferGraph::from_files(&[walk, block]);
    assert!(evaluate_multihop_trip(&orig, &dest, &map, &both, false).is_none());
}

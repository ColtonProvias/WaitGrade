//! Scale tests for u32 transfer graph feed indices and multi-agency (>4 feed) RAPTOR routing.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{write_shard_capnp, LoadedShard};
use waitgrade_core::transfer_graph_io::{
    read_transfer_graph_capnp, write_transfer_graph_capnp, LoadedTransferGraph,
    TRANSFER_GRAPH_SCHEMA_VERSION,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferClass, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

#[test]
fn transfer_graph_round_trips_above_65535_feeds_without_truncation() {
    assert_eq!(TRANSFER_GRAPH_SCHEMA_VERSION, 2);
    const TOTAL_FEEDS: usize = 66_000;
    let mut edges = Vec::with_capacity(TOTAL_FEEDS / 2 + 2);
    // Pair feeds 0..65_999 so all 66,000 distinct feed IDs appear in the sorted table.
    for i in (0..TOTAL_FEEDS).step_by(2) {
        edges.push(TransferEdgeRecord {
            from_feed: format!("f-{i:05}"),
            from_stop_id: "s0".to_string(),
            to_feed: format!("f-{:05}", i + 1),
            to_stop_id: "s1".to_string(),
            walk_min: 2,
            kind: TransferKind::InStation,
            label: None,
            transfer_type: 0,
            guaranteed: false,
        });
    }
    // Add explicit edges referencing feed indices above u16::MAX (65,536 and 65,999).
    edges.push(TransferEdgeRecord {
        from_feed: "f-65536".to_string(),
        from_stop_id: "hub-a".to_string(),
        to_feed: "f-65999".to_string(),
        to_stop_id: "hub-b".to_string(),
        walk_min: 4,
        kind: TransferKind::SameComplex,
        label: Some("upper-u32".to_string()),
        transfer_type: 2,
        guaranteed: true,
    });

    let graph = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges,
    };
    let bytes = write_transfer_graph_capnp(&graph).expect("serialize 66k-feed transfer graph");
    let decoded = read_transfer_graph_capnp(&bytes).expect("parse 66k-feed transfer graph");

    assert_eq!(decoded.schema_version, 2);
    assert_eq!(decoded.edges.len(), graph.edges.len());
    let last = decoded.edges.last().expect("last edge");
    assert_eq!(last.from_feed, "f-65536");
    assert_eq!(last.to_feed, "f-65999");
    assert_eq!(last.label.as_deref(), Some("upper-u32"));
    assert!(last.guaranteed);
}

fn make_feed_shard(
    feed_id: &str,
    stop_a: &str,
    stop_b: &str,
    lat_a: f64,
    lat_b: f64,
) -> LoadedShard {
    let mut weekday = Vec::new();
    for min in (360..1320).step_by(20) {
        weekday.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: min as f64,
            arr_off_idx: None,
        });
    }
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: feed_id.to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: 0,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Intercity,
        calendar_end_date: Some("2026-12-31".to_string()),
        transfer_class: TransferClass::OpenTurnUpAndGo,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        stops: vec![
            FeedStopRecord {
                id: stop_a.to_string(),
                slug: stop_a.to_string(),
                code: Some(stop_a.to_ascii_uppercase()),
                name: stop_a.to_string(),
                lat: lat_a,
                lon: 0.0,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: stop_b.to_string(),
                slug: stop_b.to_string(),
                code: Some(stop_b.to_ascii_uppercase()),
                name: stop_b.to_string(),
                lat: lat_b,
                lon: 0.0,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "r1".to_string(),
            short_name: feed_id.to_string(),
            long_name: format!("{feed_id} line"),
            mode: ModeCode::Rail,
            tier_slug: Some("intercity".to_string()),
            tier_name: Some("Intercity".to_string()),
            tier_tagline: Some("Intercity".to_string()),
            service_key: Some(feed_id.to_string()),
            display_short_name: Some(feed_id.to_string()),
            display_long_name: Some(format!("{feed_id} line")),
            color: Some("112233".to_string()),
            text_color: Some("ffffff".to_string()),
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: Some(vec![vec![0, 0]]),
        offsets: vec![vec![0.0, 90.0]],
        weekday,
        saturday: Vec::new(),
        sunday: Vec::new(),
    };
    let bytes = write_shard_capnp(&shard).expect("write shard capnp");
    LoadedShard::from_bytes(&bytes).expect("load shard capnp")
}

#[test]
fn raptor_routes_across_five_chained_feeds() {
    let mut loaded = HashMap::<String, LoadedShard>::new();
    let mut edges = Vec::new();
    for i in 0..5usize {
        let fid = format!("feed-{i}");
        let lat_a = 30.0 + (i as f64) * 2.0;
        let lat_b = 30.0 + ((i + 1) as f64) * 2.0;
        let sh = make_feed_shard(
            &fid,
            &format!("s{i}-a"),
            &format!("s{i}-b"),
            lat_a,
            lat_b,
        );
        loaded.insert(fid.clone(), sh);
        if i < 4 {
            edges.push(TransferEdgeRecord {
                from_feed: fid,
                from_stop_id: format!("s{i}-b"),
                to_feed: format!("feed-{}", i + 1),
                to_stop_id: format!("s{}-a", i + 1),
                walk_min: 1,
                kind: TransferKind::InStation,
                label: None,
                transfer_type: 0,
                guaranteed: false,
            });
        }
    }
    let shard_refs: HashMap<String, &LoadedShard> =
        loaded.iter().map(|(k, v)| (k.clone(), v)).collect();
    let graph = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges,
    });
    let orig_stops = vec![("feed-0".to_string(), vec!["s0-a".to_string()])];
    let dest_stops = vec![("feed-4".to_string(), vec!["s4-b".to_string()])];
    let origin = MultihopEndpoint {
        code: Some("S0A"),
        slug: "s0-a",
        name: "Start",
        feed_stops: &orig_stops,
    };
    let dest = MultihopEndpoint {
        code: Some("S4B"),
        slug: "s4-b",
        name: "End",
        feed_stops: &dest_stops,
    };
    let snap = evaluate_multihop_trip(&origin, &dest, &shard_refs, &graph, false)
        .expect("5-feed chain should produce a trip snapshot");
    assert!(
        snap.combined.weekday.count_raw > 0,
        "expected weekday departures across 5-feed chain"
    );
    assert!(
        snap.combined.weekday.transfer_kept > 0,
        "expected transfer itineraries across 5-feed chain"
    );
}

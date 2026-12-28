use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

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
            transfers: Vec::new(),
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
    let metro_b = LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "metro-b".to_string(),
        name: "Metro B".to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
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
                id: "H2".to_string(),
                code: None,
                slug: "h2".to_string(),
                name: "Hub H Metro".to_string(),
                lat: 40.040,
                lon: -75.001,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "C".to_string(),
                code: None,
                slug: "c".to_string(),
                name: "Stop C".to_string(),
                lat: 40.080,
                lon: -75.020,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "M1".to_string(),
            short_name: "Metro 1".to_string(),
            long_name: "Metro 1".to_string(),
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
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0]],
        weekday: metro_trips,
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    })
    .expect("load synthetic metro shard");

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

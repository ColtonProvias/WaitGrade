#![allow(clippy::panic)]

use std::collections::HashMap;

use proptest::prelude::*;
use waitgrade_core::pareto::filter_and_score_itineraries;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::transfer_policy::default_transfer_class;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, DistanceTier, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, Itinerary, ModeCode, ServiceDates, TransferEdgeRecord, TransferGraphFile,
    TransferKind,
};

fn prop_cfg() -> ProptestConfig {
    let mut cfg = ProptestConfig {
        cases: 64,
        ..ProptestConfig::default()
    };
    cfg.failure_persistence = None;
    cfg
}

fn arb_tier() -> impl Strategy<Value = DistanceTier> {
    prop_oneof![
        Just(DistanceTier::Urban),
        Just(DistanceTier::Regional),
        Just(DistanceTier::InterCity),
        Just(DistanceTier::LongDistance),
    ]
}

fn arb_service_class() -> impl Strategy<Value = DefaultServiceClass> {
    prop_oneof![
        Just(DefaultServiceClass::Urban),
        Just(DefaultServiceClass::Regional),
        Just(DefaultServiceClass::Intercity),
        Just(DefaultServiceClass::LongDistance),
    ]
}

fn arb_mode() -> impl Strategy<Value = ModeCode> {
    prop_oneof![
        Just(ModeCode::Metro),
        Just(ModeCode::Lrt),
        Just(ModeCode::Rail),
        Just(ModeCode::Hsr),
        Just(ModeCode::Bus),
    ]
}

fn arb_transfer_kind() -> impl Strategy<Value = TransferKind> {
    prop_oneof![
        Just(TransferKind::InStation),
        Just(TransferKind::SameComplex),
        Just(TransferKind::StreetWalk),
    ]
}

fn tier_max_transfers(tier: DistanceTier) -> usize {
    match tier {
        DistanceTier::Urban | DistanceTier::Regional => 2,
        DistanceTier::InterCity => 3,
        DistanceTier::LongDistance => 4,
    }
}

fn walk_eligible(kind: TransferKind, walk_min: u8, tier: DistanceTier) -> bool {
    let cap = match kind {
        TransferKind::InStation => 30,
        TransferKind::SameComplex => match tier {
            DistanceTier::Urban | DistanceTier::Regional => 20,
            DistanceTier::InterCity | DistanceTier::LongDistance => 30,
        },
        TransferKind::StreetWalk => match tier {
            DistanceTier::Urban => 15,
            DistanceTier::Regional => 20,
            DistanceTier::InterCity | DistanceTier::LongDistance => 30,
        },
    };
    walk_min <= cap
}

fn board_buffer_min(cls: DefaultServiceClass, is_same_feed: bool) -> f64 {
    match cls {
        DefaultServiceClass::Urban => 2.0,
        DefaultServiceClass::Regional => {
            if is_same_feed {
                2.0
            } else {
                4.0
            }
        }
        DefaultServiceClass::Intercity => 10.0,
        DefaultServiceClass::LongDistance => 20.0,
        DefaultServiceClass::Auto => 2.0,
    }
}

fn max_slack_min(cls: DefaultServiceClass) -> f64 {
    match cls {
        DefaultServiceClass::Urban => 10.0,
        DefaultServiceClass::Regional => 40.0,
        DefaultServiceClass::Intercity => 120.0,
        DefaultServiceClass::LongDistance => 300.0,
        DefaultServiceClass::Auto => 40.0,
    }
}

fn eff_arr(it: &Itinerary) -> f64 {
    let pen = if it.is_direct {
        0.0
    } else {
        it.transfer_penalty_min.unwrap_or(0.0)
    };
    it.arr_min + pen
}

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

fn build_linear_trips(rp: u32, start: f64, hw: f64, count: usize) -> Vec<CompactTripTuple> {
    (0..count)
        .map(|k| CompactTripTuple {
            route_idx: rp,
            pattern_idx: rp,
            dep_off_idx: rp,
            t0: start + k as f64 * hw,
            arr_off_idx: None,
        })
        .collect()
}

fn build_two_stop_shard(feed_id: &str, stops: Vec<FeedStopRecord>, spec: &FeedSpec) -> LoadedShard {
    let (s, h) = (spec.start_min.into(), spec.headway_min.into());
    let trips = build_linear_trips(0, s, h, spec.count as usize);
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: format!("Feed {feed_id}"),
        default_mode: spec.mode,
        allow_transfers: spec.allow_transfers,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: spec.cls,
        transfer_class: default_transfer_class(spec.mode, spec.cls),
        min_guaranteed_conn_min: 0,
        dates: make_dates(),
        calendar_end_date: None,
        stops,
        routes: vec![make_route("R1", spec.mode)],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, spec.run_min as f64]],
        weekday: trips.clone(),
        saturday: trips.clone(),
        sunday: trips,
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).unwrap_or_else(|e| panic!("build synthetic shard: {e}"))
}

fn make_edge(
    from_feed: &str,
    from_stop: &str,
    to_feed: &str,
    to_stop: &str,
    walk_min: u8,
    kind: TransferKind,
) -> TransferEdgeRecord {
    TransferEdgeRecord {
        from_feed: from_feed.to_string(),
        from_stop_id: from_stop.to_string(),
        to_feed: to_feed.to_string(),
        to_stop_id: to_stop.to_string(),
        walk_min,
        kind,
        label: None,
        transfer_type: 0,
        guaranteed: false,
    }
}

#[derive(Clone, Debug)]
struct FeedSpec {
    mode: ModeCode,
    cls: DefaultServiceClass,
    allow_transfers: bool,
    run_min: u8,
    start_min: u16,
    headway_min: u8,
    count: u8,
}

fn arb_feed_spec() -> impl Strategy<Value = FeedSpec> {
    (
        arb_mode(),
        arb_service_class(),
        any::<bool>(),
        5u8..=45u8,
        360u16..=540u16,
        10u8..=90u8,
        4u8..=12u8,
    )
        .prop_map(
            |(mode, cls, allow_transfers, run_min, start_min, headway_min, count)| FeedSpec {
                mode,
                cls,
                allow_transfers,
                run_min,
                start_min,
                headway_min,
                count,
            },
        )
}

fn arb_itinerary() -> impl Strategy<Value = Itinerary> {
    (
        300u16..=1380u16,
        1u16..=120u16,
        any::<bool>(),
        prop::option::of(0u16..=30u16),
    )
        .prop_map(|(dep, dur, is_direct, pen)| Itinerary {
            dep_min: dep as f64,
            arr_min: (dep + dur) as f64,
            is_direct,
            route_idx: Some(if is_direct { 0 } else { 1 }),
            service_tier: None,
            transfer_penalty_min: if is_direct {
                None
            } else {
                pen.map(|p| p as f64)
            },
        })
}

proptest! {
    #![proptest_config(prop_cfg())]

    #[test]
    fn prop_pareto_frontier_non_dominated_and_deterministic(
        candidates in prop::collection::vec(arb_itinerary(), 0..64),
        tier in arb_tier(),
    ) {
        let (eval1, kept1) = filter_and_score_itineraries(&candidates, tier);
        let (eval2, kept2) = filter_and_score_itineraries(&candidates, tier);

        prop_assert_eq!(&eval1, &eval2, "filter_and_score_itineraries must be deterministic");
        prop_assert_eq!(&kept1, &kept2, "kept Pareto set must be deterministic");

        // Conservation of candidate counts
        prop_assert_eq!(eval1.direct_kept + eval1.transfer_kept, kept1.len());
        prop_assert_eq!(eval1.count_raw, kept1.len());
        prop_assert_eq!(
            kept1.len() + eval1.overtaken_dropped + eval1.dur_cap_dropped,
            candidates.len()
        );

        // Per-item validity and strict non-dominated frontier order
        for it in &kept1 {
            let ea = eff_arr(it);
            prop_assert!(it.arr_min > it.dep_min, "arr ({}) must exceed dep ({})", it.arr_min, it.dep_min);
            prop_assert!(ea >= it.arr_min - 1e-9, "eff_arr ({ea}) must be >= phys_arr ({})", it.arr_min);
        }

        for pair in kept1.windows(2) {
            let prev = &pair[0];
            let next = &pair[1];
            prop_assert!(
                prev.dep_min < next.dep_min,
                "kept departures must be strictly increasing: {} vs {}",
                prev.dep_min,
                next.dep_min
            );
            prop_assert!(
                eff_arr(prev) < eff_arr(next) - 1e-6,
                "earlier departure ({} -> eff {}) must arrive strictly earlier than later ({} -> eff {})",
                prev.dep_min,
                eff_arr(prev),
                next.dep_min,
                eff_arr(next)
            );
        }
    }

    #[test]
    fn prop_multihop_two_and_three_feed_invariants(
        use_three_feeds in any::<bool>(),
        f1 in arb_feed_spec(),
        f2 in arb_feed_spec(),
        f3 in arb_feed_spec(),
        walk12 in 0u8..=35u8,
        kind12 in arb_transfer_kind(),
        walk23 in 0u8..=35u8,
        kind23 in arb_transfer_kind(),
        lat_span_milli in 10u16..=600u16,
        disable_pen in any::<bool>(),
    ) {
        let dest_lat = 40.0 + (lat_span_milli as f64 / 100.0);
        let mid_lat = 40.0 + (lat_span_milli as f64 / 200.0);
        let mid2_lat = 40.0 + (lat_span_milli as f64 * 0.75 / 100.0);

        let s1 = build_two_stop_shard(
            "feed-a",
            vec![
                make_stop("a0", "Origin A", 40.0, -74.0),
                make_stop("a1", "Hub A", mid_lat, -74.0),
            ],
            &f1,
        );

        let (s2, s3_opt, dest_feed_stops, edges) = if use_three_feeds {
            let s2 = build_two_stop_shard(
                "feed-b",
                vec![
                    make_stop("b0", "Hub B0", mid_lat, -74.0),
                    make_stop("b1", "Hub B1", mid2_lat, -74.0),
                ],
                &f2,
            );
            let s3 = build_two_stop_shard(
                "feed-c",
                vec![
                    make_stop("c0", "Hub C0", mid2_lat, -74.0),
                    make_stop("c1", "Dest C", dest_lat, -74.0),
                ],
                &f3,
            );
            let edges = vec![
                make_edge("feed-a", "a1", "feed-b", "b0", walk12, kind12),
                make_edge("feed-b", "b1", "feed-c", "c0", walk23, kind23),
            ];
            let dest_fs = vec![("feed-c".to_string(), vec!["c1".to_string()])];
            (s2, Some(s3), dest_fs, edges)
        } else {
            let s2 = build_two_stop_shard(
                "feed-b",
                vec![
                    make_stop("b0", "Hub B0", mid_lat, -74.0),
                    make_stop("b1", "Dest B", dest_lat, -74.0),
                ],
                &f2,
            );
            let edges = vec![make_edge("feed-a", "a1", "feed-b", "b0", walk12, kind12)];
            let dest_fs = vec![("feed-b".to_string(), vec!["b1".to_string()])];
            (s2, None, dest_fs, edges)
        };

        let mut shard_map: HashMap<String, &LoadedShard> = HashMap::new();
        shard_map.insert("feed-a".to_string(), &s1);
        shard_map.insert("feed-b".to_string(), &s2);
        if let Some(ref s3) = s3_opt {
            shard_map.insert("feed-c".to_string(), s3);
        }

        let feed_cls: HashMap<&str, DefaultServiceClass> = [
            ("feed-a", f1.cls),
            ("feed-b", f2.cls),
            ("feed-c", f3.cls),
        ]
        .into_iter()
        .collect();
        let feed_allow: HashMap<&str, bool> = [
            ("feed-a", f1.allow_transfers),
            ("feed-b", f2.allow_transfers),
            ("feed-c", f3.allow_transfers),
        ]
        .into_iter()
        .collect();

        let transfers = LoadedTransferGraph::from_file(&TransferGraphFile {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edges,
        });
        let orig_fs = vec![("feed-a".to_string(), vec!["a0".to_string()])];
        let orig = MultihopEndpoint {
            code: Some("ORIG"),
            slug: "orig",
            name: "Origin",
            feed_stops: &orig_fs,
        };
        let dest = MultihopEndpoint {
            code: Some("DEST"),
            slug: "dest",
            name: "Dest",
            feed_stops: &dest_feed_stops,
        };

        let res1 = evaluate_multihop_trip(&orig, &dest, &shard_map, &transfers, disable_pen);
        let res2 = evaluate_multihop_trip(&orig, &dest, &shard_map, &transfers, disable_pen);
        prop_assert_eq!(&res1, &res2, "evaluate_multihop_trip must be deterministic");

        if let Some(trip) = res1 {
            let wd = &trip.combined.weekday;
            prop_assert_eq!(wd.direct_kept + wd.transfer_kept, wd.count_raw);
            prop_assert_eq!(wd.departures_mod1440.len(), wd.count_raw);
            prop_assert_eq!(wd.h_eff.is_some(), wd.count_raw > 0);
            if let Some(h) = wd.h_eff {
                prop_assert!(h.is_finite() && h > 0.0);
            }
            if let (Some(fast), Some(med)) = (trip.fastest_dur_min, trip.median_dur_min) {
                prop_assert!(fast > 0.0 && med >= fast - 1e-6);
            }

            if let Some(ts) = &trip.transfer_summary {
                let cap = tier_max_transfers(trip.tier);
                prop_assert!(
                    (ts.max_transfers as usize) <= cap,
                    "max_transfers {} exceeds tier cap {} for {:?}",
                    ts.max_transfers,
                    cap,
                    trip.tier
                );
                prop_assert!(ts.typical_transfers <= ts.max_transfers);

                for pair in ts.representative_legs.windows(2) {
                    let prev = &pair[0];
                    let next = &pair[1];
                    let is_cross = prev.feed_id != next.feed_id;
                    if !is_cross {
                        prop_assert!(
                            feed_allow[prev.feed_id.as_str()],
                            "same-feed transfer occurred on feed {} with allow_transfers=false",
                            prev.feed_id
                        );
                    }
                    if let Some(ref jt) = prev.transfer_after {
                        let kind = jt.kind.unwrap_or(TransferKind::InStation);
                        prop_assert!(
                            walk_eligible(kind, jt.walk_min, trip.tier),
                            "walk_min {} ineligible for {:?} / {:?}",
                            jt.walk_min,
                            kind,
                            trip.tier
                        );
                        let prev_cls = feed_cls[prev.feed_id.as_str()];
                        let next_cls = feed_cls[next.feed_id.as_str()];
                        let min_gap = (jt.walk_min as f64).max(board_buffer_min(next_cls, !is_cross));
                        let max_slack = max_slack_min(prev_cls).max(max_slack_min(next_cls));
                        let total_wait = jt.walk_min as f64 + jt.wait_min_typical as f64;
                        prop_assert!(total_wait >= min_gap - 0.6, "wait {total_wait}m < {min_gap}m");
                        prop_assert!(total_wait <= min_gap + max_slack + 0.6, "wait {total_wait}m > {}m", min_gap + max_slack);
                    }
                }
            }
        }
    }

    #[test]
    fn prop_disallow_same_feed_transfers(
        f in arb_feed_spec(),
        with_walk_edge in any::<bool>(),
        walk_min in 0u8..=10u8,
    ) {
        let trips1 = build_linear_trips(0, f.start_min as f64, f.headway_min as f64, f.count as usize);
        let trips2 = build_linear_trips(1, (f.start_min as f64) + 5.0, f.headway_min as f64, f.count as usize);
        let shard = FeedScheduleShard {
            feed_id: "single-feed".to_string(),
            name: "Single Feed".to_string(),
            default_mode: f.mode,
            allow_transfers: false,
            tz_offset_min: -300,
            is_multi_timezone: false,
            default_service_class: f.cls,
            transfer_class: waitgrade_core::transfer_policy::default_transfer_class(f.mode, f.cls),
            min_guaranteed_conn_min: 0,
            dates: make_dates(),
            calendar_end_date: None,
            stops: vec![
                make_stop("s0", "Origin", 40.0, -74.0),
                make_stop("s1", "Hub", 40.1, -74.0),
                make_stop("s2", "Dest", 40.2, -74.0),
            ],
            routes: vec![make_route("R1", f.mode), make_route("R2", f.mode)],
            patterns: vec![vec![0, 1], vec![1, 2]],
            pattern_flags: None,
            offsets: vec![vec![0.0, f.run_min as f64], vec![0.0, f.run_min as f64]],
            weekday: [trips1.clone(), trips2.clone()].concat(),
            saturday: [trips1.clone(), trips2.clone()].concat(),
            sunday: [trips1, trips2].concat(),
            transfers: Vec::new(),
        };
        let loaded = LoadedShard::from_json_shard(&shard).expect("load single-feed shard");
        let mut shard_map: HashMap<String, &LoadedShard> = HashMap::new();
        shard_map.insert("single-feed".to_string(), &loaded);

        let edges = if with_walk_edge {
            vec![make_edge("single-feed", "s1", "single-feed", "s1", walk_min, TransferKind::InStation)]
        } else {
            Vec::new()
        };
        let transfers = LoadedTransferGraph::from_file(&TransferGraphFile {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edges,
        });
        let orig_fs = vec![("single-feed".to_string(), vec!["s0".to_string()])];
        let dest_fs = vec![("single-feed".to_string(), vec!["s2".to_string()])];
        let orig = MultihopEndpoint { code: Some("ORIG"), slug: "orig", name: "Origin", feed_stops: &orig_fs };
        let dest = MultihopEndpoint { code: Some("DEST"), slug: "dest", name: "Dest", feed_stops: &dest_fs };
        let res = evaluate_multihop_trip(&orig, &dest, &shard_map, &transfers, false);
        prop_assert!(res.is_none(), "allow_transfers=false must disallow same-feed transfers");
    }
}

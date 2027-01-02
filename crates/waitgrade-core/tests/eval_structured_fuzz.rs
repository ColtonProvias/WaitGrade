//! Structured fuzzing for #489: builds shards that pass load validation but have
//! unusual shapes, across one to three feeds joined by a transfer graph, and checks
//! that trip, multi-hop, and station hub evaluation never panic on them. In the WASM
//! build (`panic = "abort"`), a panic here would be a `RuntimeError: unreachable`.
#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashMap;

use proptest::prelude::*;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_trip_across_shards, HubShardEntry, TripShardEntry,
};
use waitgrade_core::shard_io::{
    write_shard_capnp, write_transfer_graph_capnp, LoadedShard, LoadedTransferGraph,
    TRANSFER_GRAPH_SCHEMA_VERSION,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    FeedTransferRecord, ModeCode, ServiceDates, TransferClass, TransferEdgeRecord,
    TransferGraphFile, TransferKind,
};

/// A pattern: stop indices (possibly empty, single-stop, or revisiting a stop), the
/// minutes between stops, dwell times, and pickup and drop-off flags (one per stop).
#[derive(Debug, Clone)]
struct PatternSpec {
    stops: Vec<usize>,
    gaps: Vec<f64>,
    dwells: Vec<f64>,
    flags: Vec<u8>,
}

/// One trip: (route index, pattern index, first departure, use arrival offsets).
type FeedTripSpec = (usize, usize, f64, bool);

#[derive(Debug, Clone)]
struct FeedSpec {
    num_stops: usize,
    num_routes: usize,
    tz_offset_min: i16,
    stop_tz: Option<Vec<i16>>,
    patterns: Vec<PatternSpec>,
    with_flags: bool,
    days: [Vec<FeedTripSpec>; 3],
    /// In-shard transfers: (from stop, to stop, transfer type, walk minutes).
    transfers: Vec<(usize, usize, u8, u8)>,
}

/// A transfer-graph edge: (from feed, from stop, to feed, to stop, walk, kind, type, guaranteed).
type EdgeSpec = (usize, usize, usize, usize, u8, u8, u8, bool);

fn pattern_spec(num_stops: usize) -> impl Strategy<Value = PatternSpec> {
    prop::collection::vec(0..num_stops, 0..=5).prop_flat_map(|stops| {
        let n = stops.len();
        (
            Just(stops),
            prop::collection::vec(0.0f64..90.0, n),
            prop::collection::vec(0.0f64..5.0, n),
            prop::collection::vec(0u8..=3, n),
        )
            .prop_map(|(stops, gaps, dwells, flags)| PatternSpec {
                stops,
                gaps,
                dwells,
                flags,
            })
    })
}

fn feed_spec() -> impl Strategy<Value = FeedSpec> {
    (
        1usize..=5,
        1usize..=2,
        -600i16..=600,
        any::<bool>(),
        any::<bool>(),
    )
        .prop_flat_map(
            |(num_stops, num_routes, tz_offset_min, multi_tz, with_flags)| {
                prop::collection::vec(pattern_spec(num_stops), 1..=3).prop_flat_map(
                    move |patterns| {
                        let np = patterns.len();
                        let trip = (0..num_routes, 0..np, 0.0f64..1600.0, any::<bool>());
                        let day = prop::collection::vec(trip, 0..=5);
                        let stop_tz = if multi_tz {
                            prop::option::of(prop::collection::vec(-600i16..=600, num_stops))
                                .boxed()
                        } else {
                            Just(None).boxed()
                        };
                        let transfers = prop::collection::vec(
                            (0..num_stops, 0..num_stops, 0u8..=3, 0u8..=15),
                            0..=3,
                        );
                        (
                            Just(patterns),
                            stop_tz,
                            [day.clone(), day.clone(), day],
                            transfers,
                        )
                            .prop_map(
                                move |(patterns, stop_tz, days, transfers)| FeedSpec {
                                    num_stops,
                                    num_routes,
                                    tz_offset_min,
                                    stop_tz,
                                    patterns,
                                    with_flags,
                                    days,
                                    transfers,
                                },
                            )
                    },
                )
            },
        )
}

fn multi_feed_spec() -> impl Strategy<Value = (Vec<FeedSpec>, Vec<EdgeSpec>)> {
    prop::collection::vec(feed_spec(), 1..=3).prop_flat_map(|feeds| {
        let nf = feeds.len();
        let edge = (
            0..nf,
            0usize..4,
            0..nf,
            0usize..4,
            0u8..=20,
            0u8..=2,
            0u8..=3,
            any::<bool>(),
        );
        (Just(feeds), prop::collection::vec(edge, 0..=6))
    })
}

fn build_feed(k: usize, spec: &FeedSpec) -> FeedScheduleShard {
    let stops = (0..spec.num_stops)
        .map(|i| FeedStopRecord {
            id: format!("s{i}"),
            code: None,
            slug: format!("f{k}-s{i}"),
            name: format!("Feed {k} Stop {i}"),
            lat: 40.0 + i as f64 * 0.05,
            lon: -74.0 + k as f64 * 0.01,
            tz_offset_min: spec.stop_tz.as_ref().map(|tz| tz[i]),
        })
        .collect();
    let routes = (0..spec.num_routes)
        .map(|j| FeedRouteRecord {
            id: format!("r{j}"),
            short_name: format!("R{j}"),
            long_name: format!("Route {j}"),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some(format!("r{j}")),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        })
        .collect();
    // Two offset tables per pattern: departures at 2p, arrivals at 2p + 1.
    let mut offsets = Vec::new();
    for p in &spec.patterns {
        let mut acc = 0.0;
        let dep: Vec<f64> = p
            .gaps
            .iter()
            .map(|g| {
                acc += g;
                acc
            })
            .collect();
        let arr: Vec<f64> = dep.iter().zip(&p.dwells).map(|(d, w)| d - w).collect();
        offsets.push(dep);
        offsets.push(arr);
    }
    let trips = |day: &[FeedTripSpec]| -> Vec<CompactTripTuple> {
        day.iter()
            .map(|&(route_idx, pattern_idx, t0, with_arr)| CompactTripTuple {
                route_idx: route_idx as u32,
                pattern_idx: pattern_idx as u32,
                dep_off_idx: (2 * pattern_idx) as u32,
                t0,
                arr_off_idx: with_arr.then_some((2 * pattern_idx + 1) as u32),
            })
            .collect()
    };
    FeedScheduleShard {
        feed_id: format!("f{k}"),
        name: format!("Feed {k}"),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: spec.tz_offset_min,
        is_multi_timezone: spec.stop_tz.is_some(),
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: TransferClass::GatedCrossAgency,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-10-14".to_string(),
            saturday: "2026-10-17".to_string(),
            sunday: "2026-10-18".to_string(),
        },
        calendar_end_date: None,
        stops,
        routes,
        patterns: spec.patterns.iter().map(|p| p.stops.clone()).collect(),
        pattern_flags: spec
            .with_flags
            .then(|| spec.patterns.iter().map(|p| p.flags.clone()).collect()),
        offsets,
        weekday: trips(&spec.days[0]),
        saturday: trips(&spec.days[1]),
        sunday: trips(&spec.days[2]),
        transfers: spec
            .transfers
            .iter()
            .map(|&(from, to, transfer_type, walk_min)| FeedTransferRecord {
                from_stop_id: format!("s{from}"),
                to_stop_id: format!("s{to}"),
                transfer_type,
                walk_min,
            })
            .collect(),
    }
}

fn build_graph(feeds: &[FeedSpec], edges: &[EdgeSpec]) -> TransferGraphFile {
    TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: edges
            .iter()
            .map(
                |&(fa, sa, fb, sb, walk_min, kind, transfer_type, guaranteed)| TransferEdgeRecord {
                    from_feed: format!("f{fa}"),
                    from_stop_id: format!("s{}", sa % feeds[fa].num_stops),
                    to_feed: format!("f{fb}"),
                    to_stop_id: format!("s{}", sb % feeds[fb].num_stops),
                    walk_min,
                    kind: match kind {
                        0 => TransferKind::InStation,
                        1 => TransferKind::SameComplex,
                        _ => TransferKind::StreetWalk,
                    },
                    label: None,
                    transfer_type,
                    guaranteed,
                },
            )
            .collect(),
    }
}

fn endpoint<'a>(slug: &'a str, feed_stops: &'a [(String, Vec<String>)]) -> MultihopEndpoint<'a> {
    MultihopEndpoint {
        code: None,
        slug,
        name: slug,
        feed_stops,
    }
}

/// Runs trip and multi-hop evaluation from stops of feed `orig.0` to stops of feed `dest.0`.
fn evaluate_pair(
    loaded: &[LoadedShard],
    shards: &HashMap<String, &LoadedShard>,
    graph: &LoadedTransferGraph,
    orig: (usize, &[String]),
    dest: (usize, &[String]),
) {
    let entries: Vec<TripShardEntry<'_>> = loaded
        .iter()
        .enumerate()
        .map(|(k, shard)| TripShardEntry {
            shard,
            orig_stop_ids: if k == orig.0 {
                orig.1.to_vec()
            } else {
                Vec::new()
            },
            dest_stop_ids: if k == dest.0 {
                dest.1.to_vec()
            } else {
                Vec::new()
            },
        })
        .collect();
    let _ = evaluate_trip_across_shards(None, "orig", "Origin", None, "dest", "Dest", &entries);
    let orig_fs = [(loaded[orig.0].feed_id.clone(), orig.1.to_vec())];
    let dest_fs = [(loaded[dest.0].feed_id.clone(), dest.1.to_vec())];
    for disable_transfer_penalty in [false, true] {
        let _ = evaluate_multihop_trip(
            &endpoint("orig", &orig_fs),
            &endpoint("dest", &dest_fs),
            shards,
            graph,
            disable_transfer_penalty,
        );
    }
}

/// Runs station hub evaluation for stops of feed `feed`, with and without limits.
fn evaluate_hub(loaded: &[LoadedShard], feed: usize, stop_ids: &[String]) {
    let hub: Vec<HubShardEntry<'_>> = loaded
        .iter()
        .enumerate()
        .map(|(k, shard)| HubShardEntry {
            shard,
            stop_ids: if k == feed {
                stop_ids.to_vec()
            } else {
                Vec::new()
            },
        })
        .collect();
    for limit in [None, Some(1)] {
        let _ = evaluate_station_hub_from_shards(
            None,
            "hub",
            "Hub",
            "Somewhere",
            None,
            None,
            &hub,
            None,
            limit,
            limit,
        );
    }
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 3000,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn prop_evaluation_never_panics_on_valid_shards(spec in multi_feed_spec()) {
        let (feeds, edges) = spec;
        let mut loaded = Vec::new();
        for (k, feed) in feeds.iter().enumerate() {
            let bytes = write_shard_capnp(&build_feed(k, feed)).expect("serialize fuzz feed");
            // Only shards that pass load validation reach evaluation in production.
            let Ok(shard) = LoadedShard::from_bytes(&bytes) else {
                return Ok(());
            };
            loaded.push(shard);
        }
        let graph_bytes =
            write_transfer_graph_capnp(&build_graph(&feeds, &edges)).expect("serialize graph");
        let Ok(graph) = LoadedTransferGraph::from_bytes(&graph_bytes) else {
            return Ok(());
        };
        let shards: HashMap<String, &LoadedShard> =
            loaded.iter().map(|s| (s.feed_id.clone(), s)).collect();
        let ids: Vec<Vec<String>> = feeds
            .iter()
            .map(|f| (0..f.num_stops).map(|i| format!("s{i}")).collect())
            .collect();
        for (ko, orig_ids) in ids.iter().enumerate() {
            for o in orig_ids {
                evaluate_hub(&loaded, ko, std::slice::from_ref(o));
                for (kd, dest_ids) in ids.iter().enumerate() {
                    for d in dest_ids {
                        let orig = (ko, std::slice::from_ref(o));
                        let dest = (kd, std::slice::from_ref(d));
                        evaluate_pair(&loaded, &shards, &graph, orig, dest);
                    }
                }
            }
            // A station served by every stop of its feed, to every stop.
            evaluate_hub(&loaded, ko, orig_ids);
            for (kd, dest_ids) in ids.iter().enumerate() {
                for d in dest_ids {
                    let dest = (kd, std::slice::from_ref(d));
                    evaluate_pair(&loaded, &shards, &graph, (ko, orig_ids.as_slice()), dest);
                }
            }
        }
    }
}

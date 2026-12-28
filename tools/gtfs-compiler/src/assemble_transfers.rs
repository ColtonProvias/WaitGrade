//! Cross-feed transfer graph construction and station trip-count aggregation
//! for the static GTFS compiler assembly stage.

use std::collections::{BTreeMap, HashMap, HashSet};

use rayon::prelude::*;
use rstar::{RTree, RTreeObject, AABB};
use waitgrade_core::headway::{haversine_km, js_round};
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::shard_io::{LoadedShard, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::types::{
    FeedScheduleShard, ModeCode, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

use crate::assemble::RegistryEntry;
use crate::config::{LoadedDataConfig, RegionId};

/// Maximum `StreetWalk` distance (meters) between two non-major local bus stops (`ModeCode::Bus`).
pub const LOCAL_BUS_WALK_CAP_M: f64 = 500.0;

/// File key under `v1/transfers/<key>.capnp.bin` holding all cross-region transfer edges.
pub const CROSS_REGION_TRANSFER_KEY: &str = "cross-region";

pub(crate) struct FeedTripCountIndex {
    stop_counts: Vec<(usize, usize, usize)>,
}

/// Pre-indexed per-stop `(weekday, saturday, sunday)` trip counts built from
/// `LoadedShard::derived`, enabling O(1) single-stop station lookups while
/// preserving exact pattern-level deduplication for multi-stop crosswalks.
pub(crate) struct ShardTripCountIndex {
    per_feed: HashMap<String, FeedTripCountIndex>,
}

impl ShardTripCountIndex {
    pub(crate) fn from_loaded_shards(loaded_shards: &HashMap<String, LoadedShard>) -> Self {
        let per_feed = loaded_shards
            .par_iter()
            .map(|(f_id, loaded)| {
                let d = &loaded.derived;
                let stop_counts = d
                    .patterns_by_stop
                    .iter()
                    .map(|pats| {
                        let (mut wd, mut sat, mut sun) = (0usize, 0usize, 0usize);
                        for &p_idx in pats {
                            wd += d.weekday_by_pat[p_idx].len();
                            sat += d.saturday_by_pat[p_idx].len();
                            sun += d.sunday_by_pat[p_idx].len();
                        }
                        (wd, sat, sun)
                    })
                    .collect();
                (f_id.clone(), FeedTripCountIndex { stop_counts })
            })
            .collect();
        Self { per_feed }
    }

    pub(crate) fn compute_station_trip_counts(
        &self,
        feed_stops: &BTreeMap<String, Vec<String>>,
        loaded_shards: &HashMap<String, LoadedShard>,
    ) -> (usize, usize) {
        let mut wd_total = 0usize;
        let mut sat_total = 0usize;
        let mut sun_total = 0usize;
        for (f_id, id_list) in feed_stops {
            let (Some(loaded), Some(feed_idx)) = (loaded_shards.get(f_id), self.per_feed.get(f_id))
            else {
                continue;
            };
            let d = &loaded.derived;
            let mut single_stop: Option<usize> = None;
            let mut multi_stops: Option<Vec<usize>> = None;
            for sid in id_list {
                let Some(&s_idx) = d.stop_idx_by_id.get(sid) else {
                    continue;
                };
                if let Some(ref mut list) = multi_stops {
                    if !list.contains(&s_idx) {
                        list.push(s_idx);
                    }
                } else if let Some(first) = single_stop {
                    if first != s_idx {
                        multi_stops = Some(vec![first, s_idx]);
                    }
                } else {
                    single_stop = Some(s_idx);
                }
            }
            if let Some(stops) = multi_stops {
                let mut seen_pats = HashSet::<usize>::new();
                for s_idx in stops {
                    for &p_idx in &d.patterns_by_stop[s_idx] {
                        if seen_pats.insert(p_idx) {
                            wd_total += d.weekday_by_pat[p_idx].len();
                            sat_total += d.saturday_by_pat[p_idx].len();
                            sun_total += d.sunday_by_pat[p_idx].len();
                        }
                    }
                }
            } else if let Some(s_idx) = single_stop {
                let (w, sa, su) = feed_idx.stop_counts[s_idx];
                wd_total += w;
                sat_total += sa;
                sun_total += su;
            }
        }
        let we_total = if sat_total.min(sun_total) == 0 {
            sat_total.max(sun_total)
        } else {
            sat_total.min(sun_total)
        };
        (wd_total, we_total)
    }
}

pub(crate) fn build_transfer_graph(
    config: &LoadedDataConfig,
    feed_shards: &HashMap<String, FeedScheduleShard>,
    loaded_shards: &HashMap<String, LoadedShard>,
    shard_stop_lookup: &HashMap<String, HashMap<String, usize>>,
    registry: &[RegistryEntry],
    feed_stop_to_slug: &HashMap<String, String>,
    idx_by_slug: &HashMap<String, usize>,
) -> TransferGraphFile {
    type EdgeKey = (String, String, String, String);
    let mut blocked = HashSet::<EdgeKey>::new();
    let mut edge_map = BTreeMap::<EdgeKey, TransferEdgeRecord>::new();

    for tr in &config.transfers {
        if tr.blocked == Some(true) {
            blocked.insert((
                tr.from_feed.clone(),
                tr.from_stop_id.clone(),
                tr.to_feed.clone(),
                tr.to_stop_id.clone(),
            ));
            if tr.bidirectional.unwrap_or(true) {
                blocked.insert((
                    tr.to_feed.clone(),
                    tr.to_stop_id.clone(),
                    tr.from_feed.clone(),
                    tr.from_stop_id.clone(),
                ));
            }
        }
    }

    // Layer 1: CUE curated overrides
    for tr in &config.transfers {
        if tr.blocked == Some(true) {
            continue;
        }
        let has_from = shard_stop_lookup
            .get(&tr.from_feed)
            .is_some_and(|m| m.contains_key(&tr.from_stop_id));
        let has_to = shard_stop_lookup
            .get(&tr.to_feed)
            .is_some_and(|m| m.contains_key(&tr.to_stop_id));
        if !has_from || !has_to {
            eprintln!(
                "[warn] Transfer override {}:{} -> {}:{} skipped (stop not found in compiled shard)",
                tr.from_feed, tr.from_stop_id, tr.to_feed, tr.to_stop_id
            );
            continue;
        }
        let fwd_key = (
            tr.from_feed.clone(),
            tr.from_stop_id.clone(),
            tr.to_feed.clone(),
            tr.to_stop_id.clone(),
        );
        edge_map.insert(
            fwd_key,
            TransferEdgeRecord {
                from_feed: tr.from_feed.clone(),
                from_stop_id: tr.from_stop_id.clone(),
                to_feed: tr.to_feed.clone(),
                to_stop_id: tr.to_stop_id.clone(),
                walk_min: tr.walk_min,
                kind: tr.kind,
                label: tr.label.clone(),
                transfer_type: tr.transfer_type.unwrap_or(0),
                guaranteed: tr.guaranteed.unwrap_or(tr.transfer_type == Some(1)),
            },
        );
        if tr.bidirectional.unwrap_or(true) {
            let rev_key = (
                tr.to_feed.clone(),
                tr.to_stop_id.clone(),
                tr.from_feed.clone(),
                tr.from_stop_id.clone(),
            );
            edge_map.insert(
                rev_key,
                TransferEdgeRecord {
                    from_feed: tr.to_feed.clone(),
                    from_stop_id: tr.to_stop_id.clone(),
                    to_feed: tr.from_feed.clone(),
                    to_stop_id: tr.from_stop_id.clone(),
                    walk_min: tr.walk_min,
                    kind: tr.kind,
                    label: tr.label.clone(),
                    transfer_type: tr.transfer_type.unwrap_or(0),
                    guaranteed: tr.guaranteed.unwrap_or(tr.transfer_type == Some(1)),
                },
            );
        }
    }

    // Layer 1.5: GTFS transfers.txt rules (transfer_type 1/2/3) stored on feed shards
    crate::gtfs_transfers::emit_gtfs_feed_transfers(
        feed_shards,
        shard_stop_lookup,
        &mut blocked,
        &mut edge_map,
    );

    // Layer 2: Co-located crosswalk station links across distinct feeds
    for entry in registry {
        if entry.feed_stops.len() < 2 {
            continue;
        }
        let mut pts: Vec<(&str, &str, f64, f64)> = Vec::new();
        for (f_id, stop_ids) in &entry.feed_stops {
            let (Some(sh), Some(stop_map)) = (feed_shards.get(f_id), shard_stop_lookup.get(f_id))
            else {
                continue;
            };
            for sid in stop_ids {
                if let Some(&st_idx) = stop_map.get(sid) {
                    let st = &sh.stops[st_idx];
                    if is_valid_coord(st.lat, st.lon) {
                        pts.push((f_id.as_str(), sid.as_str(), st.lat, st.lon));
                    }
                }
            }
        }
        for i in 0..pts.len() {
            for j in (i + 1)..pts.len() {
                if pts[i].0 == pts[j].0 {
                    continue;
                }
                let dist_m =
                    js_round(haversine_km(pts[i].2, pts[i].3, pts[j].2, pts[j].3) * 1000.0);
                let walk_min = ((2.0 + 1.3 * dist_m / 75.0).ceil() as u8).clamp(3, 15);
                for (u, v) in [(i, j), (j, i)] {
                    let key = (
                        pts[u].0.to_string(),
                        pts[u].1.to_string(),
                        pts[v].0.to_string(),
                        pts[v].1.to_string(),
                    );
                    if !blocked.contains(&key) && !edge_map.contains_key(&key) {
                        edge_map.insert(
                            key,
                            TransferEdgeRecord {
                                from_feed: pts[u].0.to_string(),
                                from_stop_id: pts[u].1.to_string(),
                                to_feed: pts[v].0.to_string(),
                                to_stop_id: pts[v].1.to_string(),
                                walk_min,
                                kind: TransferKind::SameComplex,
                                label: Some(entry.name.clone()),
                                transfer_type: 0,
                                guaranteed: false,
                            },
                        );
                    }
                }
            }
        }
    }

    // Layer 3: Deterministic R*-tree (`rstar`) walkable links across feeds, parallelized via Rayon
    struct StopPt<'a> {
        feed_id: &'a str,
        stop_id: &'a str,
        lat: f64,
        lon: f64,
        is_major: bool,
        is_local_bus: bool,
    }

    #[derive(Clone, Copy)]
    struct SpatialStopNode {
        idx: usize,
        lat: f64,
        lon: f64,
    }

    impl RTreeObject for SpatialStopNode {
        type Envelope = AABB<[f64; 2]>;

        fn envelope(&self) -> Self::Envelope {
            AABB::from_point([self.lat, self.lon])
        }
    }

    let mut feed_keys: Vec<&String> = feed_shards.keys().collect();
    feed_keys.sort();

    let mut stop_pts = Vec::<StopPt<'_>>::new();
    let mut rtree_nodes = Vec::<SpatialStopNode>::new();

    for f_id in feed_keys {
        let sh = &feed_shards[f_id];
        let ls = loaded_shards.get(f_id);
        let is_rail_hub_feed = matches!(sh.default_mode, ModeCode::Rail | ModeCode::Hsr);
        let bus_only_stops = compute_bus_only_stops(sh);
        for (st_idx, st) in sh.stops.iter().enumerate() {
            if !is_valid_coord(st.lat, st.lon) {
                continue;
            }
            let key = format!("{f_id}:{}", st.id);
            let is_feat = feed_stop_to_slug
                .get(&key)
                .and_then(|sl| idx_by_slug.get(sl))
                .is_some_and(|&ri| registry[ri].is_featured);
            let is_hub_stop = is_rail_hub_feed
                && ls.is_some_and(|loaded| {
                    loaded.derived.is_terminus[st_idx]
                        || loaded.derived.hub_transfer_penalty[st_idx] >= 5
                });
            let is_major = is_feat || is_hub_stop;
            let is_local_bus = !is_major && bus_only_stops[st_idx];

            let pt_idx = stop_pts.len();
            stop_pts.push(StopPt {
                feed_id: f_id.as_str(),
                stop_id: st.id.as_str(),
                lat: st.lat,
                lon: st.lon,
                is_major,
                is_local_bus,
            });
            rtree_nodes.push(SpatialStopNode {
                idx: pt_idx,
                lat: st.lat,
                lon: st.lon,
            });
        }
    }

    let rtree = RTree::bulk_load(rtree_nodes);

    let layer3_edges: Vec<TransferEdgeRecord> = (0..stop_pts.len())
        .into_par_iter()
        .flat_map_iter(|i| {
            let p_i = &stop_pts[i];
            // Non-major stops require walk_min <= 15 (dist <= 750 m); both-major allows <= 25 (<= 1327 m).
            let search_km = if p_i.is_major { 2.05 } else { 0.8 };
            let dlat = search_km / 110.574;
            let dlon = search_km / (111.320 * p_i.lat.to_radians().cos().abs().max(0.01));
            let env = AABB::from_corners(
                [p_i.lat - dlat, p_i.lon - dlon],
                [p_i.lat + dlat, p_i.lon + dlon],
            );
            let mut local = Vec::new();
            for node in rtree.locate_in_envelope(env) {
                let j = node.idx;
                if j <= i {
                    continue;
                }
                let p_j = &stop_pts[j];
                if p_i.feed_id == p_j.feed_id {
                    continue;
                }
                let km = haversine_km(p_i.lat, p_i.lon, p_j.lat, p_j.lon);
                if km > 2.0 {
                    continue;
                }
                let dist_m = km * 1000.0;
                if p_i.is_local_bus && p_j.is_local_bus && dist_m > LOCAL_BUS_WALK_CAP_M {
                    continue;
                }
                let walk_min = (2.0 + 1.3 * dist_m / 75.0).ceil() as u8;
                let both_major = p_i.is_major && p_j.is_major;
                if !((both_major && walk_min <= 25) || walk_min <= 15) {
                    continue;
                }
                let kind = if dist_m <= 120.0 {
                    TransferKind::SameComplex
                } else {
                    TransferKind::StreetWalk
                };
                for (u, v) in [(p_i, p_j), (p_j, p_i)] {
                    let key = (
                        u.feed_id.to_string(),
                        u.stop_id.to_string(),
                        v.feed_id.to_string(),
                        v.stop_id.to_string(),
                    );
                    if !blocked.contains(&key) && !edge_map.contains_key(&key) {
                        local.push(TransferEdgeRecord {
                            from_feed: u.feed_id.to_string(),
                            from_stop_id: u.stop_id.to_string(),
                            to_feed: v.feed_id.to_string(),
                            to_stop_id: v.stop_id.to_string(),
                            walk_min,
                            kind,
                            label: None,
                            transfer_type: 0,
                            guaranteed: false,
                        });
                    }
                }
            }
            local
        })
        .collect();

    for edge in layer3_edges {
        let key = (
            edge.from_feed.clone(),
            edge.from_stop_id.clone(),
            edge.to_feed.clone(),
            edge.to_stop_id.clone(),
        );
        edge_map.entry(key).or_insert(edge);
    }

    TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: edge_map.into_values().collect(),
    }
}

fn compute_bus_only_stops(sh: &FeedScheduleShard) -> Vec<bool> {
    if sh.stops.is_empty() {
        return Vec::new();
    }
    if sh.routes.is_empty() {
        return vec![sh.default_mode == ModeCode::Bus; sh.stops.len()];
    }
    if sh.routes.iter().all(|r| r.mode == ModeCode::Bus) {
        return vec![true; sh.stops.len()];
    }
    if sh.routes.iter().all(|r| r.mode != ModeCode::Bus) {
        return vec![false; sh.stops.len()];
    }
    let mut has_bus = vec![false; sh.stops.len()];
    let mut has_non_bus = vec![false; sh.stops.len()];
    for tr in sh
        .weekday
        .iter()
        .chain(sh.saturday.iter())
        .chain(sh.sunday.iter())
    {
        let Some(rm) = sh.routes.get(tr.route_idx as usize) else {
            continue;
        };
        let Some(pat) = sh.patterns.get(tr.pattern_idx as usize) else {
            continue;
        };
        let is_bus = rm.mode == ModeCode::Bus;
        for &s_idx in pat {
            if s_idx < sh.stops.len() {
                if is_bus {
                    has_bus[s_idx] = true;
                } else {
                    has_non_bus[s_idx] = true;
                }
            }
        }
    }
    (0..sh.stops.len())
        .map(|i| {
            if has_non_bus[i] {
                false
            } else if has_bus[i] {
                true
            } else {
                sh.default_mode == ModeCode::Bus
            }
        })
        .collect()
}

/// Partitions a deterministically sorted `TransferGraphFile` into per-region intra-region
/// graphs (`v1/transfers/<region>.capnp.bin`) and a cross-region bridge graph
/// (`v1/transfers/cross-region.capnp.bin`). Only non-empty partitions are emitted.
pub(crate) fn partition_transfer_graph_by_region(
    graph: &TransferGraphFile,
    feed_regions: &HashMap<&str, &RegionId>,
) -> BTreeMap<String, TransferGraphFile> {
    let mut grouped = BTreeMap::<String, Vec<TransferEdgeRecord>>::new();
    for edge in &graph.edges {
        let key = match (
            feed_regions.get(edge.from_feed.as_str()),
            feed_regions.get(edge.to_feed.as_str()),
        ) {
            (Some(r_from), Some(r_to)) if r_from == r_to => r_from.as_str().to_string(),
            _ => CROSS_REGION_TRANSFER_KEY.to_string(),
        };
        grouped.entry(key).or_default().push(edge.clone());
    }
    grouped
        .into_iter()
        .filter(|(_, edges)| !edges.is_empty())
        .map(|(key, edges)| {
            (
                key,
                TransferGraphFile {
                    schema_version: graph.schema_version,
                    edges,
                },
            )
        })
        .collect()
}

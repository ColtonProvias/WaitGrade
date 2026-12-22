//! Cross-feed transfer graph construction and station trip-count aggregation
//! for the static GTFS compiler assembly stage.

use std::collections::{BTreeMap, HashMap, HashSet};

use waitgrade_core::headway::{haversine_km, js_round};
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::shard_io::{LoadedShard, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::types::{
    FeedScheduleShard, ModeCode, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

use crate::assemble::RegistryEntry;
use crate::config::LoadedDataConfig;

pub(crate) fn compute_station_trip_counts(
    feed_stops: &BTreeMap<String, Vec<String>>,
    shards: &HashMap<String, FeedScheduleShard>,
) -> (usize, usize) {
    let mut wd_total = 0usize;
    let mut sat_total = 0usize;
    let mut sun_total = 0usize;
    for (f_id, id_list) in feed_stops {
        let Some(sh) = shards.get(f_id) else {
            continue;
        };
        let id_set: HashSet<&str> = id_list.iter().map(String::as_str).collect();
        let stop_idx_set: HashSet<usize> = sh
            .stops
            .iter()
            .enumerate()
            .filter(|(_, s)| id_set.contains(s.id.as_str()))
            .map(|(i, _)| i)
            .collect();
        if stop_idx_set.is_empty() {
            continue;
        }
        let pat_match: HashSet<u16> = sh
            .patterns
            .iter()
            .enumerate()
            .filter(|(_, pat)| pat.iter().any(|s_idx| stop_idx_set.contains(s_idx)))
            .map(|(p_idx, _)| p_idx as u16)
            .collect();
        for tr in &sh.weekday {
            if pat_match.contains(&tr.pattern_idx) {
                wd_total += 1;
            }
        }
        for tr in &sh.saturday {
            if pat_match.contains(&tr.pattern_idx) {
                sat_total += 1;
            }
        }
        for tr in &sh.sunday {
            if pat_match.contains(&tr.pattern_idx) {
                sun_total += 1;
            }
        }
    }
    let we_total = if sat_total.min(sun_total) == 0 {
        sat_total.max(sun_total)
    } else {
        sat_total.min(sun_total)
    };
    (wd_total, we_total)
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

    // Layer 3: Deterministic spatial-grid walkable links across feeds
    struct StopPt<'a> {
        feed_id: &'a str,
        stop_id: &'a str,
        lat: f64,
        lon: f64,
        is_major: bool,
    }
    let mut feed_keys: Vec<&String> = feed_shards.keys().collect();
    feed_keys.sort();

    let mut stop_pts = Vec::<StopPt<'_>>::new();
    let mut grid = HashMap::<(i32, i32), Vec<usize>>::new();
    let cell_deg = 0.02_f64;

    for f_id in feed_keys {
        let sh = &feed_shards[f_id];
        let ls = loaded_shards.get(f_id);
        let is_rail_hub_feed = matches!(sh.default_mode, ModeCode::Rail | ModeCode::Hsr);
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

            let pt_idx = stop_pts.len();
            let clat = (st.lat / cell_deg).floor() as i32;
            let clon = (st.lon / cell_deg).floor() as i32;
            stop_pts.push(StopPt {
                feed_id: f_id.as_str(),
                stop_id: st.id.as_str(),
                lat: st.lat,
                lon: st.lon,
                is_major,
            });
            grid.entry((clat, clon)).or_default().push(pt_idx);
        }
    }

    for i in 0..stop_pts.len() {
        let p_i = &stop_pts[i];
        let clat = (p_i.lat / cell_deg).floor() as i32;
        let clon = (p_i.lon / cell_deg).floor() as i32;
        for dlat in -1..=1 {
            for dlon in -1..=1 {
                let Some(bucket) = grid.get(&(clat + dlat, clon + dlon)) else {
                    continue;
                };
                for &j in bucket {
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
                            edge_map.insert(
                                key,
                                TransferEdgeRecord {
                                    from_feed: u.feed_id.to_string(),
                                    from_stop_id: u.stop_id.to_string(),
                                    to_feed: v.feed_id.to_string(),
                                    to_stop_id: v.stop_id.to_string(),
                                    walk_min,
                                    kind,
                                    label: None,
                                    transfer_type: 0,
                                    guaranteed: false,
                                },
                            );
                        }
                    }
                }
            }
        }
    }

    TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: edge_map.into_values().collect(),
    }
}

//! Opposite-side bus stop pairing with strict directional, route, bearing,
//! name-stem, and protected-stop guardrails.

use std::collections::{HashMap, HashSet};

use rstar::{RTree, RTreeObject, AABB};
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::types::ModeCode;

use crate::bus_stop_names::{
    names_compatible, normalize_bus_stop_name, strip_bus_directional_display_suffix,
    NormalizedStopName,
};
use crate::config::FeedDataConfig;
use crate::gtfs::{GtfsFeed, RouteFilter};

const MIN_BEARING_SEPARATION_DEG: f64 = 120.0;
const MIN_BEARING_DIST_METERS: f64 = 1.0;
// Mean Earth radius in meters, matching `waitgrade_core::headway::haversine_km` (6371.0088 km).
const EARTH_MEAN_RADIUS_M: f64 = 6_371_008.8;

#[derive(Clone, Copy, Debug)]
struct SpatialBusStop {
    idx: usize,
    lat: f64,
    lon: f64,
}

impl RTreeObject for SpatialBusStop {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_point([self.lat, self.lon])
    }
}

struct EligibleStop {
    cid: String,
    lat: f64,
    lon: f64,
    norm_name: NormalizedStopName,
}

// Builds a pole-safe, haversine-exact query AABB (split across +/-180 deg when needed).
// `max_m * 1.001 + 1.0` guards against floating-point rounding at exact distance boundaries;
// `cos_bound` uses the pole-ward edge `max_abs_lat` with `half_rad = search_m / (2 * R)`
// so high-latitude diagonal pairs are never clipped by latitude shear or pole singularities.
fn for_each_search_envelope(lat: f64, lon: f64, max_m: f64, mut visit: impl FnMut(AABB<[f64; 2]>)) {
    let search_m = max_m * 1.001 + 1.0;
    let dlat = (search_m / EARTH_MEAN_RADIUS_M).to_degrees();
    let lat_min = (lat - dlat).max(-90.0);
    let lat_max = (lat + dlat).min(90.0);
    let max_abs_lat = (lat.abs() + dlat).min(90.0);
    let cos_bound = max_abs_lat.to_radians().cos().abs();
    let half_rad = search_m / (2.0 * EARTH_MEAN_RADIUS_M);
    let dlon = if half_rad >= std::f64::consts::FRAC_PI_2 || cos_bound <= 1e-12 {
        180.0
    } else {
        let ratio = half_rad.sin() / cos_bound;
        if ratio >= 1.0 {
            180.0
        } else {
            2.0 * ratio.asin().to_degrees()
        }
    };
    if dlon >= 180.0 {
        visit(AABB::from_corners([lat_min, -180.0], [lat_max, 180.0]));
        return;
    }
    let (lo, hi) = (lon - dlon, lon + dlon);
    if lo < -180.0 {
        visit(AABB::from_corners([lat_min, lo + 360.0], [lat_max, 180.0]));
        visit(AABB::from_corners([lat_min, -180.0], [lat_max, hi]));
    } else if hi > 180.0 {
        visit(AABB::from_corners([lat_min, lo], [lat_max, 180.0]));
        visit(AABB::from_corners([lat_min, -180.0], [lat_max, hi - 360.0]));
    } else {
        visit(AABB::from_corners([lat_min, lo], [lat_max, hi]));
    }
}

/// Returns the set of canonical stop IDs served exclusively by `ModeCode::Bus`
/// routes when `frequent_buses.enabled` is true; empty otherwise.
pub fn bus_only_stops_if_enabled(feed: &GtfsFeed, cfg: &FeedDataConfig) -> HashSet<String> {
    if !cfg.frequent_buses.as_ref().is_some_and(|fb| fb.enabled) {
        return HashSet::new();
    }
    let filter = RouteFilter::from_feed_config(cfg);
    bus_only_stops(feed, cfg.mode, &filter)
}

/// Returns canonical stop IDs served by at least one `ModeCode::Bus` route and
/// zero non-bus routes.
pub fn bus_only_stops(
    feed: &GtfsFeed,
    fallback_mode: ModeCode,
    filter: &RouteFilter,
) -> HashSet<String> {
    let mut has_bus = HashSet::<&str>::new();
    let mut has_non_bus = HashSet::<&str>::new();
    for (tid, t) in &feed.trips {
        let Some(stops) = feed.trip_stops.get(tid) else {
            continue;
        };
        if stops.len() < 2 {
            continue;
        }
        let mode = feed
            .routes
            .get(&t.route_id)
            .map(|rm| {
                filter.resolve_mode(&rm.route_id, &rm.short_name, &rm.route_type, fallback_mode)
            })
            .unwrap_or(fallback_mode);
        let target = if mode == ModeCode::Bus {
            &mut has_bus
        } else {
            &mut has_non_bus
        };
        for st in stops {
            target.insert(st.canon_id.as_str());
        }
    }
    has_bus
        .into_iter()
        .filter(|cid| !has_non_bus.contains(cid))
        .map(str::to_string)
        .collect()
}

fn forward_bearing_deg(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> Option<f64> {
    if haversine_km(lat1, lon1, lat2, lon2) * 1000.0 < MIN_BEARING_DIST_METERS {
        return None;
    }
    let p1 = lat1.to_radians();
    let p2 = lat2.to_radians();
    let dl = (lon2 - lon1).to_radians();
    let y = dl.sin() * p2.cos();
    let x = p1.cos() * p2.sin() - p1.sin() * p2.cos() * dl.cos();
    let deg = y.atan2(x).to_degrees();
    Some((deg + 360.0) % 360.0)
}

fn mean_bearing_deg(samples: &[f64]) -> Option<f64> {
    if samples.is_empty() {
        return None;
    }
    let mut sum_sin = 0.0f64;
    let mut sum_cos = 0.0f64;
    for &deg in samples {
        let rad = deg.to_radians();
        sum_sin += rad.sin();
        sum_cos += rad.cos();
    }
    let norm = (sum_sin * sum_sin + sum_cos * sum_cos).sqrt() / samples.len() as f64;
    if norm < 0.1 {
        return None;
    }
    Some((sum_sin.atan2(sum_cos).to_degrees() + 360.0) % 360.0)
}

fn angular_separation_deg(a: f64, b: f64) -> f64 {
    let diff = (a - b).abs() % 360.0;
    diff.min(360.0 - diff)
}

#[derive(Default)]
struct StopRouteInfo {
    trip_count: usize,
    // route_id -> direction_id -> bearing samples
    routes: HashMap<String, HashMap<String, Vec<f64>>>,
}

fn shared_opposite_route_ok(a: &StopRouteInfo, b: &StopRouteInfo) -> bool {
    for (rid, a_dirs) in &a.routes {
        let Some(b_dirs) = b.routes.get(rid) else {
            continue;
        };
        if a_dirs.is_empty() || b_dirs.is_empty() {
            continue;
        }
        // Disjoint direction_ids on this shared route.
        if a_dirs.keys().any(|d| b_dirs.contains_key(d)) {
            continue;
        }
        let mut a_bearings: Vec<f64> = a_dirs
            .values()
            .filter_map(|samples| mean_bearing_deg(samples))
            .collect();
        let mut b_bearings: Vec<f64> = b_dirs
            .values()
            .filter_map(|samples| mean_bearing_deg(samples))
            .collect();
        if a_bearings.is_empty() || b_bearings.is_empty() {
            return true;
        }
        a_bearings.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
        b_bearings.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
        let ok = a_bearings.iter().any(|&ba| {
            b_bearings
                .iter()
                .any(|&bb| angular_separation_deg(ba, bb) >= MIN_BEARING_SEPARATION_DEG)
        });
        if ok {
            return true;
        }
    }
    false
}

/// Pairs opposite-side bus-only stops deterministically (1-to-1 greedy matching)
/// while never modifying rail/BRT/ferry or `stop_merges`-protected stops.
pub fn pair_opposite_side_bus_stops(
    feed: &mut GtfsFeed,
    cfg: &FeedDataConfig,
    filter: &RouteFilter,
) -> usize {
    let Some(fb) = cfg.frequent_buses.as_ref() else {
        return 0;
    };
    if !fb.enabled || fb.opposite_side_pair_max_meters <= 0.0 {
        return 0;
    }
    let max_m = fb.opposite_side_pair_max_meters;

    let mut protected = HashSet::<String>::new();
    if let Some(merges) = &cfg.stop_merges {
        for rule in merges {
            protected.insert(rule.target.clone());
            if let Some(mapped) = feed.stop_to_canon.get(&rule.target) {
                protected.insert(mapped.clone());
            }
            for alias in &rule.aliases {
                protected.insert(alias.clone());
                if let Some(mapped) = feed.stop_to_canon.get(alias) {
                    protected.insert(mapped.clone());
                }
            }
        }
    }

    let mut stop_info: HashMap<String, StopRouteInfo> = HashMap::new();
    for (tid, t) in &feed.trips {
        let Some(stops) = feed.trip_stops.get(tid) else {
            continue;
        };
        if stops.len() < 2 {
            continue;
        }
        let mode = feed
            .routes
            .get(&t.route_id)
            .map(|rm| filter.resolve_mode(&rm.route_id, &rm.short_name, &rm.route_type, cfg.mode))
            .unwrap_or(cfg.mode);
        if mode != ModeCode::Bus {
            for st in stops {
                protected.insert(st.canon_id.clone());
            }
            continue;
        }
        let dir = t.direction_id.trim();
        let mut seen = HashSet::<&str>::new();
        for (i, st) in stops.iter().enumerate() {
            let entry = stop_info.entry(st.canon_id.clone()).or_default();
            if seen.insert(st.canon_id.as_str()) {
                entry.trip_count += 1;
            }
            let samples = entry
                .routes
                .entry(t.route_id.clone())
                .or_default()
                .entry(dir.to_string())
                .or_default();
            if let Some(cur_meta) = feed.canonical_meta.get(&st.canon_id) {
                let bearing = if i + 1 < stops.len() {
                    feed.canonical_meta
                        .get(&stops[i + 1].canon_id)
                        .and_then(|nxt| {
                            forward_bearing_deg(cur_meta.lat, cur_meta.lon, nxt.lat, nxt.lon)
                        })
                } else if i > 0 {
                    feed.canonical_meta
                        .get(&stops[i - 1].canon_id)
                        .and_then(|prev| {
                            forward_bearing_deg(prev.lat, prev.lon, cur_meta.lat, cur_meta.lon)
                        })
                } else {
                    None
                };
                if let Some(b) = bearing {
                    samples.push(b);
                }
            }
        }
    }

    let mut eligible: Vec<EligibleStop> = stop_info
        .keys()
        .filter(|cid| !protected.contains(*cid))
        .filter_map(|cid| {
            let meta = feed.canonical_meta.get(cid)?;
            if !is_valid_coord(meta.lat, meta.lon) {
                return None;
            }
            Some(EligibleStop {
                cid: cid.clone(),
                lat: meta.lat,
                lon: meta.lon,
                norm_name: normalize_bus_stop_name(&meta.name),
            })
        })
        .collect();
    eligible.sort_by(|a, b| a.cid.cmp(&b.cid));
    if eligible.len() < 2 {
        return 0;
    }

    let nodes: Vec<SpatialBusStop> = eligible
        .iter()
        .enumerate()
        .map(|(idx, s)| SpatialBusStop {
            idx,
            lat: s.lat,
            lon: s.lon,
        })
        .collect();
    let tree = RTree::bulk_load(nodes);

    let mut candidates: Vec<(i64, String, String)> = Vec::new();
    for (i, stop_a) in eligible.iter().enumerate() {
        let Some(info_a) = stop_info.get(&stop_a.cid) else {
            continue;
        };
        for_each_search_envelope(stop_a.lat, stop_a.lon, max_m, |env| {
            for node in tree.locate_in_envelope(env) {
                let j = node.idx;
                if j <= i {
                    continue;
                }
                let stop_b = &eligible[j];
                let dist_m = haversine_km(stop_a.lat, stop_a.lon, stop_b.lat, stop_b.lon) * 1000.0;
                if dist_m > max_m {
                    continue;
                }
                let Some(info_b) = stop_info.get(&stop_b.cid) else {
                    continue;
                };
                if !shared_opposite_route_ok(info_a, info_b)
                    || !names_compatible(&stop_a.norm_name, &stop_b.norm_name, dist_m)
                {
                    continue;
                }
                let dist_key = (dist_m * 10.0).round() as i64;
                candidates.push((dist_key, stop_a.cid.clone(), stop_b.cid.clone()));
            }
        });
    }

    candidates.sort();
    candidates.dedup();
    let mut paired = HashSet::<String>::new();
    let mut remap = HashMap::<String, String>::new();
    let mut display_names = HashMap::<String, String>::new();
    let mut merged_pairs = 0usize;

    for (_, a, b) in candidates {
        if paired.contains(&a) || paired.contains(&b) {
            continue;
        }
        paired.insert(a.clone());
        paired.insert(b.clone());
        let cnt_a = stop_info.get(&a).map(|s| s.trip_count).unwrap_or(0);
        let cnt_b = stop_info.get(&b).map(|s| s.trip_count).unwrap_or(0);
        let (rep, alias) = if cnt_a > cnt_b
            || (cnt_a == cnt_b
                && (a.to_ascii_lowercase(), a.as_str()) <= (b.to_ascii_lowercase(), b.as_str()))
        {
            (a, b)
        } else {
            (b, a)
        };
        remap.insert(alias, rep.clone());
        if let Some(meta) = feed.canonical_meta.get(&rep) {
            let clean = strip_bus_directional_display_suffix(&meta.name);
            if !clean.is_empty() && clean != meta.name {
                display_names.insert(rep, clean);
            }
        }
        merged_pairs += 1;
    }

    if !remap.is_empty() {
        feed.apply_stop_canonical_map(&remap, Some(&display_names));
    }
    merged_pairs
}

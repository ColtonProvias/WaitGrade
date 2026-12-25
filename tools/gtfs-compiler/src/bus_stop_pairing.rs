//! Opposite-side bus stop pairing with strict directional, route, bearing,
//! name-stem, and protected-stop guardrails.

use std::collections::{HashMap, HashSet};

use waitgrade_core::headway::haversine_km;
use waitgrade_core::types::ModeCode;

use crate::config::FeedDataConfig;
use crate::gtfs::{strip_directional_platform_display_suffix, GtfsFeed, RouteFilter};

const MIN_BEARING_SEPARATION_DEG: f64 = 120.0;
const JACCARD_PAIR_MAX_METERS: f64 = 50.0;
const JACCARD_MIN_SCORE: f64 = 0.5;
const MIN_BEARING_DIST_METERS: f64 = 1.0;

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

#[derive(Clone, Debug)]
struct NormalizedStopName {
    stem: String,
    intersection_pair: Option<(String, String)>,
    tokens: HashSet<String>,
}

fn is_directional_or_side_word(tok: &str) -> bool {
    matches!(
        tok,
        "nb" | "sb"
            | "eb"
            | "wb"
            | "northbound"
            | "southbound"
            | "eastbound"
            | "westbound"
            | "fs"
            | "ns"
            | "opp"
            | "opposite"
            | "inbound"
            | "outbound"
            | "ib"
            | "ob"
    )
}

fn clean_segment_tokens(raw: &str) -> Vec<String> {
    let spaced: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect();
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let mut out = Vec::with_capacity(words.len());
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        if (w == "far" || w == "near") && words.get(i + 1) == Some(&"side") {
            i += 2;
            continue;
        }
        if (w == "bay" || w == "stop" || w == "platform")
            && words.get(i + 1).is_some_and(|n| {
                !n.is_empty() && n.len() <= 3 && n.chars().any(|c| c.is_ascii_digit())
            })
        {
            i += 2;
            continue;
        }
        if is_directional_or_side_word(w) {
            i += 1;
            continue;
        }
        out.push(w.to_string());
        i += 1;
    }
    out
}

fn split_intersection_parts(raw: &str) -> Option<(String, String)> {
    let lower = raw.to_ascii_lowercase();
    let parts: Vec<&str> = if lower.contains('&') {
        lower.split('&').collect()
    } else if lower.contains('/') {
        lower.split('/').collect()
    } else if lower.contains(" at ") {
        lower.split(" at ").collect()
    } else if lower.contains(" and ") {
        lower.split(" and ").collect()
    } else {
        return None;
    };
    if parts.len() != 2 {
        return None;
    }
    let a = clean_segment_tokens(parts[0]).join(" ");
    let b = clean_segment_tokens(parts[1]).join(" ");
    if a.is_empty() || b.is_empty() {
        return None;
    }
    if a <= b {
        Some((a, b))
    } else {
        Some((b, a))
    }
}

fn normalize_bus_stop_name(raw: &str) -> NormalizedStopName {
    let intersection_pair = split_intersection_parts(raw);
    let tokens_vec = clean_segment_tokens(raw)
        .into_iter()
        .filter(|t| t != "at" && t != "and")
        .collect::<Vec<_>>();
    let stem = tokens_vec.join(" ");
    let tokens: HashSet<String> = tokens_vec.into_iter().collect();
    NormalizedStopName {
        stem,
        intersection_pair,
        tokens,
    }
}

fn token_jaccard(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count();
    let union = a.union(b).count();
    if union == 0 {
        0.0
    } else {
        inter as f64 / union as f64
    }
}

fn names_compatible(a: &NormalizedStopName, b: &NormalizedStopName, dist_m: f64) -> bool {
    if a.stem.is_empty() || b.stem.is_empty() {
        return true;
    }
    if a.stem == b.stem {
        return true;
    }
    if a.intersection_pair.is_some() && a.intersection_pair == b.intersection_pair {
        return true;
    }
    dist_m <= JACCARD_PAIR_MAX_METERS && token_jaccard(&a.tokens, &b.tokens) >= JACCARD_MIN_SCORE
}

fn strip_bus_directional_display_suffix(raw: &str) -> String {
    if let Some(stripped) = strip_directional_platform_display_suffix(raw) {
        return stripped;
    }
    let mut trimmed = raw.trim().to_string();
    for suffix in [
        " (NB)",
        " (SB)",
        " (EB)",
        " (WB)",
        " (Northbound)",
        " (Southbound)",
        " (Eastbound)",
        " (Westbound)",
        " (IB)",
        " (OB)",
        " (Inbound)",
        " (Outbound)",
        " (FS)",
        " (NS)",
        " (Far Side)",
        " (Near Side)",
        " NB",
        " SB",
        " EB",
        " WB",
        " Northbound",
        " Southbound",
        " Eastbound",
        " Westbound",
        " Inbound",
        " Outbound",
        " IB",
        " OB",
        " FS",
        " NS",
    ] {
        if let Some(cut) = trimmed.len().checked_sub(suffix.len()) {
            if cut > 0
                && trimmed
                    .get(cut..)
                    .is_some_and(|tail| tail.eq_ignore_ascii_case(suffix))
            {
                trimmed.truncate(cut);
                trimmed = trimmed.trim().trim_end_matches('-').trim().to_string();
                break;
            }
        }
    }
    trimmed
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

    let mut eligible_ids: Vec<String> = stop_info
        .keys()
        .filter(|cid| !protected.contains(*cid) && feed.canonical_meta.contains_key(*cid))
        .cloned()
        .collect();
    eligible_ids.sort();
    if eligible_ids.len() < 2 {
        return 0;
    }

    let mut norm_names: HashMap<String, NormalizedStopName> =
        HashMap::with_capacity(eligible_ids.len());
    for cid in &eligible_ids {
        if let Some(meta) = feed.canonical_meta.get(cid) {
            norm_names.insert(cid.clone(), normalize_bus_stop_name(&meta.name));
        }
    }

    // Spatial bucket index (~max_m cell height in degrees).
    let cell_deg = (max_m / 111_000.0).max(0.0005);
    let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    let mut coords: Vec<(f64, f64)> = Vec::with_capacity(eligible_ids.len());
    for (idx, cid) in eligible_ids.iter().enumerate() {
        let Some(meta) = feed.canonical_meta.get(cid) else {
            coords.push((0.0, 0.0));
            continue;
        };
        coords.push((meta.lat, meta.lon));
        let lat_bin = (meta.lat / cell_deg).floor() as i64;
        let cos_lat = meta.lat.to_radians().cos().abs().max(0.1);
        let lon_bin = (meta.lon * cos_lat / cell_deg).floor() as i64;
        grid.entry((lat_bin, lon_bin)).or_default().push(idx);
    }

    let mut candidates: Vec<(i64, String, String)> = Vec::new();
    for (i, cid_a) in eligible_ids.iter().enumerate() {
        let (lat_a, lon_a) = coords[i];
        let lat_bin = (lat_a / cell_deg).floor() as i64;
        let cos_lat = lat_a.to_radians().cos().abs().max(0.1);
        let lon_bin = (lon_a * cos_lat / cell_deg).floor() as i64;
        let Some(info_a) = stop_info.get(cid_a) else {
            continue;
        };
        let Some(name_a) = norm_names.get(cid_a) else {
            continue;
        };
        for dlat in -1..=1 {
            for dlon in -1..=1 {
                let Some(bucket) = grid.get(&(lat_bin + dlat, lon_bin + dlon)) else {
                    continue;
                };
                for &j in bucket {
                    if j <= i {
                        continue;
                    }
                    let cid_b = &eligible_ids[j];
                    let (lat_b, lon_b) = coords[j];
                    let dist_m = haversine_km(lat_a, lon_a, lat_b, lon_b) * 1000.0;
                    if dist_m > max_m {
                        continue;
                    }
                    let Some(info_b) = stop_info.get(cid_b) else {
                        continue;
                    };
                    if !shared_opposite_route_ok(info_a, info_b) {
                        continue;
                    }
                    let Some(name_b) = norm_names.get(cid_b) else {
                        continue;
                    };
                    if !names_compatible(name_a, name_b, dist_m) {
                        continue;
                    }
                    let dist_key = (dist_m * 10.0).round() as i64;
                    candidates.push((dist_key, cid_a.clone(), cid_b.clone()));
                }
            }
        }
    }

    candidates.sort();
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

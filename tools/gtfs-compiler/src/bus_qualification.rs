//! Objective post-calendar frequent-bus route qualification.

use std::collections::{HashMap, HashSet};

use crate::bus_stop_pairing::pair_opposite_side_bus_stops;
use crate::config::FeedDataConfig;
use crate::gtfs::{
    apply_feed_normalization, GtfsFeed, RepresentativeDatesMap, RepresentativeDayInfo, RouteFilter,
};

const SECONDARY_DIRECTION_MIN_RATIO_NUM: usize = 1;
const SECONDARY_DIRECTION_MIN_RATIO_DEN: usize = 10;
const MIN_DAYTIME_SPAN_FRACTION: f64 = 0.5;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FrequentBusTelemetry {
    pub candidate_routes: usize,
    pub qualified_routes: usize,
    pub pruned_routes: usize,
    pub paired_stops: usize,
}

impl RouteFilter {
    pub fn from_feed_config(cfg: &FeedDataConfig) -> Self {
        let to_set = |o: Option<&Vec<String>>| {
            o.map(|l| l.iter().map(|s| s.trim().to_string()).collect())
                .unwrap_or_default()
        };
        let to_pfx = |o: Option<&Vec<String>>| {
            o.map(|l| {
                l.iter()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default()
        };
        Self {
            rail_only: cfg.rail_only,
            exclude_route_types: cfg
                .exclude_route_types
                .as_ref()
                .map(|l| l.iter().map(|s| s.trim().to_string()).collect()),
            include_route_ids: to_set(cfg.include_route_ids.as_ref()),
            include_route_short_names: to_set(cfg.include_route_short_names.as_ref()),
            brt_route_ids: to_set(cfg.brt_route_ids.as_ref()),
            brt_route_id_prefixes: to_pfx(cfg.brt_route_id_prefixes.as_ref()),
            brt_route_short_names: to_set(cfg.brt_route_short_names.as_ref()),
            frequent_bus_config: cfg.frequent_buses.clone().filter(|fb| fb.enabled),
        }
    }

    pub fn is_candidate_bus_route(&self, route_id: &str, short_name: &str, rt: &str) -> bool {
        self.frequent_bus_config.is_some()
            && !self.is_force_included(route_id, short_name)
            && !self
                .exclude_route_types
                .as_ref()
                .is_some_and(|e| e.contains(rt.trim()))
            && Self::is_bus_route_type(rt)
    }

    pub fn after_bus_qualification(&self) -> Self {
        if self.frequent_bus_config.is_none() {
            return self.clone();
        }
        Self {
            rail_only: false,
            frequent_bus_config: None,
            ..self.clone()
        }
    }
}

fn median_sorted_diffs(departures: &[f64]) -> Option<f64> {
    if departures.len() < 2 {
        return None;
    }
    let mut diffs: Vec<f64> = departures
        .windows(2)
        .map(|w| w[1] - w[0])
        .filter(|d| d.is_finite() && *d >= 0.0)
        .collect();
    if diffs.is_empty() {
        return None;
    }
    diffs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = diffs.len() / 2;
    if diffs.len() % 2 == 1 {
        Some(diffs[mid])
    } else {
        Some((diffs[mid - 1] + diffs[mid]) * 0.5)
    }
}

fn direction_qualifies(
    trip_count: usize,
    daytime_departures: &mut [f64],
    min_weekday_trips_per_dir: usize,
    max_daytime_headway_min: f64,
    daytime_start_min: f64,
    daytime_end_min: f64,
) -> bool {
    if trip_count >= min_weekday_trips_per_dir {
        return true;
    }
    if daytime_departures.len() < 2 {
        return false;
    }
    daytime_departures.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let first = daytime_departures[0];
    let last = daytime_departures[daytime_departures.len() - 1];
    let window = (daytime_end_min - daytime_start_min).max(0.0);
    if window <= 0.0 || (last - first) < MIN_DAYTIME_SPAN_FRACTION * window {
        return false;
    }
    median_sorted_diffs(daytime_departures).is_some_and(|med| med <= max_daytime_headway_min)
}

/// Evaluates candidate bus routes objectively against trip count or daytime
/// median headway and prunes unqualified candidate bus routes, trips, and stop times.
pub fn qualify_frequent_bus_routes(
    feed: &mut GtfsFeed,
    weekday: &RepresentativeDayInfo,
    filter: &RouteFilter,
) -> FrequentBusTelemetry {
    let Some(fb) = filter.frequent_bus_config.as_ref() else {
        return FrequentBusTelemetry::default();
    };
    if !fb.enabled {
        return FrequentBusTelemetry::default();
    }

    let candidate_routes: HashSet<String> = feed
        .routes
        .iter()
        .filter(|(_, rm)| {
            filter.is_candidate_bus_route(&rm.route_id, &rm.short_name, &rm.route_type)
        })
        .map(|(rid, _)| rid.clone())
        .collect();

    if candidate_routes.is_empty() {
        return FrequentBusTelemetry::default();
    }

    // route_id -> direction_id -> (trip_count, daytime_departures)
    let mut by_route_dir: HashMap<&str, HashMap<&str, (usize, Vec<f64>)>> = HashMap::new();
    for (tid, t) in &feed.trips {
        if !candidate_routes.contains(t.route_id.as_str()) {
            continue;
        }
        if !weekday.services.contains(&t.service_id) {
            continue;
        }
        let Some(stops) = feed.trip_stops.get(tid) else {
            continue;
        };
        if stops.len() < 2 {
            continue;
        }
        let dir = t.direction_id.trim();
        let entry = by_route_dir
            .entry(t.route_id.as_str())
            .or_default()
            .entry(dir)
            .or_insert_with(|| (0, Vec::new()));
        if let Some(windows) = feed.frequencies.get(tid).filter(|w| !w.is_empty()) {
            let expanded = crate::gtfs_transfers::expand_trip_departure_secs(windows);
            if !expanded.is_empty() {
                entry.0 += expanded.len();
                for dep_secs in expanded {
                    let dep = dep_secs as f64 / 60.0;
                    if dep >= fb.daytime_start_min && dep < fb.daytime_end_min {
                        entry.1.push(dep);
                    }
                }
                continue;
            }
        }
        entry.0 += 1;
        if let Some(first_timed) = stops.iter().find(|s| s.has_time && s.dep_min.is_finite()) {
            let dep = first_timed.dep_min;
            if dep >= fb.daytime_start_min && dep < fb.daytime_end_min {
                entry.1.push(dep);
            }
        }
    }

    let mut qualified_routes = HashSet::<String>::new();
    for rid in &candidate_routes {
        let Some(dirs_map) = by_route_dir.get_mut(rid.as_str()) else {
            continue;
        };
        let mut dirs: Vec<(&str, usize)> = dirs_map
            .iter()
            .map(|(&dir, (cnt, _))| (dir, *cnt))
            .collect();
        dirs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        if dirs.is_empty() {
            continue;
        }
        let top_count = dirs[0].1;
        let mut primary_dirs = vec![dirs[0].0];
        if dirs.len() >= 2
            && dirs[1].1 * SECONDARY_DIRECTION_MIN_RATIO_DEN
                >= top_count * SECONDARY_DIRECTION_MIN_RATIO_NUM
        {
            primary_dirs.push(dirs[1].0);
        }
        let all_ok = primary_dirs.iter().all(|&dir| {
            let Some((cnt, deps)) = dirs_map.get_mut(dir) else {
                return false;
            };
            direction_qualifies(
                *cnt,
                deps,
                fb.min_weekday_trips_per_dir,
                fb.max_daytime_headway_min,
                fb.daytime_start_min,
                fb.daytime_end_min,
            )
        });
        if all_ok {
            qualified_routes.insert(rid.clone());
        }
    }

    let pruned_routes: HashSet<String> = candidate_routes
        .difference(&qualified_routes)
        .cloned()
        .collect();

    if !pruned_routes.is_empty() {
        feed.routes.retain(|rid, _| !pruned_routes.contains(rid));
        let mut removed_trips = HashSet::<String>::new();
        feed.trips.retain(|tid, t| {
            let drop_trip = pruned_routes.contains(&t.route_id);
            if drop_trip {
                removed_trips.insert(tid.clone());
            }
            !drop_trip
        });
        feed.trip_stops
            .retain(|tid, _| !removed_trips.contains(tid));
        feed.frequencies
            .retain(|tid, _| !removed_trips.contains(tid));
    }

    FrequentBusTelemetry {
        candidate_routes: candidate_routes.len(),
        qualified_routes: qualified_routes.len(),
        pruned_routes: pruned_routes.len(),
        paired_stops: 0,
    }
}

/// Picks representative dates ignoring candidate bus routes when the feed has
/// non-candidate trips so existing rail/BRT representative dates remain unchanged.
pub fn pick_representative_dates_for_compile(
    feed: &GtfsFeed,
    target_iso_date: &str,
    filter: &RouteFilter,
) -> RepresentativeDatesMap {
    if let Some(preselected) = feed.preselected_rep_dates() {
        return preselected.clone();
    }
    if filter.frequent_bus_config.is_none() {
        return feed.pick_representative_dates(target_iso_date);
    }
    let candidate_routes: HashSet<&str> = feed
        .routes
        .iter()
        .filter(|(_, rm)| {
            filter.is_candidate_bus_route(&rm.route_id, &rm.short_name, &rm.route_type)
        })
        .map(|(rid, _)| rid.as_str())
        .collect();
    if candidate_routes.is_empty() {
        return feed.pick_representative_dates(target_iso_date);
    }
    let has_non_candidate_trips = feed
        .trips
        .values()
        .any(|t| !candidate_routes.contains(t.route_id.as_str()));
    if !has_non_candidate_trips {
        return feed.pick_representative_dates(target_iso_date);
    }
    feed.pick_representative_dates_excluding_routes(target_iso_date, &candidate_routes)
}

/// Full pre-compile pipeline: representative dates -> objective frequent-bus
/// qualification -> feed normalization -> opposite-side bus stop pairing.
pub fn prepare_feed_for_compile(
    feed: &mut GtfsFeed,
    cfg: &FeedDataConfig,
    target_date: &str,
) -> (RepresentativeDatesMap, RouteFilter, FrequentBusTelemetry) {
    let filter = RouteFilter::from_feed_config(cfg);
    let rep_dates = pick_representative_dates_for_compile(feed, target_date, &filter);
    let mut telemetry = qualify_frequent_bus_routes(feed, &rep_dates.weekday, &filter);
    let post_filter = filter.after_bus_qualification();
    apply_feed_normalization(feed, cfg);
    if cfg.frequent_buses.as_ref().is_some_and(|fb| fb.enabled) {
        telemetry.paired_stops = pair_opposite_side_bus_stops(feed, cfg, &post_filter);
    }
    (rep_dates, post_filter, telemetry)
}

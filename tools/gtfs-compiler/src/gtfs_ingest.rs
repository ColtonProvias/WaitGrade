//! Two-pass GTFS ingestion helpers: frequency-weighted calendar selection,
//! upcoming-service checks, calendar-end caching, and streaming `stop_times.txt`
//! parsing with GTFS-Flex/DRT stripping.

use std::collections::{HashMap, HashSet};

use indexmap::IndexMap;

use crate::calendar::{
    dow_sun0, format_iso_days, format_ymd_days, parse_gtfs_ymd_days, parse_iso_days, today_utc_days,
};
use crate::gtfs::{
    CalendarDateEx, CalendarRow, RepresentativeDatesMap, RepresentativeDayInfo, RouteFilter,
    RouteMeta, TripMeta, TripStopTuple,
};
use crate::gtfs_csv::{col_at, parse_gtfs_time, read_csv_reader_cols};
use crate::gtfs_flex::{is_flex_or_drt_pickup_dropoff, is_flex_zone_stop_time};
use crate::gtfs_transfers::{expanded_departure_count, parse_frequencies_csv, FrequencyWindow};
use crate::gtfs_zip::GtfsZipTables;

/// Optional `frequencies.txt` parsing that treats absence as an empty map.
pub(crate) fn parse_optional_frequencies(
    bytes: Option<&[u8]>,
) -> Result<HashMap<String, Vec<FrequencyWindow>>, String> {
    match bytes {
        Some(raw) => parse_frequencies_csv(raw),
        None => Ok(HashMap::new()),
    }
}

/// Returns the expanded departure count for `trip_id`, defaulting to `1` when
/// no `frequencies.txt` windows apply.
#[inline]
pub(crate) fn trip_expanded_count(
    frequencies: &HashMap<String, Vec<FrequencyWindow>>,
    trip_id: &str,
) -> usize {
    frequencies
        .get(trip_id)
        .filter(|w| !w.is_empty())
        .map(|w| expanded_departure_count(w))
        .unwrap_or(1)
}

/// Returns the candidate bus route IDs excluded from representative-date selection
/// when non-candidate trips exist (matching `bus_qualification::pick_representative_dates_for_compile`).
pub(crate) fn candidate_bus_excluded_routes<'a>(
    routes: &'a IndexMap<String, RouteMeta>,
    trips: &IndexMap<String, TripMeta>,
    filter: &RouteFilter,
) -> HashSet<&'a str> {
    if filter.frequent_bus_config.is_none() {
        return HashSet::new();
    }
    let candidate_routes: HashSet<&'a str> = routes
        .iter()
        .filter(|(_, rm)| {
            filter.is_candidate_bus_route(&rm.route_id, &rm.short_name, &rm.route_type)
        })
        .map(|(rid, _)| rid.as_str())
        .collect();
    if candidate_routes.is_empty() {
        return HashSet::new();
    }
    let has_non_candidate = trips
        .values()
        .any(|t| !candidate_routes.contains(t.route_id.as_str()));
    if has_non_candidate {
        candidate_routes
    } else {
        HashSet::new()
    }
}

/// Computes active `service_id`s on an epoch day offset.
pub(crate) fn active_services_on_day(
    calendar: &[CalendarRow],
    calendar_dates: &IndexMap<String, Vec<CalendarDateEx>>,
    days: i64,
) -> HashSet<String> {
    let ds = format_ymd_days(days);
    let dow = dow_sun0(days);
    let mut active = HashSet::new();
    for row in calendar {
        if row.start_date.as_str() <= ds.as_str()
            && ds.as_str() <= row.end_date.as_str()
            && row.days[dow]
        {
            active.insert(row.service_id.clone());
        }
    }
    if let Some(ex_list) = calendar_dates.get(&ds) {
        for ex in ex_list {
            if ex.exception_type == "1" {
                active.insert(ex.service_id.clone());
            } else if ex.exception_type == "2" {
                active.remove(&ex.service_id);
            }
        }
    }
    active
}

/// Computes the latest scheduled service date (`YYYY-MM-DD`) across `calendar.txt`
/// and `calendar_dates.txt` additions (`exception_type == "1"`), preferring services
/// used by retained `trips`.
pub(crate) fn compute_calendar_end_date(
    calendar: &[CalendarRow],
    calendar_dates: &IndexMap<String, Vec<CalendarDateEx>>,
    trips: &IndexMap<String, TripMeta>,
) -> Option<String> {
    let used_services: HashSet<&str> = trips.values().map(|t| t.service_id.as_str()).collect();
    let compute_max = |filter_used: bool| -> Option<i64> {
        let mut max_day: Option<i64> = None;
        let mut push_day = |d: i64| {
            max_day = Some(match max_day {
                Some(prev) => prev.max(d),
                None => d,
            });
        };
        for row in calendar {
            if filter_used && !used_services.contains(row.service_id.as_str()) {
                continue;
            }
            if row.end_date.len() == 8 {
                if let Some(d) = parse_gtfs_ymd_days(&row.end_date) {
                    push_day(d);
                }
            }
        }
        for (ds, ex_list) in calendar_dates {
            if ds.len() != 8 {
                continue;
            }
            let Some(d) = parse_gtfs_ymd_days(ds) else {
                continue;
            };
            for ex in ex_list {
                if ex.exception_type != "1" {
                    continue;
                }
                if filter_used && !used_services.contains(ex.service_id.as_str()) {
                    continue;
                }
                push_day(d);
                break;
            }
        }
        max_day
    };

    compute_max(!used_services.is_empty())
        .or_else(|| compute_max(false))
        .map(format_iso_days)
}

/// Computes the maximum weekday trip count (frequency-weighted) in `[target_days, target_days + 90]`.
pub(crate) fn count_upcoming_weekday_trips(
    calendar: &[CalendarRow],
    calendar_dates: &IndexMap<String, Vec<CalendarDateEx>>,
    trips: &IndexMap<String, TripMeta>,
    frequencies: &HashMap<String, Vec<FrequencyWindow>>,
    target_iso_date: &str,
    excluded_routes: &HashSet<&str>,
) -> usize {
    let target_days = parse_iso_days(target_iso_date).unwrap_or_else(today_utc_days);
    let mut trips_per_svc = HashMap::<&str, usize>::new();
    for t in trips.values() {
        if !excluded_routes.contains(t.route_id.as_str()) {
            *trips_per_svc.entry(t.service_id.as_str()).or_insert(0) +=
                trip_expanded_count(frequencies, &t.trip_id);
        }
    }
    if trips_per_svc.is_empty() {
        return 0;
    }
    let mut max_cnt = 0usize;
    for cur in target_days..=(target_days + 90) {
        if !matches!(dow_sun0(cur), 1..=5) {
            continue;
        }
        let svcs = active_services_on_day(calendar, calendar_dates, cur);
        let cnt: usize = svcs
            .iter()
            .map(|s| trips_per_svc.get(s.as_str()).copied().unwrap_or(0))
            .sum();
        if cnt > max_cnt {
            max_cnt = cnt;
        }
    }
    max_cnt
}

/// Selects representative weekday/Saturday/Sunday dates weighted by `frequencies.txt`
/// expansions, excluding `excluded_routes`.
pub(crate) fn pick_rep_dates(
    calendar: &[CalendarRow],
    calendar_dates: &IndexMap<String, Vec<CalendarDateEx>>,
    trips: &IndexMap<String, TripMeta>,
    frequencies: &HashMap<String, Vec<FrequencyWindow>>,
    target_iso_date: &str,
    excluded_routes: &HashSet<&str>,
) -> RepresentativeDatesMap {
    let target_days = parse_iso_days(target_iso_date).unwrap_or_else(today_utc_days);
    let mut all_days = Vec::new();
    for row in calendar {
        if row.start_date.len() == 8 {
            if let Some(d) = parse_gtfs_ymd_days(&row.start_date) {
                all_days.push(d);
            }
        }
        if row.end_date.len() == 8 {
            if let Some(d) = parse_gtfs_ymd_days(&row.end_date) {
                all_days.push(d);
            }
        }
    }
    for ds in calendar_dates.keys() {
        if ds.len() == 8 {
            if let Some(d) = parse_gtfs_ymd_days(ds) {
                all_days.push(d);
            }
        }
    }
    if all_days.is_empty() {
        let empty = |date: String| RepresentativeDayInfo {
            date,
            trip_count: 0,
            services: HashSet::new(),
        };
        return RepresentativeDatesMap {
            weekday: empty(target_iso_date.to_string()),
            saturday: empty(target_iso_date.to_string()),
            sunday: empty(target_iso_date.to_string()),
        };
    }

    let min_all = all_days.iter().copied().min().unwrap_or(target_days);
    let max_all = all_days.iter().copied().max().unwrap_or(target_days);
    let mut min_d = min_all.max(target_days - 45);
    let mut max_d = max_all.min(target_days + 90);
    if min_d > max_d {
        min_d = min_all.max(max_all - 90);
        max_d = max_all;
    }

    let mut trips_per_svc = HashMap::<&str, usize>::new();
    for t in trips.values() {
        if !excluded_routes.contains(t.route_id.as_str()) {
            *trips_per_svc.entry(t.service_id.as_str()).or_insert(0) +=
                trip_expanded_count(frequencies, &t.trip_id);
        }
    }

    struct BucketItem {
        days: i64,
        trip_count: usize,
        services: HashSet<String>,
    }
    let mut wd_items = Vec::new();
    let mut sat_items = Vec::new();
    let mut sun_items = Vec::new();

    for cur in min_d..=max_d {
        let bucket = match dow_sun0(cur) {
            3 => &mut wd_items,
            6 => &mut sat_items,
            0 => &mut sun_items,
            _ => continue,
        };
        let svcs = active_services_on_day(calendar, calendar_dates, cur);
        let cnt: usize = svcs
            .iter()
            .map(|s| trips_per_svc.get(s.as_str()).copied().unwrap_or(0))
            .sum();
        if cnt > 0 {
            bucket.push(BucketItem {
                days: cur,
                trip_count: cnt,
                services: svcs,
            });
        }
    }

    if wd_items.is_empty() {
        for fallback_dow in [2, 4, 1, 5] {
            for cur in min_d..=max_d {
                if dow_sun0(cur) != fallback_dow {
                    continue;
                }
                let svcs = active_services_on_day(calendar, calendar_dates, cur);
                let cnt: usize = svcs
                    .iter()
                    .map(|s| trips_per_svc.get(s.as_str()).copied().unwrap_or(0))
                    .sum();
                if cnt > 0 {
                    wd_items.push(BucketItem {
                        days: cur,
                        trip_count: cnt,
                        services: svcs,
                    });
                }
            }
            if !wd_items.is_empty() {
                break;
            }
        }
    }

    let pick_bucket = |items: &[BucketItem]| -> RepresentativeDayInfo {
        if items.is_empty() {
            return RepresentativeDayInfo {
                date: format_iso_days(target_days),
                trip_count: 0,
                services: HashSet::new(),
            };
        }
        let mut sorted_counts: Vec<usize> = items.iter().map(|i| i.trip_count).collect();
        sorted_counts.sort_unstable();
        let ref_cnt = sorted_counts[((sorted_counts.len() - 1) * 3) / 4];
        let eligible: Vec<&BucketItem> = items
            .iter()
            .filter(|i| i.trip_count * 4 >= ref_cnt * 3)
            .collect();
        let pool: Vec<&BucketItem> = if eligible.is_empty() {
            items.iter().collect()
        } else {
            eligible
        };

        let mut freq = HashMap::<usize, usize>::new();
        for item in &pool {
            *freq.entry(item.trip_count).or_insert(0) += 1;
        }
        let mut modal_cnt = pool[0].trip_count;
        let mut best_freq = 0usize;
        for (cnt, f) in freq {
            if f > best_freq || (f == best_freq && cnt > modal_cnt) {
                best_freq = f;
                modal_cnt = cnt;
            }
        }
        let mut best: Option<&BucketItem> = None;
        let mut best_diff = i64::MAX;
        for &item in pool.iter().filter(|x| x.trip_count == modal_cnt) {
            let diff = (item.days - target_days).abs();
            if best.is_none() || diff < best_diff {
                best = Some(item);
                best_diff = diff;
            }
        }
        let Some(chosen) = best else {
            return RepresentativeDayInfo {
                date: target_iso_date.to_string(),
                trip_count: 0,
                services: HashSet::new(),
            };
        };
        RepresentativeDayInfo {
            date: format_iso_days(chosen.days),
            trip_count: chosen.trip_count,
            services: chosen.services.clone(),
        }
    };

    RepresentativeDatesMap {
        weekday: pick_bucket(&wd_items),
        saturday: pick_bucket(&sat_items),
        sunday: pick_bucket(&sun_items),
    }
}

/// Pass-2 streaming parser for `stop_times.txt`: skips unknown/pruned trips, strips
/// GTFS-Flex zone trips and DRT pickup/drop-off rows, sorts by sequence, requires at
/// least two timed stops, and interpolates missing intermediate times.
pub(crate) fn stream_and_normalize_stop_times(
    files: &mut GtfsZipTables<'_>,
    trips: &mut IndexMap<String, TripMeta>,
    frequencies: &mut HashMap<String, Vec<FrequencyWindow>>,
    stop_to_canon: &IndexMap<String, String>,
    location_group_ids: &HashSet<String>,
) -> Result<IndexMap<String, Vec<TripStopTuple>>, String> {
    let mut trip_stops: IndexMap<String, Vec<TripStopTuple>> = IndexMap::with_capacity(trips.len());
    let mut flex_zone_trips = HashSet::<String>::new();

    files.stream_stop_times(|reader| {
        read_csv_reader_cols(
            reader,
            [
                "trip_id",
                "arrival_time",
                "departure_time",
                "stop_id",
                "stop_sequence",
                "pickup_type",
                "drop_off_type",
                "shape_dist_traveled",
                "location_group_id",
                "location_id",
                "start_pickup_drop_off_window",
                "end_pickup_drop_off_window",
            ],
            |rec,
             &[i_trip, i_arr, i_dep, i_stop, i_seq, i_pickup, i_dropoff, i_dist, i_lg, i_loc, i_win_s, i_win_e]| {
                let trip_id = col_at(rec, i_trip);
                if !trips.contains_key(trip_id) {
                    return;
                }
                let raw_stop_id = col_at(rec, i_stop);
                // Zone-based Flex rows indicate an on-demand booking service so the whole trip
                // is dropped; DRT pickup/drop_off values (2/3) skip only the row so all-DRT trips
                // fall out via the <2 timed stops check while fixed stops remain schedulable.
                if is_flex_zone_stop_time(
                    raw_stop_id,
                    col_at(rec, i_lg),
                    col_at(rec, i_loc),
                    col_at(rec, i_win_s),
                    col_at(rec, i_win_e),
                    location_group_ids,
                ) {
                    flex_zone_trips.insert(trip_id.to_string());
                    return;
                }
                let pickup_raw = col_at(rec, i_pickup);
                let dropoff_raw = col_at(rec, i_dropoff);
                if is_flex_or_drt_pickup_dropoff(pickup_raw)
                    || is_flex_or_drt_pickup_dropoff(dropoff_raw)
                {
                    return;
                }
                let mut arr = parse_gtfs_time(col_at(rec, i_arr));
                let mut dep = parse_gtfs_time(col_at(rec, i_dep));
                if arr.is_none() {
                    arr = dep;
                }
                if dep.is_none() {
                    dep = arr;
                }
                let has_time = arr.is_some() && dep.is_some();
                let raw_stop_owned = raw_stop_id.to_string();
                let canon_id = stop_to_canon
                    .get(&raw_stop_owned)
                    .cloned()
                    .unwrap_or_else(|| raw_stop_owned.clone());
                let seq = col_at(rec, i_seq).parse::<i64>().unwrap_or(0);
                let pickup_type = u8::from(pickup_raw == "1");
                let drop_off_type = u8::from(dropoff_raw == "1");
                let shape_dist = col_at(rec, i_dist)
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite());
                let tuple = TripStopTuple {
                    seq,
                    canon_id,
                    arr_min: arr.unwrap_or(f64::NAN),
                    dep_min: dep.unwrap_or(f64::NAN),
                    raw_stop_id: raw_stop_owned,
                    pickup_type,
                    drop_off_type,
                    has_time,
                    shape_dist,
                };
                if let Some(list) = trip_stops.get_mut(trip_id) {
                    list.push(tuple);
                } else {
                    trip_stops.insert(trip_id.to_string(), vec![tuple]);
                }
            },
        )
    })?;

    if !flex_zone_trips.is_empty() {
        trip_stops.retain(|tid, _| !flex_zone_trips.contains(tid));
        trips.retain(|tid, _| !flex_zone_trips.contains(tid));
        frequencies.retain(|tid, _| !flex_zone_trips.contains(tid));
    }

    trip_stops.retain(|_, list| {
        list.sort_by_key(|s| s.seq);
        let first_timed = list.iter().position(|s| s.has_time);
        let last_timed = list.iter().rposition(|s| s.has_time);
        let (Some(first), Some(last)) = (first_timed, last_timed) else {
            return false;
        };
        if first == last {
            return false;
        }
        if first > 0 || last + 1 < list.len() {
            let slice = list[first..=last].to_vec();
            *list = slice;
        }
        let mut anchor = 0usize;
        while anchor + 1 < list.len() {
            let mut next = anchor + 1;
            while next < list.len() && !list[next].has_time {
                next += 1;
            }
            if next - anchor > 1 && next < list.len() {
                let t_start = list[anchor].dep_min;
                let t_end = list[next].arr_min;
                let mut use_shape = true;
                let mut prev_dist = match list[anchor].shape_dist {
                    Some(d) => d,
                    None => {
                        use_shape = false;
                        0.0
                    }
                };
                if use_shape {
                    for st in &list[(anchor + 1)..=next] {
                        if let Some(d) = st.shape_dist {
                            if d < prev_dist {
                                use_shape = false;
                                break;
                            }
                            prev_dist = d;
                        } else {
                            use_shape = false;
                            break;
                        }
                    }
                }
                let d_start = list[anchor].shape_dist.unwrap_or(0.0);
                let d_end = list[next].shape_dist.unwrap_or(0.0);
                let dist_span = d_end - d_start;
                let idx_span = (next - anchor) as f64;
                for (offset, item) in list[(anchor + 1)..next].iter_mut().enumerate() {
                    let frac = if use_shape && dist_span > 1e-6 {
                        (item.shape_dist.unwrap_or(d_start) - d_start) / dist_span
                    } else {
                        (offset + 1) as f64 / idx_span
                    };
                    let interp = t_start + frac * (t_end - t_start);
                    item.arr_min = interp;
                    item.dep_min = interp;
                    item.has_time = true;
                }
            }
            anchor = next;
        }
        true
    });

    Ok(trip_stops)
}

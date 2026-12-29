//! Representative weekday/Saturday/Sunday date selection with major public-holiday
//! avoidance and trip-weighted `calendar_dates.txt` exception-churn filtering.

use std::collections::{HashMap, HashSet};

use indexmap::IndexMap;

use crate::calendar::{
    civil_from_days, days_from_civil, dow_sun0, format_iso_days, parse_gtfs_ymd_days,
    parse_iso_days, today_utc_days,
};
use crate::gtfs::{
    CalendarDateEx, CalendarRow, RepresentativeDatesMap, RepresentativeDayInfo, TripMeta,
};
use crate::gtfs_ingest::{
    apply_calendar_date_exceptions, base_services_on_day, trip_expanded_count,
};
use crate::gtfs_transfers::FrequencyWindow;

/// Maximum combined added+removed trip churn above a bucket's lower median (in basis points)
/// before a day is treated as perturbed. Using excess over the bucket median preserves
/// `calendar_dates.txt`-only feeds (where every day has `churn_bps == 10_000`) and hybrid
/// feeds whose normal days share a constant baseline addition.
const HIGH_CHURN_EXCESS_BPS: u32 = 500;

struct BucketItem {
    days: i64,
    trip_count: usize,
    services: HashSet<String>,
    is_holiday: bool,
    churn_bps: u32,
}

/// Computes Gregorian Easter Sunday as UTC epoch days using the Meeus/Jones/Butcher
/// Anonymous Gregorian algorithm.
fn easter_sunday_days(year: i32) -> i64 {
    let a = year.rem_euclid(19);
    let b = year.div_euclid(100);
    let c = year.rem_euclid(100);
    let d = b.div_euclid(4);
    let e = b.rem_euclid(4);
    let f = (b + 8).div_euclid(25);
    let g = (b - f + 1).div_euclid(3);
    let h = (19 * a + b - d - g + 15).rem_euclid(30);
    let i = c.div_euclid(4);
    let k = c.rem_euclid(4);
    let l = (32 + 2 * e + 2 * i - h - k).rem_euclid(7);
    let m = (a + 11 * h + 22 * l).div_euclid(451);
    let month = ((h + l - 7 * m + 114).div_euclid(31)) as u32;
    let day = ((h + l - 7 * m + 114).rem_euclid(31) + 1) as u32;
    days_from_civil(year, month, day)
}

/// Returns true when `days` falls on a major fixed or movable public holiday across
/// WaitGrade's covered regions (North America, Europe, Japan).
pub(crate) fn is_major_public_holiday(days: i64) -> bool {
    let (year, month, day) = civil_from_days(days);
    let is_fixed = matches!(
        (month, day),
        // Year-end / New Year cluster
        (12, 24)
            | (12, 25)
            | (12, 26)
            | (12, 31)
            | (1, 1)
            | (1, 2)
            | (1, 3)
            // Major fixed national holidays (May Day, Japan Golden Week, Canada Day,
            // US Independence Day, Bastille Day, Swiss National Day, German Unity Day,
            // Veterans / Remembrance / Armistice Day)
            | (5, 1)
            | (5, 3)
            | (5, 4)
            | (5, 5)
            | (7, 1)
            | (7, 4)
            | (7, 14)
            | (8, 1)
            | (10, 3)
            | (11, 11)
    );
    if is_fixed {
        return true;
    }

    let easter = easter_sunday_days(year);
    // Good Friday (-2), Holy Saturday (-1), Easter Sunday (0), Easter Monday (+1),
    // Ascension Day (+39), Whit Sunday (+49), Whit Monday (+50).
    if matches!(days - easter, -2 | -1 | 0 | 1 | 39 | 49 | 50) {
        return true;
    }

    let dow = dow_sun0(days);
    // US Thanksgiving (4th Thursday of Nov), day after Thanksgiving,
    // US Memorial Day (last Monday of May), US/CA Labor Day (1st Monday of Sep).
    (month == 11 && dow == 4 && (22..=28).contains(&day))
        || (month == 11 && dow == 5 && (23..=29).contains(&day))
        || (month == 5 && dow == 1 && day >= 25)
        || (month == 9 && dow == 1 && day <= 7)
}

fn evaluate_day(
    calendar: &[CalendarRow],
    calendar_dates: &IndexMap<String, Vec<CalendarDateEx>>,
    trips_per_svc: &HashMap<&str, usize>,
    days: i64,
) -> Option<BucketItem> {
    let base_services = base_services_on_day(calendar, days);
    let mut final_services = base_services.clone();
    apply_calendar_date_exceptions(&mut final_services, calendar_dates, days);

    let svc_trips = |s: &str| trips_per_svc.get(s).copied().unwrap_or(0);
    let final_trips: usize = final_services.iter().map(|s| svc_trips(s.as_str())).sum();
    if final_trips == 0 {
        return None;
    }

    let base_trips: usize = base_services.iter().map(|s| svc_trips(s.as_str())).sum();
    let added_trips: usize = final_services
        .iter()
        .filter(|s| !base_services.contains(s.as_str()))
        .map(|s| svc_trips(s.as_str()))
        .sum();
    let removed_trips: usize = base_services
        .iter()
        .filter(|s| !final_services.contains(s.as_str()))
        .map(|s| svc_trips(s.as_str()))
        .sum();
    let denom = base_trips.max(final_trips);
    let churn_bps = if denom == 0 {
        0
    } else {
        (((added_trips + removed_trips) as u128 * 10_000) / denom as u128) as u32
    };

    Some(BucketItem {
        days,
        trip_count: final_trips,
        services: final_services,
        is_holiday: is_major_public_holiday(days),
        churn_bps,
    })
}

fn pick_bucket(
    items: &[BucketItem],
    target_days: i64,
    target_iso_date: &str,
) -> RepresentativeDayInfo {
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
    let eligible_pool: Vec<&BucketItem> = if eligible.is_empty() {
        items.iter().collect()
    } else {
        eligible
    };

    // Soft-filter out major public holidays before computing modal_cnt so holiday
    // schedules cannot skew the baseline service count, falling back for holiday-only feeds.
    let non_holiday: Vec<&BucketItem> = eligible_pool
        .iter()
        .copied()
        .filter(|i| !i.is_holiday)
        .collect();
    let date_pool = if non_holiday.is_empty() {
        eligible_pool
    } else {
        non_holiday
    };

    let mut sorted_churn: Vec<u32> = date_pool.iter().map(|i| i.churn_bps).collect();
    sorted_churn.sort_unstable();
    // Anchor on the lower median rather than the minimum so a single abnormal day that
    // omits a routine baseline `calendar_dates.txt` addition cannot discard normal days.
    let baseline_churn_bps = sorted_churn[(sorted_churn.len() - 1) / 2];
    let max_allowed_churn = baseline_churn_bps.saturating_add(HIGH_CHURN_EXCESS_BPS);
    let pool: Vec<&BucketItem> = date_pool
        .into_iter()
        .filter(|i| i.churn_bps <= max_allowed_churn)
        .collect();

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
    let mut best_churn = u32::MAX;
    for &item in pool.iter().filter(|x| x.trip_count == modal_cnt) {
        let diff = (item.days - target_days).abs();
        if best.is_none() || diff < best_diff || (diff == best_diff && item.churn_bps < best_churn)
        {
            best = Some(item);
            best_diff = diff;
            best_churn = item.churn_bps;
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
}

/// Selects representative weekday/Saturday/Sunday dates weighted by `frequencies.txt`
/// expansions, excluding `excluded_routes`, while soft-filtering major public holidays
/// and high-churn `calendar_dates.txt` exception days.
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
        if let Some(item) = evaluate_day(calendar, calendar_dates, &trips_per_svc, cur) {
            bucket.push(item);
        }
    }

    if wd_items.is_empty() {
        for fallback_dow in [2, 4, 1, 5] {
            for cur in min_d..=max_d {
                if dow_sun0(cur) != fallback_dow {
                    continue;
                }
                if let Some(item) = evaluate_day(calendar, calendar_dates, &trips_per_svc, cur) {
                    wd_items.push(item);
                }
            }
            if !wd_items.is_empty() {
                break;
            }
        }
    }

    RepresentativeDatesMap {
        weekday: pick_bucket(&wd_items, target_days, target_iso_date),
        saturday: pick_bucket(&sat_items, target_days, target_iso_date),
        sunday: pick_bucket(&sun_items, target_days, target_iso_date),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAT_ONLY: [bool; 7] = [false, false, false, false, false, false, true];
    const WEEKDAYS: [bool; 7] = [false, true, true, true, true, true, false];

    fn cal_row(service_id: &str, start: &str, end: &str, days: [bool; 7]) -> CalendarRow {
        CalendarRow {
            service_id: service_id.to_string(),
            start_date: start.to_string(),
            end_date: end.to_string(),
            days,
        }
    }

    fn make_trips(specs: &[(&str, &str, usize)]) -> IndexMap<String, TripMeta> {
        let mut trips = IndexMap::new();
        for &(route_id, service_id, count) in specs {
            for idx in 0..count {
                let trip_id = format!("{route_id}_{service_id}_{idx}");
                trips.insert(
                    trip_id.clone(),
                    TripMeta {
                        trip_id,
                        route_id: route_id.to_string(),
                        service_id: service_id.to_string(),
                        shape_id: String::new(),
                        direction_id: String::new(),
                    },
                );
            }
        }
        trips
    }

    fn add_ex(
        map: &mut IndexMap<String, Vec<CalendarDateEx>>,
        ymd: &str,
        service_id: &str,
        exception_type: &str,
    ) {
        map.entry(ymd.to_string())
            .or_default()
            .push(CalendarDateEx {
                service_id: service_id.to_string(),
                exception_type: exception_type.to_string(),
            });
    }

    fn pick_with(
        calendar: &[CalendarRow],
        ex: &IndexMap<String, Vec<CalendarDateEx>>,
        specs: &[(&str, &str, usize)],
        target_iso: &str,
        excluded: &[&str],
    ) -> RepresentativeDatesMap {
        let trips = make_trips(specs);
        let excluded_set: HashSet<&str> = excluded.iter().copied().collect();
        pick_rep_dates(
            calendar,
            ex,
            &trips,
            &HashMap::new(),
            target_iso,
            &excluded_set,
        )
    }

    #[test]
    fn easter_and_movable_holidays_match_known_dates() {
        let expected_easters = [
            (2024, "2024-03-31"),
            (2025, "2025-04-20"),
            (2026, "2026-04-05"),
            (2027, "2027-03-28"),
            (2028, "2028-04-16"),
            (2030, "2030-04-21"),
        ];
        for (year, iso) in expected_easters {
            assert_eq!(format_iso_days(easter_sunday_days(year)), iso);
        }

        let holiday_dates = [
            "2026-04-03", // Good Friday
            "2026-04-04", // Holy Saturday
            "2026-04-05", // Easter Sunday
            "2026-04-06", // Easter Monday
            "2026-05-14", // Ascension Day
            "2026-05-24", // Whit Sunday
            "2026-05-25", // Whit Monday + US Memorial Day
            "2026-09-07", // US/CA Labor Day
            "2026-11-26", // US Thanksgiving
            "2026-11-27", // Day after Thanksgiving
            "2026-12-26", // Boxing Day / 2. Weihnachtsfeiertag
            "2027-01-02", // New Year cluster
        ];
        for iso in holiday_dates {
            assert!(
                is_major_public_holiday(parse_iso_days(iso).unwrap()),
                "{iso}"
            );
        }
        assert!(!is_major_public_holiday(
            parse_iso_days("2026-12-19").unwrap()
        ));
        assert!(!is_major_public_holiday(
            parse_iso_days("2026-12-16").unwrap()
        ));
    }

    #[test]
    fn skips_boxing_day_and_new_year_saturday_for_2026_12_28() {
        let cal = [cal_row("SAT", "20261201", "20270131", SAT_ONLY)];
        let rep = pick_with(
            &cal,
            &IndexMap::new(),
            &[("R1", "SAT", 10)],
            "2026-12-28",
            &[],
        );
        assert_eq!(rep.saturday.date, "2026-12-19");
        assert_eq!(rep.saturday.trip_count, 10);
    }

    #[test]
    fn holiday_with_unique_higher_trip_count_does_not_hijack_modal_count() {
        let cal = [cal_row("SAT", "20261201", "20270131", SAT_ONLY)];
        let mut ex = IndexMap::new();
        add_ex(&mut ex, "20261226", "SAT_EXTRA", "1");
        let specs = [("R1", "SAT", 10), ("R1", "SAT_EXTRA", 2)];
        let rep = pick_with(&cal, &ex, &specs, "2026-12-28", &[]);
        assert_eq!(rep.saturday.date, "2026-12-19");
        assert_eq!(rep.saturday.trip_count, 10);
    }

    #[test]
    fn avoids_high_churn_same_count_service_swap() {
        let cal = [
            cal_row("WD_BASE", "20261001", "20261130", WEEKDAYS),
            cal_row("WD_HALF_B", "20261001", "20261130", WEEKDAYS),
        ];
        let mut ex = IndexMap::new();
        // Wed 2026-10-21 (closest Wednesday to 2026-10-22) swaps 50% of trips.
        add_ex(&mut ex, "20261021", "WD_HALF_B", "2");
        add_ex(&mut ex, "20261021", "WD_ALT", "1");
        let specs = [
            ("R1", "WD_BASE", 5),
            ("R1", "WD_HALF_B", 5),
            ("R1", "WD_ALT", 5),
        ];
        let rep = pick_with(&cal, &ex, &specs, "2026-10-22", &[]);
        assert_eq!(rep.weekday.date, "2026-10-28");
        assert_eq!(rep.weekday.trip_count, 10);
    }

    #[test]
    fn avoids_partial_removal_above_p75_floor() {
        let cal = [
            cal_row("WD_MAIN", "20261001", "20261130", WEEKDAYS),
            cal_row("WD_SLICE", "20261001", "20261130", WEEKDAYS),
        ];
        let mut ex = IndexMap::new();
        // 8% removed on Wed 2026-10-21 (still >= 75% of P75).
        add_ex(&mut ex, "20261021", "WD_SLICE", "2");
        let specs = [("R1", "WD_MAIN", 23), ("R1", "WD_SLICE", 2)];
        let rep = pick_with(&cal, &ex, &specs, "2026-10-22", &[]);
        assert_eq!(rep.weekday.date, "2026-10-28");
        assert_eq!(rep.weekday.trip_count, 25);
    }

    #[test]
    fn calendar_dates_only_feed_preserves_normal_days_and_skips_holidays() {
        let mut ex = IndexMap::new();
        for ymd in ["20261212", "20261219", "20261226", "20270102", "20270109"] {
            add_ex(&mut ex, ymd, "SAT", "1");
        }
        let rep = pick_with(&[], &ex, &[("R1", "SAT", 10)], "2026-12-28", &[]);
        assert_eq!(rep.saturday.date, "2026-12-19");
        assert_eq!(rep.saturday.trip_count, 10);
    }

    #[test]
    fn excluded_or_unused_service_exceptions_do_not_penalize_normal_day() {
        let cal = [
            cal_row("RAIL_WD", "20261001", "20261130", WEEKDAYS),
            cal_row("BUS_WD", "20261001", "20261130", WEEKDAYS),
        ];
        let mut ex = IndexMap::new();
        add_ex(&mut ex, "20261021", "BUS_WD", "2");
        add_ex(&mut ex, "20261021", "UNUSED_SVC", "1");
        let specs = [("RAIL", "RAIL_WD", 10), ("BUS", "BUS_WD", 10)];
        let rep = pick_with(&cal, &ex, &specs, "2026-10-22", &["BUS"]);
        assert_eq!(rep.weekday.date, "2026-10-21");
        assert_eq!(rep.weekday.trip_count, 10);
    }

    #[test]
    fn holiday_only_feed_falls_back_gracefully() {
        let mut ex = IndexMap::new();
        add_ex(&mut ex, "20261226", "SAT", "1");
        let rep = pick_with(&[], &ex, &[("R1", "SAT", 6)], "2026-12-28", &[]);
        assert_eq!(rep.saturday.date, "2026-12-26");
        assert_eq!(rep.saturday.trip_count, 6);
    }

    #[test]
    fn hybrid_additive_baseline_ignores_single_zero_churn_omission() {
        let cal = [cal_row("WD_BASE", "20261001", "20261105", WEEKDAYS)];
        let mut ex = IndexMap::new();
        // Routine +1 booster on normal Wednesdays (~909 bps churn); 2026-10-21 omits it.
        for ymd in ["20261007", "20261014", "20261028", "20261104"] {
            add_ex(&mut ex, ymd, "WD_BOOST", "1");
        }
        let specs = [("R1", "WD_BASE", 10), ("R1", "WD_BOOST", 1)];
        let rep = pick_with(&cal, &ex, &specs, "2026-10-22", &[]);
        assert_eq!(rep.weekday.date, "2026-10-28");
        assert_eq!(rep.weekday.trip_count, 11);
    }
}

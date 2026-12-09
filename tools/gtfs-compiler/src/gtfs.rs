//! GTFS static `.zip` parsing, representative date selection, stop clustering/merging,
//! and route/trip normalization into per-feed `FeedScheduleShard` structures.

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};

use indexmap::IndexMap;
use waitgrade_core::headway::{haversine_km, js_round, round_to};
use waitgrade_core::types::{
    CompactTripTuple, FeedRouteRecord, FeedScheduleShard, FeedStopRecord, ModeCode, ServiceDates,
};
use zip::ZipArchive;

use crate::calendar::{
    dow_sun0, format_iso_days, format_ymd_days, parse_gtfs_ymd_days, parse_iso_days,
};
use crate::config::FeedDataConfig;

#[derive(Clone, Debug)]
pub struct RawStop {
    pub stop_id: String,
    pub stop_name: String,
    pub lat: f64,
    pub lon: f64,
    pub location_type: String,
    pub parent_station: String,
}

#[derive(Clone, Debug)]
pub struct CanonicalStationMeta {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Clone, Debug)]
pub struct RouteMeta {
    pub route_id: String,
    pub short_name: String,
    pub long_name: String,
    pub route_type: String,
    pub color: String,
}

#[derive(Clone, Debug)]
pub struct TripMeta {
    pub trip_id: String,
    pub route_id: String,
    pub service_id: String,
    pub shape_id: String,
    pub direction_id: String,
}

#[derive(Clone, Debug)]
pub struct TripStopTuple {
    pub seq: i64,
    pub canon_id: String,
    pub arr_min: f64,
    pub dep_min: f64,
    pub raw_stop_id: String,
}

#[derive(Clone, Debug)]
pub struct CalendarRow {
    pub service_id: String,
    pub start_date: String,
    pub end_date: String,
    pub days: [bool; 7],
}

#[derive(Clone, Debug)]
pub struct CalendarDateEx {
    pub service_id: String,
    pub exception_type: String,
}

#[derive(Clone, Debug)]
pub struct TransferRule {
    pub from_stop_id: String,
    pub to_stop_id: String,
    pub min_transfer_time: String,
}

#[derive(Clone, Debug)]
pub struct RepresentativeDayInfo {
    pub date: String,
    pub trip_count: usize,
    pub services: HashSet<String>,
}

#[derive(Clone, Debug)]
pub struct RepresentativeDatesMap {
    pub weekday: RepresentativeDayInfo,
    pub saturday: RepresentativeDayInfo,
    pub sunday: RepresentativeDayInfo,
}

pub struct RouteTierInfo<'a> {
    pub slug: &'a str,
    pub name: &'a str,
    pub tagline: &'a str,
}

pub fn parse_gtfs_time(ts: &str) -> Option<f64> {
    let s = ts.trim();
    if s.is_empty() {
        return None;
    }
    let mut parts = s.split(':');
    let h_str = parts.next()?;
    let m_str = parts.next()?;
    let sec_str = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let h: i64 = h_str.trim().parse().ok()?;
    let m: i64 = m_str.trim().parse().ok()?;
    let sec: f64 = sec_str.trim().parse().ok()?;
    if !sec.is_finite() {
        return None;
    }
    Some(h as f64 * 60.0 + m as f64 + sec / 60.0)
}

#[derive(Clone, Debug, Default)]
pub struct RouteFilter {
    pub rail_only: bool,
    pub exclude_route_types: Option<HashSet<String>>,
    pub include_route_ids: HashSet<String>,
    pub include_route_short_names: HashSet<String>,
    pub brt_route_ids: HashSet<String>,
    pub brt_route_short_names: HashSet<String>,
}

impl RouteFilter {
    pub fn from_feed_config(cfg: &FeedDataConfig) -> Self {
        let to_set = |opt: Option<&Vec<String>>| -> HashSet<String> {
            opt.map(|list| list.iter().map(|s| s.trim().to_string()).collect())
                .unwrap_or_default()
        };
        Self {
            rail_only: cfg.rail_only,
            exclude_route_types: cfg
                .exclude_route_types
                .as_ref()
                .map(|list| list.iter().map(|s| s.trim().to_string()).collect()),
            include_route_ids: to_set(cfg.include_route_ids.as_ref()),
            include_route_short_names: to_set(cfg.include_route_short_names.as_ref()),
            brt_route_ids: to_set(cfg.brt_route_ids.as_ref()),
            brt_route_short_names: to_set(cfg.brt_route_short_names.as_ref()),
        }
    }

    pub fn from_exclude_set(exclude: &HashSet<String>) -> Self {
        Self {
            rail_only: false,
            exclude_route_types: Some(exclude.clone()),
            ..Self::default()
        }
    }

    pub fn is_bus_route_type(rt: &str) -> bool {
        let t = rt.trim();
        matches!(t, "3" | "11") || (t.len() == 3 && t.starts_with('7'))
    }

    pub fn is_brt(&self, route_id: &str, short_name: &str) -> bool {
        self.brt_route_ids.contains(route_id.trim())
            || self.brt_route_short_names.contains(short_name.trim())
    }

    pub fn is_force_included(&self, route_id: &str, short_name: &str) -> bool {
        self.is_brt(route_id, short_name)
            || self.include_route_ids.contains(route_id.trim())
            || self.include_route_short_names.contains(short_name.trim())
    }

    pub fn is_excluded(&self, route_id: &str, short_name: &str, route_type: &str) -> bool {
        if self.is_force_included(route_id, short_name) {
            return false;
        }
        let rt = route_type.trim();
        if let Some(excl) = &self.exclude_route_types {
            return excl.contains(rt);
        }
        if self.rail_only {
            return Self::is_bus_route_type(rt);
        }
        false
    }

    pub fn resolve_mode(
        &self,
        route_id: &str,
        short_name: &str,
        route_type: &str,
        fallback: ModeCode,
    ) -> ModeCode {
        if self.is_brt(route_id, short_name) {
            ModeCode::Brt
        } else {
            route_type_to_mode(route_type, fallback)
        }
    }
}

pub fn route_type_to_mode(route_type: &str, fallback: ModeCode) -> ModeCode {
    let t = route_type.trim();
    match t {
        "101" | "102" => ModeCode::Hsr,
        "1" | "400" | "401" | "402" | "403" | "404" | "405" => ModeCode::Metro,
        "0" | "5" | "6" | "7" | "12" => ModeCode::Lrt,
        "4" | "1000" | "1200" => ModeCode::Ferry,
        "2" => ModeCode::Rail,
        "3" | "11" => ModeCode::Bus,
        other if other.len() == 3 && other.starts_with('1') => ModeCode::Rail,
        other if other.len() == 3 && other.starts_with('9') => ModeCode::Lrt,
        other if other.len() == 4 && (other.starts_with("13") || other.starts_with("14")) => {
            ModeCode::Lrt
        }
        other if other.len() == 3 && other.starts_with('7') => ModeCode::Bus,
        _ => fallback,
    }
}

fn strip_bom(bytes: &[u8]) -> &[u8] {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    }
}

fn read_csv_table<F>(bytes: Option<&Vec<u8>>, mut on_row: F) -> Result<(), String>
where
    F: FnMut(&csv::StringRecord, &HashMap<String, usize>),
{
    let Some(raw) = bytes else {
        return Ok(());
    };
    let clean = strip_bom(raw);
    if clean.is_empty() {
        return Ok(());
    }
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(true)
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(Cursor::new(clean));

    let headers = match rdr.headers() {
        Ok(h) => h.clone(),
        Err(_) => return Ok(()),
    };
    let mut col_idx = HashMap::with_capacity(headers.len());
    for (idx, h) in headers.iter().enumerate() {
        col_idx.insert(h.trim().trim_start_matches('\u{feff}').to_string(), idx);
    }

    let mut rec = csv::StringRecord::new();
    while rdr
        .read_record(&mut rec)
        .map_err(|e| format!("CSV read error: {e}"))?
    {
        if rec.is_empty() || (rec.len() == 1 && rec.get(0).is_some_and(|s| s.trim().is_empty())) {
            continue;
        }
        on_row(&rec, &col_idx);
    }
    Ok(())
}

#[inline]
fn col<'a>(rec: &'a csv::StringRecord, idx_map: &HashMap<String, usize>, name: &str) -> &'a str {
    idx_map
        .get(name)
        .and_then(|&i| rec.get(i))
        .unwrap_or("")
        .trim()
}

pub struct GtfsFeed {
    pub name: String,
    pub rail_only: bool,
    pub exclude_route_types: HashSet<String>,
    pub stops: IndexMap<String, RawStop>,
    pub canonical_meta: IndexMap<String, CanonicalStationMeta>,
    pub stop_to_canon: IndexMap<String, String>,
    pub routes: IndexMap<String, RouteMeta>,
    pub trips: IndexMap<String, TripMeta>,
    pub trip_stops: IndexMap<String, Vec<TripStopTuple>>,
    pub transfers: Vec<TransferRule>,
    pub calendar: Vec<CalendarRow>,
    pub calendar_dates: IndexMap<String, Vec<CalendarDateEx>>,
}

impl GtfsFeed {
    pub fn from_zip_bytes(
        name: &str,
        zip_bytes: &[u8],
        rail_only: bool,
        exclude_route_types_opt: Option<&[String]>,
    ) -> Result<Self, String> {
        let filter = RouteFilter {
            rail_only,
            exclude_route_types: exclude_route_types_opt
                .map(|list| list.iter().map(|s| s.trim().to_string()).collect()),
            ..RouteFilter::default()
        };
        Self::from_zip_bytes_with_filter(name, zip_bytes, &filter)
    }

    pub fn from_zip_bytes_with_filter(
        name: &str,
        zip_bytes: &[u8],
        filter: &RouteFilter,
    ) -> Result<Self, String> {
        let rail_only = filter.rail_only;
        let exclude_route_types: HashSet<String> = match &filter.exclude_route_types {
            Some(set) => set.clone(),
            None if rail_only => ["3".to_string(), "11".to_string()].into_iter().collect(),
            None => HashSet::new(),
        };

        let needed: HashSet<&'static str> = [
            "routes.txt",
            "stops.txt",
            "trips.txt",
            "stop_times.txt",
            "calendar.txt",
            "calendar_dates.txt",
            "transfers.txt",
        ]
        .into_iter()
        .collect();

        let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
            .map_err(|e| format!("failed opening GTFS zip for {name}: {e}"))?;
        let mut files = HashMap::<String, Vec<u8>>::new();
        for i in 0..archive.len() {
            let mut file = archive
                .by_index(i)
                .map_err(|e| format!("zip entry error in {name}: {e}"))?;
            if file.is_dir() {
                continue;
            }
            let base = file
                .name()
                .rsplit('/')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            if !needed.contains(base.as_str()) || files.contains_key(&base) {
                continue;
            }
            let mut buf = Vec::with_capacity(file.size() as usize);
            file.read_to_end(&mut buf)
                .map_err(|e| format!("failed reading {base} in {name}: {e}"))?;
            files.insert(base, buf);
        }

        let mut routes = IndexMap::new();
        read_csv_table(files.get("routes.txt"), |rec, cols| {
            let route_id = col(rec, cols, "route_id").to_string();
            if route_id.is_empty() {
                return;
            }
            routes.insert(
                route_id.clone(),
                RouteMeta {
                    route_id,
                    short_name: col(rec, cols, "route_short_name").to_string(),
                    long_name: col(rec, cols, "route_long_name").to_string(),
                    route_type: col(rec, cols, "route_type").to_string(),
                    color: col(rec, cols, "route_color").to_string(),
                },
            );
        })?;

        let mut stops = IndexMap::new();
        read_csv_table(files.get("stops.txt"), |rec, cols| {
            let stop_id = col(rec, cols, "stop_id").to_string();
            if stop_id.is_empty() {
                return;
            }
            let stop_name_raw = col(rec, cols, "stop_name");
            let stop_name = if stop_name_raw.is_empty() {
                stop_id.clone()
            } else {
                stop_name_raw.to_string()
            };
            let lat = col(rec, cols, "stop_lat").parse::<f64>().unwrap_or(0.0);
            let lon = col(rec, cols, "stop_lon").parse::<f64>().unwrap_or(0.0);
            stops.insert(
                stop_id.clone(),
                RawStop {
                    stop_id,
                    stop_name,
                    lat: if lat.is_finite() { lat } else { 0.0 },
                    lon: if lon.is_finite() { lon } else { 0.0 },
                    location_type: col(rec, cols, "location_type").to_string(),
                    parent_station: col(rec, cols, "parent_station").to_string(),
                },
            );
        })?;

        let mut stop_to_canon = IndexMap::with_capacity(stops.len());
        let mut canonical_meta = IndexMap::new();
        for s in stops.values() {
            if s.location_type == "1" {
                stop_to_canon.insert(s.stop_id.clone(), s.stop_id.clone());
                canonical_meta.insert(
                    s.stop_id.clone(),
                    CanonicalStationMeta {
                        name: s.stop_name.clone(),
                        lat: s.lat,
                        lon: s.lon,
                    },
                );
            } else {
                let cid = if s.parent_station.is_empty() {
                    s.stop_id.clone()
                } else {
                    s.parent_station.clone()
                };
                stop_to_canon.insert(s.stop_id.clone(), cid.clone());
                if !canonical_meta.contains_key(&cid) {
                    let parent = stops.get(&cid).unwrap_or(s);
                    canonical_meta.insert(
                        cid,
                        CanonicalStationMeta {
                            name: parent.stop_name.clone(),
                            lat: parent.lat,
                            lon: parent.lon,
                        },
                    );
                }
            }
        }

        let mut trips = IndexMap::new();
        read_csv_table(files.get("trips.txt"), |rec, cols| {
            let trip_id = col(rec, cols, "trip_id").to_string();
            let route_id = col(rec, cols, "route_id").to_string();
            if trip_id.is_empty() {
                return;
            }
            let (rtype, short_name) = routes
                .get(&route_id)
                .map(|r| (r.route_type.as_str(), r.short_name.as_str()))
                .unwrap_or(("", ""));
            if filter.is_excluded(&route_id, short_name, rtype) {
                return;
            }
            trips.insert(
                trip_id.clone(),
                TripMeta {
                    trip_id,
                    route_id,
                    service_id: col(rec, cols, "service_id").to_string(),
                    shape_id: col(rec, cols, "shape_id").to_string(),
                    direction_id: col(rec, cols, "direction_id").to_string(),
                },
            );
        })?;

        let mut trip_stops: IndexMap<String, Vec<TripStopTuple>> =
            IndexMap::with_capacity(trips.len());
        read_csv_table(files.get("stop_times.txt"), |rec, cols| {
            let trip_id = col(rec, cols, "trip_id");
            if !trips.contains_key(trip_id) {
                return;
            }
            let mut arr = parse_gtfs_time(col(rec, cols, "arrival_time"));
            let mut dep = parse_gtfs_time(col(rec, cols, "departure_time"));
            if arr.is_none() {
                arr = dep;
            }
            if dep.is_none() {
                dep = arr;
            }
            let (Some(arr_min), Some(dep_min)) = (arr, dep) else {
                return;
            };
            let raw_stop_id = col(rec, cols, "stop_id").to_string();
            let canon_id = stop_to_canon
                .get(&raw_stop_id)
                .cloned()
                .unwrap_or_else(|| raw_stop_id.clone());
            let seq = col(rec, cols, "stop_sequence").parse::<i64>().unwrap_or(0);
            trip_stops
                .entry(trip_id.to_string())
                .or_default()
                .push(TripStopTuple {
                    seq,
                    canon_id,
                    arr_min,
                    dep_min,
                    raw_stop_id,
                });
        })?;

        for list in trip_stops.values_mut() {
            list.sort_by_key(|s| s.seq);
        }

        let mut calendar = Vec::new();
        read_csv_table(files.get("calendar.txt"), |rec, cols| {
            let service_id = col(rec, cols, "service_id").to_string();
            if service_id.is_empty() {
                return;
            }
            calendar.push(CalendarRow {
                service_id,
                start_date: col(rec, cols, "start_date").to_string(),
                end_date: col(rec, cols, "end_date").to_string(),
                days: [
                    col(rec, cols, "sunday") == "1",
                    col(rec, cols, "monday") == "1",
                    col(rec, cols, "tuesday") == "1",
                    col(rec, cols, "wednesday") == "1",
                    col(rec, cols, "thursday") == "1",
                    col(rec, cols, "friday") == "1",
                    col(rec, cols, "saturday") == "1",
                ],
            });
        })?;

        let mut calendar_dates: IndexMap<String, Vec<CalendarDateEx>> = IndexMap::new();
        read_csv_table(files.get("calendar_dates.txt"), |rec, cols| {
            let ds = col(rec, cols, "date").to_string();
            let service_id = col(rec, cols, "service_id").to_string();
            let exception_type = col(rec, cols, "exception_type").to_string();
            if ds.is_empty() || service_id.is_empty() {
                return;
            }
            calendar_dates.entry(ds).or_default().push(CalendarDateEx {
                service_id,
                exception_type,
            });
        })?;

        let mut transfers = Vec::new();
        read_csv_table(files.get("transfers.txt"), |rec, cols| {
            let from_stop_id = col(rec, cols, "from_stop_id").to_string();
            let to_stop_id = col(rec, cols, "to_stop_id").to_string();
            let min_transfer_time = col(rec, cols, "min_transfer_time").to_string();
            if !from_stop_id.is_empty() && !to_stop_id.is_empty() {
                transfers.push(TransferRule {
                    from_stop_id,
                    to_stop_id,
                    min_transfer_time,
                });
            }
        })?;

        Ok(Self {
            name: name.to_string(),
            rail_only,
            exclude_route_types,
            stops,
            canonical_meta,
            stop_to_canon,
            routes,
            trips,
            trip_stops,
            transfers,
            calendar,
            calendar_dates,
        })
    }

    pub fn active_services_on_days(&self, days: i64) -> HashSet<String> {
        let ds = format_ymd_days(days);
        let dow = dow_sun0(days);
        let mut active = HashSet::new();
        for row in &self.calendar {
            if row.start_date.as_str() <= ds.as_str()
                && ds.as_str() <= row.end_date.as_str()
                && row.days[dow]
            {
                active.insert(row.service_id.clone());
            }
        }
        if let Some(ex_list) = self.calendar_dates.get(&ds) {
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

    pub fn pick_representative_dates(&self, target_iso_date: &str) -> RepresentativeDatesMap {
        let target_days = parse_iso_days(target_iso_date).unwrap_or(20796); // 2026-12-09 fallback
        let mut all_days = Vec::new();
        for row in &self.calendar {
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
        for ds in self.calendar_dates.keys() {
            if ds.len() == 8 {
                if let Some(d) = parse_gtfs_ymd_days(ds) {
                    all_days.push(d);
                }
            }
        }
        if all_days.is_empty() {
            return RepresentativeDatesMap {
                weekday: RepresentativeDayInfo {
                    date: target_iso_date.to_string(),
                    trip_count: 0,
                    services: HashSet::new(),
                },
                saturday: RepresentativeDayInfo {
                    date: target_iso_date.to_string(),
                    trip_count: 0,
                    services: HashSet::new(),
                },
                sunday: RepresentativeDayInfo {
                    date: target_iso_date.to_string(),
                    trip_count: 0,
                    services: HashSet::new(),
                },
            };
        }

        let min_all = *all_days.iter().min().unwrap();
        let max_all = *all_days.iter().max().unwrap();
        let mut min_d = min_all.max(target_days - 45);
        let mut max_d = max_all.min(target_days + 90);
        if min_d > max_d {
            min_d = min_all;
            max_d = max_all.min(min_all + 90);
        }

        let mut trips_per_svc = HashMap::<&str, usize>::new();
        for t in self.trips.values() {
            *trips_per_svc.entry(t.service_id.as_str()).or_insert(0) += 1;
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
            let svcs = self.active_services_on_days(cur);
            let mut cnt = 0usize;
            for s in &svcs {
                cnt += trips_per_svc.get(s.as_str()).copied().unwrap_or(0);
            }
            if cnt > 0 {
                bucket.push(BucketItem {
                    days: cur,
                    trip_count: cnt,
                    services: svcs,
                });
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
            let chosen = best.unwrap();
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

    pub fn apply_stop_canonical_map(
        &mut self,
        remap: &HashMap<String, String>,
        name_overrides: Option<&HashMap<String, String>>,
    ) {
        let has_names = name_overrides.is_some_and(|m| !m.is_empty());
        if remap.is_empty() && !has_names {
            return;
        }

        for cid in self.stop_to_canon.values_mut() {
            if let Some(target) = remap.get(cid.as_str()) {
                if target != cid {
                    *cid = target.clone();
                }
            }
        }

        for (src_id, target_id) in remap {
            if src_id == target_id {
                continue;
            }
            if !self.canonical_meta.contains_key(target_id) {
                if let Some(src_meta) = self.canonical_meta.get(src_id).cloned() {
                    self.canonical_meta.insert(target_id.clone(), src_meta);
                }
            }
            self.canonical_meta.shift_remove(src_id);
        }

        if let Some(overrides) = name_overrides {
            for (cid, next_name) in overrides {
                if let Some(meta) = self.canonical_meta.get_mut(cid) {
                    if !next_name.is_empty() {
                        meta.name = next_name.clone();
                    }
                }
            }
        }

        for list in self.trip_stops.values_mut() {
            let mut collapsed: Vec<TripStopTuple> = Vec::with_capacity(list.len());
            for st in list.iter() {
                let next_cid = remap
                    .get(&st.canon_id)
                    .cloned()
                    .unwrap_or_else(|| st.canon_id.clone());
                if let Some(prev) = collapsed.last_mut() {
                    if prev.canon_id == next_cid {
                        prev.arr_min = prev.arr_min.min(st.arr_min);
                        prev.dep_min = prev.dep_min.max(st.dep_min);
                        continue;
                    }
                }
                collapsed.push(TripStopTuple {
                    seq: st.seq,
                    canon_id: next_cid,
                    arr_min: st.arr_min,
                    dep_min: st.dep_min,
                    raw_stop_id: st.raw_stop_id.clone(),
                });
            }
            *list = collapsed;
        }
    }
}

fn ends_with_ci_ws(s: &str, suffix: &str) -> bool {
    if s.len() < suffix.len() {
        return false;
    }
    let idx = s.len() - suffix.len();
    if !s.is_char_boundary(idx) {
        return false;
    }
    if !s[idx..].eq_ignore_ascii_case(suffix) {
        return false;
    }
    idx == 0 || s[..idx].ends_with(|c: char| c.is_whitespace())
}

fn strip_directional_suffix_token(prefix: &str) -> Option<&str> {
    let trimmed = prefix.trim_end();
    for tok in [
        "Northbound",
        "Southbound",
        "Eastbound",
        "Westbound",
        "Subway",
        "LRT",
    ] {
        if ends_with_ci_ws(trimmed, tok) {
            let base = trimmed[..trimmed.len() - tok.len()].trim_end();
            let base = base.strip_suffix('-').map(str::trim_end).unwrap_or(base);
            if !base.is_empty() {
                return Some(base);
            }
        }
    }
    None
}

pub fn strip_directional_platform_display_suffix(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }

    // Community Transit Swift style: "... (NB|SB|EB|WB) Station" -> "... Station"
    if ends_with_ci_ws(s, "Station") {
        let before_station = s[..s.len() - "Station".len()].trim_end();
        for dir in ["NB", "SB", "EB", "WB"] {
            if ends_with_ci_ws(before_station, dir) {
                let base = before_station[..before_station.len() - dir.len()].trim_end();
                if !base.is_empty() {
                    return Some(format!("{base} Station"));
                }
            }
        }
    }

    // TTC style: "... [- ] (Northbound|Southbound|Eastbound|Westbound|Subway|LRT) Platform[ Towards ...]"
    let lower = s.to_ascii_lowercase();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find(" platform") {
        let idx = search_from + rel;
        let after_start = idx + " platform".len();
        let rest = &lower[after_start..];
        if rest.is_empty() || rest.starts_with(" towards ") {
            if let Some(base) = strip_directional_suffix_token(&s[..idx]) {
                return Some(base.to_string());
            }
        }
        search_from = after_start;
    }

    None
}

fn normalize_directional_label(raw: &str) -> String {
    let mut s =
        strip_directional_platform_display_suffix(raw).unwrap_or_else(|| raw.trim().to_string());
    // ^Metro\s+/i
    if s.len() >= 6 && s[..5].eq_ignore_ascii_case("metro") && s.as_bytes()[5].is_ascii_whitespace()
    {
        s = s[5..].trim_start().to_string();
    }
    // /\s*\/\s*(Downtown|Downtn|Outbound|Outbd|Inbound|Inbd|Bayview|Caltrain|Balboa Park)$/i
    let slash_tokens = [
        "Downtown",
        "Downtn",
        "Outbound",
        "Outbd",
        "Inbound",
        "Inbd",
        "Bayview",
        "Caltrain",
        "Balboa Park",
    ];
    for tok in slash_tokens {
        if let Some(slash_pos) = s.rfind('/') {
            let after = s[slash_pos + 1..].trim();
            if after.eq_ignore_ascii_case(tok) {
                s = s[..slash_pos].trim_end().to_string();
                break;
            }
        }
    }
    for tok in ["Outbound", "Outbd", "Inbound", "Inbd", "Arrive"] {
        if ends_with_ci_ws(&s, tok) {
            let new_len = s.len() - tok.len();
            s = s[..new_len].trim_end().to_string();
            break;
        }
    }
    if ends_with_ci_ws(&s, "Station") {
        let new_len = s.len() - "Station".len();
        s = s[..new_len].trim_end().to_string();
    }
    s.trim().to_ascii_lowercase()
}

pub fn apply_feed_normalization(feed: &mut GtfsFeed, cfg: &FeedDataConfig) {
    let mut trip_counts = HashMap::<String, usize>::new();
    let mut active_stops = HashSet::<String>::new();
    for stops in feed.trip_stops.values() {
        let mut seen = HashSet::<&str>::new();
        for s in stops {
            active_stops.insert(s.canon_id.clone());
            if seen.insert(s.canon_id.as_str()) {
                *trip_counts.entry(s.canon_id.clone()).or_insert(0) += 1;
            }
        }
    }

    let mut explicit_targets = HashSet::<String>::new();
    if let Some(merges) = &cfg.stop_merges {
        if !merges.is_empty() {
            let mut remap = HashMap::new();
            let mut names = HashMap::new();
            for rule in merges {
                explicit_targets.insert(rule.target.clone());
                for alias in &rule.aliases {
                    if alias != &rule.target {
                        remap.insert(alias.clone(), rule.target.clone());
                    }
                }
                if let Some(n) = &rule.name {
                    names.insert(rule.target.clone(), n.clone());
                }
            }
            feed.apply_stop_canonical_map(&remap, Some(&names));
        }
    }

    if cfg.merge_transfers == Some(true) && !feed.transfers.is_empty() {
        let cids: Vec<String> = feed.canonical_meta.keys().cloned().collect();
        let mut idx_by_cid = HashMap::<String, usize>::with_capacity(cids.len());
        for (i, cid) in cids.iter().enumerate() {
            idx_by_cid.insert(cid.clone(), i);
        }
        let mut parent: Vec<usize> = (0..cids.len()).collect();
        fn find(parent: &mut [usize], mut x: usize) -> usize {
            while parent[x] != x {
                parent[x] = parent[parent[x]];
                x = parent[x];
            }
            x
        }
        for tr in &feed.transfers {
            let a = feed
                .stop_to_canon
                .get(&tr.from_stop_id)
                .map(String::as_str)
                .unwrap_or(&tr.from_stop_id);
            let b = feed
                .stop_to_canon
                .get(&tr.to_stop_id)
                .map(String::as_str)
                .unwrap_or(&tr.to_stop_id);
            if a != b {
                if let (Some(&ia), Some(&ib)) = (idx_by_cid.get(a), idx_by_cid.get(b)) {
                    let ra = find(&mut parent, ia);
                    let rb = find(&mut parent, ib);
                    if ra != rb {
                        parent[rb] = ra;
                    }
                }
            }
        }
        let mut comps = IndexMap::<usize, Vec<String>>::new();
        for (i, cid) in cids.into_iter().enumerate() {
            let root = find(&mut parent, i);
            comps.entry(root).or_default().push(cid);
        }
        let mut tr_remap = HashMap::new();
        for mut members in comps.into_values() {
            if members.len() <= 1 {
                continue;
            }
            members.sort_by(|a, b| {
                let a_exp = explicit_targets.contains(a);
                let b_exp = explicit_targets.contains(b);
                b_exp
                    .cmp(&a_exp)
                    .then_with(|| {
                        trip_counts
                            .get(b)
                            .copied()
                            .unwrap_or(0)
                            .cmp(&trip_counts.get(a).copied().unwrap_or(0))
                    })
                    .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
                    .then_with(|| a.cmp(b))
            });
            let rep = members[0].clone();
            for m in &members {
                if m != &rep {
                    tr_remap.insert(m.clone(), rep.clone());
                }
            }
        }
        if !tr_remap.is_empty() {
            feed.apply_stop_canonical_map(&tr_remap, None);
        }
    }

    if cfg.merge_directional_stops == Some(true) {
        struct DirGroup {
            norm: String,
            lat: f64,
            lon: f64,
            ids: Vec<String>,
        }
        let mut sorted_active: Vec<String> = active_stops.into_iter().collect();
        sorted_active.sort();
        let mut groups: Vec<DirGroup> = Vec::new();
        for cid in sorted_active {
            let Some(meta) = feed.canonical_meta.get(&cid) else {
                continue;
            };
            let nk = normalize_directional_label(&meta.name);
            if nk.is_empty() {
                continue;
            }
            if let Some(g) = groups
                .iter_mut()
                .find(|g| g.norm == nk && haversine_km(g.lat, g.lon, meta.lat, meta.lon) < 0.22)
            {
                g.ids.push(cid);
            } else {
                groups.push(DirGroup {
                    norm: nk,
                    lat: meta.lat,
                    lon: meta.lon,
                    ids: vec![cid],
                });
            }
        }
        let mut dir_remap = HashMap::new();
        for mut g in groups {
            if g.ids.len() <= 1 {
                continue;
            }
            g.ids.sort_by(|a, b| {
                let a_exp = explicit_targets.contains(a);
                let b_exp = explicit_targets.contains(b);
                b_exp
                    .cmp(&a_exp)
                    .then_with(|| {
                        trip_counts
                            .get(b)
                            .copied()
                            .unwrap_or(0)
                            .cmp(&trip_counts.get(a).copied().unwrap_or(0))
                    })
                    .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
                    .then_with(|| a.cmp(b))
            });
            let rep = g.ids[0].clone();
            for m in &g.ids {
                if m != &rep {
                    dir_remap.insert(m.clone(), rep.clone());
                }
            }
        }
        let mut dir_names = HashMap::new();
        for (cid, meta) in &feed.canonical_meta {
            if explicit_targets.contains(cid) || dir_remap.contains_key(cid) {
                continue;
            }
            if let Some(clean_name) = strip_directional_platform_display_suffix(&meta.name) {
                if clean_name != meta.name {
                    dir_names.insert(cid.clone(), clean_name);
                }
            }
        }
        if !dir_remap.is_empty() || !dir_names.is_empty() {
            feed.apply_stop_canonical_map(&dir_remap, Some(&dir_names));
        }
    }
}

/// Compiles a normalized `GtfsFeed` and representative service dates into an owned `FeedScheduleShard`.
/// Expects `apply_feed_normalization` to have already canonicalized stops when multi-agency merging applies.
#[allow(clippy::too_many_arguments)]
pub fn build_schedule_shard(
    feed_id: &str,
    name: &str,
    default_mode: ModeCode,
    allow_transfers: bool,
    tz_offset_min: i16,
    feed: &GtfsFeed,
    rep_dates: &RepresentativeDatesMap,
    stop_slug_by_id: &HashMap<String, String>,
    stop_code_by_id: &HashMap<String, String>,
    stop_name_by_id: &HashMap<String, String>,
    exclude_route_types: &HashSet<String>,
    route_tier_by_id: &HashMap<String, RouteTierInfo<'_>>,
) -> FeedScheduleShard {
    let filter = RouteFilter::from_exclude_set(exclude_route_types);
    build_schedule_shard_with_filter(
        feed_id,
        name,
        default_mode,
        allow_transfers,
        tz_offset_min,
        feed,
        rep_dates,
        stop_slug_by_id,
        stop_code_by_id,
        stop_name_by_id,
        &filter,
        route_tier_by_id,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn build_schedule_shard_with_filter(
    feed_id: &str,
    name: &str,
    default_mode: ModeCode,
    allow_transfers: bool,
    tz_offset_min: i16,
    feed: &GtfsFeed,
    rep_dates: &RepresentativeDatesMap,
    stop_slug_by_id: &HashMap<String, String>,
    stop_code_by_id: &HashMap<String, String>,
    stop_name_by_id: &HashMap<String, String>,
    filter: &RouteFilter,
    route_tier_by_id: &HashMap<String, RouteTierInfo<'_>>,
) -> FeedScheduleShard {
    let mut active_svcs = HashSet::new();
    active_svcs.extend(rep_dates.weekday.services.iter().map(String::as_str));
    active_svcs.extend(rep_dates.saturday.services.iter().map(String::as_str));
    active_svcs.extend(rep_dates.sunday.services.iter().map(String::as_str));

    struct CandTrip<'a> {
        service_id: &'a str,
        route_id: &'a str,
        stops: &'a [TripStopTuple],
    }

    let mut candidate_trips = Vec::new();
    let mut used_stop_ids = HashSet::<&str>::new();
    let mut used_route_ids = HashSet::<&str>::new();

    for (tid, t) in &feed.trips {
        if !active_svcs.contains(t.service_id.as_str()) {
            continue;
        }
        if let Some(rm) = feed.routes.get(&t.route_id) {
            if filter.is_excluded(&t.route_id, &rm.short_name, &rm.route_type) {
                continue;
            }
        }
        let Some(raw_stops) = feed.trip_stops.get(tid) else {
            continue;
        };
        if raw_stops.len() < 2 {
            continue;
        }
        used_route_ids.insert(t.route_id.as_str());
        for s in raw_stops {
            used_stop_ids.insert(s.canon_id.as_str());
        }
        candidate_trips.push(CandTrip {
            service_id: &t.service_id,
            route_id: &t.route_id,
            stops: raw_stops,
        });
    }

    let mut sorted_stop_ids: Vec<&str> = used_stop_ids.into_iter().collect();
    sorted_stop_ids.sort_unstable();
    let mut stops = Vec::with_capacity(sorted_stop_ids.len());
    let mut stop_idx_map = HashMap::<&str, usize>::with_capacity(sorted_stop_ids.len());
    for cid in sorted_stop_ids {
        let Some(meta) = feed.canonical_meta.get(cid) else {
            continue;
        };
        let idx = stops.len();
        stop_idx_map.insert(cid, idx);
        let slug = stop_slug_by_id.get(cid).cloned().unwrap_or_else(|| {
            let mut s = String::new();
            let mut prev = false;
            for ch in cid.chars() {
                let low = ch.to_ascii_lowercase();
                if low.is_ascii_lowercase() || low.is_ascii_digit() {
                    s.push(low);
                    prev = false;
                } else if !prev {
                    s.push('-');
                    prev = true;
                }
            }
            s
        });
        stops.push(FeedStopRecord {
            id: cid.to_string(),
            code: stop_code_by_id.get(cid).cloned(),
            slug,
            name: stop_name_by_id
                .get(cid)
                .cloned()
                .unwrap_or_else(|| meta.name.clone()),
            lat: round_to(meta.lat, 5),
            lon: round_to(meta.lon, 5),
        });
    }

    let mut sorted_route_ids: Vec<&str> = used_route_ids.into_iter().collect();
    sorted_route_ids.sort_unstable();
    let mut routes = Vec::with_capacity(sorted_route_ids.len());
    let mut route_idx_map = HashMap::<&str, u16>::with_capacity(sorted_route_ids.len());
    for rid in sorted_route_ids {
        let rm = feed.routes.get(rid);
        let mode = rm
            .map(|r| filter.resolve_mode(rid, &r.short_name, &r.route_type, default_mode))
            .unwrap_or(default_mode);
        let tier_info = route_tier_by_id.get(rid);
        let idx = routes.len() as u16;
        route_idx_map.insert(rid, idx);
        routes.push(FeedRouteRecord {
            id: rid.to_string(),
            short_name: rm.map(|r| r.short_name.clone()).unwrap_or_default(),
            long_name: rm.map(|r| r.long_name.clone()).unwrap_or_default(),
            mode,
            tier_slug: tier_info.map(|t| t.slug.to_string()),
            tier_name: tier_info.map(|t| t.name.to_string()),
            tier_tagline: tier_info.map(|t| t.tagline.to_string()),
        });
    }

    let mut patterns: Vec<Vec<usize>> = Vec::new();
    let mut pat_key_to_idx = HashMap::<Vec<usize>, u16>::new();
    let mut offsets: Vec<Vec<f64>> = Vec::new();
    let mut off_key_to_idx = HashMap::<Vec<i32>, u32>::new();

    let mut weekday = Vec::new();
    let mut saturday = Vec::new();
    let mut sunday = Vec::new();

    for ct in candidate_trips {
        let Some(&r_idx) = route_idx_map.get(ct.route_id) else {
            continue;
        };
        let mut s_idx = Vec::with_capacity(ct.stops.len());
        let mut deps_t = Vec::with_capacity(ct.stops.len());
        let mut arrs_t = Vec::with_capacity(ct.stops.len());

        for st in ct.stops {
            let Some(&si) = stop_idx_map.get(st.canon_id.as_str()) else {
                continue;
            };
            s_idx.push(si);
            deps_t.push(js_round(round_to(st.dep_min, 1) * 10.0) as i32);
            arrs_t.push(js_round(round_to(st.arr_min, 1) * 10.0) as i32);
        }
        if s_idx.len() < 2 {
            continue;
        }

        let pat_idx = if let Some(&idx) = pat_key_to_idx.get(&s_idx) {
            idx
        } else {
            let idx = patterns.len() as u16;
            pat_key_to_idx.insert(s_idx.clone(), idx);
            patterns.push(s_idx);
            idx
        };

        let t0_t = deps_t[0];
        let dep_off_t: Vec<i32> = deps_t.iter().map(|&d| d - t0_t).collect();
        let arr_off_t: Vec<i32> = arrs_t.iter().map(|&a| a - t0_t).collect();

        let dep_off_idx = if let Some(&idx) = off_key_to_idx.get(&dep_off_t) {
            idx
        } else {
            let idx = offsets.len() as u32;
            offsets.push(dep_off_t.iter().map(|&t| t as f64 / 10.0).collect());
            off_key_to_idx.insert(dep_off_t.clone(), idx);
            idx
        };

        let same_arr = dep_off_t == arr_off_t;
        let arr_off_idx = if same_arr {
            None
        } else if let Some(&idx) = off_key_to_idx.get(&arr_off_t) {
            Some(idx)
        } else {
            let idx = offsets.len() as u32;
            offsets.push(arr_off_t.iter().map(|&t| t as f64 / 10.0).collect());
            off_key_to_idx.insert(arr_off_t, idx);
            Some(idx)
        };

        let encoded = CompactTripTuple {
            route_idx: r_idx,
            pattern_idx: pat_idx,
            dep_off_idx,
            t0: t0_t as f64 / 10.0,
            arr_off_idx,
        };

        if rep_dates.weekday.services.contains(ct.service_id) {
            weekday.push(encoded);
        }
        if rep_dates.saturday.services.contains(ct.service_id) {
            saturday.push(encoded);
        }
        if rep_dates.sunday.services.contains(ct.service_id) {
            sunday.push(encoded);
        }
    }

    FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode,
        allow_transfers,
        tz_offset_min: Some(tz_offset_min),
        dates: ServiceDates {
            weekday: rep_dates.weekday.date.clone(),
            saturday: rep_dates.saturday.date.clone(),
            sunday: rep_dates.sunday.date.clone(),
        },
        stops,
        routes,
        patterns,
        offsets,
        weekday,
        saturday,
        sunday,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directional_platform_display_and_merge_normalization() {
        assert_eq!(
            strip_directional_platform_display_suffix("Queen Station - Northbound Platform"),
            Some("Queen Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix("Eglinton Station Eastbound Platform"),
            Some("Eglinton Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix(
                "Union Station - Northbound Platform Towards Finch"
            ),
            Some("Union Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix("Finch Station - Subway Platform"),
            Some("Finch Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix("Kennedy Station LRT Platform"),
            Some("Kennedy Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix("148th St SW NB Station"),
            Some("148th St SW Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix("Larch Way EB Station"),
            Some("Larch Way Station".to_string())
        );
        assert_eq!(
            strip_directional_platform_display_suffix(
                "Dundas St West at Dundas West Outer Platform"
            ),
            None
        );

        assert_eq!(
            normalize_directional_label("Queen Station - Northbound Platform"),
            "queen"
        );
        assert_eq!(
            normalize_directional_label("Queen Station - Southbound Platform"),
            "queen"
        );
        assert_eq!(
            normalize_directional_label("Eglinton Station Eastbound Platform"),
            "eglinton"
        );
        assert_eq!(
            normalize_directional_label("148th St SW NB Station"),
            "148th st sw"
        );
        assert_eq!(
            normalize_directional_label("148th St SW SB Station"),
            "148th st sw"
        );
    }
}

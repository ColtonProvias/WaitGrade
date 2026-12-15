//! GTFS static `.zip` parsing, representative date selection, stop clustering/merging,
//! and route/trip normalization into per-feed `FeedScheduleShard` structures.

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};

use indexmap::IndexMap;
use waitgrade_core::headway::{haversine_km, js_round, round_to};
use waitgrade_core::service_lines::{
    normalize_hex_color, pick_accessible_text_color, DEFAULT_ROUTE_COLOR,
};
use waitgrade_core::shard_io::{
    iana_to_standard_offset_min, infer_na_tz_offset_from_coords, STOP_FLAG_NO_DROPOFF,
    STOP_FLAG_NO_PICKUP,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};
use zip::ZipArchive;

use crate::calendar::{
    dow_sun0, format_iso_days, format_ymd_days, parse_gtfs_ymd_days, parse_iso_days,
    today_utc_days,
};
use crate::config::{BrandingKeyMode, FeedBrandingConfig, FeedDataConfig};

#[derive(Clone, Debug)]
pub struct RawStop {
    pub stop_id: String,
    pub stop_name: String,
    pub lat: f64,
    pub lon: f64,
    pub location_type: String,
    pub parent_station: String,
    pub stop_timezone: String,
}

#[derive(Clone, Debug)]
pub struct CanonicalStationMeta {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    pub tz_offset_min: Option<i16>,
}

#[derive(Clone, Debug)]
pub struct RouteMeta {
    pub route_id: String,
    pub short_name: String,
    pub long_name: String,
    pub route_type: String,
    pub color: String,
    pub text_color: String,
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
    pub pickup_type: u8,
    pub drop_off_type: u8,
    pub has_time: bool,
    pub shape_dist: Option<f64>,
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

#[derive(Clone, Copy, Debug)]
pub struct RouteTierInfo<'a> {
    pub slug: &'a str,
    pub name: &'a str,
    pub tagline: &'a str,
}

#[derive(Clone, Debug)]
struct RouteTierRule<'a> {
    info: RouteTierInfo<'a>,
    route_ids: HashSet<String>,
    route_names_lower: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct RouteTierMatcher<'a> {
    rules: Vec<RouteTierRule<'a>>,
}

impl<'a> RouteTierMatcher<'a> {
    pub fn from_feed_config(cfg: &'a FeedDataConfig) -> Self {
        let mut rules = Vec::new();
        for rt in cfg.route_tiers.as_deref().unwrap_or(&[]) {
            let route_ids = rt
                .route_ids
                .iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            let route_names_lower = rt
                .route_names
                .as_deref()
                .unwrap_or(&[])
                .iter()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            rules.push(RouteTierRule {
                info: RouteTierInfo {
                    slug: &rt.slug,
                    name: &rt.name,
                    tagline: &rt.tagline,
                },
                route_ids,
                route_names_lower,
            });
        }
        Self { rules }
    }

    pub fn resolve(
        &self,
        route_id: &str,
        short_name: &str,
        long_name: &str,
    ) -> Option<RouteTierInfo<'a>> {
        let rid = route_id.trim();
        for rule in &self.rules {
            if !rid.is_empty() && rule.route_ids.contains(rid) {
                return Some(rule.info);
            }
        }
        let sn = short_name.trim().to_ascii_lowercase();
        let ln = long_name.trim().to_ascii_lowercase();
        for rule in &self.rules {
            for cand in &rule.route_names_lower {
                if (!sn.is_empty() && sn == *cand)
                    || (!ln.is_empty() && (ln == *cand || ln.contains(cand.as_str())))
                {
                    return Some(rule.info);
                }
            }
        }
        None
    }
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
    pub brt_route_id_prefixes: Vec<String>,
    pub brt_route_short_names: HashSet<String>,
}

impl RouteFilter {
    pub fn from_feed_config(cfg: &FeedDataConfig) -> Self {
        let to_set = |opt: Option<&Vec<String>>| -> HashSet<String> {
            opt.map(|list| list.iter().map(|s| s.trim().to_string()).collect())
                .unwrap_or_default()
        };
        let to_prefixes = |opt: Option<&Vec<String>>| -> Vec<String> {
            opt.map(|list| {
                list.iter()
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
                .map(|list| list.iter().map(|s| s.trim().to_string()).collect()),
            include_route_ids: to_set(cfg.include_route_ids.as_ref()),
            include_route_short_names: to_set(cfg.include_route_short_names.as_ref()),
            brt_route_ids: to_set(cfg.brt_route_ids.as_ref()),
            brt_route_id_prefixes: to_prefixes(cfg.brt_route_id_prefixes.as_ref()),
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
        let rid = route_id.trim();
        self.brt_route_ids.contains(rid)
            || self
                .brt_route_id_prefixes
                .iter()
                .any(|prefix| rid.starts_with(prefix.as_str()))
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
        Self::from_zip_bytes_with_options(name, zip_bytes, filter, false)
    }

    pub fn from_zip_bytes_with_options(
        name: &str,
        zip_bytes: &[u8],
        filter: &RouteFilter,
        is_multi_timezone: bool,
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
                    text_color: col(rec, cols, "route_text_color").to_string(),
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
                    stop_timezone: col(rec, cols, "stop_timezone").trim().to_string(),
                },
            );
        })?;

        let mut stop_to_canon = IndexMap::with_capacity(stops.len());
        let mut canonical_meta = IndexMap::<String, CanonicalStationMeta>::new();
        for s in stops.values() {
            if s.location_type == "1" {
                stop_to_canon.insert(s.stop_id.clone(), s.stop_id.clone());
                let tz_offset_min = iana_to_standard_offset_min(&s.stop_timezone).or_else(|| {
                    is_multi_timezone
                        .then(|| infer_na_tz_offset_from_coords(s.lat, s.lon))
                        .flatten()
                });
                canonical_meta.insert(
                    s.stop_id.clone(),
                    CanonicalStationMeta {
                        name: s.stop_name.clone(),
                        lat: s.lat,
                        lon: s.lon,
                        tz_offset_min,
                    },
                );
            } else {
                let cid = if s.parent_station.is_empty() {
                    s.stop_id.clone()
                } else {
                    s.parent_station.clone()
                };
                stop_to_canon.insert(s.stop_id.clone(), cid.clone());
                if let Some(existing) = canonical_meta.get_mut(&cid) {
                    if let Some(child_tz) = iana_to_standard_offset_min(&s.stop_timezone) {
                        if existing.tz_offset_min.is_none() || is_multi_timezone {
                            existing.tz_offset_min = Some(child_tz);
                        }
                    }
                } else {
                    let parent = stops.get(&cid).unwrap_or(s);
                    let tz_offset_min = iana_to_standard_offset_min(&parent.stop_timezone)
                        .or_else(|| iana_to_standard_offset_min(&s.stop_timezone))
                        .or_else(|| {
                            is_multi_timezone
                                .then(|| infer_na_tz_offset_from_coords(parent.lat, parent.lon))
                                .flatten()
                        });
                    canonical_meta.insert(
                        cid,
                        CanonicalStationMeta {
                            name: parent.stop_name.clone(),
                            lat: parent.lat,
                            lon: parent.lon,
                            tz_offset_min,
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
            let has_time = arr.is_some() && dep.is_some();
            let raw_stop_id = col(rec, cols, "stop_id").to_string();
            let canon_id = stop_to_canon
                .get(&raw_stop_id)
                .cloned()
                .unwrap_or_else(|| raw_stop_id.clone());
            let seq = col(rec, cols, "stop_sequence").parse::<i64>().unwrap_or(0);
            let pickup_type = if col(rec, cols, "pickup_type").trim() == "1" {
                1
            } else {
                0
            };
            let drop_off_type = if col(rec, cols, "drop_off_type").trim() == "1" {
                1
            } else {
                0
            };
            let shape_dist = col(rec, cols, "shape_dist_traveled")
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|v| v.is_finite());
            trip_stops
                .entry(trip_id.to_string())
                .or_default()
                .push(TripStopTuple {
                    seq,
                    canon_id,
                    arr_min: arr.unwrap_or(f64::NAN),
                    dep_min: dep.unwrap_or(f64::NAN),
                    raw_stop_id,
                    pickup_type,
                    drop_off_type,
                    has_time,
                    shape_dist,
                });
        })?;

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
                    for k in (anchor + 1)..next {
                        let frac = if use_shape && dist_span > 1e-6 {
                            (list[k].shape_dist.unwrap_or(d_start) - d_start) / dist_span
                        } else {
                            (k - anchor) as f64 / idx_span
                        };
                        let interp = t_start + frac * (t_end - t_start);
                        list[k].arr_min = interp;
                        list[k].dep_min = interp;
                        list[k].has_time = true;
                    }
                }
                anchor = next;
            }
            true
        });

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
        let target_days = parse_iso_days(target_iso_date).unwrap_or_else(today_utc_days);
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
            min_d = min_all.max(max_all - 90);
            max_d = max_all;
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

        if wd_items.is_empty() {
            for fallback_dow in [2, 4, 1, 5] {
                for cur in min_d..=max_d {
                    if dow_sun0(cur) != fallback_dow {
                        continue;
                    }
                    let svcs = self.active_services_on_days(cur);
                    let mut cnt = 0usize;
                    for s in &svcs {
                        cnt += trips_per_svc.get(s.as_str()).copied().unwrap_or(0);
                    }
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

    /// Returns the latest scheduled service date (`YYYY-MM-DD`) from `calendar.txt` and
    /// `calendar_dates.txt` (`exception_type == "1"`), preferring services used by retained trips.
    pub fn calendar_end_date(&self) -> Option<String> {
        let used_services: HashSet<&str> = self
            .trips
            .values()
            .map(|t| t.service_id.as_str())
            .collect();

        let compute_max = |filter_used: bool| -> Option<i64> {
            let mut max_day: Option<i64> = None;
            let mut push_day = |d: i64| {
                max_day = Some(match max_day {
                    Some(prev) => prev.max(d),
                    None => d,
                });
            };
            for row in &self.calendar {
                if filter_used && !used_services.contains(row.service_id.as_str()) {
                    continue;
                }
                if row.end_date.len() == 8 {
                    if let Some(d) = parse_gtfs_ymd_days(&row.end_date) {
                        push_day(d);
                    }
                }
            }
            for (ds, ex_list) in &self.calendar_dates {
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
                        prev.pickup_type = prev.pickup_type.min(st.pickup_type);
                        prev.drop_off_type = prev.drop_off_type.min(st.drop_off_type);
                        prev.has_time = prev.has_time || st.has_time;
                        continue;
                    }
                }
                collapsed.push(TripStopTuple {
                    seq: st.seq,
                    canon_id: next_cid,
                    arr_min: st.arr_min,
                    dep_min: st.dep_min,
                    raw_stop_id: st.raw_stop_id.clone(),
                    pickup_type: st.pickup_type,
                    drop_off_type: st.drop_off_type,
                    has_time: st.has_time,
                    shape_dist: st.shape_dist,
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

fn normalize_directional_label(raw: &str, extra_slash_tokens: &[String]) -> String {
    let mut s =
        strip_directional_platform_display_suffix(raw).unwrap_or_else(|| raw.trim().to_string());
    // ^Metro\s+/i
    if s.len() >= 6 && s[..5].eq_ignore_ascii_case("metro") && s.as_bytes()[5].is_ascii_whitespace()
    {
        s = s[5..].trim_start().to_string();
    }
    let generic_slash_tokens = [
        "Downtown",
        "Downtn",
        "Outbound",
        "Outbd",
        "Inbound",
        "Inbd",
    ];
    if let Some(slash_pos) = s.rfind('/') {
        let after = s[slash_pos + 1..].trim();
        let matched = generic_slash_tokens
            .iter()
            .any(|tok| after.eq_ignore_ascii_case(tok))
            || extra_slash_tokens
                .iter()
                .any(|tok| after.eq_ignore_ascii_case(tok.trim()));
        if matched {
            s = s[..slash_pos].trim_end().to_string();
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
    let extra_slash_tokens = cfg.directional_slash_tokens.as_deref().unwrap_or(&[]);
    let compute_stop_activity = |f: &GtfsFeed| -> (HashMap<String, usize>, HashSet<String>) {
        let mut counts = HashMap::<String, usize>::new();
        let mut active = HashSet::<String>::new();
        for stops in f.trip_stops.values() {
            let mut seen = HashSet::<&str>::new();
            for s in stops {
                active.insert(s.canon_id.clone());
                if seen.insert(s.canon_id.as_str()) {
                    *counts.entry(s.canon_id.clone()).or_insert(0) += 1;
                }
            }
        }
        (counts, active)
    };
    let (mut trip_counts, mut active_stops) = compute_stop_activity(feed);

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
            (trip_counts, active_stops) = compute_stop_activity(feed);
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
            (trip_counts, active_stops) = compute_stop_activity(feed);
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
            let nk = normalize_directional_label(&meta.name, extra_slash_tokens);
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

fn strip_ci_suffix_list<'a>(s: &'a str, suffixes: &[String]) -> &'a str {
    let mut cur = s.trim();
    for suf in suffixes {
        let sf = suf.trim();
        if !sf.is_empty() && cur.len() >= sf.len() {
            let idx = cur.len() - sf.len();
            if cur.is_char_boundary(idx) && cur[idx..].eq_ignore_ascii_case(sf) {
                cur = cur[..idx].trim();
            }
        }
    }
    cur
}

fn title_case_ascii_words(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut prev_word = false;
    for ch in lower.chars() {
        let is_word = ch.is_ascii_alphanumeric() || ch == '_';
        if is_word && !prev_word {
            out.push(ch.to_ascii_uppercase());
        } else {
            out.push(ch);
        }
        prev_word = is_word;
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedRouteBranding {
    pub service_key: String,
    pub short_name: String,
    pub long_name: Option<String>,
    pub color: String,
    pub text_color: String,
    pub sort_rank: u16,
}

pub fn resolve_route_branding(
    route_id: &str,
    route_short_name: &str,
    route_long_name: &str,
    route_color: &str,
    route_text_color: &str,
    branding: Option<&FeedBrandingConfig>,
) -> ResolvedRouteBranding {
    let rid = route_id.trim();
    let rsn = route_short_name.trim();
    let rln = route_long_name.trim();
    let raw_short = if !rsn.is_empty() { rsn } else { rid };

    let empty_vec: &[String] = &[];
    let short_suffixes = branding
        .and_then(|b| b.strip_short_name_suffixes.as_deref())
        .unwrap_or(empty_vec);
    let long_suffixes = branding
        .and_then(|b| b.strip_long_name_suffixes.as_deref())
        .unwrap_or(empty_vec);

    let stripped_short = strip_ci_suffix_list(raw_short, short_suffixes).to_string();
    let base_long = strip_ci_suffix_list(rln, long_suffixes);
    let stripped_long = if branding.and_then(|b| b.title_case_long_name) == Some(true)
        && !base_long.is_empty()
    {
        title_case_ascii_words(base_long)
    } else {
        base_long.to_string()
    };

    let matched_rule = branding
        .and_then(|b| b.rules.as_deref())
        .and_then(|rules| {
            let rln_low = rln.to_ascii_lowercase();
            rules.iter().find(|rule| {
                let m = &rule.r#match;
                let id_hit = m
                    .route_ids
                    .as_ref()
                    .is_some_and(|ids| ids.iter().any(|x| x == rid));
                let sn_hit = m.route_short_names.as_ref().is_some_and(|sns| {
                    sns.iter()
                        .any(|x| x == raw_short || x == stripped_short.as_str())
                });
                let ln_hit = m
                    .long_name_contains
                    .as_ref()
                    .is_some_and(|sub| rln_low.contains(&sub.to_ascii_lowercase()));
                id_hit || sn_hit || ln_hit
            })
        });

    let short_name = if let Some(s) = matched_rule.and_then(|r| r.short_name.as_deref()) {
        s.trim().to_string()
    } else if let Some(s) = branding.and_then(|b| b.default_short_name.as_deref()) {
        s.trim().to_string()
    } else {
        let mut base = if branding.and_then(|b| b.prefer_long_name) == Some(true)
            && !stripped_long.is_empty()
        {
            stripped_long.clone()
        } else if !stripped_short.is_empty() {
            stripped_short.clone()
        } else if !stripped_long.is_empty() {
            stripped_long.clone()
        } else {
            rid.to_string()
        };
        if let Some(suffix) = branding.and_then(|b| b.short_name_suffix.as_deref()) {
            base.push_str(suffix);
        }
        base
    };

    let long_name = if let Some(s) = matched_rule.and_then(|r| r.long_name.as_deref()) {
        let st = s.trim();
        (!st.is_empty()).then(|| st.to_string())
    } else if let Some(s) = branding.and_then(|b| b.default_long_name.as_deref()) {
        let st = s.trim();
        (!st.is_empty()).then(|| st.to_string())
    } else if !stripped_long.is_empty() && stripped_long != short_name {
        Some(stripped_long.clone())
    } else {
        None
    };

    let service_key = if let Some(k) = matched_rule.and_then(|r| r.key.as_deref()) {
        k.trim().to_string()
    } else if let Some(k) = branding.and_then(|b| b.collapse_key.as_deref()) {
        k.trim().to_string()
    } else {
        match branding.and_then(|b| b.key_mode).unwrap_or_default() {
            BrandingKeyMode::RouteId => rid.to_string(),
            BrandingKeyMode::RouteIdLower => rid.to_ascii_lowercase(),
            BrandingKeyMode::ShortNameLower => {
                if !stripped_short.is_empty() {
                    stripped_short.to_ascii_lowercase()
                } else {
                    rid.to_ascii_lowercase()
                }
            }
            BrandingKeyMode::LongNameLower => {
                if !stripped_long.is_empty() {
                    stripped_long.to_ascii_lowercase()
                } else if !stripped_short.is_empty() {
                    stripped_short.to_ascii_lowercase()
                } else {
                    rid.to_ascii_lowercase()
                }
            }
        }
    };

    let color = matched_rule
        .and_then(|r| r.color.as_deref())
        .and_then(normalize_hex_color)
        .or_else(|| normalize_hex_color(route_color))
        .or_else(|| {
            branding
                .and_then(|b| b.default_color.as_deref())
                .and_then(normalize_hex_color)
        })
        .unwrap_or_else(|| DEFAULT_ROUTE_COLOR.to_string());

    let default_text = branding.and_then(|b| b.default_text_color.as_deref());
    let pref_text = if let Some(rt) = matched_rule.and_then(|r| r.text_color.as_deref()) {
        Some(rt)
    } else if matched_rule.and_then(|r| r.color.as_ref()).is_some() {
        default_text
    } else if !route_text_color.trim().is_empty() {
        Some(route_text_color)
    } else {
        default_text
    };
    let text_color = pick_accessible_text_color(&color, pref_text);

    let sort_rank = branding
        .and_then(|b| b.short_name_order.as_deref())
        .map(|order| {
            order
                .iter()
                .position(|name| name == &short_name)
                .map(|idx| idx as u16)
                .unwrap_or(500)
        })
        .unwrap_or(999);

    ResolvedRouteBranding {
        service_key,
        short_name,
        long_name,
        color,
        text_color,
        sort_rank,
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
) -> Result<FeedScheduleShard, String> {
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
) -> Result<FeedScheduleShard, String> {
    build_schedule_shard_with_options(
        feed_id,
        name,
        default_mode,
        allow_transfers,
        tz_offset_min,
        false,
        DefaultServiceClass::Auto,
        None,
        feed,
        rep_dates,
        stop_slug_by_id,
        stop_code_by_id,
        stop_name_by_id,
        filter,
        route_tier_by_id,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn build_schedule_shard_with_options(
    feed_id: &str,
    name: &str,
    default_mode: ModeCode,
    allow_transfers: bool,
    tz_offset_min: i16,
    is_multi_timezone: bool,
    default_service_class: DefaultServiceClass,
    branding: Option<&FeedBrandingConfig>,
    feed: &GtfsFeed,
    rep_dates: &RepresentativeDatesMap,
    stop_slug_by_id: &HashMap<String, String>,
    stop_code_by_id: &HashMap<String, String>,
    stop_name_by_id: &HashMap<String, String>,
    filter: &RouteFilter,
    route_tier_by_id: &HashMap<String, RouteTierInfo<'_>>,
) -> Result<FeedScheduleShard, String> {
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
        u32::try_from(idx).map_err(|_| {
            format!("Feed '{feed_id}' stop count exceeds u32::MAX limit ({idx})")
        })?;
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
            tz_offset_min: meta.tz_offset_min,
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
        let idx = u16::try_from(routes.len()).map_err(|_| {
            format!("Feed '{feed_id}' route count exceeds u16::MAX (65535)")
        })?;
        route_idx_map.insert(rid, idx);
        let r_short = rm.map(|r| r.short_name.as_str()).unwrap_or("");
        let r_long = rm.map(|r| r.long_name.as_str()).unwrap_or("");
        let r_color = rm.map(|r| r.color.as_str()).unwrap_or("");
        let r_tcolor = rm.map(|r| r.text_color.as_str()).unwrap_or("");
        let brand = resolve_route_branding(rid, r_short, r_long, r_color, r_tcolor, branding);
        routes.push(FeedRouteRecord {
            id: rid.to_string(),
            short_name: r_short.to_string(),
            long_name: r_long.to_string(),
            mode,
            tier_slug: tier_info.map(|t| t.slug.to_string()),
            tier_name: tier_info.map(|t| t.name.to_string()),
            tier_tagline: tier_info.map(|t| t.tagline.to_string()),
            service_key: (!brand.service_key.is_empty()).then_some(brand.service_key),
            display_short_name: (!brand.short_name.is_empty()).then_some(brand.short_name),
            display_long_name: brand.long_name,
            color: Some(brand.color),
            text_color: Some(brand.text_color),
            sort_rank: Some(brand.sort_rank),
        });
    }

    let mut patterns: Vec<Vec<usize>> = Vec::new();
    let mut pattern_flags: Vec<Vec<u8>> = Vec::new();
    let mut has_any_flags = false;
    let mut pat_key_to_idx = HashMap::<Vec<(usize, u8)>, u16>::new();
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
        let mut s_flags = Vec::with_capacity(ct.stops.len());
        let mut deps_t = Vec::with_capacity(ct.stops.len());
        let mut arrs_t = Vec::with_capacity(ct.stops.len());

        for st in ct.stops {
            let Some(&si) = stop_idx_map.get(st.canon_id.as_str()) else {
                continue;
            };
            let fl = (if st.pickup_type == 1 {
                STOP_FLAG_NO_PICKUP
            } else {
                0
            }) | (if st.drop_off_type == 1 {
                STOP_FLAG_NO_DROPOFF
            } else {
                0
            });
            if fl != 0 {
                has_any_flags = true;
            }
            s_idx.push(si);
            s_flags.push(fl);
            deps_t.push(js_round(round_to(st.dep_min, 1) * 10.0) as i32);
            arrs_t.push(js_round(round_to(st.arr_min, 1) * 10.0) as i32);
        }
        if s_idx.len() < 2 {
            continue;
        }

        let pat_key: Vec<(usize, u8)> = s_idx.iter().copied().zip(s_flags.iter().copied()).collect();
        let pat_idx = if let Some(&idx) = pat_key_to_idx.get(&pat_key) {
            idx
        } else {
            let idx = u16::try_from(patterns.len()).map_err(|_| {
                format!("Feed '{feed_id}' unique pattern count exceeds u16::MAX (65535)")
            })?;
            pat_key_to_idx.insert(pat_key, idx);
            patterns.push(s_idx);
            pattern_flags.push(s_flags);
            idx
        };

        let t0_t = deps_t[0];
        let dep_off_t: Vec<i32> = deps_t.iter().map(|&d| d - t0_t).collect();
        let arr_off_t: Vec<i32> = arrs_t.iter().map(|&a| a - t0_t).collect();

        let dep_off_idx = if let Some(&idx) = off_key_to_idx.get(&dep_off_t) {
            idx
        } else {
            let idx = u32::try_from(offsets.len()).map_err(|_| {
                format!("Feed '{feed_id}' offset count exceeds u32::MAX")
            })?;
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
            let idx = u32::try_from(offsets.len()).map_err(|_| {
                format!("Feed '{feed_id}' offset count exceeds u32::MAX")
            })?;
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

    Ok(FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode,
        allow_transfers,
        tz_offset_min,
        is_multi_timezone,
        default_service_class,
        dates: ServiceDates {
            weekday: rep_dates.weekday.date.clone(),
            saturday: rep_dates.saturday.date.clone(),
            sunday: rep_dates.sunday.date.clone(),
        },
        calendar_end_date: feed.calendar_end_date(),
        stops,
        routes,
        patterns,
        pattern_flags: if has_any_flags {
            Some(pattern_flags)
        } else {
            None
        },
        offsets,
        weekday,
        saturday,
        sunday,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::RouteBrandingRule;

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

        let no_extra: &[String] = &[];
        assert_eq!(
            normalize_directional_label("Queen Station - Northbound Platform", no_extra),
            "queen"
        );
        assert_eq!(
            normalize_directional_label("Queen Station - Southbound Platform", no_extra),
            "queen"
        );
        assert_eq!(
            normalize_directional_label("Eglinton Station Eastbound Platform", no_extra),
            "eglinton"
        );
        assert_eq!(
            normalize_directional_label("148th St SW NB Station", no_extra),
            "148th st sw"
        );
        assert_eq!(
            normalize_directional_label("148th St SW SB Station", no_extra),
            "148th st sw"
        );
        let muni_extra = vec!["Caltrain".to_string(), "Balboa Park".to_string()];
        assert_eq!(
            normalize_directional_label("Metro N-Judah / Caltrain", &muni_extra),
            "n-judah"
        );
    }

    #[test]
    fn route_branding_preserves_gtfs_colors_enforces_wcag_and_applies_cue_overrides() {
        // Generic newer feed preserves GTFS route_color + auto-fixes low-contrast route_text_color
        let mbta = resolve_route_branding(
            "Orange",
            "Orange",
            "Orange Line",
            "ED8B00",
            "FFFFFF",
            None,
        );
        assert_eq!(mbta.color, "#ED8B00");
        assert_eq!(mbta.text_color, "#0B0D10"); // white has <4.5:1 on bright orange
        assert_eq!(mbta.short_name, "Orange");

        // CUE overrides for MTA 6X merge + sort order + BART -N/-S stripping
        let mta_brand = FeedBrandingConfig {
            short_name_order: Some(vec!["1".into(), "6".into(), "S".into()]),
            rules: Some(vec![RouteBrandingRule {
                r#match: crate::config::RouteBrandingMatch {
                    route_short_names: Some(vec!["6".into(), "6X".into()]),
                    ..Default::default()
                },
                key: Some("6".into()),
                short_name: Some("6".into()),
                long_name: Some("Lexington Ave Local / Express".into()),
                color: None,
                text_color: None,
            }]),
            ..Default::default()
        };
        let six_x = resolve_route_branding(
            "6X",
            "6X",
            "Pelham Bay Park Express",
            "008033",
            "FFFFFF",
            Some(&mta_brand),
        );
        assert_eq!(six_x.service_key, "6");
        assert_eq!(six_x.short_name, "6");
        assert_eq!(six_x.color, "#008033");
        assert_eq!(six_x.text_color, "#FFFFFF");
        assert_eq!(six_x.sort_rank, 1);

        let bart_brand = FeedBrandingConfig {
            key_mode: Some(BrandingKeyMode::ShortNameLower),
            strip_short_name_suffixes: Some(vec!["-N".into(), "-S".into()]),
            short_name_suffix: Some(" Line".into()),
            default_long_name: Some("BART".into()),
            ..Default::default()
        };
        let bart_y = resolve_route_branding(
            "Yellow-N",
            "Yellow-N",
            "Antioch to SFO",
            "F5C400",
            "000000",
            Some(&bart_brand),
        );
        assert_eq!(bart_y.service_key, "yellow");
        assert_eq!(bart_y.short_name, "Yellow Line");
        assert_eq!(bart_y.color, "#F5C400");
        assert_eq!(bart_y.text_color, "#000000");
    }

    fn build_test_zip(files: &[(&str, &str)]) -> Vec<u8> {
        let mut cur = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cur);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for (name, body) in files {
                zip.start_file(*name, opts).unwrap();
                std::io::Write::write_all(&mut zip, body.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        cur.into_inner()
    }

    #[test]
    fn gtfs_interpolation_pickup_dropoff_timezone_and_expired_fallback() {
        let zip_bytes = build_test_zip(&[
            (
                "stops.txt",
                "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,stop_timezone\n\
                 P1,Los Angeles Station,34.056,-118.234,1,,America/Los_Angeles\n\
                 S1,LA Platform 1,34.056,-118.234,0,P1,\n\
                 S2,Midway Blank Stop,34.200,-118.400,0,,America/Los_Angeles\n\
                 S3,Santa Barbara,34.414,-119.693,0,,America/Los_Angeles\n",
            ),
            (
                "routes.txt",
                "route_id,route_short_name,route_long_name,route_type\nR1,Surfliner,Pacific Surfliner,2\n",
            ),
            (
                "calendar.txt",
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
                 THU_ONLY,0,0,0,1,0,0,0,20200101,20200229\n",
            ),
            (
                "trips.txt",
                "route_id,service_id,trip_id\nR1,THU_ONLY,T1\n",
            ),
            (
                "stop_times.txt",
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,timepoint\n\
                 T1,08:00:00,08:00:00,S1,1,0,1,1\n\
                 T1,,,S2,2,1,0,0\n\
                 T1,10:00:00,10:00:00,S3,3,1,0,1\n",
            ),
        ]);

        let feed = GtfsFeed::from_zip_bytes_with_filter(
            "Test Amtrak PT",
            &zip_bytes,
            &RouteFilter::default(),
        )
        .expect("parse zip");
        let rep = feed.pick_representative_dates("2026-12-09");
        // Expired feed falls back to most-recent window & Thursday since Wednesday has 0 active services
        assert!(!rep.weekday.services.is_empty());
        assert!(rep.weekday.date.starts_with("2020-"));

        let shard = build_schedule_shard_with_filter(
            "amtrak",
            "Amtrak",
            ModeCode::Rail,
            true,
            -300,
            &feed,
            &rep,
            &HashMap::new(),
            &HashMap::new(),
            &HashMap::new(),
            &RouteFilter::default(),
            &HashMap::new(),
        )
        .expect("build shard");

        // All 3 stops exist with inherited/parsed -480 PT offset
        assert_eq!(shard.stops.len(), 3);
        for st in &shard.stops {
            assert_eq!(st.tz_offset_min, Some(-480));
        }
        // Blank stop_times middle row S2 interpolated to halfway (09:00 = +60m)
        assert_eq!(shard.patterns.len(), 1);
        assert_eq!(shard.offsets[0], vec![0.0, 60.0, 120.0]);
        // pickup_type=1 on S2/S3 & drop_off_type=1 on S1 preserved in pattern_flags
        let flags = shard.pattern_flags.expect("pattern flags present");
        assert_eq!(flags[0], vec![2, 1, 1]);
        assert_eq!(shard.calendar_end_date.as_deref(), Some("2020-02-29"));
    }

    #[test]
    fn calendar_end_date_respects_added_service_and_ignores_removals() {
        let zip_bytes = build_test_zip(&[
            (
                "stops.txt",
                "stop_id,stop_name,stop_lat,stop_lon\nS1,Start,37.7,-122.4\nS2,End,37.8,-122.4\n",
            ),
            (
                "routes.txt",
                "route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n",
            ),
            (
                "calendar.txt",
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
                 WD,1,1,1,1,1,0,0,20261201,20270315\n",
            ),
            (
                "calendar_dates.txt",
                "service_id,date,exception_type\n\
                 WD,20270401,1\n\
                 WD,20270501,2\n\
                 UNUSED,20280101,1\n",
            ),
            ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
            (
                "stop_times.txt",
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
                 T1,08:00:00,08:00:00,S1,1\n\
                 T1,08:15:00,08:15:00,S2,2\n",
            ),
        ]);

        let feed =
            GtfsFeed::from_zip_bytes_with_filter("CalEnd", &zip_bytes, &RouteFilter::default())
                .expect("parse zip");
        assert_eq!(feed.calendar_end_date().as_deref(), Some("2027-04-01"));
    }

    #[test]
    fn brt_route_id_prefixes_match_even_with_empty_short_name() {
        let zip_bytes = build_test_zip(&[
            (
                "stops.txt",
                "stop_id,stop_name,stop_lat,stop_lon\nS1,Start,34.0,-118.2\nS2,End,34.1,-118.2\n",
            ),
            (
                "routes.txt",
                "route_id,route_short_name,route_long_name,route_type\n\
                 901-13207,,Metro G Line (Orange) 901,3\n\
                 2-13207,2,Metro Local Line,3\n",
            ),
            (
                "calendar.txt",
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
                 WD,1,1,1,1,1,0,0,20261201,20270315\n",
            ),
            (
                "trips.txt",
                "route_id,service_id,trip_id\n901-13207,WD,T_BRT\n2-13207,WD,T_LOCAL\n",
            ),
            (
                "stop_times.txt",
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
                 T_BRT,08:00:00,08:00:00,S1,1\n\
                 T_BRT,08:15:00,08:15:00,S2,2\n\
                 T_LOCAL,08:05:00,08:05:00,S1,1\n\
                 T_LOCAL,08:20:00,08:20:00,S2,2\n",
            ),
        ]);

        let filter = RouteFilter {
            rail_only: true,
            brt_route_id_prefixes: vec!["901-".to_string(), "910-".to_string()],
            ..RouteFilter::default()
        };
        assert!(filter.is_brt("901-13207", ""));
        assert!(!filter.is_brt("2-13207", "2"));
        assert!(!filter.is_excluded("901-13207", "", "3"));
        assert!(filter.is_excluded("2-13207", "2", "3"));

        let feed = GtfsFeed::from_zip_bytes_with_filter("LA BRT", &zip_bytes, &filter)
            .expect("parse zip");
        assert!(feed.routes.contains_key("901-13207"));
        assert!(feed.trips.contains_key("T_BRT"));
        assert!(!feed.trips.contains_key("T_LOCAL"));
        assert_eq!(
            filter.resolve_mode("901-13207", "", "3", ModeCode::Bus),
            ModeCode::Brt
        );
    }
}

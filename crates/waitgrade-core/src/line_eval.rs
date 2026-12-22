//! Spec §2 Level 3 agency and line report card evaluation over `LoadedShard`.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use crate::headway::{compute_h_eff, compute_weekday_periods, haversine_km, mod1440, round_to};
use crate::service_lines::{normalized_service_from_record, NormalizedFeedService};
use crate::shard_eval::{
    js_locale_cmp, merge_spine_order, sanitize_lower_alnum_dash, ServicePatternSeq, TermStopInfo,
};
use crate::shard_io::{DayKind, LoadedShard, STOP_FLAG_NO_PICKUP};
use crate::tiers::{
    display_grade_rank, equity_grade_rank, format_weekend_grade, is_weekend_cliff, pick_worse_day,
    tier_for_distance, HasHEff,
};
use crate::types::{DisplayGrade, DistanceTier, HeadwayMetrics, ModeCode, ServiceDates};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct GradeDistribution {
    #[serde(rename = "A")]
    pub a: usize,
    #[serde(rename = "B")]
    pub b: usize,
    #[serde(rename = "C")]
    pub c: usize,
    #[serde(rename = "D")]
    pub d: usize,
    #[serde(rename = "F")]
    pub f: usize,
    pub dash: usize,
}

impl GradeDistribution {
    pub fn tally(&mut self, grade: DisplayGrade) {
        match grade {
            DisplayGrade::A | DisplayGrade::AStar => self.a += 1,
            DisplayGrade::B | DisplayGrade::BStar => self.b += 1,
            DisplayGrade::C | DisplayGrade::CStar => self.c += 1,
            DisplayGrade::D | DisplayGrade::DStar => self.d += 1,
            DisplayGrade::F | DisplayGrade::FStar => self.f += 1,
            DisplayGrade::Dash => self.dash += 1,
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DirectionRule {
    Primary,
    Worse,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineStopGradeRow {
    pub order: usize,
    pub stop_slug: String,
    pub stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip_before: Option<usize>,
    pub wd_grade: DisplayGrade,
    #[serde(rename = "wdHEff")]
    pub wd_h_eff: Option<f64>,
    pub we_grade: DisplayGrade,
    #[serde(rename = "weHEff")]
    pub we_h_eff: Option<f64>,
    pub sat_grade: DisplayGrade,
    #[serde(rename = "satHEff")]
    pub sat_h_eff: Option<f64>,
    pub sun_grade: DisplayGrade,
    #[serde(rename = "sunHEff")]
    pub sun_h_eff: Option<f64>,
    pub wd_trips_dir_a: usize,
    pub wd_trips_dir_b: usize,
    pub we_trips: usize,
    pub sat_trips: usize,
    pub sun_trips: usize,
    pub direction_rule: DirectionRule,
    pub is_terminus: bool,
    pub is_major_hub: bool,
    pub is_floor_stop: bool,
    pub excluded_from_floor: bool,
    pub excluded_from_wd_floor: bool,
    pub is_part_week: bool,
    pub is_weekend_cliff: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineDirectionStops {
    pub id: String,
    pub label: String,
    pub terminus_slug: String,
    pub terminus_name: String,
    pub wd_trips: usize,
    pub we_trips: usize,
    pub stop_slugs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineReportSnapshot {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub entity_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub agency_entity_id: String,
    pub feed_id: String,
    pub name: String,
    pub agency_name: String,
    pub region: String,
    pub line_slug: String,
    pub short_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long_name: Option<String>,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    pub mode: ModeCode,
    pub feed_kind: String,
    pub dates: ServiceDates,
    pub tier: DistanceTier,
    pub route_length_km: f64,
    pub tier_distance_km: f64,
    pub stop_count: usize,
    pub regular_stop_count: usize,
    pub excluded_stop_count: usize,
    pub wd_excluded_stop_count: usize,
    pub part_week_stop_count: usize,
    pub hubs_wd_grade: DisplayGrade,
    #[serde(rename = "hubsWdHEff")]
    pub hubs_wd_h_eff: Option<f64>,
    pub hubs_we_grade: DisplayGrade,
    #[serde(rename = "hubsWeHEff")]
    pub hubs_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hubs_label: Option<String>,
    pub floor_wd_grade: DisplayGrade,
    #[serde(rename = "floorWdHEff")]
    pub floor_wd_h_eff: Option<f64>,
    pub floor_we_grade: DisplayGrade,
    #[serde(rename = "floorWeHEff")]
    pub floor_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_stop_slug: Option<String>,
    pub equity_spread: u8,
    pub peak_midday_skew: Option<f64>,
    pub peak_wd_grade: DisplayGrade,
    pub midday_wd_grade: DisplayGrade,
    pub is_weekend_cliff: bool,
    pub station_distribution: GradeDistribution,
    pub directions: Vec<LineDirectionStops>,
    pub stops: Vec<LineStopGradeRow>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgencyLineSummary {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub entity_id: String,
    pub line_slug: String,
    pub short_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long_name: Option<String>,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    pub mode: ModeCode,
    pub sort_rank: u16,
    pub tier: DistanceTier,
    pub route_length_km: f64,
    pub tier_distance_km: f64,
    pub stop_count: usize,
    pub regular_stop_count: usize,
    pub excluded_stop_count: usize,
    pub part_week_stop_count: usize,
    pub hubs_wd_grade: DisplayGrade,
    #[serde(rename = "hubsWdHEff")]
    pub hubs_wd_h_eff: Option<f64>,
    pub hubs_we_grade: DisplayGrade,
    #[serde(rename = "hubsWeHEff")]
    pub hubs_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hubs_label: Option<String>,
    pub floor_wd_grade: DisplayGrade,
    #[serde(rename = "floorWdHEff")]
    pub floor_wd_h_eff: Option<f64>,
    pub floor_we_grade: DisplayGrade,
    #[serde(rename = "floorWeHEff")]
    pub floor_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor_stop_slug: Option<String>,
    pub equity_spread: u8,
    pub peak_midday_skew: Option<f64>,
    pub peak_wd_grade: DisplayGrade,
    pub midday_wd_grade: DisplayGrade,
    pub is_weekend_cliff: bool,
    pub is_part_week: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgencyReportHealth {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compiled_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_modified: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub consecutive_failures: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgencyReportSnapshot {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub entity_id: String,
    pub feed_id: String,
    pub name: String,
    pub agency_name: String,
    pub region: String,
    pub mode: ModeCode,
    pub modes: Vec<ModeCode>,
    pub feed_kind: String,
    pub dates: ServiceDates,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_end_date: Option<String>,
    pub station_count: usize,
    pub line_count: usize,
    pub weekend_cliff_count: usize,
    pub equity_spread_count: usize,
    pub median_hubs_wd_grade: DisplayGrade,
    #[serde(rename = "medianHubsWdHEff")]
    pub median_hubs_wd_h_eff: Option<f64>,
    pub median_hubs_we_grade: DisplayGrade,
    #[serde(rename = "medianHubsWeHEff")]
    pub median_hubs_we_h_eff: Option<f64>,
    pub median_floor_wd_grade: DisplayGrade,
    #[serde(rename = "medianFloorWdHEff")]
    pub median_floor_wd_h_eff: Option<f64>,
    pub median_floor_we_grade: DisplayGrade,
    #[serde(rename = "medianFloorWeHEff")]
    pub median_floor_we_h_eff: Option<f64>,
    pub station_distribution: GradeDistribution,
    pub lines: Vec<AgencyLineSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health: Option<AgencyReportHealth>,
}

pub struct AgencyReportInput<'a> {
    pub agency_name: &'a str,
    pub region: &'a str,
    pub modes: Vec<ModeCode>,
    pub feed_kind: &'a str,
    pub station_count: Option<usize>,
    pub station_distribution: Option<GradeDistribution>,
    pub health: Option<AgencyReportHealth>,
}

pub struct AgencyReportBundle {
    pub agency: AgencyReportSnapshot,
    pub lines: Vec<LineReportSnapshot>,
}

struct MetricsWrapper {
    m: HeadwayMetrics,
}

impl HasHEff for MetricsWrapper {
    fn h_eff(&self) -> Option<f64> {
        self.m.h_eff
    }
}

#[inline]
fn is_valid_coord(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && lon.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon)
        && !(lat.abs() < 1e-6 && lon.abs() < 1e-6)
}

#[inline]
fn is_public_stop_name(name: &str) -> bool {
    let up = name.to_ascii_uppercase();
    !up.contains("NOT A PUBLIC STOP") && !up.contains("POCKET TRACK")
}

fn truncate_slug(base: &str, max_len: usize) -> String {
    if max_len == 0 {
        return String::new();
    }
    let mut end = base.len().min(max_len);
    while end > 0 && !base.is_char_boundary(end) {
        end -= 1;
    }
    let trimmed = base[..end].trim_end_matches('-');
    if trimmed.is_empty() {
        let fb = "line";
        let fb_end = fb.len().min(max_len);
        fb[..fb_end].to_string()
    } else {
        trimmed.to_string()
    }
}

fn allocate_line_slug(raw_key: &str, used: &mut HashSet<String>) -> String {
    let base = sanitize_lower_alnum_dash(raw_key);
    let cand = truncate_slug(&base, 128);
    if used.insert(cand.clone()) {
        return cand;
    }
    let mut n = 2usize;
    loop {
        let suffix = format!("-{n}");
        let max_base = 128usize.saturating_sub(suffix.len());
        let prefix = truncate_slug(&base, max_base);
        let next = format!("{prefix}{suffix}");
        if used.insert(next.clone()) {
            return next;
        }
        n += 1;
    }
}

fn cmp_metrics_worse_first(a: &HeadwayMetrics, b: &HeadwayMetrics) -> Ordering {
    display_grade_rank(b.display_grade)
        .cmp(&display_grade_rank(a.display_grade))
        .then_with(|| {
            let ah = a.h_eff.unwrap_or(f64::INFINITY);
            let bh = b.h_eff.unwrap_or(f64::INFINITY);
            bh.partial_cmp(&ah).unwrap_or(Ordering::Equal)
        })
        .then_with(|| a.count_raw.cmp(&b.count_raw))
}

struct DaySelection<'a> {
    metrics: &'a HeadwayMetrics,
    deps: &'a [f64],
    used_primary: bool,
}

fn select_stop_day<'a>(
    m_a: &'a HeadwayMetrics,
    deps_a: &'a [f64],
    m_b: &'a HeadwayMetrics,
    deps_b: &'a [f64],
) -> DaySelection<'a> {
    let n_a = m_a.count_raw;
    let n_b = m_b.count_raw;
    if n_a == 0 && n_b == 0 {
        return DaySelection {
            metrics: m_a,
            deps: deps_a,
            used_primary: false,
        };
    }
    let min_n = n_a.min(n_b) as f64;
    let max_n = n_a.max(n_b) as f64;
    if min_n < 0.6 * max_n {
        if n_a >= n_b {
            DaySelection {
                metrics: m_a,
                deps: deps_a,
                used_primary: true,
            }
        } else {
            DaySelection {
                metrics: m_b,
                deps: deps_b,
                used_primary: true,
            }
        }
    } else if cmp_metrics_worse_first(m_a, m_b) != Ordering::Greater {
        DaySelection {
            metrics: m_a,
            deps: deps_a,
            used_primary: false,
        }
    } else {
        DaySelection {
            metrics: m_b,
            deps: deps_b,
            used_primary: false,
        }
    }
}

fn cmp_grade_heff_worst_first(
    ga: DisplayGrade,
    ha: Option<f64>,
    gb: DisplayGrade,
    hb: Option<f64>,
) -> Ordering {
    display_grade_rank(gb)
        .cmp(&display_grade_rank(ga))
        .then_with(|| {
            let av = ha.unwrap_or(f64::INFINITY);
            let bv = hb.unwrap_or(f64::INFINITY);
            bv.partial_cmp(&av).unwrap_or(Ordering::Equal)
        })
}

fn pick_median_grade_pair(
    items: &[(DisplayGrade, Option<f64>, &str)],
) -> (DisplayGrade, Option<f64>) {
    if items.is_empty() {
        return (DisplayGrade::Dash, None);
    }
    let mut sorted = items.to_vec();
    sorted.sort_by(|a, b| {
        cmp_grade_heff_worst_first(a.0, a.1, b.0, b.1).then_with(|| js_locale_cmp(a.2, b.2))
    });
    let mid = (sorted.len() - 1) / 2;
    (sorted[mid].0, sorted[mid].1)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum LineDir {
    A,
    B,
}

/// Evaluates all normalized service lines on `shard` into an `AgencyReportSnapshot` and one
/// `LineReportSnapshot` per line.
pub fn evaluate_agency_reports_from_shard(
    shard: &LoadedShard,
    input: AgencyReportInput<'_>,
) -> AgencyReportBundle {
    shard.with_view(|view| {
        let mut route_norms: Vec<(NormalizedFeedService, ModeCode)> =
            Vec::with_capacity(view.num_routes());
        for r_idx in 0..view.num_routes() {
            let r = view.route(r_idx as u16);
            let rid = r.get_id().ok().and_then(|t| t.to_str().ok()).unwrap_or("");
            let rsn = r
                .get_short_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let rln = r
                .get_long_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let skey = r
                .get_service_key()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let dsn = r
                .get_display_short_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let dln = r
                .get_display_long_name()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let color = r
                .get_color()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let tcolor = r
                .get_text_color()
                .ok()
                .and_then(|t| t.to_str().ok())
                .unwrap_or("");
            let mode = r
                .get_mode()
                .map(ModeCode::from_capnp)
                .unwrap_or(shard.default_mode);
            let norm = normalized_service_from_record(
                rid,
                rsn,
                rln,
                skey,
                dsn,
                dln,
                color,
                tcolor,
                r.get_sort_rank(),
            );
            route_norms.push((norm, mode));
        }

        struct PatternTripBucket {
            wd: Vec<u32>,
            sat: Vec<u32>,
            sun: Vec<u32>,
        }

        struct ServiceGroup {
            key: String,
            route_trip_counts: HashMap<u16, (usize, usize)>,
            by_pat: IndexMap<usize, PatternTripBucket>,
        }

        let mut service_groups = IndexMap::<String, ServiceGroup>::new();
        let day_kinds = [DayKind::Weekday, DayKind::Saturday, DayKind::Sunday];

        for p_idx in 0..view.num_patterns() {
            for &dk in &day_kinds {
                let trips = shard.derived.trips_for_pat(dk, p_idx);
                if trips.is_empty() {
                    continue;
                }
                for &t_i in trips {
                    let r_idx = view.day_trip(dk, t_i).get_route_idx();
                    let Some((norm, _)) = route_norms.get(r_idx as usize) else {
                        continue;
                    };
                    let grp =
                        service_groups
                            .entry(norm.key.clone())
                            .or_insert_with(|| ServiceGroup {
                                key: norm.key.clone(),
                                route_trip_counts: HashMap::new(),
                                by_pat: IndexMap::new(),
                            });
                    let rc = grp.route_trip_counts.entry(r_idx).or_insert((0, 0));
                    rc.0 += 1;
                    if matches!(dk, DayKind::Weekday) {
                        rc.1 += 1;
                    }
                    let pb = grp
                        .by_pat
                        .entry(p_idx)
                        .or_insert_with(|| PatternTripBucket {
                            wd: Vec::new(),
                            sat: Vec::new(),
                            sun: Vec::new(),
                        });
                    match dk {
                        DayKind::Weekday => pb.wd.push(t_i),
                        DayKind::Saturday => pb.sat.push(t_i),
                        DayKind::Sunday => pb.sun.push(t_i),
                    }
                }
            }
        }

        struct StopMeta {
            slug: String,
            name: String,
            code: Option<String>,
            lat: f64,
            lon: f64,
            volume: u32,
        }

        struct RawLineItem {
            key: String,
            norm: NormalizedFeedService,
            mode: ModeCode,
            total_trips: usize,
            grp: ServiceGroup,
        }

        let mut raw_lines = Vec::<RawLineItem>::new();
        for grp in service_groups.into_values() {
            let mut best_route: Option<(u16, usize, usize, u16)> = None;
            let mut total_trips = 0usize;
            for (&r_idx, &(tot, wd)) in &grp.route_trip_counts {
                total_trips += tot;
                let rank = route_norms[r_idx as usize].0.sort_rank;
                let better = match best_route {
                    None => true,
                    Some((prev_r, prev_tot, prev_wd, prev_rank)) => {
                        (rank, std::cmp::Reverse(wd), std::cmp::Reverse(tot), r_idx)
                            < (
                                prev_rank,
                                std::cmp::Reverse(prev_wd),
                                std::cmp::Reverse(prev_tot),
                                prev_r,
                            )
                    }
                };
                if better {
                    best_route = Some((r_idx, tot, wd, rank));
                }
            }
            let Some((rep_r_idx, _, _, _)) = best_route else {
                continue;
            };
            if total_trips == 0 {
                continue;
            }
            let (norm, mode) = route_norms[rep_r_idx as usize].clone();
            raw_lines.push(RawLineItem {
                key: grp.key.clone(),
                norm,
                mode,
                total_trips,
                grp,
            });
        }

        raw_lines.sort_by(|a, b| {
            a.norm
                .sort_rank
                .cmp(&b.norm.sort_rank)
                .then_with(|| b.total_trips.cmp(&a.total_trips))
                .then_with(|| js_locale_cmp(&a.norm.short_name, &b.norm.short_name))
                .then_with(|| js_locale_cmp(&a.key, &b.key))
        });

        let mut used_slugs = HashSet::<String>::new();
        let mut line_snapshots = Vec::<LineReportSnapshot>::with_capacity(raw_lines.len());
        let mut line_summaries = Vec::<AgencyLineSummary>::with_capacity(raw_lines.len());
        let mut fallback_stop_grades = HashMap::<String, DisplayGrade>::new();
        let mut seen_modes = HashSet::<ModeCode>::new();

        for item in raw_lines {
            let line_slug = allocate_line_slug(&item.key, &mut used_slugs);
            seen_modes.insert(item.mode);

            struct PatData {
                p_idx: usize,
                pub_positions: Vec<(usize, usize, String)>,
                unique_slugs: Vec<String>,
                pat_km: f64,
                total_trips: usize,
                wd: Vec<u32>,
                sat: Vec<u32>,
                sun: Vec<u32>,
            }

            let mut stop_metas = HashMap::<String, StopMeta>::new();
            let mut pat_list = Vec::<PatData>::new();

            for (p_idx, bucket) in item.grp.by_pat {
                let pat_total = bucket.wd.len() + bucket.sat.len() + bucket.sun.len();
                if pat_total == 0 {
                    continue;
                }
                let (p_start, p_end) = view.pattern_range(p_idx);
                let pat_len = (p_end - p_start) as usize;
                let mut pub_positions = Vec::<(usize, usize, String)>::new();
                let mut unique_slugs = Vec::<String>::new();
                let mut seen_pat_slugs = HashSet::<String>::new();

                for pos in 0..pat_len {
                    let s_idx = view.pattern_stop(p_start, pos);
                    let st = view.stop(s_idx);
                    let s_name = st
                        .get_name()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    if !is_public_stop_name(s_name) {
                        continue;
                    }
                    let s_slug = st
                        .get_slug()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    if s_slug.is_empty() {
                        continue;
                    }
                    let s_code = st
                        .get_code()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let lat = view.stop_lat(s_idx);
                    let lon = view.stop_lon(s_idx);
                    let vol = shard.derived.stop_volume.get(s_idx).copied().unwrap_or(0);

                    stop_metas
                        .entry(s_slug.to_string())
                        .and_modify(|m| {
                            if vol > m.volume {
                                m.volume = vol;
                            }
                            if m.code.is_none() && s_code.is_some() {
                                m.code = s_code.clone();
                            }
                        })
                        .or_insert_with(|| StopMeta {
                            slug: s_slug.to_string(),
                            name: s_name.to_string(),
                            code: s_code,
                            lat,
                            lon,
                            volume: vol,
                        });

                    if pub_positions
                        .last()
                        .is_none_or(|(_, _, prev)| prev != s_slug)
                    {
                        pub_positions.push((pos, s_idx, s_slug.to_string()));
                    }
                    if seen_pat_slugs.insert(s_slug.to_string()) {
                        unique_slugs.push(s_slug.to_string());
                    }
                }

                if unique_slugs.len() < 2 {
                    continue;
                }

                let mut pat_km = 0.0;
                for pair in pub_positions.windows(2) {
                    let m1 = &stop_metas[&pair[0].2];
                    let m2 = &stop_metas[&pair[1].2];
                    if is_valid_coord(m1.lat, m1.lon) && is_valid_coord(m2.lat, m2.lon) {
                        pat_km += 1.2 * haversine_km(m1.lat, m1.lon, m2.lat, m2.lon);
                    }
                }

                pat_list.push(PatData {
                    p_idx,
                    pub_positions,
                    unique_slugs,
                    pat_km,
                    total_trips: pat_total,
                    wd: bucket.wd,
                    sat: bucket.sat,
                    sun: bucket.sun,
                });
            }

            if pat_list.is_empty() || stop_metas.is_empty() {
                continue;
            }

            // Compute dominant axis (North->South or West->East) from farthest valid stop pair
            let mut valid_stops: Vec<&StopMeta> = stop_metas
                .values()
                .filter(|m| is_valid_coord(m.lat, m.lon))
                .collect();
            valid_stops.sort_by(|a, b| js_locale_cmp(&a.slug, &b.slug));

            let mut max_span_km = -1.0f64;
            let mut end_a: Option<&StopMeta> = None;
            let mut end_b: Option<&StopMeta> = None;
            for i in 0..valid_stops.len() {
                for j in (i + 1)..valid_stops.len() {
                    let d = haversine_km(
                        valid_stops[i].lat,
                        valid_stops[i].lon,
                        valid_stops[j].lat,
                        valid_stops[j].lon,
                    );
                    if d > max_span_km {
                        max_span_km = d;
                        end_a = Some(valid_stops[i]);
                        end_b = Some(valid_stops[j]);
                    }
                }
            }

            let (is_north_south, cos_lat, axis_lat, axis_lon) = match (end_a, end_b) {
                (Some(sa), Some(sb)) => {
                    let avg_lat = 0.5 * (sa.lat + sb.lat);
                    let raw_cos = (avg_lat * std::f64::consts::PI / 180.0).cos();
                    let cos_l = if raw_cos.abs() < 1e-6 { 1.0 } else { raw_cos };
                    let d_lat = (sa.lat - sb.lat).abs();
                    let d_lon = (sa.lon - sb.lon).abs() * cos_l;
                    if d_lat >= d_lon {
                        (true, cos_l, -1.0, 0.0)
                    } else {
                        (false, cos_l, 0.0, 1.0)
                    }
                }
                _ => (true, 1.0, -1.0, 0.0),
            };

            let pat_axis_dot = |slugs: &[String]| -> f64 {
                let first = slugs.first().and_then(|s| stop_metas.get(s));
                let last = slugs.last().and_then(|s| stop_metas.get(s));
                match (first, last) {
                    (Some(f), Some(l))
                        if is_valid_coord(f.lat, f.lon) && is_valid_coord(l.lat, l.lon) =>
                    {
                        let d_lat = l.lat - f.lat;
                        let d_lon = (l.lon - f.lon) * cos_lat;
                        if d_lat.abs() < 1e-5 && d_lon.abs() < 1e-5 && slugs.len() >= 3 {
                            let mid = &stop_metas[&slugs[slugs.len() / 2]];
                            (mid.lat - f.lat) * axis_lat + (mid.lon - f.lon) * cos_lat * axis_lon
                        } else {
                            d_lat * axis_lat + d_lon * axis_lon
                        }
                    }
                    _ => 0.0,
                }
            };

            // Choose anchor pattern and orient it into canonical Dir A orientation
            pat_list.sort_by(|a, b| {
                b.unique_slugs
                    .len()
                    .cmp(&a.unique_slugs.len())
                    .then_with(|| b.total_trips.cmp(&a.total_trips))
                    .then_with(|| {
                        js_locale_cmp(&a.unique_slugs.join(","), &b.unique_slugs.join(","))
                    })
            });

            let mut ref_slugs = pat_list[0].unique_slugs.clone();
            if pat_axis_dot(&ref_slugs) < 0.0 {
                ref_slugs.reverse();
            }
            let ref_pos: HashMap<&str, usize> = ref_slugs
                .iter()
                .enumerate()
                .map(|(i, s)| (s.as_str(), i))
                .collect();

            let mut pat_dirs = Vec::<LineDir>::with_capacity(pat_list.len());
            let mut merge_seqs = Vec::<ServicePatternSeq>::with_capacity(pat_list.len());

            for p in &pat_list {
                let mut same_pairs = 0usize;
                let mut opp_pairs = 0usize;
                for (i, slug_i) in p.unique_slugs.iter().enumerate() {
                    let Some(&pi) = ref_pos.get(slug_i.as_str()) else {
                        continue;
                    };
                    for slug_j in p.unique_slugs.iter().skip(i + 1) {
                        let Some(&pj) = ref_pos.get(slug_j.as_str()) else {
                            continue;
                        };
                        if pi < pj {
                            same_pairs += 1;
                        } else if pi > pj {
                            opp_pairs += 1;
                        }
                    }
                }
                let dir = if same_pairs > opp_pairs {
                    LineDir::A
                } else if opp_pairs > same_pairs {
                    LineDir::B
                } else if pat_axis_dot(&p.unique_slugs) >= 0.0 {
                    LineDir::A
                } else {
                    LineDir::B
                };
                pat_dirs.push(dir);

                let oriented_slugs = if dir == LineDir::A {
                    p.unique_slugs.clone()
                } else {
                    let mut rev = p.unique_slugs.clone();
                    rev.reverse();
                    rev
                };
                let term_slug = oriented_slugs.last().unwrap().clone();
                let tm = &stop_metas[&term_slug];
                merge_seqs.push(ServicePatternSeq {
                    slugs: oriented_slugs,
                    term_stop: TermStopInfo {
                        name: tm.name.clone(),
                        slug: tm.slug.clone(),
                        lat: tm.lat,
                        lon: tm.lon,
                    },
                    trips: p.total_trips,
                });
            }

            let mut spine_slugs = merge_spine_order(&merge_seqs);
            let mut in_spine: HashSet<String> = spine_slugs.iter().cloned().collect();
            if in_spine.len() < stop_metas.len() {
                let mut extra: Vec<String> = stop_metas
                    .keys()
                    .filter(|s| !in_spine.contains(*s))
                    .cloned()
                    .collect();
                extra.sort_by(|a, b| js_locale_cmp(a, b));
                for s in extra {
                    in_spine.insert(s.clone());
                    spine_slugs.push(s);
                }
            }

            // Route length & 50% distance tiering
            let max_pat_km = pat_list.iter().map(|p| p.pat_km).fold(0.0f64, f64::max);
            let route_length_km = round_to(max_pat_km, 1);
            let tier_distance_km = round_to(0.5 * max_pat_km, 1);
            let tier = tier_for_distance(tier_distance_km);

            // 50% end-to-end runtime as T_fast
            let long_pat_thresh = 0.75 * max_pat_km;
            let mut e2e_durs = Vec::<f64>::new();
            let mut all_durs = Vec::<f64>::new();
            for p in &pat_list {
                let first_pos = p.pub_positions.first().unwrap().0;
                let last_pos = p.pub_positions.last().unwrap().0;
                for dk in day_kinds {
                    let trips = match dk {
                        DayKind::Weekday => &p.wd,
                        DayKind::Saturday => &p.sat,
                        DayKind::Sunday => &p.sun,
                    };
                    for &t_i in trips {
                        let tr = view.day_trip(dk, t_i);
                        let dep_off = tr.get_dep_offset_idx();
                        let raw_arr = tr.get_arr_offset_idx();
                        let arr_off = if raw_arr == crate::shard_io::SAME_ARR_OFFSET_SENTINEL {
                            dep_off
                        } else {
                            raw_arr
                        };
                        let dur = (view.offset_tenths(arr_off, last_pos)
                            - view.offset_tenths(dep_off, first_pos))
                            as f64
                            / 10.0;
                        if dur > 0.0 && dur.is_finite() {
                            all_durs.push(dur);
                            if p.pat_km >= long_pat_thresh {
                                e2e_durs.push(dur);
                            }
                        }
                    }
                }
            }
            let mut dur_pool = if e2e_durs.is_empty() {
                all_durs
            } else {
                e2e_durs
            };
            let t_fast_line = if dur_pool.is_empty() {
                0.0
            } else {
                dur_pool.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
                let p10_idx = (0.1 * (dur_pool.len().saturating_sub(1)) as f64).floor() as usize;
                round_to((0.5 * dur_pool[p10_idx]).max(0.0), 2)
            };

            // Collect per-stop directional departures and directional pattern visits
            let spine_idx_by_slug: HashMap<&str, usize> = spine_slugs
                .iter()
                .enumerate()
                .map(|(i, s)| (s.as_str(), i))
                .collect();
            let n_stops = spine_slugs.len();

            struct StopDepBuckets {
                wd_a: Vec<f64>,
                wd_b: Vec<f64>,
                sat_a: Vec<f64>,
                sat_b: Vec<f64>,
                sun_a: Vec<f64>,
                sun_b: Vec<f64>,
                visited_a: bool,
                visited_b: bool,
            }
            let mut stop_buckets: Vec<StopDepBuckets> = (0..n_stops)
                .map(|_| StopDepBuckets {
                    wd_a: Vec::new(),
                    wd_b: Vec::new(),
                    sat_a: Vec::new(),
                    sat_b: Vec::new(),
                    sun_a: Vec::new(),
                    sun_b: Vec::new(),
                    visited_a: false,
                    visited_b: false,
                })
                .collect();

            let mut dir_a_wd_trips = 0usize;
            let mut dir_a_sat_trips = 0usize;
            let mut dir_a_sun_trips = 0usize;
            let mut dir_b_wd_trips = 0usize;
            let mut dir_b_sat_trips = 0usize;
            let mut dir_b_sun_trips = 0usize;

            for (p, &dir) in pat_list.iter().zip(pat_dirs.iter()) {
                match dir {
                    LineDir::A => {
                        dir_a_wd_trips += p.wd.len();
                        dir_a_sat_trips += p.sat.len();
                        dir_a_sun_trips += p.sun.len();
                    }
                    LineDir::B => {
                        dir_b_wd_trips += p.wd.len();
                        dir_b_sat_trips += p.sat.len();
                        dir_b_sun_trips += p.sun.len();
                    }
                }

                let (p_start, _) = view.pattern_range(p.p_idx);
                let pub_len = p.pub_positions.len();
                for (pub_i, &(pat_pos, s_idx, ref slug)) in p.pub_positions.iter().enumerate() {
                    let Some(&sp_i) = spine_idx_by_slug.get(slug.as_str()) else {
                        continue;
                    };
                    match dir {
                        LineDir::A => stop_buckets[sp_i].visited_a = true,
                        LineDir::B => stop_buckets[sp_i].visited_b = true,
                    }
                    if pub_i + 1 >= pub_len {
                        continue;
                    }
                    if (view.pattern_stop_flags(p_start, pat_pos) & STOP_FLAG_NO_PICKUP) != 0 {
                        continue;
                    }
                    let tz_delta = if shard.is_multi_timezone {
                        (shard.effective_stop_tz_offset_min(s_idx)
                            - shard.effective_tz_offset_min()) as f64
                    } else {
                        0.0
                    };
                    for dk in day_kinds {
                        let trips = match dk {
                            DayKind::Weekday => &p.wd,
                            DayKind::Saturday => &p.sat,
                            DayKind::Sunday => &p.sun,
                        };
                        for &t_i in trips {
                            let tr = view.day_trip(dk, t_i);
                            let dep10 = tr.get_t0_tenths()
                                + view.offset_tenths(tr.get_dep_offset_idx(), pat_pos);
                            if dep10 < 0 {
                                continue;
                            }
                            let dep_local = mod1440(dep10 as f64 / 10.0 + tz_delta);
                            let sb = &mut stop_buckets[sp_i];
                            match (dk, dir) {
                                (DayKind::Weekday, LineDir::A) => sb.wd_a.push(dep_local),
                                (DayKind::Weekday, LineDir::B) => sb.wd_b.push(dep_local),
                                (DayKind::Saturday, LineDir::A) => sb.sat_a.push(dep_local),
                                (DayKind::Saturday, LineDir::B) => sb.sat_b.push(dep_local),
                                (DayKind::Sunday, LineDir::A) => sb.sun_a.push(dep_local),
                                (DayKind::Sunday, LineDir::B) => sb.sun_b.push(dep_local),
                            }
                        }
                    }
                }
            }

            // Score every stop along the merged spine
            struct EvaluatedStop {
                row: LineStopGradeRow,
                wd_deps: Vec<f64>,
                wd_stop_max: usize,
                sat_stop_max: usize,
                sun_stop_max: usize,
                volume: u32,
            }

            let mut evaluated_stops = Vec::<EvaluatedStop>::with_capacity(n_stops);
            let mut line_max_wd = 0usize;
            let mut line_max_sat = 0usize;
            let mut line_max_sun = 0usize;

            for (order, slug) in spine_slugs.iter().enumerate() {
                let meta = &stop_metas[slug];
                let sb = &stop_buckets[order];

                let wd_m_a = compute_h_eff(&sb.wd_a, t_fast_line, tier);
                let wd_m_b = compute_h_eff(&sb.wd_b, t_fast_line, tier);
                let sat_m_a = compute_h_eff(&sb.sat_a, t_fast_line, tier);
                let sat_m_b = compute_h_eff(&sb.sat_b, t_fast_line, tier);
                let sun_m_a = compute_h_eff(&sb.sun_a, t_fast_line, tier);
                let sun_m_b = compute_h_eff(&sb.sun_b, t_fast_line, tier);

                let wd_sel = select_stop_day(&wd_m_a, &sb.wd_a, &wd_m_b, &sb.wd_b);
                let sat_sel = select_stop_day(&sat_m_a, &sb.sat_a, &sat_m_b, &sb.sat_b);
                let sun_sel = select_stop_day(&sun_m_a, &sb.sun_a, &sun_m_b, &sb.sun_b);

                let sat_w = MetricsWrapper {
                    m: sat_sel.metrics.clone(),
                };
                let sun_w = MetricsWrapper {
                    m: sun_sel.metrics.clone(),
                };
                let wk_w = pick_worse_day(&sat_w, &sun_w);
                let (we_grade, _) = format_weekend_grade(
                    wk_w.m.grade,
                    sat_w.m.is_247,
                    sun_w.m.is_247,
                    wk_w.m.count_raw,
                );
                let we_h_eff = wk_w.m.h_eff.map(|v| round_to(v, 1));
                let we_trips = if sat_w.m.count_raw.min(sun_w.m.count_raw) == 0 {
                    sat_w.m.count_raw.max(sun_w.m.count_raw)
                } else {
                    wk_w.m.count_raw
                };

                let wd_trips_dir_a = wd_m_a.count_raw;
                let wd_trips_dir_b = wd_m_b.count_raw;
                let wd_stop_max = wd_trips_dir_a.max(wd_trips_dir_b);
                let sat_stop_max = sat_m_a.count_raw.max(sat_m_b.count_raw);
                let sun_stop_max = sun_m_a.count_raw.max(sun_m_b.count_raw);
                line_max_wd = line_max_wd.max(wd_stop_max);
                line_max_sat = line_max_sat.max(sat_stop_max);
                line_max_sun = line_max_sun.max(sun_stop_max);

                let has_wd = wd_sel.metrics.count_raw > 0;
                let used_primary = if has_wd {
                    wd_sel.used_primary
                } else {
                    sat_sel.used_primary || sun_sel.used_primary
                };
                let direction_rule = if used_primary {
                    DirectionRule::Primary
                } else {
                    DirectionRule::Worse
                };
                let is_terminus = order == 0
                    || order + 1 == n_stops
                    || wd_sel.used_primary
                    || sat_sel.used_primary
                    || sun_sel.used_primary;

                let is_part_week = wd_sel.metrics.count_raw == 0
                    || sat_w.m.count_raw == 0
                    || sun_w.m.count_raw == 0;
                let cliff =
                    is_weekend_cliff(wd_sel.metrics.display_grade.as_str(), we_grade.as_str());

                let row = LineStopGradeRow {
                    order,
                    stop_slug: meta.slug.clone(),
                    stop_name: meta.name.clone(),
                    stop_code: meta.code.clone(),
                    skip_before: None,
                    wd_grade: wd_sel.metrics.display_grade,
                    wd_h_eff: wd_sel.metrics.h_eff.map(|v| round_to(v, 1)),
                    we_grade,
                    we_h_eff,
                    sat_grade: sat_w.m.display_grade,
                    sat_h_eff: sat_w.m.h_eff.map(|v| round_to(v, 1)),
                    sun_grade: sun_w.m.display_grade,
                    sun_h_eff: sun_w.m.h_eff.map(|v| round_to(v, 1)),
                    wd_trips_dir_a,
                    wd_trips_dir_b,
                    we_trips,
                    sat_trips: sat_w.m.count_raw,
                    sun_trips: sun_w.m.count_raw,
                    direction_rule,
                    is_terminus,
                    is_major_hub: false,
                    is_floor_stop: false,
                    excluded_from_floor: false,
                    excluded_from_wd_floor: false,
                    is_part_week,
                    is_weekend_cliff: cliff,
                };

                evaluated_stops.push(EvaluatedStop {
                    row,
                    wd_deps: wd_sel.deps.to_vec(),
                    wd_stop_max,
                    sat_stop_max,
                    sun_stop_max,
                    volume: meta.volume,
                });
            }

            // Apply < 5% exclusion flags (including WD < 5% such as Broadway 0% WD)
            for es in &mut evaluated_stops {
                let wd_lt5 =
                    line_max_wd == 0 || (es.wd_stop_max as f64) < 0.05 * (line_max_wd as f64);
                let sat_lt5 =
                    line_max_sat == 0 || (es.sat_stop_max as f64) < 0.05 * (line_max_sat as f64);
                let sun_lt5 =
                    line_max_sun == 0 || (es.sun_stop_max as f64) < 0.05 * (line_max_sun as f64);
                es.row.excluded_from_floor = wd_lt5 && sat_lt5 && sun_lt5;
                es.row.excluded_from_wd_floor =
                    line_max_wd > 0 && (es.wd_stop_max as f64) < 0.05 * (line_max_wd as f64);
            }

            // Build WD and WE percentile pools (sorted worst -> best, sorting — strictly below F)
            let mut wd_pool: Vec<usize> = (0..n_stops)
                .filter(|&i| {
                    !evaluated_stops[i].row.excluded_from_floor
                        && !evaluated_stops[i].row.excluded_from_wd_floor
                })
                .collect();
            if wd_pool.is_empty() {
                wd_pool = (0..n_stops)
                    .filter(|&i| !evaluated_stops[i].row.excluded_from_floor)
                    .collect();
            }
            if wd_pool.is_empty() {
                wd_pool = (0..n_stops).collect();
            }
            wd_pool.sort_by(|&a, &b| {
                let ra = &evaluated_stops[a].row;
                let rb = &evaluated_stops[b].row;
                cmp_grade_heff_worst_first(ra.wd_grade, ra.wd_h_eff, rb.wd_grade, rb.wd_h_eff)
                    .then_with(|| {
                        cmp_grade_heff_worst_first(
                            ra.we_grade,
                            ra.we_h_eff,
                            rb.we_grade,
                            rb.we_h_eff,
                        )
                    })
                    .then_with(|| {
                        evaluated_stops[a]
                            .wd_stop_max
                            .cmp(&evaluated_stops[b].wd_stop_max)
                    })
                    .then_with(|| evaluated_stops[a].volume.cmp(&evaluated_stops[b].volume))
                    .then_with(|| ra.order.cmp(&rb.order))
            });

            let mut we_pool: Vec<usize> = (0..n_stops)
                .filter(|&i| !evaluated_stops[i].row.excluded_from_floor)
                .collect();
            if we_pool.is_empty() {
                we_pool = (0..n_stops).collect();
            }
            we_pool.sort_by(|&a, &b| {
                let ra = &evaluated_stops[a].row;
                let rb = &evaluated_stops[b].row;
                cmp_grade_heff_worst_first(ra.we_grade, ra.we_h_eff, rb.we_grade, rb.we_h_eff)
                    .then_with(|| {
                        cmp_grade_heff_worst_first(
                            ra.wd_grade,
                            ra.wd_h_eff,
                            rb.wd_grade,
                            rb.wd_h_eff,
                        )
                    })
                    .then_with(|| ra.we_trips.cmp(&rb.we_trips))
                    .then_with(|| evaluated_stops[a].volume.cmp(&evaluated_stops[b].volume))
                    .then_with(|| ra.order.cmp(&rb.order))
            });

            let has_line_wd = line_max_wd > 0;
            let has_line_we = line_max_sat > 0 && line_max_sun > 0;

            let (wd_hubs_idx, wd_floor_idx) = if has_line_wd {
                let n = wd_pool.len();
                let f_i = wd_pool[(0.10 * (n.saturating_sub(1)) as f64).floor() as usize];
                let h_i = wd_pool[(0.75 * (n.saturating_sub(1)) as f64).floor() as usize];
                (Some(h_i), Some(f_i))
            } else {
                (None, None)
            };

            let (we_hubs_idx, we_floor_idx) = if has_line_we || line_max_sat > 0 || line_max_sun > 0
            {
                let n = we_pool.len();
                let f_i = we_pool[(0.10 * (n.saturating_sub(1)) as f64).floor() as usize];
                let h_i = we_pool[(0.75 * (n.saturating_sub(1)) as f64).floor() as usize];
                (Some(h_i), Some(f_i))
            } else {
                (None, None)
            };

            let (hubs_wd_grade, hubs_wd_h_eff) = match wd_hubs_idx {
                Some(idx) => (
                    evaluated_stops[idx].row.wd_grade,
                    evaluated_stops[idx].row.wd_h_eff,
                ),
                None => (DisplayGrade::Dash, None),
            };
            let (hubs_we_grade, hubs_we_h_eff) = match we_hubs_idx {
                Some(idx) => (
                    evaluated_stops[idx].row.we_grade,
                    evaluated_stops[idx].row.we_h_eff,
                ),
                None => (DisplayGrade::Dash, None),
            };
            let (floor_wd_grade, floor_wd_h_eff) = match wd_floor_idx {
                Some(idx) => (
                    evaluated_stops[idx].row.wd_grade,
                    evaluated_stops[idx].row.wd_h_eff,
                ),
                None => (DisplayGrade::Dash, None),
            };
            let (floor_we_grade, floor_we_h_eff) = match we_floor_idx {
                Some(idx) => (
                    evaluated_stops[idx].row.we_grade,
                    evaluated_stops[idx].row.we_h_eff,
                ),
                None => (DisplayGrade::Dash, None),
            };

            let rep_hubs_idx = wd_hubs_idx.or(we_hubs_idx);
            let rep_floor_idx = wd_floor_idx.or(we_floor_idx);
            if let Some(hi) = rep_hubs_idx {
                evaluated_stops[hi].row.is_major_hub = true;
            }
            if let Some(fi) = rep_floor_idx {
                evaluated_stops[fi].row.is_floor_stop = true;
            }

            let hubs_label = rep_hubs_idx.map(|i| evaluated_stops[i].row.stop_name.clone());
            let floor_stop_name = rep_floor_idx.map(|i| evaluated_stops[i].row.stop_name.clone());
            let floor_stop_slug = rep_floor_idx.map(|i| evaluated_stops[i].row.stop_slug.clone());

            // Peak vs midday skew on representative Major Hubs stop
            let (peak_wd_grade, midday_wd_grade, peak_midday_skew) = match wd_hubs_idx {
                Some(hi) => {
                    let periods = compute_weekday_periods(&evaluated_stops[hi].wd_deps, tier);
                    let peak_h = match (periods.am_peak.h_eff, periods.pm_peak.h_eff) {
                        (Some(a), Some(p)) => Some(a.min(p)),
                        (Some(a), None) => Some(a),
                        (None, Some(p)) => Some(p),
                        (None, None) => None,
                    };
                    let peak_grade = if display_grade_rank(periods.am_peak.grade)
                        <= display_grade_rank(periods.pm_peak.grade)
                    {
                        periods.am_peak.grade
                    } else {
                        periods.pm_peak.grade
                    };
                    let midday_grade = periods.midday.grade;
                    let skew = match (peak_h, periods.midday.h_eff) {
                        (Some(p), Some(m)) if p > 0.0 && m > 0.0 => Some(round_to(m / p, 2)),
                        _ => None,
                    };
                    (peak_grade, midday_grade, skew)
                }
                None => (DisplayGrade::Dash, DisplayGrade::Dash, None),
            };

            let wd_spread = equity_grade_rank(hubs_wd_grade) - equity_grade_rank(floor_wd_grade);
            let we_spread = equity_grade_rank(hubs_we_grade) - equity_grade_rank(floor_we_grade);
            let equity_spread = wd_spread.max(we_spread).max(0) as u8;

            let line_weekend_cliff =
                is_weekend_cliff(hubs_wd_grade.as_str(), hubs_we_grade.as_str())
                    || is_weekend_cliff(floor_wd_grade.as_str(), floor_we_grade.as_str());

            let line_is_part_week = hubs_wd_grade == DisplayGrade::Dash
                || hubs_we_grade == DisplayGrade::Dash
                || floor_wd_grade == DisplayGrade::Dash
                || floor_we_grade == DisplayGrade::Dash
                || line_max_sat == 0
                || line_max_sun == 0;

            // Assemble LineDirectionStops
            let dir_a_slugs: Vec<String> = (0..n_stops)
                .filter(|&i| stop_buckets[i].visited_a)
                .map(|i| spine_slugs[i].clone())
                .collect();
            let dir_b_slugs: Vec<String> = (0..n_stops)
                .rev()
                .filter(|&i| stop_buckets[i].visited_b)
                .map(|i| spine_slugs[i].clone())
                .collect();

            let mut directions = Vec::new();
            if !dir_a_slugs.is_empty() {
                let first_name = &stop_metas[&dir_a_slugs[0]].name;
                let term_slug = dir_a_slugs.last().unwrap().clone();
                let term_name = stop_metas[&term_slug].name.clone();
                let dir_prefix = if is_north_south {
                    "North → South"
                } else {
                    "West → East"
                };
                let we_trips = if dir_a_sat_trips.min(dir_a_sun_trips) == 0 {
                    dir_a_sat_trips.max(dir_a_sun_trips)
                } else {
                    dir_a_sat_trips.min(dir_a_sun_trips)
                };
                directions.push(LineDirectionStops {
                    id: "dir-a".to_string(),
                    label: format!("{dir_prefix} · {first_name} to {term_name}"),
                    terminus_slug: term_slug,
                    terminus_name: term_name,
                    wd_trips: dir_a_wd_trips,
                    we_trips,
                    stop_slugs: dir_a_slugs,
                });
            }
            if !dir_b_slugs.is_empty() {
                let first_name = &stop_metas[&dir_b_slugs[0]].name;
                let term_slug = dir_b_slugs.last().unwrap().clone();
                let term_name = stop_metas[&term_slug].name.clone();
                let dir_prefix = if is_north_south {
                    "South → North"
                } else {
                    "East → West"
                };
                let we_trips = if dir_b_sat_trips.min(dir_b_sun_trips) == 0 {
                    dir_b_sat_trips.max(dir_b_sun_trips)
                } else {
                    dir_b_sat_trips.min(dir_b_sun_trips)
                };
                directions.push(LineDirectionStops {
                    id: "dir-b".to_string(),
                    label: format!("{dir_prefix} · {first_name} to {term_name}"),
                    terminus_slug: term_slug,
                    terminus_name: term_name,
                    wd_trips: dir_b_wd_trips,
                    we_trips,
                    stop_slugs: dir_b_slugs,
                });
            }

            let mut line_dist = GradeDistribution::default();
            let mut excluded_stop_count = 0usize;
            let mut wd_excluded_stop_count = 0usize;
            let mut part_week_stop_count = 0usize;
            let mut stops = Vec::with_capacity(n_stops);

            for es in evaluated_stops {
                line_dist.tally(es.row.wd_grade);
                if es.row.excluded_from_floor {
                    excluded_stop_count += 1;
                }
                if es.row.excluded_from_wd_floor {
                    wd_excluded_stop_count += 1;
                }
                if es.row.is_part_week {
                    part_week_stop_count += 1;
                }
                fallback_stop_grades
                    .entry(es.row.stop_slug.clone())
                    .and_modify(|cur| {
                        if display_grade_rank(es.row.wd_grade) < display_grade_rank(*cur) {
                            *cur = es.row.wd_grade;
                        }
                    })
                    .or_insert(es.row.wd_grade);
                stops.push(es.row);
            }

            let regular_stop_count = n_stops.saturating_sub(excluded_stop_count);

            line_summaries.push(AgencyLineSummary {
                entity_id: String::new(),
                line_slug: line_slug.clone(),
                short_name: item.norm.short_name.clone(),
                long_name: item.norm.long_name.clone(),
                color: item.norm.color.clone(),
                text_color: item.norm.text_color.clone(),
                mode: item.mode,
                sort_rank: item.norm.sort_rank,
                tier,
                route_length_km,
                tier_distance_km,
                stop_count: n_stops,
                regular_stop_count,
                excluded_stop_count,
                part_week_stop_count,
                hubs_wd_grade,
                hubs_wd_h_eff,
                hubs_we_grade,
                hubs_we_h_eff,
                hubs_label: hubs_label.clone(),
                floor_wd_grade,
                floor_wd_h_eff,
                floor_we_grade,
                floor_we_h_eff,
                floor_stop_name: floor_stop_name.clone(),
                floor_stop_slug: floor_stop_slug.clone(),
                equity_spread,
                peak_midday_skew,
                peak_wd_grade,
                midday_wd_grade,
                is_weekend_cliff: line_weekend_cliff,
                is_part_week: line_is_part_week,
            });

            line_snapshots.push(LineReportSnapshot {
                entity_id: String::new(),
                agency_entity_id: String::new(),
                feed_id: shard.feed_id.clone(),
                name: shard.name.clone(),
                agency_name: input.agency_name.to_string(),
                region: input.region.to_string(),
                line_slug,
                short_name: item.norm.short_name,
                long_name: item.norm.long_name,
                color: item.norm.color,
                text_color: item.norm.text_color,
                mode: item.mode,
                feed_kind: input.feed_kind.to_string(),
                dates: shard.dates.clone(),
                tier,
                route_length_km,
                tier_distance_km,
                stop_count: n_stops,
                regular_stop_count,
                excluded_stop_count,
                wd_excluded_stop_count,
                part_week_stop_count,
                hubs_wd_grade,
                hubs_wd_h_eff,
                hubs_we_grade,
                hubs_we_h_eff,
                hubs_label,
                floor_wd_grade,
                floor_wd_h_eff,
                floor_we_grade,
                floor_we_h_eff,
                floor_stop_name,
                floor_stop_slug,
                equity_spread,
                peak_midday_skew,
                peak_wd_grade,
                midday_wd_grade,
                is_weekend_cliff: line_weekend_cliff,
                station_distribution: line_dist,
                directions,
                stops,
            });
        }

        // Default agency line ordering: worst All-Stops Floor (WD then WE), then sort_rank, then slug
        line_summaries.sort_by(|a, b| {
            cmp_grade_heff_worst_first(
                a.floor_wd_grade,
                a.floor_wd_h_eff,
                b.floor_wd_grade,
                b.floor_wd_h_eff,
            )
            .then_with(|| {
                cmp_grade_heff_worst_first(
                    a.floor_we_grade,
                    a.floor_we_h_eff,
                    b.floor_we_grade,
                    b.floor_we_h_eff,
                )
            })
            .then_with(|| a.sort_rank.cmp(&b.sort_rank))
            .then_with(|| js_locale_cmp(&a.line_slug, &b.line_slug))
        });

        let weekend_cliff_count = line_summaries.iter().filter(|l| l.is_weekend_cliff).count();
        let equity_spread_count = line_summaries
            .iter()
            .filter(|l| l.equity_spread >= 2)
            .count();

        let hubs_wd_items: Vec<(DisplayGrade, Option<f64>, &str)> = line_summaries
            .iter()
            .map(|l| (l.hubs_wd_grade, l.hubs_wd_h_eff, l.line_slug.as_str()))
            .collect();
        let hubs_we_items: Vec<(DisplayGrade, Option<f64>, &str)> = line_summaries
            .iter()
            .map(|l| (l.hubs_we_grade, l.hubs_we_h_eff, l.line_slug.as_str()))
            .collect();
        let floor_wd_items: Vec<(DisplayGrade, Option<f64>, &str)> = line_summaries
            .iter()
            .map(|l| (l.floor_wd_grade, l.floor_wd_h_eff, l.line_slug.as_str()))
            .collect();
        let floor_we_items: Vec<(DisplayGrade, Option<f64>, &str)> = line_summaries
            .iter()
            .map(|l| (l.floor_we_grade, l.floor_we_h_eff, l.line_slug.as_str()))
            .collect();

        let (median_hubs_wd_grade, median_hubs_wd_h_eff) = pick_median_grade_pair(&hubs_wd_items);
        let (median_hubs_we_grade, median_hubs_we_h_eff) = pick_median_grade_pair(&hubs_we_items);
        let (median_floor_wd_grade, median_floor_wd_h_eff) =
            pick_median_grade_pair(&floor_wd_items);
        let (median_floor_we_grade, median_floor_we_h_eff) =
            pick_median_grade_pair(&floor_we_items);

        let station_distribution = input.station_distribution.unwrap_or_else(|| {
            let mut dist = GradeDistribution::default();
            for &g in fallback_stop_grades.values() {
                dist.tally(g);
            }
            dist
        });
        let station_count = input.station_count.unwrap_or(fallback_stop_grades.len());

        let modes = if !input.modes.is_empty() {
            input.modes
        } else if seen_modes.is_empty() {
            vec![shard.default_mode]
        } else {
            let mut ms: Vec<ModeCode> = seen_modes.into_iter().collect();
            ms.sort();
            ms
        };

        let agency = AgencyReportSnapshot {
            entity_id: String::new(),
            feed_id: shard.feed_id.clone(),
            name: shard.name.clone(),
            agency_name: input.agency_name.to_string(),
            region: input.region.to_string(),
            mode: shard.default_mode,
            modes,
            feed_kind: input.feed_kind.to_string(),
            dates: shard.dates.clone(),
            calendar_end_date: shard.calendar_end_date.clone(),
            station_count,
            line_count: line_summaries.len(),
            weekend_cliff_count,
            equity_spread_count,
            median_hubs_wd_grade,
            median_hubs_wd_h_eff,
            median_hubs_we_grade,
            median_hubs_we_h_eff,
            median_floor_wd_grade,
            median_floor_wd_h_eff,
            median_floor_we_grade,
            median_floor_we_h_eff,
            station_distribution,
            lines: line_summaries,
            health: input.health,
        };

        AgencyReportBundle {
            agency,
            lines: line_snapshots,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_median_grade_pair_is_conservative_on_even_counts_and_sorts_dash_below_f() {
        assert_eq!(pick_median_grade_pair(&[]), (DisplayGrade::Dash, None));

        let even_ab = [
            (DisplayGrade::A, Some(3.0), "a"),
            (DisplayGrade::B, Some(6.0), "b"),
        ];
        assert_eq!(
            pick_median_grade_pair(&even_ab),
            (DisplayGrade::B, Some(6.0))
        );

        let even_f_dash = [
            (DisplayGrade::F, Some(45.0), "a"),
            (DisplayGrade::Dash, None, "b"),
        ];
        assert_eq!(
            pick_median_grade_pair(&even_f_dash),
            (DisplayGrade::Dash, None)
        );

        let odd = [
            (DisplayGrade::A, Some(3.0), "a"),
            (DisplayGrade::C, Some(9.0), "b"),
            (DisplayGrade::F, Some(35.0), "c"),
        ];
        assert_eq!(pick_median_grade_pair(&odd), (DisplayGrade::C, Some(9.0)));

        let four_items = [
            (DisplayGrade::A, Some(3.0), "l1"),
            (DisplayGrade::B, Some(6.0), "l2"),
            (DisplayGrade::C, Some(9.0), "l3"),
            (DisplayGrade::D, Some(14.0), "l4"),
        ];
        assert_eq!(
            pick_median_grade_pair(&four_items),
            (DisplayGrade::C, Some(9.0))
        );
    }
}

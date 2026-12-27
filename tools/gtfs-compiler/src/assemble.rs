//! Parallel site-wide assembly combining feed schedule shards, spatial transfers,
//! station hubs, featured corridors, and comparison pairs into `public/data/v1`.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use indexmap::IndexMap;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::headway::{compute_h_eff, js_round, round_to};
use waitgrade_core::line_eval::{
    evaluate_agency_reports_from_shard, AgencyReportBundle, AgencyReportHealth, AgencyReportInput,
    GradeDistribution,
};
use waitgrade_core::pareto::{
    build_od_summary, evaluate_multi_tier_pair, make_piecewise_departures, ServiceTierDef,
};
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_station_summary_metrics_from_shards,
    evaluate_trip_across_shards, HubShardEntry, StationSummaryMetrics, TripShardEntry,
    DEFAULT_TRANSFER_UPGRADE_LIMIT,
};
use waitgrade_core::shard_io::{
    read_shard_capnp, write_shard_capnp, write_transfer_graph_capnp, LoadedShard,
    LoadedTransferGraph,
};
use waitgrade_core::tiers::{compute_best_by_tier, display_grade_rank, tier_for_distance};
use waitgrade_core::types::{
    BestByTier, DisplayGrade, DistanceTier, FeedScheduleShard, Itinerary, ModeCode,
    OdDayEvaluation, ServiceDates, SourceKind, StationDestinationRow, StationHubSnapshot,
    StationImportanceMeta, StationServiceSummary, TierWinner, TripComparison, TripSnapshot,
};

use crate::assemble_transfers::{
    build_transfer_graph, partition_transfer_graph_by_region, ShardTripCountIndex,
};
use crate::calendar::today_utc_iso;
use crate::config::{
    slugify_station_name, CoverageSummaryConfig, CuratedStationConfig, CuratedTripConfig,
    FeedDataConfig, FeedLicense, FeedStopValue, LoadedDataConfig, PiecewiseDepSpec, RegionId,
};
use crate::crosswalk_match::{
    register_single_feed_crosswalks, resolve_crosswalk_across_feeds, verify_featured_snapshots,
    FeedStopIndex, SingleFeedCrosswalkMaps, StopCityLookup,
};
use crate::gtfs::{
    build_schedule_shard_with_options, resolve_route_branding, GtfsFeed, RepresentativeDatesMap,
    RouteFilter, RouteTierMatcher,
};
use crate::id_buckets::{
    write_meta_and_id_buckets, EntityIndexAgencyEntryOut, EntityIndexLineEntryOut, EntityIndexOut,
    FeedMetaEntry, IdBucketBuildInput, SiteIndexStationOut, SiteIndexTripOut,
};
use crate::location_pages::{project_client_station, write_location_pages};
use crate::registry::{
    verify_monotonic_extension, write_bytes_atomic, AliasNamespace, AutoStationRequest,
    EntityRegistry,
};
use crate::shard_telemetry::write_feed_shards;
use crate::snapshot_caps::*;
use crate::timezone::infer_tz_offset_from_coords;

#[inline]
pub(crate) fn js_locale_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars();
    let mut ib = b.chars();
    let mut first_case_diff: Option<Ordering> = None;
    loop {
        match (ia.next(), ib.next()) {
            (None, None) => return first_case_diff.unwrap_or(Ordering::Equal),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ca), Some(cb)) => {
                let base = ca.to_lowercase().cmp(cb.to_lowercase());
                if base != Ordering::Equal {
                    return base;
                }
                if first_case_diff.is_none() && ca != cb {
                    let ord = match (ca.is_lowercase(), cb.is_lowercase()) {
                        (true, false) => Ordering::Less,
                        (false, true) => Ordering::Greater,
                        _ => ca.cmp(&cb),
                    };
                    first_case_diff = Some(ord);
                }
            }
        }
    }
}

pub(crate) use crate::assemble_output::{
    build_region_generated_at_map, populate_non_featured_destination_counts,
    resolve_global_generated_at, serialize_js_json_value, write_agency_and_line_reports,
    write_json_checked, write_station_and_trip_snapshots, JsonWriteStats,
};
pub use crate::assemble_output::{normalize_json_numbers, to_js_json_bytes};

fn keep_upper_token(tok_upper: &str) -> bool {
    matches!(
        tok_upper,
        "SFO"
            | "NYC"
            | "NY"
            | "NJ"
            | "NJT"
            | "LIRR"
            | "PATH"
            | "BART"
            | "MNR"
            | "CTA"
            | "VTA"
            | "JFK"
            | "EWR"
            | "OTC"
            | "CUS"
            | "UN"
            | "MBTA"
            | "WMATA"
            | "MARC"
            | "VRE"
            | "SEPTA"
            | "PATCO"
            | "TTC"
            | "GO"
            | "UP"
            | "STM"
            | "REM"
            | "WSF"
            | "ACE"
            | "LAX"
            | "BWI"
            | "DCA"
            | "IAD"
            | "BOS"
            | "PHL"
            | "YYZ"
            | "YUL"
            | "SEA"
            | "BRT"
            | "LRT"
            | "HBLR"
            | "NLR"
            | "SIR"
            | "NICTD"
            | "MDOT"
            | "SF"
            | "SJSU"
            | "UCLA"
            | "USC"
            | "MIT"
    )
}

/// Repairs mixed-case stop names baked into pre-compiled schedule shards when an earlier
/// ASCII-only pass split alphabetic runs around non-ASCII letters (e.g. `CrÉMazie`, `MontréAl`).
fn is_mangled_non_ascii_title_run(run: &str) -> bool {
    let mut chars = run.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let rest: Vec<char> = chars.collect();
    let has_lower = first.is_lowercase() || rest.iter().any(|c| c.is_lowercase());
    if !has_lower {
        return false;
    }
    let non_first_non_ascii_upper = rest.iter().any(|c| c.is_uppercase() && !c.is_ascii());
    let non_ascii_before_upper = std::iter::once(first)
        .chain(rest.iter().copied())
        .zip(rest.iter().copied())
        .any(|(prev, next)| {
            !prev.is_ascii() && (prev.is_lowercase() || prev.is_uppercase()) && next.is_uppercase()
        });
    non_first_non_ascii_upper || non_ascii_before_upper
}

pub fn contains_mangled_non_ascii_run(s: &str) -> bool {
    let mut run = String::new();
    for ch in s.chars() {
        if ch.is_alphabetic() {
            run.push(ch);
        } else if !run.is_empty() {
            if is_mangled_non_ascii_title_run(&run) {
                return true;
            }
            run.clear();
        }
    }
    !run.is_empty() && is_mangled_non_ascii_title_run(&run)
}

pub fn title_case_if_all_caps(s: &str) -> String {
    let is_all_caps =
        s.chars().count() > 4 && s == s.to_uppercase() && s.chars().any(|c| c.is_uppercase());
    let has_mangled_non_ascii = !is_all_caps && contains_mangled_non_ascii_run(s);
    if !is_all_caps && !has_mangled_non_ascii {
        return s.to_string();
    }
    let words: Vec<String> = s
        .split_whitespace()
        .map(|w| {
            if is_all_caps && keep_upper_token(w) {
                return w.to_string();
            }
            let mut out = String::with_capacity(w.len());
            let mut run = String::new();
            let flush_run = |buf: &mut String, dest: &mut String| {
                if buf.is_empty() {
                    return;
                }
                if !is_all_caps && !is_mangled_non_ascii_title_run(buf) {
                    dest.push_str(buf);
                    buf.clear();
                    return;
                }
                let up = buf.to_uppercase();
                if is_all_caps && keep_upper_token(&up) {
                    dest.push_str(&up);
                } else {
                    let mut chars = buf.chars();
                    if let Some(first) = chars.next() {
                        dest.extend(first.to_uppercase());
                        for rest in chars {
                            dest.extend(rest.to_lowercase());
                        }
                    }
                }
                buf.clear();
            };
            for ch in w.chars() {
                if ch.is_alphabetic() {
                    run.push(ch);
                } else {
                    flush_run(&mut run, &mut out);
                    out.push(ch);
                }
            }
            flush_run(&mut run, &mut out);
            out
        })
        .collect();
    words.join(" ")
}

fn strip_trailing_ci_words(s: &str, words: &[&str]) -> Option<String> {
    let bytes = s.as_bytes();
    let mut end = s.len();
    for &w in words.iter().rev() {
        while end > 0 && bytes[end - 1].is_ascii_whitespace() {
            end -= 1;
        }
        if end < w.len() {
            return None;
        }
        let start = end - w.len();
        if !s.is_char_boundary(start) || !s[start..end].eq_ignore_ascii_case(w) {
            return None;
        }
        if start == 0 || !bytes[start - 1].is_ascii_whitespace() {
            return None;
        }
        end = start;
    }
    Some(s[..end].trim_end().to_string())
}

pub fn clean_auto_station_name(raw: &str, strip_name_suffixes: &[String]) -> String {
    let trimmed = raw.trim();
    let mut s = title_case_if_all_caps(trimmed);
    for suffix in strip_name_suffixes {
        let words: Vec<&str> = suffix.split_whitespace().collect();
        if !words.is_empty() {
            if let Some(next) = strip_trailing_ci_words(&s, &words) {
                s = next;
            }
        }
    }
    let preserve_suffixes: [&[&str]; 10] = [
        &["Union", "Station"],
        &["Penn", "Station"],
        &["South", "Station"],
        &["North", "Station"],
        &["Tokyo", "Station"],
        &["Osaka", "Station"],
        &["Kyoto", "Station"],
        &["30th", "St", "Station"],
        &["Grand", "Central", "Terminal"],
        &["Millennium", "Station"],
    ];
    let preserve = preserve_suffixes.iter().any(|pat| {
        let joined = pat.join(" ");
        if s.len() < joined.len() {
            return false;
        }
        let idx = s.len() - joined.len();
        s.is_char_boundary(idx) && s[idx..].eq_ignore_ascii_case(&joined)
    });
    if !preserve {
        if let Some(next) = strip_trailing_ci_words(&s, &["Station"]) {
            s = next;
        }
    }
    let final_s = s.trim();
    if final_s.is_empty() {
        trimmed.to_string()
    } else {
        final_s.to_string()
    }
}

/// Resolves a station display city to its canonical `/location/<slug>` identifier.
///
/// - `"United States"` returns `Ok("")` so the country-level fallback never emits a `/location/` page.
/// - When `city_locode_map` is populated, the city must exist in the map and resolves to its
///   lowercase UN/LOCODE (e.g., `"casjr"`, `"usoak"`). Missing entries return an error.
/// - When `city_locode_map` is empty (synthetic unit-test configs), falls back to `slugify_city`.
pub fn resolve_city_slug(
    city: &str,
    city_locode_map: &IndexMap<String, String>,
) -> Result<String, String> {
    crate::city_assignment::resolve_city_slug(city, city_locode_map, &[])
}

#[derive(Clone, Debug)]
pub(crate) struct RegistryEntry {
    pub(crate) code: String,
    pub(crate) slug: String,
    pub(crate) name: String,
    pub(crate) city: String,
    pub(crate) city_slug: String,
    pub(crate) location: String,
    pub(crate) region: RegionId,
    source_kind: SourceKind,
    pub(crate) services: BTreeSet<String>,
    pub(crate) modes: BTreeSet<ModeCode>,
    pub(crate) feed_stops: BTreeMap<String, Vec<String>>,
    pub(crate) is_featured: bool,
    pub(crate) destination_count: usize,
    weekday_trips: usize,
    weekend_trips: usize,
    lat: Option<f64>,
    lon: Option<f64>,
    wd_grade: Option<DisplayGrade>,
    we_grade: Option<DisplayGrade>,
    wd_h_eff: Option<f64>,
    we_h_eff: Option<f64>,
    pub(crate) aliases: BTreeSet<String>,
}

fn pick_summary_metrics_from_best_by_tier(
    best: &BestByTier,
    rows: &[StationDestinationRow],
) -> StationSummaryMetrics {
    let tier_winners: Vec<&TierWinner> = [
        best.urban.as_ref(),
        best.regional.as_ref(),
        best.inter_city.as_ref(),
        best.long_distance.as_ref(),
    ]
    .into_iter()
    .flatten()
    .collect();

    if !tier_winners.is_empty() {
        let mut pool: Vec<&TierWinner> = tier_winners
            .iter()
            .copied()
            .filter(|w| w.wd_grade != DisplayGrade::Dash)
            .collect();
        if pool.is_empty() {
            pool = tier_winners;
        }
        pool.sort_by(|a, b| {
            display_grade_rank(a.wd_grade)
                .cmp(&display_grade_rank(b.wd_grade))
                .then_with(|| display_grade_rank(a.we_grade).cmp(&display_grade_rank(b.we_grade)))
                .then_with(|| {
                    a.wd_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.wd_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| {
                    a.we_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.we_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| a.destination.cmp(&b.destination))
        });
        if let Some(top) = pool.first() {
            return StationSummaryMetrics {
                wd_grade: Some(top.wd_grade),
                we_grade: Some(top.we_grade),
                wd_h_eff: top
                    .wd_h_eff
                    .filter(|v| v.is_finite())
                    .map(|v| round_to(v, 1)),
                we_h_eff: top
                    .we_h_eff
                    .filter(|v| v.is_finite())
                    .map(|v| round_to(v, 1)),
            };
        }
    }

    if !rows.is_empty() {
        let mut pool: Vec<&StationDestinationRow> = rows
            .iter()
            .filter(|r| r.wd_grade != DisplayGrade::Dash)
            .collect();
        if pool.is_empty() {
            pool = rows.iter().collect();
        }
        pool.sort_by(|a, b| {
            display_grade_rank(a.wd_grade)
                .cmp(&display_grade_rank(b.wd_grade))
                .then_with(|| display_grade_rank(a.we_grade).cmp(&display_grade_rank(b.we_grade)))
                .then_with(|| {
                    a.wd_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.wd_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| {
                    a.we_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.we_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| a.dest_slug.cmp(&b.dest_slug))
        });
        if let Some(top) = pool.first() {
            return StationSummaryMetrics {
                wd_grade: Some(top.wd_grade),
                we_grade: Some(top.we_grade),
                wd_h_eff: top
                    .wd_h_eff
                    .filter(|v| v.is_finite())
                    .map(|v| round_to(v, 1)),
                we_h_eff: top
                    .we_h_eff
                    .filter(|v| v.is_finite())
                    .map(|v| round_to(v, 1)),
            };
        }
    }

    StationSummaryMetrics::default()
}

fn dep_spec_to_minutes(spec: &PiecewiseDepSpec) -> Vec<f64> {
    if let Some(exp) = &spec.explicit_min {
        return exp.clone();
    }
    if let (Some(sh), Some(eh), Some(blocks)) = (&spec.start_hm, &spec.end_hm, &spec.blocks) {
        return make_piecewise_departures(*sh, *eh, blocks);
    }
    Vec::new()
}

fn to_day_eval_from_departures(deps: &[f64], dur_min: f64, tier: DistanceTier) -> OdDayEvaluation {
    let m = compute_h_eff(deps, dur_min, tier);
    let dur_opt = if m.count_raw > 0 { Some(dur_min) } else { None };
    let cr = m.count_raw;
    OdDayEvaluation::from_headway(m, dur_opt, dur_opt, cr, 0, 0, 0)
}

fn build_curated_trip(
    cfg: &CuratedTripConfig,
    orig: &RegistryEntry,
    dest: &RegistryEntry,
) -> TripSnapshot {
    let tier = tier_for_distance(cfg.distance_km);
    let mut wd_candidates = Vec::new();
    let mut wk_candidates = Vec::new();
    for t_spec in &cfg.tiers {
        let wd_deps = dep_spec_to_minutes(&t_spec.wd_deps);
        let wk_deps = dep_spec_to_minutes(&t_spec.wk_deps);
        for d in wd_deps {
            wd_candidates.push(Itinerary {
                dep_min: d,
                arr_min: d + t_spec.dur_min,
                is_direct: true,
                route_idx: None,
                service_tier: Some(t_spec.slug.clone()),
                transfer_penalty_min: None,
            });
        }
        for d in wk_deps {
            wk_candidates.push(Itinerary {
                dep_min: d,
                arr_min: d + t_spec.dur_min,
                is_direct: true,
                route_idx: None,
                service_tier: Some(t_spec.slug.clone()),
                transfer_penalty_min: None,
            });
        }
    }

    let tier_defs: Vec<ServiceTierDef> = cfg
        .tiers
        .iter()
        .map(|t| ServiceTierDef {
            slug: t.slug.clone(),
            name: t.name.clone(),
            tagline: t.tagline.clone(),
            badge_note: None,
        })
        .collect();

    let multi = evaluate_multi_tier_pair(
        tier,
        &wd_candidates,
        &wk_candidates,
        &wk_candidates,
        Some(ServiceTierDef {
            slug: "combined".to_string(),
            name: "Best route".to_string(),
            tagline: "Combined · fastest available".to_string(),
            badge_note: None,
        }),
        &tier_defs,
    );

    TripSnapshot {
        origin_code: orig.code.clone(),
        origin_slug: orig.slug.clone(),
        origin_name: orig.name.clone(),
        dest_code: dest.code.clone(),
        dest_slug: dest.slug.clone(),
        dest_name: dest.name.clone(),
        distance_km: cfg.distance_km,
        distance_source: cfg.distance_source.clone(),
        tier,
        operators: cfg.operators.clone(),
        modes: cfg.modes.clone(),
        fastest_dur_min: multi.combined.weekday.min_dur_min,
        median_dur_min: multi.combined.weekday.median_dur_min,
        combined: multi.combined,
        tiers: multi.tiers,
        direct_only_summary: multi.direct_only_summary,
        dates: cfg.dates.clone(),
        source: cfg.source.clone(),
        source_kind: SourceKind::CuratedEstimate,
        feed_ids: None,
        comparisons: None,
        transfer_summary: None,
    }
}

fn build_curated_station(
    cfg: &CuratedStationConfig,
    entry: &RegistryEntry,
    registry_by_code: &HashMap<String, usize>,
    entries: &[RegistryEntry],
    trip_snapshots: &BTreeMap<String, TripSnapshot>,
) -> StationHubSnapshot {
    let mut rows = Vec::new();
    for r in cfg.trip_refs.as_deref().unwrap_or(&[]) {
        let Some(&d_idx) = registry_by_code.get(&r.dest_code.to_ascii_uppercase()) else {
            continue;
        };
        let d_entry = &entries[d_idx];
        let Some(trip) = trip_snapshots.get(&format!("{}__{}", entry.slug, d_entry.slug)) else {
            continue;
        };
        rows.push(StationDestinationRow {
            dest_slug: d_entry.slug.clone(),
            dest_name: d_entry.name.clone(),
            distance_km: r.distance_km,
            tier: trip.tier,
            dur_min: Some(js_round(r.t_fast_min) as i64),
            operator: r.operator.clone(),
            operator_slug: r.operator_slug.clone(),
            mode: r.mode,
            route_label: Some(r.route_label.clone()),
            note: r.note.clone(),
            wd_grade: trip.combined.summary.weekday_grade,
            wd_h_eff: trip.combined.summary.weekday_h_eff,
            we_grade: trip.combined.summary.weekend_grade,
            we_h_eff: trip.combined.summary.weekend_h_eff,
            sat_h_eff: trip.combined.saturday.h_eff.map(|v| round_to(v, 1)),
            sun_h_eff: trip.combined.sunday.h_eff.map(|v| round_to(v, 1)),
            wd_count: trip.combined.weekday.count_raw,
            we_count: trip.combined.sunday.count_raw,
            is_part_week: false,
            direct_wd_grade: None,
            direct_wd_h_eff: None,
            direct_we_grade: None,
        });
    }

    for d in &cfg.destinations {
        let dest_entry = d
            .dest_code
            .as_ref()
            .and_then(|c| registry_by_code.get(&c.to_ascii_uppercase()))
            .map(|&idx| &entries[idx]);
        let dest_slug = dest_entry
            .map(|e| e.slug.clone())
            .unwrap_or_else(|| d.dest_slug.clone());
        let tier = tier_for_distance(d.distance_km);
        let wd_day =
            to_day_eval_from_departures(&dep_spec_to_minutes(&d.wd_deps), d.t_fast_min, tier);
        let wk_day =
            to_day_eval_from_departures(&dep_spec_to_minutes(&d.wk_deps), d.t_fast_min, tier);
        let summary = build_od_summary(&wd_day, &wk_day, &wk_day, None, None, None);
        let dir_day = d.dir_wd_deps.as_ref().map(|spec| {
            to_day_eval_from_departures(&dep_spec_to_minutes(spec), d.t_fast_min, tier)
        });
        rows.push(StationDestinationRow {
            dest_slug,
            dest_name: dest_entry
                .map(|e| e.name.clone())
                .unwrap_or_else(|| d.dest_name.clone()),
            distance_km: round_to(d.distance_km, 1),
            tier,
            dur_min: Some(js_round(d.t_fast_min) as i64),
            operator: d.operator.clone(),
            operator_slug: d.operator_slug.clone(),
            mode: d.mode,
            route_label: Some(d.route_label.clone()),
            note: d.note.clone(),
            wd_grade: summary.weekday_grade,
            wd_h_eff: summary.weekday_h_eff,
            we_grade: summary.weekend_grade,
            we_h_eff: summary.weekend_h_eff,
            sat_h_eff: wk_day.h_eff.map(|v| round_to(v, 1)),
            sun_h_eff: wk_day.h_eff.map(|v| round_to(v, 1)),
            wd_count: wd_day.count_raw,
            we_count: wk_day.count_raw,
            is_part_week: d.is_part_week.unwrap_or(false),
            direct_wd_grade: dir_day.as_ref().map(|dd| dd.display_grade),
            direct_wd_h_eff: dir_day
                .as_ref()
                .and_then(|dd| dd.h_eff)
                .map(|v| Some(round_to(v, 1))),
            direct_we_grade: None,
        });
    }

    let short = cfg
        .short_name
        .as_deref()
        .unwrap_or(&entry.name)
        .to_uppercase();

    let service_lines = cfg.service_lines.as_ref().map(|lines| {
        lines
            .iter()
            .map(|line| {
                let mut cloned = line.clone();
                for br in &mut cloned.branches {
                    for ds in &mut br.dest_slugs {
                        if let Some(&d_idx) = registry_by_code.get(&ds.to_ascii_uppercase()) {
                            *ds = entries[d_idx].slug.clone();
                        }
                    }
                }
                cloned
            })
            .collect()
    });

    StationHubSnapshot {
        id: Some(entry.slug.clone()),
        code: entry.code.clone(),
        slug: entry.slug.clone(),
        name: entry.name.clone(),
        short_name: Some(short),
        city: entry.city.clone(),
        city_slug: entry.city_slug.clone(),
        location: entry.location.clone(),
        source_kind: SourceKind::CuratedEstimate,
        services: cfg
            .services
            .iter()
            .map(|s| StationServiceSummary {
                slug: s.slug.clone(),
                name: s.name.clone(),
                mode: s.mode,
            })
            .collect(),
        sample_dates: cfg.sample_dates.clone(),
        best_by_tier: compute_best_by_tier(&rows),
        destinations: rows,
        service_lines,
    }
}

struct StopStat {
    id: String,
    name: String,
    lat: f64,
    lon: f64,
    legacy_code: Option<String>,
    legacy_slug: Option<String>,
    total_count: usize,
    #[allow(dead_code)]
    wd_count: usize,
}

fn count_stop_stats_from_feed(
    feed: &GtfsFeed,
    rep_dates: &RepresentativeDatesMap,
    filter: &RouteFilter,
) -> Vec<StopStat> {
    let wd_svcs = &rep_dates.weekday.services;
    let mut active_svcs = HashSet::<&str>::new();
    active_svcs.extend(wd_svcs.iter().map(String::as_str));
    active_svcs.extend(rep_dates.saturday.services.iter().map(String::as_str));
    active_svcs.extend(rep_dates.sunday.services.iter().map(String::as_str));

    let mut total_counts = HashMap::<&str, usize>::new();
    let mut wd_counts = HashMap::<&str, usize>::new();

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
        let is_wd = wd_svcs.contains(&t.service_id);
        let weight = feed.expanded_trip_count(tid);
        let mut seen = HashSet::<&str>::new();
        for st in raw_stops {
            if seen.insert(st.canon_id.as_str()) {
                *total_counts.entry(st.canon_id.as_str()).or_insert(0) += weight;
                if is_wd {
                    *wd_counts.entry(st.canon_id.as_str()).or_insert(0) += weight;
                }
            }
        }
    }

    total_counts
        .into_iter()
        .filter_map(|(cid, total_count)| {
            let meta = feed.canonical_meta.get(cid)?;
            Some(StopStat {
                id: cid.to_string(),
                name: meta.name.clone(),
                lat: meta.lat,
                lon: meta.lon,
                legacy_code: None,
                legacy_slug: None,
                total_count,
                wd_count: wd_counts.get(cid).copied().unwrap_or(0),
            })
        })
        .collect()
}

fn count_stop_stats_from_shard(shard: &FeedScheduleShard) -> Vec<StopStat> {
    let mut total_counts = vec![0usize; shard.stops.len()];
    let mut wd_counts = vec![0usize; shard.stops.len()];
    let mut accum = |tuples: &[waitgrade_core::types::CompactTripTuple], is_wd: bool| {
        for tr in tuples {
            let Some(pat) = shard.patterns.get(tr.pattern_idx as usize) else {
                continue;
            };
            let mut seen = HashSet::<usize>::new();
            for &s_idx in pat {
                if seen.insert(s_idx) && s_idx < total_counts.len() {
                    total_counts[s_idx] += 1;
                    if is_wd {
                        wd_counts[s_idx] += 1;
                    }
                }
            }
        }
    };
    accum(&shard.weekday, true);
    accum(&shard.saturday, false);
    accum(&shard.sunday, false);

    shard
        .stops
        .iter()
        .enumerate()
        .map(|(i, st)| {
            let is_canon = is_canonical_entity_id(&st.slug);
            StopStat {
                id: st.id.clone(),
                name: st.name.clone(),
                lat: st.lat,
                lon: st.lon,
                legacy_code: (!is_canon).then(|| st.code.clone()).flatten(),
                legacy_slug: (!is_canon && !st.slug.is_empty()).then(|| st.slug.clone()),
                total_count: total_counts[i],
                wd_count: wd_counts[i],
            }
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CuratedMetaEntry {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    dataset_name: Option<String>,
    region: RegionId,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    timetable_edition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope_note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    disclaimer: Option<String>,
    station_count: usize,
    trip_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SiteIndexOut {
    generated_at: String,
    spec_version: &'static str,
    feed_meta: BTreeMap<String, FeedMetaEntry>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    curated_meta: Vec<CuratedMetaEntry>,
    feed_graph: BTreeMap<String, Vec<String>>,
    stations: Vec<SiteIndexStationOut>,
    featured_trips: Vec<SiteIndexTripOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientRegionShardMetaOut {
    station_count: usize,
    search_file: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientSiteIndexOut<'a> {
    generated_at: &'a str,
    spec_version: &'static str,
    total_station_count: usize,
    feed_meta: &'a BTreeMap<String, FeedMetaEntry>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    curated_meta: &'a Vec<CuratedMetaEntry>,
    feed_graph: &'a BTreeMap<String, Vec<String>>,
    regions: BTreeMap<RegionId, ClientRegionShardMetaOut>,
    stations: Vec<SiteIndexStationOut>,
    featured_trips: &'a [SiteIndexTripOut],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RegionSearchFileOut<'a> {
    generated_at: &'a str,
    spec_version: &'static str,
    region: RegionId,
    stations: Vec<SiteIndexStationOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoBboxOut {
    min_lat: f64,
    max_lat: f64,
    min_lon: f64,
    max_lon: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoRegionMetaOut {
    bbox: GeoBboxOut,
    stop_count: usize,
    stops_file: String,
    places_file: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoIndexOut<'a> {
    generated_at: &'a str,
    spec_version: &'static str,
    regions: BTreeMap<RegionId, GeoRegionMetaOut>,
    #[serde(rename = "zip3ToRegion")]
    zip3_to_region: BTreeMap<String, RegionId>,
    #[serde(rename = "fsa1ToRegions")]
    fsa1_to_regions: BTreeMap<String, Vec<RegionId>>,
    #[serde(
        rename = "postalPrefixToRegions",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    postal_prefix_to_regions: BTreeMap<String, Vec<RegionId>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoStopEntryOut {
    slug: String,
    code: String,
    name: String,
    city: String,
    location: String,
    region: RegionId,
    lat: f64,
    lon: f64,
    modes: Vec<ModeCode>,
    services: Vec<String>,
    feeds: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wd_grade: Option<DisplayGrade>,
    #[serde(skip_serializing_if = "Option::is_none")]
    we_grade: Option<DisplayGrade>,
    #[serde(rename = "wdHEff", skip_serializing_if = "Option::is_none")]
    wd_h_eff: Option<f64>,
    #[serde(rename = "weHEff", skip_serializing_if = "Option::is_none")]
    we_h_eff: Option<f64>,
    weekday_trips: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoRegionStopsFileOut<'a> {
    generated_at: &'a str,
    spec_version: &'static str,
    region: RegionId,
    stops: Vec<GeoStopEntryOut>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GeoPlaceKind {
    Zip,
    Fsa,
    Postal,
    Neighborhood,
    City,
    Landmark,
}

impl GeoPlaceKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Zip => "zip",
            Self::Fsa => "fsa",
            Self::Postal => "postal",
            Self::Neighborhood => "neighborhood",
            Self::City => "city",
            Self::Landmark => "landmark",
        }
    }

    fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim() {
            "zip" => Ok(Self::Zip),
            "fsa" => Ok(Self::Fsa),
            "postal" => Ok(Self::Postal),
            "neighborhood" => Ok(Self::Neighborhood),
            "city" => Ok(Self::City),
            "landmark" => Ok(Self::Landmark),
            other => Err(format!("unknown geo place kind: {other}")),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GeoPlaceEntryOut {
    pub(crate) kind: GeoPlaceKind,
    pub(crate) key: String,
    pub(crate) label: String,
    pub(crate) region: RegionId,
    pub(crate) lat: f64,
    pub(crate) lon: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) aliases: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeoRegionPlacesFileOut<'a> {
    generated_at: &'a str,
    spec_version: &'static str,
    region: RegionId,
    places: Vec<GeoPlaceEntryOut>,
}

fn parse_region_id(raw: &str) -> Result<RegionId, String> {
    RegionId::parse(raw.trim())
        .map_err(|_| format!("unknown region id in places TSV: {}", raw.trim()))
}

fn extract_postal_prefix(raw_key: &str) -> Option<String> {
    let clean: String = raw_key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let first = clean.chars().next()?;
    if first.is_ascii_alphabetic() {
        let prefix: String = clean
            .chars()
            .take_while(|c| c.is_ascii_alphabetic())
            .take(2)
            .collect();
        (!prefix.is_empty()).then_some(prefix)
    } else if first.is_ascii_digit() {
        let prefix: String = clean
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .take(3)
            .collect();
        (prefix.len() >= 2).then_some(prefix)
    } else {
        None
    }
}

fn parse_places_tsv(path: &Path) -> Result<Vec<GeoPlaceEntryOut>, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("failed reading places TSV {}: {e}", path.display()))?;
    let mut out = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 6 {
            return Err(format!(
                "{}:{}: expected at least 6 tab-separated columns, found {}",
                path.display(),
                idx + 1,
                cols.len()
            ));
        }
        if idx == 0 && cols[0].trim() == "kind" && cols[1].trim() == "key" {
            continue;
        }
        let kind = GeoPlaceKind::parse(cols[0])?;
        let key = cols[1].trim().to_string();
        let label = cols[2].trim().to_string();
        if key.is_empty() || label.is_empty() {
            return Err(format!(
                "{}:{}: empty key or label in places TSV",
                path.display(),
                idx + 1
            ));
        }
        let region = parse_region_id(cols[3])?;
        let lat: f64 = cols[4].trim().parse().map_err(|e| {
            format!(
                "{}:{}: invalid lat '{}': {e}",
                path.display(),
                idx + 1,
                cols[4]
            )
        })?;
        let lon: f64 = cols[5].trim().parse().map_err(|e| {
            format!(
                "{}:{}: invalid lon '{}': {e}",
                path.display(),
                idx + 1,
                cols[5]
            )
        })?;
        if !is_valid_coord(lat, lon) {
            return Err(format!(
                "{}:{}: out-of-range coordinate ({lat}, {lon})",
                path.display(),
                idx + 1
            ));
        }
        let aliases = cols.get(6).and_then(|raw_aliases| {
            let mut list = Vec::new();
            let mut seen = HashSet::new();
            for part in raw_aliases.split('|') {
                let clean = part.trim();
                if !clean.is_empty() && seen.insert(clean.to_string()) {
                    list.push(clean.to_string());
                }
            }
            if list.is_empty() {
                None
            } else {
                Some(list)
            }
        });
        out.push(GeoPlaceEntryOut {
            kind,
            key,
            label,
            region,
            lat: round_to(lat, 5),
            lon: round_to(lon, 5),
            aliases,
        });
    }
    Ok(out)
}

const PROJECT_DISCLAIMER_TEXT: &str = "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by any transit agency. Grades reflect published schedules only, not real-time operations.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeedStateInputFile {
    #[serde(default)]
    feeds: HashMap<String, AgencyReportHealth>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgenciesTotalsOut {
    metro_count: usize,
    feed_count: usize,
    curated_count: usize,
    station_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgencyRegionSummaryOut {
    id: RegionId,
    entity_id: String,
    label: String,
    country: String,
    order: i32,
    feed_count: usize,
    curated_count: usize,
    station_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgencyDirectoryEntryOut {
    id: String,
    entity_id: String,
    name: String,
    agency_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    operator_group: Option<String>,
    region: RegionId,
    #[serde(skip_serializing_if = "Option::is_none")]
    website_url: Option<String>,
    agency_url: String,
    terms_url: String,
    license_name: String,
    attribution_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    license: Option<FeedLicense>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attribution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    required_disclaimer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    host_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    public_comment_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    public_comment_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rider_advocacy_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rider_advocacy_label: Option<String>,
    feed_kind: String,
    coverage: CoverageSummaryConfig,
    modes: Vec<ModeCode>,
    station_count: usize,
    stop_count: usize,
    route_count: usize,
    weekday_trip_count: usize,
    trip_count: usize,
    featured_corridor_count: usize,
    grade_distribution: GradeDistribution,
    rep_dates: ServiceDates,
    #[serde(skip_serializing_if = "Option::is_none")]
    calendar_end_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    health: Option<AgencyReportHealth>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CuratedAgencyOut {
    id: String,
    entity_id: String,
    dataset_name: String,
    agency_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    operator_group: Option<String>,
    region: RegionId,
    source_kind: String,
    timetable_edition: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    website_url: Option<String>,
    source_url: String,
    scope_note: String,
    disclaimer: String,
    coverage: CoverageSummaryConfig,
    modes: Vec<ModeCode>,
    station_count: usize,
    trip_count: usize,
    grade_distribution: GradeDistribution,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgenciesDirectoryOut {
    generated_at: String,
    spec_version: &'static str,
    disclaimer: &'static str,
    totals: AgenciesTotalsOut,
    regions: Vec<AgencyRegionSummaryOut>,
    feeds: Vec<AgencyDirectoryEntryOut>,
    curated: Vec<CuratedAgencyOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedRouteSummaryOut {
    id: String,
    short_name: String,
    mode: ModeCode,
    wd_trips: usize,
}

#[inline]
fn mode_order_rank(m: ModeCode) -> u8 {
    match m {
        ModeCode::Hsr => 0,
        ModeCode::Metro => 1,
        ModeCode::Rail => 2,
        ModeCode::Lrt => 3,
        ModeCode::Brt => 4,
        ModeCode::Ferry => 5,
        ModeCode::Bus => 6,
    }
}

fn load_feed_state_map(explicit_path: Option<&Path>) -> HashMap<String, AgencyReportHealth> {
    let Some(path) = explicit_path else {
        return HashMap::new();
    };
    if !path.is_file() {
        return HashMap::new();
    }
    let Ok(raw) = fs::read(path) else {
        return HashMap::new();
    };
    serde_json::from_slice::<FeedStateInputFile>(&raw)
        .map(|parsed| parsed.feeds)
        .unwrap_or_default()
}

pub enum CompileInput<'a> {
    FeedsDir(&'a Path),
    FromShards(&'a Path),
}

pub fn resolve_target_iso_date(
    config_default: &str,
    auto_date: bool,
    cli_date: Option<&str>,
) -> String {
    if auto_date || std::env::var("WAITGRADE_TARGET_DATE").as_deref() == Ok("auto") {
        return today_utc_iso();
    }
    if let Some(d) = cli_date {
        return d.trim().to_string();
    }
    if let Ok(env_d) = std::env::var("WAITGRADE_TARGET_DATE") {
        let trimmed = env_d.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    config_default.to_string()
}

#[derive(Copy, Clone, Debug, Default)]
pub struct CompileRegistryOptions<'a> {
    pub registry_bin: Option<&'a Path>,
    pub update_registry: bool,
    pub prior_shard: Option<&'a Path>,
    pub strict_quarantine: bool,
}

pub fn compile_single_feed(
    config: &LoadedDataConfig,
    feed_id: &str,
    zip_path: &Path,
    out_capnp: &Path,
    target_date: &str,
) -> Result<(), String> {
    compile_single_feed_with_registry(
        config,
        feed_id,
        zip_path,
        out_capnp,
        target_date,
        CompileRegistryOptions::default(),
    )
}

pub fn compile_single_feed_with_registry(
    config: &LoadedDataConfig,
    feed_id: &str,
    zip_path: &Path,
    out_capnp: &Path,
    target_date: &str,
    registry_opts: CompileRegistryOptions<'_>,
) -> Result<(), String> {
    let cfg = config
        .feeds
        .iter()
        .find(|f| f.id == feed_id)
        .ok_or_else(|| format!("unknown feed-id '{feed_id}'"))?;
    let bytes =
        fs::read(zip_path).map_err(|e| format!("failed reading {}: {e}", zip_path.display()))?;
    let parse_filter = RouteFilter::from_feed_config(cfg);
    let mut feed = GtfsFeed::from_zip_bytes_for_date(
        &cfg.name,
        &bytes,
        &parse_filter,
        cfg.is_multi_timezone.unwrap_or(false),
        target_date,
    )?;
    let (rep_dates, filter, fb_stats) =
        crate::bus_qualification::prepare_feed_for_compile(&mut feed, cfg, target_date);
    if fb_stats.candidate_routes > 0 {
        println!(
            "[bus] {}: {} qualified / {} candidate routes ({} pruned, {} stop pairs merged)",
            cfg.name,
            fb_stats.qualified_routes,
            fb_stats.candidate_routes,
            fb_stats.pruned_routes,
            fb_stats.paired_stops
        );
    }

    let (mut entity_registry, baseline_bin) =
        EntityRegistry::load_from_config_and_bin(config, registry_opts.registry_bin)?;

    let SingleFeedCrosswalkMaps {
        mut stop_slug_by_id,
        mut stop_code_by_id,
        mut stop_name_by_id,
        mut claimed_station_ids,
    } = register_single_feed_crosswalks(config, feed_id, &feed, &mut entity_registry);

    let tier_matcher = RouteTierMatcher::from_feed_config(cfg);
    let mut route_tier_by_id = HashMap::new();
    for (rid, rm) in &feed.routes {
        if let Some(t) = tier_matcher.resolve(rid, &rm.short_name, &rm.long_name) {
            route_tier_by_id.insert(rid.clone(), t);
        }
    }

    let mut stats = count_stop_stats_from_feed(&feed, &rep_dates, &filter);
    // Deterministic stop_id order independent of trip volumes (ADR 0010).
    stats.sort_by(|a, b| js_locale_cmp(&a.id, &b.id));
    let active_feed_stops: HashSet<String> = stats
        .iter()
        .filter(|st| st.total_count > 0)
        .map(|st| st.id.clone())
        .collect();
    if cfg.auto_index_rail {
        for st in &stats {
            if st.total_count == 0 || stop_slug_by_id.contains_key(&st.id) {
                continue;
            }
            let clean_name = clean_auto_station_name(
                &st.name,
                cfg.strip_name_suffixes.as_deref().unwrap_or(&[]),
            );
            let name_slug = slugify_station_name(&clean_name);
            let canonical_id = entity_registry.resolve_or_mint_auto_station(
                AutoStationRequest {
                    feed_id: &cfg.id,
                    stop_id: &st.id,
                    name: &clean_name,
                    region: cfg.region.clone(),
                    lat: is_valid_coord(st.lat, st.lon).then_some(st.lat),
                    lon: is_valid_coord(st.lat, st.lon).then_some(st.lon),
                    legacy_code: st.legacy_code.as_deref(),
                    legacy_slug: st.legacy_slug.as_deref(),
                    name_slug: Some(&name_slug),
                },
                &active_feed_stops,
                &claimed_station_ids,
            );
            claimed_station_ids.insert(canonical_id.clone());
            let code = entity_registry.display_code_for_station(&canonical_id);
            stop_slug_by_id.insert(st.id.clone(), canonical_id);
            stop_code_by_id.insert(st.id.clone(), code);
            stop_name_by_id.insert(st.id.clone(), clean_name);
        }
    }

    let shard = build_schedule_shard_with_options(
        &cfg.id,
        &cfg.name,
        cfg.mode,
        cfg.default_allow_transfers,
        cfg.tz_offset_min,
        cfg.is_multi_timezone.unwrap_or(false),
        cfg.default_service_class.unwrap_or_default(),
        cfg.branding.as_ref(),
        &feed,
        &rep_dates,
        &stop_slug_by_id,
        &stop_code_by_id,
        &stop_name_by_id,
        &filter,
        &route_tier_by_id,
    )?;

    crate::gtfs_quarantine::check_compiled_shard_quarantine(
        &cfg.id,
        &shard,
        &feed,
        target_date,
        registry_opts.prior_shard,
        registry_opts.strict_quarantine,
    )?;

    if let Some(p) = out_capnp.parent() {
        fs::create_dir_all(p).map_err(|e| format!("mkdir {}: {e}", p.display()))?;
    }
    let capnp_bytes = write_shard_capnp(&shard)?;
    fs::write(out_capnp, &capnp_bytes)
        .map_err(|e| format!("write {}: {e}", out_capnp.display()))?;

    if registry_opts.update_registry {
        if let Some(bin_path) = registry_opts.registry_bin {
            entity_registry.validate()?;
            if let Some(ref baseline) = baseline_bin {
                verify_monotonic_extension(baseline, &entity_registry)?;
            }
            entity_registry.save_capnp_atomic(bin_path)?;
        }
    }
    Ok(())
}

fn preserve_existing_changelog(out_root: &Path, staging_root: &Path) -> Result<(), String> {
    let prev_changelog = out_root.join("changelog.json");
    let staged_changelog = staging_root.join("changelog.json");
    if prev_changelog.is_file() && !staged_changelog.exists() {
        fs::copy(&prev_changelog, &staged_changelog).map_err(|e| {
            format!(
                "failed preserving {} into {}: {e}",
                prev_changelog.display(),
                staged_changelog.display()
            )
        })?;
    }
    Ok(())
}

pub fn run_compile(
    config: &LoadedDataConfig,
    input: CompileInput<'_>,
    out_root: &Path,
    target_date: &str,
) -> Result<(), String> {
    run_compile_with_options(config, input, out_root, target_date, None, None)
}

pub fn run_compile_with_feed_state(
    config: &LoadedDataConfig,
    input: CompileInput<'_>,
    out_root: &Path,
    target_date: &str,
    feed_state_path: Option<&Path>,
) -> Result<(), String> {
    run_compile_with_options(config, input, out_root, target_date, feed_state_path, None)
}

pub fn run_compile_with_options(
    config: &LoadedDataConfig,
    input: CompileInput<'_>,
    out_root: &Path,
    target_date: &str,
    feed_state_path: Option<&Path>,
    places_path: Option<&Path>,
) -> Result<(), String> {
    run_compile_with_registry(
        config,
        input,
        out_root,
        target_date,
        feed_state_path,
        places_path,
        CompileRegistryOptions::default(),
    )
}

pub fn run_compile_with_registry(
    config: &LoadedDataConfig,
    input: CompileInput<'_>,
    out_root: &Path,
    target_date: &str,
    feed_state_path: Option<&Path>,
    places_path: Option<&Path>,
    registry_opts: CompileRegistryOptions<'_>,
) -> Result<(), String> {
    let feed_state_map = load_feed_state_map(feed_state_path);
    let places = match places_path {
        Some(path) => Some(parse_places_tsv(path)?),
        None => None,
    };
    let parent = out_root
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
    let base_name = out_root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("v1");
    let pid = std::process::id();
    let staging_root: PathBuf = parent.join(format!("{base_name}.tmp.{pid}"));
    let backup_root: PathBuf = parent.join(format!("{base_name}.bak.{pid}"));
    if staging_root.exists() {
        let _ = fs::remove_dir_all(&staging_root);
    }
    if backup_root.exists() {
        let _ = fs::remove_dir_all(&backup_root);
    }

    let registry_capnp_bytes = match run_compile_staged(
        config,
        input,
        &staging_root,
        base_name,
        target_date,
        &feed_state_map,
        places.as_deref(),
        registry_opts,
    ) {
        Ok(bytes) => bytes,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging_root);
            return Err(err);
        }
    };

    if let Err(err) = preserve_existing_changelog(out_root, &staging_root) {
        let _ = fs::remove_dir_all(&staging_root);
        return Err(err);
    }

    if out_root.exists() {
        fs::rename(out_root, &backup_root).map_err(|e| {
            let _ = fs::remove_dir_all(&staging_root);
            format!(
                "failed moving existing {} to {}: {e}",
                out_root.display(),
                backup_root.display()
            )
        })?;
    }
    if let Err(err) = fs::rename(&staging_root, out_root) {
        if backup_root.exists() {
            let _ = fs::rename(&backup_root, out_root);
        }
        let _ = fs::remove_dir_all(&staging_root);
        return Err(format!(
            "failed swapping staging {} to {}: {err}",
            staging_root.display(),
            out_root.display()
        ));
    }
    if backup_root.exists() {
        let _ = fs::remove_dir_all(&backup_root);
    }

    if registry_opts.update_registry {
        if let Some(target_bin) = registry_opts.registry_bin {
            let emitted_bin = out_root.join("registry.capnp.bin");
            let same_file = match (fs::canonicalize(target_bin), fs::canonicalize(&emitted_bin)) {
                (Ok(a), Ok(b)) => a == b,
                _ => target_bin == emitted_bin,
            };
            if !same_file {
                write_bytes_atomic(target_bin, &registry_capnp_bytes)?;
            }
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn run_compile_staged(
    config: &LoadedDataConfig,
    input: CompileInput<'_>,
    out_root: &Path,
    display_dir_name: &str,
    target_date: &str,
    feed_state_map: &HashMap<String, AgencyReportHealth>,
    places_input: Option<&[GeoPlaceEntryOut]>,
    registry_opts: CompileRegistryOptions<'_>,
) -> Result<Vec<u8>, String> {
    let t_start = Instant::now();
    let mode_label = match input {
        CompileInput::FromShards(_) => "from-shards",
        CompileInput::FeedsDir(_) => "gtfs-zip",
    };
    println!(
        "[compile-gtfs] Mode={mode_label} | Target date={target_date} | Feeds={}",
        config.feeds.len()
    );

    struct LoadedFeedData {
        feed: GtfsFeed,
        rep_dates: RepresentativeDatesMap,
    }
    let mut loaded_feeds = HashMap::<String, LoadedFeedData>::new();
    let mut existing_shards = HashMap::<String, FeedScheduleShard>::new();

    match input {
        CompileInput::FromShards(shards_dir) => {
            let loaded_list: Result<Vec<(String, FeedScheduleShard)>, String> = config
                .feeds
                .par_iter()
                .map(|cfg| {
                    let capnp_path = shards_dir.join(format!("{}.schedule.capnp.bin", cfg.id));
                    if !capnp_path.exists() {
                        return Err(format!(
                            "Missing precompiled Cap'n Proto shard in {}: {}",
                            shards_dir.display(),
                            capnp_path.display()
                        ));
                    }
                    let raw = fs::read(&capnp_path)
                        .map_err(|e| format!("read {}: {e}", capnp_path.display()))?;
                    let shard = read_shard_capnp(&raw)?;
                    Ok((cfg.id.clone(), shard))
                })
                .collect();
            for (id, sh) in loaded_list? {
                existing_shards.insert(id, sh);
            }
        }
        CompileInput::FeedsDir(feeds_dir) => {
            let parsed_list: Result<
                Vec<(
                    String,
                    LoadedFeedData,
                    crate::bus_qualification::FrequentBusTelemetry,
                )>,
                String,
            > = config
                .feeds
                .par_iter()
                .map(|cfg| {
                    let zip_path = feeds_dir.join(&cfg.file);
                    let bytes = fs::read(&zip_path)
                        .map_err(|e| format!("failed reading {}: {e}", zip_path.display()))?;
                    let filter = RouteFilter::from_feed_config(cfg);
                    let mut feed = GtfsFeed::from_zip_bytes_for_date(
                        &cfg.name,
                        &bytes,
                        &filter,
                        cfg.is_multi_timezone.unwrap_or(false),
                        target_date,
                    )?;
                    let (rep_dates, _post_filter, fb_stats) =
                        crate::bus_qualification::prepare_feed_for_compile(
                            &mut feed,
                            cfg,
                            target_date,
                        );
                    Ok((cfg.id.clone(), LoadedFeedData { feed, rep_dates }, fb_stats))
                })
                .collect();
            for (id, lf, fb_stats) in parsed_list? {
                println!(
                    "[feed] {}: {} trips | WD={} ({})",
                    lf.feed.name,
                    lf.feed.trips.len(),
                    lf.rep_dates.weekday.date,
                    lf.rep_dates.weekday.trip_count
                );
                if fb_stats.candidate_routes > 0 {
                    println!(
                        "[bus] {}: {} qualified / {} candidate routes ({} pruned, {} stop pairs merged)",
                        lf.feed.name, fb_stats.qualified_routes, fb_stats.candidate_routes,
                        fb_stats.pruned_routes, fb_stats.paired_stops
                    );
                }
                loaded_feeds.insert(id, lf);
            }
        }
    }

    fs::create_dir_all(out_root.join("stations")).map_err(|e| format!("mkdir stations: {e}"))?;
    fs::create_dir_all(out_root.join("trips")).map_err(|e| format!("mkdir trips: {e}"))?;
    fs::create_dir_all(out_root.join("feeds")).map_err(|e| format!("mkdir feeds: {e}"))?;
    fs::create_dir_all(out_root.join("agencies")).map_err(|e| format!("mkdir agencies: {e}"))?;
    fs::create_dir_all(out_root.join("lines")).map_err(|e| format!("mkdir lines: {e}"))?;
    fs::create_dir_all(out_root.join("regions")).map_err(|e| format!("mkdir regions: {e}"))?;
    fs::create_dir_all(out_root.join("geo")).map_err(|e| format!("mkdir geo: {e}"))?;
    fs::create_dir_all(out_root.join("transfers")).map_err(|e| format!("mkdir transfers: {e}"))?;
    fs::create_dir_all(out_root.join("locations")).map_err(|e| format!("mkdir locations: {e}"))?;

    let feed_cfg_map: HashMap<&str, &FeedDataConfig> =
        config.feeds.iter().map(|f| (f.id.as_str(), f)).collect();
    let mut stop_indices_by_feed = HashMap::<String, FeedStopIndex>::new();
    for cfg in &config.feeds {
        let idx = if let Some(sh) = existing_shards.get(&cfg.id) {
            FeedStopIndex::from_shard(sh)
        } else if let Some(lf) = loaded_feeds.get(&cfg.id) {
            FeedStopIndex::from_gtfs_feed(&lf.feed)
        } else {
            FeedStopIndex::default()
        };
        stop_indices_by_feed.insert(cfg.id.clone(), idx);
    }

    let (mut entity_registry, baseline_bin) =
        EntityRegistry::load_from_config_and_bin(config, registry_opts.registry_bin)?;
    let mut claimed_station_ids = HashSet::<String>::new();
    let mut claimed_aliases = HashSet::<String>::new();
    let mut registry = Vec::<RegistryEntry>::new();
    let mut idx_by_slug = HashMap::<String, usize>::new();
    let mut idx_by_code = HashMap::<String, usize>::new();
    let mut feed_stop_to_slug = HashMap::<String, String>::new();

    let assign_feed_stop =
        |entry: &mut RegistryEntry,
         feed_id: &str,
         incoming: &[String],
         feed_stop_to_slug: &mut HashMap<String, String>| {
            let existing = entry.feed_stops.entry(feed_id.to_string()).or_default();
            for sid in incoming {
                if !existing.contains(sid) {
                    existing.push(sid.clone());
                }
            }
            for sid in existing.iter() {
                feed_stop_to_slug.insert(format!("{feed_id}:{sid}"), entry.slug.clone());
            }
        };

    // A. Regional crosswalks & featured hubs
    let mut unmatched_featured = Vec::<String>::new();
    for reg in &config.regions {
        for cw in &reg.crosswalks {
            let code = cw.code.trim().to_ascii_uppercase();
            let location = match &cw.subtitle {
                Some(sub) if !sub.is_empty() => format!("{} · {}", cw.city, sub),
                _ => cw.city.clone(),
            };
            let resolved =
                resolve_crosswalk_across_feeds(cw, &code, &feed_cfg_map, &stop_indices_by_feed);
            if resolved.resolved_feed_stops.is_empty() {
                let is_featured = cw.is_featured.unwrap_or(false);
                if is_featured && !resolved.loaded_feed_ids.is_empty() {
                    unmatched_featured.push(format!(
                        "{code} ({}) in [{}]",
                        cw.name,
                        resolved.loaded_feed_ids.join(", ")
                    ));
                } else if !resolved.loaded_feed_ids.is_empty() {
                    eprintln!(
                        "[warn] Skipping unmatched crosswalk {code} ({}): zero stops matched across [{}]",
                        cw.name,
                        resolved.loaded_feed_ids.join(", ")
                    );
                }
                continue;
            }

            let extra_aliases = cw.aliases.as_deref().unwrap_or(&[]);
            let name_slug = slugify_station_name(&cw.name);
            let cw_region = cw.region.clone().unwrap_or_else(|| reg.region.clone());
            let canonical_id = entity_registry.resolve_or_mint_crosswalk_station(
                &code,
                &cw.name,
                cw_region.clone(),
                &resolved.flat_pairs,
                extra_aliases,
                Some(&name_slug),
            );
            claimed_station_ids.insert(canonical_id.clone());

            let mut entry = RegistryEntry {
                code: code.clone(),
                slug: canonical_id.clone(),
                name: cw.name.clone(),
                city: cw.city.clone(),
                city_slug: resolve_city_slug(&cw.city, &config.city_locode_map)?,
                location,
                region: cw_region,
                source_kind: SourceKind::Gtfs,
                services: BTreeSet::new(),
                modes: BTreeSet::new(),
                feed_stops: BTreeMap::new(),
                is_featured: cw.is_featured.unwrap_or(false),
                destination_count: 0,
                weekday_trips: 0,
                weekend_trips: 0,
                lat: None,
                lon: None,
                wd_grade: None,
                we_grade: None,
                wd_h_eff: None,
                we_h_eff: None,
                aliases: BTreeSet::new(),
            };

            for (f_id, valid_ids, f_cfg) in resolved.resolved_feed_stops {
                entry.services.insert(f_cfg.name.clone());
                entry.modes.insert(f_cfg.mode);
                assign_feed_stop(&mut entry, &f_id, &valid_ids, &mut feed_stop_to_slug);
            }

            let idx = registry.len();
            idx_by_slug.insert(canonical_id, idx);
            idx_by_code.insert(code, idx);
            registry.push(entry);
        }
    }
    if !unmatched_featured.is_empty() {
        return Err(format!(
            "Featured GTFS crosswalk(s) resolved zero feed stops: {}",
            unmatched_featured.join("; ")
        ));
    }

    // B. Curated stations
    struct CuratedReg<'a> {
        cfg: &'a CuratedStationConfig,
        entry_idx: usize,
    }
    let mut curated_station_configs = Vec::new();
    for cur in &config.curated {
        for st in cur.stations.as_deref().unwrap_or(&[]) {
            let code = st.code.trim().to_ascii_uppercase();
            let location = match &st.subtitle {
                Some(sub) if !sub.is_empty() => format!("{} · {}", st.city, sub),
                _ => st.city.clone(),
            };
            let extra_aliases = st.aliases.as_deref().unwrap_or(&[]);
            let name_slug = slugify_station_name(&st.name);
            let canonical_id = entity_registry.resolve_or_mint_crosswalk_station(
                &code,
                &st.name,
                st.region.clone(),
                &[],
                extra_aliases,
                Some(&name_slug),
            );
            claimed_station_ids.insert(canonical_id.clone());

            let dest_count = st.destinations.len() + st.trip_refs.as_ref().map_or(0, Vec::len);
            let entry = RegistryEntry {
                code: code.clone(),
                slug: canonical_id.clone(),
                name: st.name.clone(),
                city: st.city.clone(),
                city_slug: resolve_city_slug(&st.city, &config.city_locode_map)?,
                location,
                region: st.region.clone(),
                source_kind: SourceKind::CuratedEstimate,
                services: st.services.iter().map(|s| s.name.clone()).collect(),
                modes: st.services.iter().map(|s| s.mode).collect(),
                feed_stops: BTreeMap::new(),
                is_featured: st.is_featured,
                destination_count: dest_count,
                weekday_trips: st.weekday_trips,
                weekend_trips: 0,
                lat: None,
                lon: None,
                wd_grade: None,
                we_grade: None,
                wd_h_eff: None,
                we_h_eff: None,
                aliases: BTreeSet::new(),
            };
            let idx = registry.len();
            idx_by_slug.insert(canonical_id, idx);
            idx_by_code.insert(code, idx);
            registry.push(entry);
            curated_station_configs.push(CuratedReg {
                cfg: st,
                entry_idx: idx,
            });
        }
    }
    let explicit_station_count = registry.len();

    let mut stop_coords: HashMap<(String, String), (f64, f64)> = HashMap::new();
    for (fid, sh) in &existing_shards {
        for st in &sh.stops {
            stop_coords.insert((fid.clone(), st.id.clone()), (st.lat, st.lon));
        }
    }
    for (fid, lf) in &loaded_feeds {
        for (sid, st) in &lf.feed.stops {
            stop_coords.insert((fid.clone(), sid.clone()), (st.lat, st.lon));
        }
    }
    let mut city_pts: HashMap<String, Vec<(f64, f64)>> = HashMap::new();
    for entry in &registry[..explicit_station_count] {
        for (fid, sids) in &entry.feed_stops {
            for sid in sids {
                if let Some(&pt) = stop_coords.get(&(fid.clone(), sid.clone())) {
                    city_pts.entry(entry.city.clone()).or_default().push(pt);
                }
            }
        }
    }
    for cfg in &config.feeds {
        let Some(lk) = cfg.stop_cities.as_ref().map(StopCityLookup::from_map) else {
            continue;
        };
        let sx = cfg.strip_name_suffixes.as_deref().unwrap_or(&[]);
        let mut add = |id: &str, name: &str, lat: f64, lon: f64| {
            if let Some(c) = lk.resolve(id, name, &clean_auto_station_name(name, sx)) {
                city_pts.entry(c.to_string()).or_default().push((lat, lon));
            }
        };
        if let Some(sh) = existing_shards.get(&cfg.id) {
            sh.stops
                .iter()
                .for_each(|s| add(&s.id, &s.name, s.lat, s.lon));
        } else if let Some(lf) = loaded_feeds.get(&cfg.id) {
            lf.feed
                .stops
                .iter()
                .for_each(|(id, s)| add(id, &s.stop_name, s.lat, s.lon));
        }
    }
    let city_spatial_index = crate::city_assignment::CitySpatialIndex::build(
        &config.city_locode_map,
        &config.country_fallback_cities,
        places_input,
        &city_pts,
    );

    // C. Auto-discover remaining active stops across all feeds (deterministic stop_id order)
    for cfg in &config.feeds {
        let mut stop_list = if let Some(sh) = existing_shards.get(&cfg.id) {
            count_stop_stats_from_shard(sh)
        } else if let Some(lf) = loaded_feeds.get(&cfg.id) {
            let filter = RouteFilter::from_feed_config(cfg).after_bus_qualification();
            count_stop_stats_from_feed(&lf.feed, &lf.rep_dates, &filter)
        } else {
            Vec::new()
        };

        // Never order by trip volumes (ADR 0010).
        stop_list.sort_by(|a, b| js_locale_cmp(&a.id, &b.id));

        if !cfg.auto_index_rail {
            continue;
        }

        let active_feed_stops: HashSet<String> = stop_list
            .iter()
            .filter(|st| st.total_count > 0)
            .map(|st| st.id.clone())
            .collect();

        let stop_city_lookup = cfg.stop_cities.as_ref().map(StopCityLookup::from_map);
        for st in stop_list {
            if st.total_count == 0 {
                continue;
            }
            let key = format!("{}:{}", cfg.id, st.id);
            if feed_stop_to_slug.contains_key(&key) {
                continue;
            }
            let clean_name = clean_auto_station_name(
                &st.name,
                cfg.strip_name_suffixes.as_deref().unwrap_or(&[]),
            );
            let explicit_city = stop_city_lookup
                .as_ref()
                .and_then(|lookup| lookup.resolve(&st.id, &st.name, &clean_name));
            let city = city_spatial_index.resolve_auto_stop_city(
                cfg,
                explicit_city,
                st.lat,
                st.lon,
                &config.region_meta,
                &config.country_fallback_cities,
            );
            let name_slug = slugify_station_name(&clean_name);
            let canonical_id = entity_registry.resolve_or_mint_auto_station(
                AutoStationRequest {
                    feed_id: &cfg.id,
                    stop_id: &st.id,
                    name: &clean_name,
                    region: cfg.region.clone(),
                    lat: is_valid_coord(st.lat, st.lon).then_some(st.lat),
                    lon: is_valid_coord(st.lat, st.lon).then_some(st.lon),
                    legacy_code: st.legacy_code.as_deref(),
                    legacy_slug: st.legacy_slug.as_deref(),
                    name_slug: Some(&name_slug),
                },
                &active_feed_stops,
                &claimed_station_ids,
            );
            claimed_station_ids.insert(canonical_id.clone());
            let code = entity_registry.display_code_for_station(&canonical_id);

            let mut feed_stops = BTreeMap::new();
            feed_stops.insert(cfg.id.clone(), vec![st.id.clone()]);
            let mut services = BTreeSet::new();
            services.insert(cfg.name.clone());
            let mut modes = BTreeSet::new();
            modes.insert(cfg.mode);

            let entry = RegistryEntry {
                code: code.clone(),
                slug: canonical_id.clone(),
                name: clean_name,
                city: city.clone(),
                city_slug: crate::city_assignment::resolve_city_slug(
                    &city,
                    &config.city_locode_map,
                    &config.country_fallback_cities,
                )?,
                location: format!("{city} · {}", cfg.name),
                region: cfg.region.clone(),
                source_kind: SourceKind::Gtfs,
                services,
                modes,
                feed_stops,
                is_featured: false,
                destination_count: 0,
                weekday_trips: 0,
                weekend_trips: 0,
                lat: None,
                lon: None,
                wd_grade: None,
                we_grade: None,
                wd_h_eff: None,
                we_h_eff: None,
                aliases: BTreeSet::new(),
            };
            feed_stop_to_slug.insert(key, canonical_id.clone());
            let idx = registry.len();
            idx_by_slug.insert(canonical_id, idx);
            idx_by_code.entry(code).or_insert(idx);
            registry.push(entry);
        }
    }

    crate::cross_feed_dedup::deduplicate_cross_feed_rail_stations(
        &mut registry,
        explicit_station_count,
        &config.feeds,
        &stop_coords,
        &mut feed_stop_to_slug,
        &mut entity_registry,
        &mut idx_by_slug,
        &mut idx_by_code,
    );
    crate::cross_feed_dedup::populate_registry_aliases(
        &mut registry,
        explicit_station_count,
        &entity_registry,
        &mut claimed_aliases,
    );

    // D. Build / update FeedScheduleShards in parallel (plus LoadedShard for fast evaluation)
    let mut sorted_feeds: Vec<&FeedDataConfig> = config.feeds.iter().collect();
    sorted_feeds.sort_by(|a, b| js_locale_cmp(&a.id, &b.id));

    type BuiltShardBundle = (String, FeedScheduleShard, Vec<u8>, LoadedShard);

    let built_shards: Result<Vec<BuiltShardBundle>, String> = sorted_feeds
        .par_iter()
        .filter_map(|&cfg| {
            let tier_matcher = RouteTierMatcher::from_feed_config(cfg);
            let filter = RouteFilter::from_feed_config(cfg).after_bus_qualification();
            let shard = if let Some(prev) = existing_shards.get(&cfg.id) {
                let mut next = prev.clone();
                next.allow_transfers = cfg.default_allow_transfers;
                next.tz_offset_min = cfg.tz_offset_min;
                next.is_multi_timezone = cfg.is_multi_timezone.unwrap_or(false);
                next.default_service_class = cfg.default_service_class.unwrap_or_default();
                next.transfer_class = cfg.transfer_class.unwrap_or_else(|| {
                    waitgrade_core::transfer_policy::default_transfer_class(
                        next.default_mode,
                        next.default_service_class,
                    )
                });
                next.min_guaranteed_conn_min = cfg.min_guaranteed_conn_min.unwrap_or(0);
                let mut key_buf = String::with_capacity(cfg.id.len() + 32);
                for st in &mut next.stops {
                    if next.is_multi_timezone && st.tz_offset_min.is_none() {
                        st.tz_offset_min = infer_tz_offset_from_coords(st.lat, st.lon);
                    }
                    key_buf.clear();
                    key_buf.push_str(&cfg.id);
                    key_buf.push(':');
                    key_buf.push_str(&st.id);
                    if let Some(reg_slug) = feed_stop_to_slug.get(&key_buf) {
                        if let Some(&r_idx) = idx_by_slug.get(reg_slug) {
                            let e = &registry[r_idx];
                            st.slug = e.slug.clone();
                            st.code = Some(e.code.clone());
                            st.name = e.name.clone();
                        }
                    } else if contains_mangled_non_ascii_run(&st.name) {
                        st.name = title_case_if_all_caps(&st.name);
                    }
                }
                for r in &mut next.routes {
                    if filter.is_brt(&r.id, &r.short_name) {
                        r.mode = ModeCode::Brt;
                    }
                    if let Some(t) = tier_matcher.resolve(&r.id, &r.short_name, &r.long_name) {
                        r.tier_slug = Some(t.slug.to_string());
                        r.tier_name = Some(t.name.to_string());
                        r.tier_tagline = Some(t.tagline.to_string());
                    } else {
                        r.tier_slug = None;
                        r.tier_name = None;
                        r.tier_tagline = None;
                    }
                    let branded = resolve_route_branding(
                        &r.id,
                        &r.short_name,
                        &r.long_name,
                        r.color.as_deref().unwrap_or(""),
                        r.text_color.as_deref().unwrap_or(""),
                        cfg.branding.as_ref(),
                    );
                    r.service_key = Some(branded.service_key);
                    r.display_short_name = Some(branded.short_name);
                    r.display_long_name = branded.long_name;
                    r.color = Some(branded.color);
                    r.text_color = Some(branded.text_color);
                    r.sort_rank = Some(branded.sort_rank);
                }
                next
            } else {
                let lf = loaded_feeds.get(&cfg.id)?;
                let mut stop_slug_by_id = HashMap::new();
                let mut stop_code_by_id = HashMap::new();
                let mut stop_name_by_id = HashMap::new();
                for entry in &registry {
                    if let Some(ids) = entry.feed_stops.get(&cfg.id) {
                        for stop_id in ids {
                            stop_slug_by_id.insert(stop_id.clone(), entry.slug.clone());
                            stop_code_by_id.insert(stop_id.clone(), entry.code.clone());
                            stop_name_by_id.insert(stop_id.clone(), entry.name.clone());
                        }
                    }
                }
                let mut tier_by_route_id = HashMap::new();
                for (rid, rm) in &lf.feed.routes {
                    if let Some(t) = tier_matcher.resolve(rid, &rm.short_name, &rm.long_name) {
                        tier_by_route_id.insert(rid.clone(), t);
                    }
                }
                match build_schedule_shard_with_options(
                    &cfg.id,
                    &cfg.name,
                    cfg.mode,
                    cfg.default_allow_transfers,
                    cfg.tz_offset_min,
                    cfg.is_multi_timezone.unwrap_or(false),
                    cfg.default_service_class.unwrap_or_default(),
                    cfg.branding.as_ref(),
                    &lf.feed,
                    &lf.rep_dates,
                    &stop_slug_by_id,
                    &stop_code_by_id,
                    &stop_name_by_id,
                    &filter,
                    &tier_by_route_id,
                ) {
                    Ok(mut sh) => {
                        sh.transfer_class = cfg.transfer_class.unwrap_or_else(|| {
                            waitgrade_core::transfer_policy::default_transfer_class(
                                sh.default_mode,
                                sh.default_service_class,
                            )
                        });
                        sh.min_guaranteed_conn_min = cfg.min_guaranteed_conn_min.unwrap_or(0);
                        sh
                    }
                    Err(e) => return Some(Err(e)),
                }
            };

            Some((|| {
                let capnp_bytes = write_shard_capnp(&shard)?;
                let loaded = LoadedShard::from_bytes(&capnp_bytes)?;
                Ok((cfg.id.clone(), shard, capnp_bytes, loaded))
            })())
        })
        .collect();

    let mut feed_shards = HashMap::<String, FeedScheduleShard>::new();
    let mut loaded_shards = HashMap::<String, LoadedShard>::new();
    let mut capnp_blobs = BTreeMap::<String, Vec<u8>>::new();
    let mut feed_meta = BTreeMap::<String, FeedMetaEntry>::new();

    for (f_id, sh, capnp_bytes, loaded) in built_shards? {
        let f_cfg = feed_cfg_map[f_id.as_str()];
        feed_meta.insert(
            f_id.clone(),
            FeedMetaEntry {
                name: f_cfg.name.clone(),
                dates: sh.dates.clone(),
                stop_count: sh.stops.len(),
                trip_count: sh.weekday.len() + sh.saturday.len() + sh.sunday.len(),
                region: Some(f_cfg.region.clone()),
                mode: Some(f_cfg.mode),
                agency_name: Some(f_cfg.agency_name.clone()),
                source_url: f_cfg.url.clone(),
                agency_url: Some(f_cfg.agency_url.clone()),
                terms_url: Some(f_cfg.terms_url.clone()),
                license_name: Some(f_cfg.license_name.clone()),
                attribution_text: Some(f_cfg.attribution_text.clone()),
                license: f_cfg.license.clone(),
                attribution: f_cfg.attribution.clone(),
                required_disclaimer: f_cfg.required_disclaimer.clone(),
                host_provider: f_cfg.host_provider.clone(),
                public_comment_url: f_cfg.public_comment_url.clone(),
                public_comment_label: f_cfg.public_comment_label.clone(),
                rider_advocacy_url: f_cfg.rider_advocacy_url.clone(),
                rider_advocacy_label: f_cfg.rider_advocacy_label.clone(),
                feed_kind: Some(f_cfg.feed_kind.clone()),
            },
        );
        feed_shards.insert(f_id.clone(), sh);
        loaded_shards.insert(f_id.clone(), loaded);
        capnp_blobs.insert(f_id, capnp_bytes);
    }

    // E. Station importance, per-stop mode derivation, weekday_trips, and non-featured destination counts
    let mut shard_stop_lookup = HashMap::<String, HashMap<String, usize>>::new();
    let mut multimodal_stop_modes = HashMap::<String, Vec<BTreeSet<ModeCode>>>::new();
    for (f_id, sh) in &feed_shards {
        let mut m = HashMap::with_capacity(sh.stops.len());
        for (i, st) in sh.stops.iter().enumerate() {
            m.insert(st.id.clone(), i);
        }
        shard_stop_lookup.insert(f_id.clone(), m);

        let distinct_route_modes: BTreeSet<ModeCode> = sh.routes.iter().map(|r| r.mode).collect();
        if distinct_route_modes.len() > 1 {
            let mut per_stop = vec![BTreeSet::new(); sh.stops.len()];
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
                for &s_idx in pat {
                    if let Some(set) = per_stop.get_mut(s_idx) {
                        set.insert(rm.mode);
                    }
                }
            }
            multimodal_stop_modes.insert(f_id.clone(), per_stop);
        }
    }

    for entry in &mut registry {
        if entry.feed_stops.is_empty() {
            continue;
        }
        let mut derived_modes = BTreeSet::<ModeCode>::new();
        let mut lat_sum = 0.0_f64;
        let mut lon_sum = 0.0_f64;
        let mut coord_count = 0_usize;
        for (f_id, stop_ids) in &entry.feed_stops {
            let mut found_for_feed = false;
            if let (Some(sh), Some(stop_map)) = (feed_shards.get(f_id), shard_stop_lookup.get(f_id))
            {
                let stop_modes = multimodal_stop_modes.get(f_id);
                for sid in stop_ids {
                    if let Some(&s_idx) = stop_map.get(sid) {
                        if let Some(st) = sh.stops.get(s_idx) {
                            if is_valid_coord(st.lat, st.lon) {
                                lat_sum += st.lat;
                                lon_sum += st.lon;
                                coord_count += 1;
                            }
                        }
                        if let Some(modes_at_stop) = stop_modes.and_then(|v| v.get(s_idx)) {
                            if !modes_at_stop.is_empty() {
                                derived_modes.extend(modes_at_stop.iter().copied());
                                found_for_feed = true;
                            }
                        }
                    }
                }
            }
            if !found_for_feed {
                if let Some(f_cfg) = feed_cfg_map.get(f_id.as_str()) {
                    derived_modes.insert(f_cfg.mode);
                }
            }
        }
        if !derived_modes.is_empty() {
            entry.modes = derived_modes;
        }
        if coord_count > 0 {
            let avg_lat = round_to(lat_sum / coord_count as f64, 5);
            let avg_lon = round_to(lon_sum / coord_count as f64, 5);
            if is_valid_coord(avg_lat, avg_lon) {
                entry.lat = Some(avg_lat);
                entry.lon = Some(avg_lon);
                entity_registry.update_station_coords(&entry.slug, avg_lat, avg_lon);
            }
        }
    }

    let transfer_graph = build_transfer_graph(
        config,
        &feed_shards,
        &loaded_shards,
        &shard_stop_lookup,
        &registry,
        &feed_stop_to_slug,
        &idx_by_slug,
    );
    let feed_region_map: HashMap<&str, &RegionId> = config
        .feeds
        .iter()
        .map(|f| (f.id.as_str(), &f.region))
        .collect();
    let regional_transfer_graphs =
        partition_transfer_graph_by_region(&transfer_graph, &feed_region_map);
    let mut regional_transfer_blobs = BTreeMap::<String, Vec<u8>>::new();
    for (region_key, sub_graph) in &regional_transfer_graphs {
        regional_transfer_blobs.insert(region_key.clone(), write_transfer_graph_capnp(sub_graph)?);
    }
    let transfer_blob_slices: Vec<&[u8]> = regional_transfer_blobs
        .values()
        .map(Vec::as_slice)
        .collect();
    let loaded_transfers = LoadedTransferGraph::from_bytes_list(&transfer_blob_slices)?;
    let loaded_shard_refs: HashMap<String, &LoadedShard> =
        loaded_shards.iter().map(|(k, v)| (k.clone(), v)).collect();

    let trip_count_index = ShardTripCountIndex::from_loaded_shards(&loaded_shards);
    let mut station_importance =
        HashMap::<String, StationImportanceMeta>::with_capacity(registry.len());
    for entry in &mut registry {
        station_importance.insert(
            entry.slug.clone(),
            StationImportanceMeta {
                is_featured: Some(entry.is_featured),
                service_count: entry.services.len(),
            },
        );
        if !entry.feed_stops.is_empty() {
            let (wd_trips, we_trips) =
                trip_count_index.compute_station_trip_counts(&entry.feed_stops, &loaded_shards);
            entry.weekday_trips = wd_trips;
            entry.weekend_trips = we_trips;
        }
    }

    populate_non_featured_destination_counts(&mut registry, &feed_shards, &loaded_shards);

    // F. Compile Featured GTFS Station Hub Snapshots IN PARALLEL
    let featured_indices: Vec<usize> = registry
        .iter()
        .enumerate()
        .filter(|(_, e)| e.is_featured && !e.feed_stops.is_empty())
        .map(|(i, _)| i)
        .collect();

    let evaluated_hubs: Vec<(usize, StationHubSnapshot)> = featured_indices
        .par_iter()
        .filter_map(|&idx| {
            let entry = &registry[idx];
            let entries: Vec<HubShardEntry<'_>> = entry
                .feed_stops
                .iter()
                .filter_map(|(f_id, ids)| {
                    loaded_shards.get(f_id).map(|sh| HubShardEntry {
                        shard: sh,
                        stop_ids: ids.clone(),
                    })
                })
                .collect();
            if entries.is_empty() {
                return None;
            }
            let snap = evaluate_station_hub_from_shards(
                Some(&entry.code),
                &entry.slug,
                &entry.name,
                &entry.location,
                Some(&entry.city),
                Some(&entry.city_slug),
                &entries,
                Some(&station_importance),
                None,
                Some(DEFAULT_TRANSFER_UPGRADE_LIMIT),
            );
            Some((idx, snap))
        })
        .collect();

    let mut station_snapshots = BTreeMap::<String, StationHubSnapshot>::new();
    for (idx, snap) in evaluated_hubs {
        registry[idx].destination_count = snap.destinations.len();
        station_snapshots.insert(snap.slug.clone(), snap);
    }

    // G. Featured Trips IN PARALLEL + Curated HSR + Curated Stations + Comparisons
    let mut flat_trip_specs = Vec::new();
    for reg in &config.regions {
        for item in &reg.featured_trips {
            flat_trip_specs.push((&reg.region, item));
        }
    }

    enum TripEvalOutcome {
        Ok {
            key: String,
            trip: Box<TripSnapshot>,
            region: RegionId,
            comps: Option<Vec<[String; 2]>>,
        },
        Unknown(String, String),
        Empty(String, String),
    }

    let gtfs_trip_outcomes: Vec<TripEvalOutcome> = flat_trip_specs
        .par_iter()
        .map(|&(region, item)| {
            let origin_code = item.origin();
            let dest_code = item.dest();
            let (Some(&o_idx), Some(&d_idx)) = (
                idx_by_code.get(&origin_code.to_ascii_uppercase()),
                idx_by_code.get(&dest_code.to_ascii_uppercase()),
            ) else {
                return TripEvalOutcome::Unknown(origin_code.to_string(), dest_code.to_string());
            };
            let orig = &registry[o_idx];
            let dest = &registry[d_idx];
            let shard_entries: Vec<TripShardEntry<'_>> = orig
                .feed_stops
                .iter()
                .filter_map(|(f_id, o_stop)| {
                    let d_stop = dest.feed_stops.get(f_id)?;
                    let sh = loaded_shards.get(f_id)?;
                    Some(TripShardEntry {
                        shard: sh,
                        orig_stop_ids: o_stop.clone(),
                        dest_stop_ids: d_stop.clone(),
                    })
                })
                .collect();
            let shared_opt = evaluate_trip_across_shards(
                Some(&orig.code),
                &orig.slug,
                &orig.name,
                Some(&dest.code),
                &dest.slug,
                &dest.name,
                &shard_entries,
            );
            let eval_opt = match shared_opt {
                Some(shared) if shared.combined.weekday.count_raw > 4 => Some(shared),
                other => {
                    let orig_fs: Vec<(String, Vec<String>)> = orig
                        .feed_stops
                        .iter()
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect();
                    let dest_fs: Vec<(String, Vec<String>)> = dest
                        .feed_stops
                        .iter()
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect();
                    let raptor_opt = evaluate_multihop_trip(
                        &MultihopEndpoint {
                            code: Some(&orig.code),
                            slug: &orig.slug,
                            name: &orig.name,
                            feed_stops: &orig_fs,
                        },
                        &MultihopEndpoint {
                            code: Some(&dest.code),
                            slug: &dest.slug,
                            name: &dest.name,
                            feed_stops: &dest_fs,
                        },
                        &loaded_shard_refs,
                        &loaded_transfers,
                        false,
                    );
                    match (other, raptor_opt) {
                        (None, r) => r,
                        (Some(s), None) => Some(s),
                        (Some(s), Some(r)) => {
                            let r_rank = display_grade_rank(r.combined.summary.weekday_grade);
                            let s_rank = display_grade_rank(s.combined.summary.weekday_grade);
                            let r_heff = r.combined.summary.weekday_h_eff;
                            let s_heff = s.combined.summary.weekday_h_eff;
                            let r_val = r_heff.unwrap_or(f64::INFINITY);
                            let s_val = s_heff.unwrap_or(f64::INFINITY);
                            let heff_tied = (r_heff.is_none() && s_heff.is_none())
                                || (r_val.is_finite()
                                    && s_val.is_finite()
                                    && (r_val - s_val).abs() <= 0.1);
                            let use_raptor = r_rank < s_rank
                                || (r_rank == s_rank
                                    && (r_val < s_val - 0.1
                                        || (heff_tied
                                            && r.combined.weekday.count_raw
                                                > s.combined.weekday.count_raw)));
                            Some(if use_raptor { r } else { s })
                        }
                    }
                }
            };
            match eval_opt {
                Some(trip) => TripEvalOutcome::Ok {
                    key: format!("{}__{}", orig.slug, dest.slug),
                    trip: Box::new(trip),
                    region: region.clone(),
                    comps: item.comparisons().cloned(),
                },
                None => TripEvalOutcome::Empty(orig.slug.clone(), dest.slug.clone()),
            }
        })
        .collect();

    let mut trip_snapshots = BTreeMap::<String, TripSnapshot>::new();
    let mut trip_regions = HashMap::<String, RegionId>::new();
    let mut comparison_specs = BTreeMap::<String, Vec<[String; 2]>>::new();

    for out in gtfs_trip_outcomes {
        match out {
            TripEvalOutcome::Ok {
                key,
                trip,
                region,
                comps,
            } => {
                trip_snapshots.insert(key.clone(), *trip);
                trip_regions.insert(key.clone(), region);
                if let Some(c) = comps {
                    if !c.is_empty() {
                        comparison_specs.insert(key, c);
                    }
                }
            }
            TripEvalOutcome::Unknown(o, d) => {
                eprintln!("[warn] Featured trip {o} -> {d} references unknown code");
            }
            TripEvalOutcome::Empty(o, d) => {
                eprintln!("[warn] Featured trip {o} -> {d} produced zero trips");
            }
        }
    }

    for cur in &config.curated {
        for t_cfg in cur.trips.as_deref().unwrap_or(&[]) {
            let (Some(&o_idx), Some(&d_idx)) = (
                idx_by_code.get(&t_cfg.origin_code.to_ascii_uppercase()),
                idx_by_code.get(&t_cfg.dest_code.to_ascii_uppercase()),
            ) else {
                continue;
            };
            let orig = &registry[o_idx];
            let dest = &registry[d_idx];
            let trip = build_curated_trip(t_cfg, orig, dest);
            let trip_key = format!("{}__{}", orig.slug, dest.slug);
            trip_snapshots.insert(trip_key.clone(), trip);
            trip_regions.insert(trip_key.clone(), t_cfg.region.clone());
            if let Some(c) = &t_cfg.comparisons {
                if !c.is_empty() {
                    comparison_specs.insert(trip_key, c.clone());
                }
            }
        }
    }

    for creg in curated_station_configs {
        let entry = &registry[creg.entry_idx];
        let snap = build_curated_station(creg.cfg, entry, &idx_by_code, &registry, &trip_snapshots);
        registry[creg.entry_idx].destination_count = snap.destinations.len();
        station_snapshots.insert(snap.slug.clone(), snap);
    }

    for entry in &mut registry {
        if let Some(snap) = station_snapshots.get(&entry.slug) {
            let m = pick_summary_metrics_from_best_by_tier(&snap.best_by_tier, &snap.destinations);
            entry.wd_grade = m.wd_grade;
            entry.we_grade = m.we_grade;
            entry.wd_h_eff = m.wd_h_eff;
            entry.we_h_eff = m.we_h_eff;
        }
    }

    let non_snap_indices: Vec<usize> = registry
        .iter()
        .enumerate()
        .filter(|(_, e)| e.wd_grade.is_none() && !e.feed_stops.is_empty())
        .map(|(i, _)| i)
        .collect();

    let extra_grades: Vec<(usize, StationSummaryMetrics)> = non_snap_indices
        .par_iter()
        .filter_map(|&idx| {
            let entry = &registry[idx];
            let entries: Vec<HubShardEntry<'_>> = entry
                .feed_stops
                .iter()
                .filter_map(|(f_id, ids)| {
                    loaded_shards.get(f_id).map(|sh| HubShardEntry {
                        shard: sh,
                        stop_ids: ids.clone(),
                    })
                })
                .collect();
            if entries.is_empty() {
                return None;
            }
            Some((
                idx,
                evaluate_station_summary_metrics_from_shards(&entry.slug, &entries),
            ))
        })
        .collect();

    for (idx, m) in extra_grades {
        registry[idx].wd_grade = m.wd_grade;
        registry[idx].we_grade = m.we_grade;
        registry[idx].wd_h_eff = m.wd_h_eff;
        registry[idx].we_h_eff = m.we_h_eff;
    }

    let fmt_dur_rust = |mins: f64| -> String {
        let m = js_round(mins) as i64;
        if m < 60 {
            format!("{m}m")
        } else {
            let h = m / 60;
            let rem = m % 60;
            format!("{h}h{rem:02}m")
        }
    };

    for (trip_key, pairs) in comparison_specs {
        let mut comps = Vec::new();
        for [o_code, d_code] in &pairs {
            let (Some(&o_idx), Some(&d_idx)) = (
                idx_by_code.get(&o_code.to_ascii_uppercase()),
                idx_by_code.get(&d_code.to_ascii_uppercase()),
            ) else {
                continue;
            };
            let c_key = format!("{}__{}", registry[o_idx].slug, registry[d_idx].slug);
            if let Some(other) = trip_snapshots.get(&c_key) {
                let dur_min = other.fastest_dur_min.map(js_round);
                let meta = match dur_min {
                    Some(d) if d > 0.0 => format!(
                        "{} · {} · ~{}",
                        other.operators[0],
                        other.tier_str(),
                        fmt_dur_rust(d)
                    ),
                    _ => format!("{} · {}", other.operators[0], other.tier_str()),
                };
                comps.push(TripComparison {
                    label: format!("{} → {}", other.origin_name, other.dest_name),
                    meta,
                    trip_slug: Some(format!("{}/{}", other.origin_slug, other.dest_slug)),
                    dur_min,
                    wd_grade: other.combined.summary.weekday_grade,
                    we_grade: other.combined.summary.weekend_grade,
                    wd_h_eff: other.combined.summary.weekday_h_eff,
                    we_h_eff: other.combined.summary.weekend_h_eff,
                });
            }
        }
        if !comps.is_empty() {
            if let Some(trip) = trip_snapshots.get_mut(&trip_key) {
                trip.comparisons = Some(comps);
            }
        }
    }

    // H. Write all compact JSON snapshots, Cap'n Proto shards, and index.json
    let mut write_stats = JsonWriteStats::new();
    write_station_and_trip_snapshots(
        out_root,
        &station_snapshots,
        &trip_snapshots,
        &mut write_stats,
    )?;

    let feed_ids_sorted: Vec<&String> = capnp_blobs.keys().collect();
    write_feed_shards(out_root, &capnp_blobs, &feed_shards, &transfer_graph.edges)?;

    let transfer_regions: Vec<String> = regional_transfer_blobs.keys().cloned().collect();
    let transfer_entries: Vec<(&String, &Vec<u8>)> = regional_transfer_blobs.iter().collect();
    transfer_entries
        .par_iter()
        .try_for_each(|(region_key, bytes)| {
            let transfer_path = out_root
                .join("transfers")
                .join(format!("{region_key}.capnp.bin"));
            fs::write(&transfer_path, bytes)
                .map_err(|e| format!("write {}: {e}", transfer_path.display()))
        })?;

    let mut feed_graph_sets = BTreeMap::<String, std::collections::BTreeSet<String>>::new();
    for f_id in &feed_ids_sorted {
        feed_graph_sets.entry((*f_id).clone()).or_default();
    }
    for (src, dsts) in loaded_transfers.feed_adjacency() {
        let entry = feed_graph_sets.entry(src.clone()).or_default();
        for dst in dsts {
            if dst != src {
                entry.insert(dst.clone());
            }
        }
    }
    for reg_entry in &registry {
        if reg_entry.feed_stops.len() >= 2 {
            let fids: Vec<&String> = reg_entry.feed_stops.keys().collect();
            for &f1 in &fids {
                for &f2 in &fids {
                    if f1 != f2 {
                        feed_graph_sets
                            .entry(f1.clone())
                            .or_default()
                            .insert(f2.clone());
                    }
                }
            }
        }
    }
    let feed_graph: BTreeMap<String, Vec<String>> = feed_graph_sets
        .into_iter()
        .map(|(k, v)| (k, v.into_iter().collect()))
        .collect();

    registry.sort_by(|a, b| {
        b.is_featured
            .cmp(&a.is_featured)
            .then_with(|| b.weekday_trips.cmp(&a.weekday_trips))
            .then_with(|| js_locale_cmp(&a.name, &b.name))
            .then_with(|| js_locale_cmp(&a.slug, &b.slug))
    });

    let generated_at = resolve_global_generated_at(&feed_meta, target_date);

    let stations_out: Vec<SiteIndexStationOut> = registry
        .iter()
        .map(|r| {
            let sorted_feed_keys: Vec<String> = r.feed_stops.keys().cloned().collect();
            let feed_stops_out = if sorted_feed_keys.is_empty() {
                None
            } else {
                let mut m = BTreeMap::new();
                for (k, v) in &r.feed_stops {
                    if v.len() == 1 {
                        m.insert(k.clone(), FeedStopValue::One(v[0].clone()));
                    } else {
                        m.insert(k.clone(), FeedStopValue::Many(v.clone()));
                    }
                }
                Some(m)
            };
            let feeds = if sorted_feed_keys.is_empty() {
                vec!["curated".to_string()]
            } else {
                sorted_feed_keys
            };
            let aliases = if r.aliases.is_empty() {
                None
            } else {
                Some(r.aliases.iter().cloned().collect())
            };
            SiteIndexStationOut {
                id: Some(r.slug.clone()),
                code: r.code.clone(),
                slug: r.slug.clone(),
                name: r.name.clone(),
                city: r.city.clone(),
                city_slug: r.city_slug.clone(),
                location: r.location.clone(),
                region: Some(r.region.clone()),
                services: r.services.iter().cloned().collect(),
                source_kind: r.source_kind,
                modes: r.modes.iter().copied().collect(),
                destination_count: r.destination_count,
                weekday_trips: r.weekday_trips,
                weekend_trips: r.weekend_trips,
                feeds,
                feed_stops: feed_stops_out,
                aliases,
                is_featured: r.is_featured,
                wd_grade: r.wd_grade,
                we_grade: r.we_grade,
            }
        })
        .collect();

    let featured_trips_out: Vec<SiteIndexTripOut> = trip_snapshots
        .iter()
        .map(|(key, t)| SiteIndexTripOut {
            trip_slug: key.replace("__", "/"),
            origin_code: t.origin_code.clone(),
            origin_slug: t.origin_slug.clone(),
            origin_name: t.origin_name.clone(),
            dest_code: t.dest_code.clone(),
            dest_slug: t.dest_slug.clone(),
            dest_name: t.dest_name.clone(),
            distance_km: t.distance_km,
            fastest_dur_min: t.fastest_dur_min.map(js_round),
            tier: t.tier,
            region: Some(
                trip_regions
                    .get(key)
                    .cloned()
                    .unwrap_or_else(RegionId::national),
            ),
            wd_grade: t.combined.summary.weekday_grade,
            we_grade: t.combined.summary.weekend_grade,
            operators: t.operators.clone(),
            has_tiers: !t.tiers.is_empty(),
        })
        .collect();

    let mut unique_slugs = HashSet::<&str>::with_capacity(stations_out.len());
    for s in &stations_out {
        if !is_canonical_entity_id(&s.slug) {
            return Err(format!(
                "Station '{}' has non-canonical entity ID '{}'",
                s.name, s.slug
            ));
        }
        if !unique_slugs.insert(s.slug.as_str()) {
            return Err(format!(
                "Duplicate canonical station entity ID '{}'",
                s.slug
            ));
        }
    }
    let emitted_slugs: HashSet<&str> = station_snapshots.keys().map(String::as_str).collect();
    verify_featured_snapshots(
        stations_out
            .iter()
            .filter(|s| s.is_featured)
            .map(|s| (s.code.as_str(), s.name.as_str(), s.slug.as_str())),
        &emitted_slugs,
    )?;

    let curated_meta: Vec<CuratedMetaEntry> = config
        .curated
        .iter()
        .map(|cur| CuratedMetaEntry {
            id: cur.id.clone(),
            dataset_name: Some(cur.dataset_name.clone()),
            region: cur.region.clone(),
            source_kind: Some(cur.source_kind.clone()),
            timetable_edition: Some(cur.timetable_edition.clone()),
            source_url: Some(cur.source_url.clone()),
            scope_note: Some(cur.scope_note.clone()),
            disclaimer: Some(cur.disclaimer.clone()),
            station_count: cur.stations.as_ref().map_or(0, Vec::len),
            trip_count: cur.trips.as_ref().map_or(0, Vec::len),
        })
        .collect();

    let index = SiteIndexOut {
        generated_at: generated_at.clone(),
        spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
        feed_meta,
        curated_meta,
        feed_graph,
        stations: stations_out,
        featured_trips: featured_trips_out,
    };
    let idx_bytes = to_js_json_bytes(&index)?;
    write_stats.write(out_root, "index.json", &idx_bytes, INDEX_JSON_MAX_BYTES)?;

    let region_generated_at =
        build_region_generated_at_map(&index.feed_meta, &index.stations, &generated_at);

    let mut featured_client_stations = Vec::<SiteIndexStationOut>::new();
    let mut region_search_stations = BTreeMap::<RegionId, Vec<SiteIndexStationOut>>::new();
    for st in &index.stations {
        let client_st = project_client_station(st);
        if client_st.is_featured {
            featured_client_stations.push(client_st.clone());
        }
        let reg_id = client_st.region.clone().unwrap_or_else(RegionId::national);
        region_search_stations
            .entry(reg_id)
            .or_default()
            .push(client_st);
    }

    let mut client_regions = BTreeMap::<RegionId, ClientRegionShardMetaOut>::new();
    let region_search_list: Vec<(RegionId, String, Vec<SiteIndexStationOut>)> =
        region_search_stations
            .into_iter()
            .map(|(reg_id, reg_stations)| {
                let search_rel = format!("regions/{}.search.json", reg_id.as_str());
                client_regions.insert(
                    reg_id.clone(),
                    ClientRegionShardMetaOut {
                        station_count: reg_stations.len(),
                        search_file: search_rel.clone(),
                    },
                );
                (reg_id, search_rel, reg_stations)
            })
            .collect();
    let region_search_sizes = region_search_list
        .into_par_iter()
        .map(|(reg_id, search_rel, reg_stations)| {
            let reg_gen = region_generated_at
                .get(&reg_id)
                .map(String::as_str)
                .unwrap_or(&generated_at);
            let search_payload = RegionSearchFileOut {
                generated_at: reg_gen,
                spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
                region: reg_id,
                stations: reg_stations,
            };
            let search_bytes = to_js_json_bytes(&search_payload)?;
            write_json_checked(
                out_root,
                &search_rel,
                &search_bytes,
                REGION_SEARCH_MAX_BYTES,
            )
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&region_search_sizes);

    let loc_sizes = write_location_pages(
        &index.stations,
        &config.region_meta,
        &index.feed_meta,
        &generated_at,
        out_root,
    )?;
    write_stats.record_all(&loc_sizes);

    let client_index = ClientSiteIndexOut {
        generated_at: &generated_at,
        spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
        total_station_count: index.stations.len(),
        feed_meta: &index.feed_meta,
        curated_meta: &index.curated_meta,
        feed_graph: &index.feed_graph,
        regions: client_regions,
        stations: featured_client_stations,
        featured_trips: &index.featured_trips,
    };
    let b = to_js_json_bytes(&client_index)?;
    write_stats.write(out_root, "client-index.json", &b, CLIENT_INDEX_MAX_BYTES)?;

    let mut geo_stops_by_region = BTreeMap::<RegionId, Vec<&RegistryEntry>>::new();
    for r in &registry {
        if let (Some(lat), Some(lon)) = (r.lat, r.lon) {
            if is_valid_coord(lat, lon) {
                geo_stops_by_region
                    .entry(r.region.clone())
                    .or_default()
                    .push(r);
            }
        }
    }

    let geo_stop_inputs: Vec<(&RegionId, &Vec<&RegistryEntry>)> =
        geo_stops_by_region.iter().collect();
    let geo_stop_outputs: Vec<(RegionId, GeoRegionMetaOut, usize)> = geo_stop_inputs
        .par_iter()
        .filter_map(|(reg_id, reg_entries)| {
            let mut min_lat = f64::INFINITY;
            let mut max_lat = f64::NEG_INFINITY;
            let mut min_lon = f64::INFINITY;
            let mut max_lon = f64::NEG_INFINITY;
            let mut stops = Vec::with_capacity(reg_entries.len());

            for r in *reg_entries {
                let (Some(lat), Some(lon)) = (r.lat, r.lon) else {
                    continue;
                };
                min_lat = min_lat.min(lat);
                max_lat = max_lat.max(lat);
                min_lon = min_lon.min(lon);
                max_lon = max_lon.max(lon);
                let sorted_feed_keys: Vec<String> = r.feed_stops.keys().cloned().collect();
                let feeds = if sorted_feed_keys.is_empty() {
                    vec!["curated".to_string()]
                } else {
                    sorted_feed_keys
                };
                stops.push(GeoStopEntryOut {
                    slug: r.slug.clone(),
                    code: r.code.clone(),
                    name: r.name.clone(),
                    city: r.city.clone(),
                    location: r.location.clone(),
                    region: r.region.clone(),
                    lat,
                    lon,
                    modes: r.modes.iter().copied().collect(),
                    services: r.services.iter().cloned().collect(),
                    feeds,
                    wd_grade: r.wd_grade,
                    we_grade: r.we_grade,
                    wd_h_eff: r.wd_h_eff.filter(|v| v.is_finite()),
                    we_h_eff: r.we_h_eff.filter(|v| v.is_finite()),
                    weekday_trips: r.weekday_trips,
                });
            }

            if stops.is_empty() {
                return None;
            }
            let slug = reg_id.as_str();
            let stops_rel = format!("geo/{slug}.stops.json");
            let places_rel = format!("geo/{slug}.places.json");
            let stop_count = stops.len();

            let reg_gen = region_generated_at
                .get(*reg_id)
                .map(String::as_str)
                .unwrap_or(&generated_at);
            let stops_payload = GeoRegionStopsFileOut {
                generated_at: reg_gen,
                spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
                region: (*reg_id).clone(),
                stops,
            };
            let res = to_js_json_bytes(&stops_payload).and_then(|stops_bytes| {
                write_json_checked(out_root, &stops_rel, &stops_bytes, GEO_STOPS_MAX_BYTES)
            });
            Some(res.map(|sz| {
                (
                    (*reg_id).clone(),
                    GeoRegionMetaOut {
                        bbox: GeoBboxOut {
                            min_lat: round_to(min_lat, 5),
                            max_lat: round_to(max_lat, 5),
                            min_lon: round_to(min_lon, 5),
                            max_lon: round_to(max_lon, 5),
                        },
                        stop_count,
                        stops_file: stops_rel,
                        places_file: places_rel,
                    },
                    sz,
                )
            }))
        })
        .collect::<Result<Vec<_>, String>>()?;

    let mut geo_regions_meta = BTreeMap::<RegionId, GeoRegionMetaOut>::new();
    for (reg_id, meta, sz) in geo_stop_outputs {
        write_stats.record_all(&[sz]);
        geo_regions_meta.insert(reg_id, meta);
    }

    let mut places_by_region = BTreeMap::<RegionId, Vec<GeoPlaceEntryOut>>::new();
    let mut zip3_counts = BTreeMap::<String, HashMap<RegionId, usize>>::new();
    let mut fsa1_sets = BTreeMap::<String, BTreeSet<RegionId>>::new();
    let mut postal_prefix_sets = BTreeMap::<String, BTreeSet<RegionId>>::new();

    if let Some(places) = places_input {
        for p in places {
            if !geo_regions_meta.contains_key(&p.region) {
                continue;
            }
            if p.kind == GeoPlaceKind::Zip
                && p.key.len() >= 3
                && p.key.as_bytes()[..3].iter().all(u8::is_ascii_digit)
            {
                let zip3 = p.key[..3].to_string();
                *zip3_counts
                    .entry(zip3)
                    .or_default()
                    .entry(p.region.clone())
                    .or_insert(0) += 1;
            } else if p.kind == GeoPlaceKind::Fsa {
                if let Some(first) = p.key.chars().next() {
                    if first.is_ascii_alphabetic() {
                        fsa1_sets
                            .entry(first.to_ascii_uppercase().to_string())
                            .or_default()
                            .insert(p.region.clone());
                    }
                }
            } else if p.kind == GeoPlaceKind::Postal {
                if let Some(prefix) = extract_postal_prefix(&p.key) {
                    postal_prefix_sets
                        .entry(prefix)
                        .or_default()
                        .insert(p.region.clone());
                }
            }
            places_by_region
                .entry(p.region.clone())
                .or_default()
                .push(p.clone());
        }
    }

    let geo_places_jobs: Vec<(&RegionId, &str, Vec<GeoPlaceEntryOut>)> = geo_regions_meta
        .iter()
        .map(|(reg_id, meta)| {
            let places = places_by_region.remove(reg_id).unwrap_or_default();
            (reg_id, meta.places_file.as_str(), places)
        })
        .collect();
    let geo_places_sizes = geo_places_jobs
        .into_par_iter()
        .map(|(reg_id, places_file, mut places)| {
            places.sort_by(|a, b| {
                a.kind
                    .as_str()
                    .cmp(b.kind.as_str())
                    .then_with(|| a.key.cmp(&b.key))
                    .then_with(|| a.label.cmp(&b.label))
            });
            let reg_gen = region_generated_at
                .get(reg_id)
                .map(String::as_str)
                .unwrap_or(&generated_at);
            let places_payload = GeoRegionPlacesFileOut {
                generated_at: reg_gen,
                spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
                region: reg_id.clone(),
                places,
            };
            let places_bytes = to_js_json_bytes(&places_payload)?;
            write_json_checked(out_root, places_file, &places_bytes, GEO_PLACES_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&geo_places_sizes);

    let mut zip3_to_region = BTreeMap::<String, RegionId>::new();
    for (zip3, counts) in zip3_counts {
        if let Some((winner, _)) = counts.iter().max_by(|(ra, ca), (rb, cb)| {
            ca.cmp(cb)
                .then_with(|| rb.is_national().cmp(&ra.is_national()))
                .then_with(|| rb.as_str().cmp(ra.as_str()))
        }) {
            zip3_to_region.insert(zip3, winner.clone());
        }
    }

    let mut fsa1_to_regions = BTreeMap::<String, Vec<RegionId>>::new();
    for (fsa1, set) in fsa1_sets {
        let list: Vec<RegionId> = set.into_iter().collect();
        fsa1_to_regions.insert(fsa1, list);
    }

    let mut postal_prefix_to_regions = BTreeMap::<String, Vec<RegionId>>::new();
    for (prefix, set) in postal_prefix_sets {
        let list: Vec<RegionId> = set.into_iter().collect();
        postal_prefix_to_regions.insert(prefix, list);
    }

    let geo_index = GeoIndexOut {
        generated_at: &generated_at,
        spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
        regions: geo_regions_meta,
        zip3_to_region,
        fsa1_to_regions,
        postal_prefix_to_regions,
    };
    let geo_index_bytes = to_js_json_bytes(&geo_index)?;
    write_stats.write(
        out_root,
        "geo/index.json",
        &geo_index_bytes,
        GEO_INDEX_MAX_BYTES,
    )?;

    let mut feeds_by_station_slug = HashMap::<&str, HashSet<&str>>::with_capacity(registry.len());
    let mut stations_by_region = HashMap::<RegionId, usize>::new();
    for entry in &registry {
        *stations_by_region.entry(entry.region.clone()).or_insert(0) += 1;
        let fset: HashSet<&str> = entry.feed_stops.keys().map(String::as_str).collect();
        feeds_by_station_slug.insert(entry.slug.as_str(), fset);
    }

    let mut featured_corridors_by_feed = HashMap::<&str, usize>::new();
    for trip in trip_snapshots.values() {
        if trip.source_kind == SourceKind::CuratedEstimate {
            continue;
        }
        let orig_feeds = feeds_by_station_slug.get(trip.origin_slug.as_str());
        let dest_feeds = feeds_by_station_slug.get(trip.dest_slug.as_str());
        for f_cfg in &sorted_feeds {
            let fid = f_cfg.id.as_str();
            let served_both = orig_feeds.is_some_and(|s| s.contains(fid))
                && dest_feeds.is_some_and(|s| s.contains(fid));
            let named_operator = trip.operators.iter().any(|op| op == &f_cfg.name);
            if served_both || named_operator {
                *featured_corridors_by_feed.entry(fid).or_insert(0) += 1;
            }
        }
    }

    struct FeedPrep<'a> {
        cfg: &'a FeedDataConfig,
        modes: Vec<ModeCode>,
        route_count: usize,
        health: Option<AgencyReportHealth>,
    }

    let mut feed_routes_map = BTreeMap::<String, Vec<FeedRouteSummaryOut>>::new();
    let mut feed_preps: Vec<FeedPrep<'_>> = Vec::with_capacity(sorted_feeds.len());
    for f_cfg in &sorted_feeds {
        let sh = &feed_shards[&f_cfg.id];
        let mut wd_counts = vec![0usize; sh.routes.len()];
        for tr in &sh.weekday {
            if let Some(c) = wd_counts.get_mut(tr.route_idx as usize) {
                *c += 1;
            }
        }
        let used_route_indices: HashSet<u32> = sh
            .weekday
            .iter()
            .chain(sh.saturday.iter())
            .chain(sh.sunday.iter())
            .map(|t| t.route_idx)
            .collect();
        let mut route_summaries = Vec::new();
        let mut mode_set = HashSet::<ModeCode>::new();
        for (idx, route) in sh.routes.iter().enumerate() {
            if used_route_indices.contains(&(idx as u32)) {
                mode_set.insert(route.mode);
            }
            if used_route_indices.is_empty() || used_route_indices.contains(&(idx as u32)) {
                let short_name = route
                    .display_short_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        let s = route.short_name.trim();
                        if s.is_empty() {
                            None
                        } else {
                            Some(s)
                        }
                    })
                    .or_else(|| {
                        let s = route.long_name.trim();
                        if s.is_empty() {
                            None
                        } else {
                            Some(s)
                        }
                    })
                    .unwrap_or(route.id.as_str())
                    .to_string();
                route_summaries.push(FeedRouteSummaryOut {
                    id: route.id.clone(),
                    short_name,
                    mode: route.mode,
                    wd_trips: wd_counts[idx],
                });
            }
        }
        route_summaries.sort_by(|a, b| {
            js_locale_cmp(&a.id, &b.id).then_with(|| js_locale_cmp(&a.short_name, &b.short_name))
        });
        feed_routes_map.insert(f_cfg.id.clone(), route_summaries);
        let mut modes: Vec<ModeCode> = if mode_set.len() <= 1 {
            vec![f_cfg.mode]
        } else {
            let mut list: Vec<ModeCode> = mode_set.into_iter().collect();
            list.sort_by_key(|&m| mode_order_rank(m));
            list
        };
        if modes.is_empty() {
            modes.push(f_cfg.mode);
        }

        let route_count = if used_route_indices.is_empty() {
            sh.routes.len()
        } else {
            used_route_indices.len()
        };

        feed_preps.push(FeedPrep {
            cfg: f_cfg,
            modes,
            route_count,
            health: feed_state_map.get(&f_cfg.id).cloned(),
        });
    }

    let mut report_bundles: Vec<AgencyReportBundle> = feed_preps
        .par_iter()
        .map(|prep| {
            let loaded = &loaded_shards[&prep.cfg.id];
            let region_str = prep.cfg.region.as_str();
            let health = prep.health.as_ref().map(|h| AgencyReportHealth {
                checked_at: h.checked_at.clone(),
                updated_at: h.updated_at.clone(),
                compiled_at: h.compiled_at.clone(),
                last_modified: h.last_modified.clone(),
                status: h.status.clone(),
                consecutive_failures: h.consecutive_failures,
            });
            evaluate_agency_reports_from_shard(
                loaded,
                AgencyReportInput {
                    agency_name: &prep.cfg.agency_name,
                    region: region_str,
                    modes: prep.modes.clone(),
                    feed_kind: &prep.cfg.feed_kind,
                    station_count: None,
                    station_distribution: None,
                    health,
                },
            )
        })
        .collect();

    let mut entity_index_agencies = BTreeMap::<String, EntityIndexAgencyEntryOut>::new();
    let mut entity_index_agency_aliases = BTreeMap::<String, String>::new();
    let mut entity_index_lines = BTreeMap::<String, EntityIndexLineEntryOut>::new();
    let mut entity_index_line_aliases = BTreeMap::<String, String>::new();

    let mut agencies_feeds: Vec<AgencyDirectoryEntryOut> = Vec::with_capacity(feed_preps.len());
    for (prep, bundle) in feed_preps.iter().zip(&mut report_bundles) {
        let f_cfg = prep.cfg;
        let sh = &feed_shards[&f_cfg.id];
        let dist = &bundle.agency.station_distribution;
        let grade_distribution = dist.clone();
        let dist_sum = dist.a + dist.b + dist.c + dist.d + dist.f + dist.dash;
        if dist_sum != bundle.agency.station_count {
            return Err(format!(
                "Agency {} distribution sum {} != stationCount {}",
                f_cfg.id, dist_sum, bundle.agency.station_count
            ));
        }

        let agency_entity_id = entity_registry.resolve_or_mint_agency(
            &f_cfg.id,
            &f_cfg.agency_name,
            f_cfg.region.clone(),
            true,
        );
        bundle.agency.entity_id = agency_entity_id.clone();

        let mut agency_aliases = BTreeSet::<String>::new();
        agency_aliases.insert(f_cfg.id.to_ascii_lowercase());
        if let Some(rec) = entity_registry.record(&agency_entity_id) {
            for al in &rec.aliases {
                if matches!(
                    al.namespace,
                    AliasNamespace::GtfsFeed | AliasNamespace::LegacySlug
                ) {
                    agency_aliases.insert(al.value.trim().to_ascii_lowercase());
                }
            }
        }
        let agency_alias_list: Vec<String> = agency_aliases.into_iter().collect();
        for al in &agency_alias_list {
            entity_index_agency_aliases
                .entry(al.clone())
                .or_insert_with(|| agency_entity_id.clone());
        }
        entity_index_agencies.insert(
            agency_entity_id.clone(),
            EntityIndexAgencyEntryOut {
                feed_id: f_cfg.id.clone(),
                aliases: agency_alias_list,
            },
        );

        let mut line_indices: Vec<usize> = (0..bundle.lines.len()).collect();
        line_indices.sort_by(|&a, &b| {
            js_locale_cmp(&bundle.lines[a].line_slug, &bundle.lines[b].line_slug)
        });
        let mut line_uuid_by_slug = HashMap::<String, String>::with_capacity(bundle.lines.len());
        for idx in line_indices {
            let line = &mut bundle.lines[idx];
            let display_name = line
                .long_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&line.short_name);
            let line_entity_id = entity_registry.resolve_or_mint_line(
                &f_cfg.id,
                &line.line_slug,
                display_name,
                f_cfg.region.clone(),
            );
            line.entity_id = line_entity_id.clone();
            line.agency_entity_id = agency_entity_id.clone();
            line_uuid_by_slug.insert(line.line_slug.clone(), line_entity_id.clone());

            let default_alias = format!("{}/{}", f_cfg.id, line.line_slug).to_ascii_lowercase();
            let mut line_aliases = BTreeSet::<String>::new();
            line_aliases.insert(default_alias);
            if let Some(rec) = entity_registry.record(&line_entity_id) {
                for al in &rec.aliases {
                    if matches!(
                        al.namespace,
                        AliasNamespace::GtfsLine | AliasNamespace::LegacySlug
                    ) {
                        line_aliases.insert(al.value.trim().to_ascii_lowercase());
                    }
                }
            }
            let line_alias_list: Vec<String> = line_aliases.into_iter().collect();
            for al in &line_alias_list {
                entity_index_line_aliases
                    .entry(al.clone())
                    .or_insert_with(|| line_entity_id.clone());
            }
            entity_index_lines.insert(
                line_entity_id,
                EntityIndexLineEntryOut {
                    feed_id: f_cfg.id.clone(),
                    line_slug: line.line_slug.clone(),
                    agency_id: agency_entity_id.clone(),
                    aliases: line_alias_list,
                },
            );
        }
        for summary in &mut bundle.agency.lines {
            if let Some(lid) = line_uuid_by_slug.get(&summary.line_slug) {
                summary.entity_id = lid.clone();
            }
        }

        agencies_feeds.push(AgencyDirectoryEntryOut {
            id: f_cfg.id.clone(),
            entity_id: agency_entity_id,
            name: f_cfg.name.clone(),
            agency_name: f_cfg.agency_name.clone(),
            operator_group: f_cfg.operator_group.clone(),
            region: f_cfg.region.clone(),
            website_url: f_cfg.website_url.clone(),
            agency_url: f_cfg.agency_url.clone(),
            terms_url: f_cfg.terms_url.clone(),
            license_name: f_cfg.license_name.clone(),
            attribution_text: f_cfg.attribution_text.clone(),
            license: f_cfg.license.clone(),
            attribution: f_cfg.attribution.clone(),
            required_disclaimer: f_cfg.required_disclaimer.clone(),
            source_url: f_cfg.url.clone(),
            host_provider: f_cfg.host_provider.clone(),
            public_comment_url: f_cfg.public_comment_url.clone(),
            public_comment_label: f_cfg.public_comment_label.clone(),
            rider_advocacy_url: f_cfg.rider_advocacy_url.clone(),
            rider_advocacy_label: f_cfg.rider_advocacy_label.clone(),
            feed_kind: f_cfg.feed_kind.clone(),
            coverage: f_cfg.coverage.clone(),
            modes: prep.modes.clone(),
            station_count: bundle.agency.station_count,
            stop_count: sh.stops.len(),
            route_count: prep.route_count,
            weekday_trip_count: sh.weekday.len(),
            trip_count: sh.weekday.len() + sh.saturday.len() + sh.sunday.len(),
            featured_corridor_count: featured_corridors_by_feed
                .get(f_cfg.id.as_str())
                .copied()
                .unwrap_or(0),
            grade_distribution,
            rep_dates: sh.dates.clone(),
            calendar_end_date: sh.calendar_end_date.clone(),
            health: prep.health.clone(),
        });
    }

    let mut curated_entity_ids = HashMap::<String, String>::new();
    let mut sorted_curated_ids: Vec<&crate::config::CuratedDataConfig> =
        config.curated.iter().collect();
    sorted_curated_ids.sort_by(|a, b| js_locale_cmp(&a.id, &b.id));
    for cur in sorted_curated_ids {
        let eid = entity_registry.resolve_or_mint_agency(
            &cur.id,
            &cur.agency_name,
            cur.region.clone(),
            false,
        );
        curated_entity_ids.insert(cur.id.clone(), eid);
    }

    let agencies_curated: Vec<CuratedAgencyOut> = config
        .curated
        .iter()
        .map(|cur| {
            let mut mode_set = HashSet::<ModeCode>::new();
            for tr in cur.trips.as_deref().unwrap_or(&[]) {
                mode_set.extend(tr.modes.iter().copied());
            }
            let mut curated_codes = HashSet::<String>::new();
            for st_cfg in cur.stations.as_deref().unwrap_or(&[]) {
                curated_codes.insert(st_cfg.code.trim().to_ascii_uppercase());
                for svc in &st_cfg.services {
                    mode_set.insert(svc.mode);
                }
            }
            if mode_set.is_empty() {
                mode_set.insert(ModeCode::Hsr);
            }
            let mut modes: Vec<ModeCode> = mode_set.into_iter().collect();
            modes.sort_by_key(|&m| mode_order_rank(m));

            let mut grade_distribution = GradeDistribution::default();
            let mut st_count = 0usize;
            for st in &registry {
                let matches_curated = if !curated_codes.is_empty() {
                    curated_codes.contains(&st.code.to_ascii_uppercase())
                } else {
                    st.region == cur.region && st.source_kind == SourceKind::CuratedEstimate
                };
                if matches_curated {
                    grade_distribution.tally(st.wd_grade.unwrap_or(DisplayGrade::Dash));
                    st_count += 1;
                }
            }
            CuratedAgencyOut {
                id: cur.id.clone(),
                entity_id: curated_entity_ids[&cur.id].clone(),
                dataset_name: cur.dataset_name.clone(),
                agency_name: cur.agency_name.clone(),
                operator_group: cur.operator_group.clone(),
                region: cur.region.clone(),
                source_kind: cur.source_kind.clone(),
                timetable_edition: cur.timetable_edition.clone(),
                website_url: cur.website_url.clone(),
                source_url: cur.source_url.clone(),
                scope_note: cur.scope_note.clone(),
                disclaimer: cur.disclaimer.clone(),
                coverage: cur.coverage.clone(),
                modes,
                station_count: cur.stations.as_ref().map_or(st_count, Vec::len),
                trip_count: cur.trips.as_ref().map_or(0, Vec::len),
                grade_distribution,
            }
        })
        .collect();

    let mut region_entries: Vec<(&RegionId, &crate::config::RegionMetaConfig)> =
        config.region_meta.iter().collect();
    region_entries.sort_by(|a, b| a.0.as_str().cmp(b.0.as_str()));
    let mut region_entity_ids = HashMap::<RegionId, String>::new();
    for (reg_id, meta) in &region_entries {
        let eid =
            entity_registry.resolve_or_mint_metro((*reg_id).clone(), reg_id.as_str(), &meta.label);
        region_entity_ids.insert((*reg_id).clone(), eid);
    }

    let mut agencies_regions: Vec<AgencyRegionSummaryOut> = config
        .region_meta
        .iter()
        .map(|(reg_id, meta)| AgencyRegionSummaryOut {
            id: reg_id.clone(),
            entity_id: region_entity_ids[reg_id].clone(),
            label: meta.label.clone(),
            country: meta.country.clone(),
            order: meta.order,
            feed_count: sorted_feeds.iter().filter(|f| &f.region == reg_id).count(),
            curated_count: config
                .curated
                .iter()
                .filter(|c| &c.region == reg_id)
                .count(),
            station_count: stations_by_region.get(reg_id).copied().unwrap_or(0),
        })
        .collect();
    agencies_regions.sort_by_key(|r| r.order);

    let metro_count = agencies_regions
        .iter()
        .filter(|r| r.feed_count > 0 && !r.id.is_national())
        .count();

    let agencies_dir = AgenciesDirectoryOut {
        generated_at,
        spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
        disclaimer: PROJECT_DISCLAIMER_TEXT,
        totals: AgenciesTotalsOut {
            metro_count,
            feed_count: agencies_feeds.len(),
            curated_count: agencies_curated.len(),
            station_count: registry.len(),
        },
        regions: agencies_regions,
        feeds: agencies_feeds,
        curated: agencies_curated,
    };
    let agencies_bytes = to_js_json_bytes(&agencies_dir)?;
    write_stats.write(
        out_root,
        "agencies.json",
        &agencies_bytes,
        AGENCIES_DIR_MAX_BYTES,
    )?;

    let entity_index = EntityIndexOut {
        schema_version: 1,
        agencies: entity_index_agencies,
        agency_aliases: entity_index_agency_aliases,
        lines: entity_index_lines,
        line_aliases: entity_index_line_aliases,
    };
    let b = to_js_json_bytes(&entity_index)?;
    write_stats.write(out_root, "entity-index.json", &b, ENTITY_INDEX_MAX_BYTES)?;

    let bucket_input = IdBucketBuildInput {
        generated_at: &agencies_dir.generated_at,
        content_sha256: None,
        zip_sha256: None,
        transfer_regions: &transfer_regions,
        feed_meta: &index.feed_meta,
        curated_meta: &index.curated_meta,
        feed_graph: &index.feed_graph,
        stations: &index.stations,
        featured_trips: &index.featured_trips,
        entity_index: &entity_index,
    };
    let ids_dir = out_root.join("ids");
    fs::create_dir_all(&ids_dir).map_err(|e| format!("mkdir {}: {e}", ids_dir.display()))?;
    let bucket_sizes = write_meta_and_id_buckets(&bucket_input, out_root)?;
    write_stats.record_all(&bucket_sizes);

    let b = to_js_json_bytes(&feed_routes_map)?;
    write_stats.write(out_root, "feed-routes.json", &b, FEED_ROUTES_MAX_BYTES)?;

    write_agency_and_line_reports(out_root, &report_bundles, &mut write_stats)?;

    entity_registry.validate()?;
    if let Some(ref baseline) = baseline_bin {
        verify_monotonic_extension(baseline, &entity_registry)?;
    }
    let registry_capnp_bytes = entity_registry.to_capnp_bytes()?;
    let registry_out_path = out_root.join("registry.capnp.bin");
    fs::write(&registry_out_path, &registry_capnp_bytes)
        .map_err(|e| format!("write {}: {e}", registry_out_path.display()))?;

    println!(
        "Compiled {} JSON files ({} stations, {} featured trips, {} schedule shards, {} transfer edges across {} regional files) into {}/ ({:.1} KB total, max {:.1} KB) in {:.2}s",
        write_stats.file_count,
        index.stations.len(),
        trip_snapshots.len(),
        feed_shards.len(),
        transfer_graph.edges.len(),
        transfer_regions.len(),
        display_dir_name,
        write_stats.total_bytes as f64 / 1024.0,
        write_stats.max_file_bytes as f64 / 1024.0,
        t_start.elapsed().as_secs_f64(),
    );

    Ok(registry_capnp_bytes)
}

trait TierStrExt {
    fn tier_str(&self) -> &'static str;
}

impl TierStrExt for TripSnapshot {
    fn tier_str(&self) -> &'static str {
        match self.tier {
            DistanceTier::Urban => "Urban",
            DistanceTier::Regional => "Regional",
            DistanceTier::InterCity => "Inter-City",
            DistanceTier::LongDistance => "Long-Distance",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_valid_coord_rejects_null_island_and_non_finite() {
        assert!(!is_valid_coord(0.0, 0.0));
        assert!(!is_valid_coord(0.0000001, -0.0000001));
        assert!(!is_valid_coord(f64::NAN, -122.0));
        assert!(!is_valid_coord(95.0, -122.0));
        assert!(is_valid_coord(37.79, -122.39));
        assert!(is_valid_coord(0.0, -78.5));
    }

    #[test]
    fn clean_auto_station_name_preserves_terminals_and_strips_configured_suffixes() {
        assert_eq!(
            clean_auto_station_name("South Station", &[]),
            "South Station"
        );
        assert_eq!(
            clean_auto_station_name("North Station", &[]),
            "North Station"
        );
        assert_eq!(
            clean_auto_station_name("Providence Amtrak Station", &["Amtrak Station".to_string()]),
            "Providence"
        );
        assert_eq!(
            clean_auto_station_name("SAN JOSE DIRIDON STATION", &[]),
            "San Jose Diridon"
        );
    }

    #[test]
    fn feed_route_summary_serializes_camel_case() {
        let item = FeedRouteSummaryOut {
            id: "RED".to_string(),
            short_name: "Red Line".to_string(),
            mode: ModeCode::Metro,
            wd_trips: 312,
        };
        let val = serde_json::to_value(&item).expect("serialize FeedRouteSummaryOut");
        assert_eq!(val["id"], "RED");
        assert_eq!(val["shortName"], "Red Line");
        assert_eq!(val["mode"], "METRO");
        assert_eq!(val["wdTrips"], 312);
    }

    #[test]
    fn preserve_existing_changelog_copies_prior_file_across_swap() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("wg-assemble-cl-{nanos}"));
        let out_dir = tmp_root.join("v1");
        let staging_dir = tmp_root.join("v1.tmp");
        fs::create_dir_all(&out_dir).expect("mkdir out");
        fs::create_dir_all(&staging_dir).expect("mkdir staging");

        let expected = br#"{"schemaVersion":1,"days":[]}"#;
        fs::write(out_dir.join("changelog.json"), expected).expect("write changelog");

        preserve_existing_changelog(&out_dir, &staging_dir).expect("preserve");
        let copied = fs::read(staging_dir.join("changelog.json")).expect("read staged changelog");
        assert_eq!(copied, expected);

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn parse_places_tsv_handles_aliases_and_rejects_bad_coords() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("wg-places-tsv-{nanos}"));
        fs::create_dir_all(&tmp_root).expect("mkdir");
        let good = tmp_root.join("good.tsv");
        fs::write(
            &good,
            "kind\tkey\tlabel\tregion\tlat\tlon\taliases\n\
             neighborhood\tmission-district\tMission District · San Francisco, CA\tbay-area\t37.759934\t-122.419142\tSF Mission|SF Mission|Mission\n\
             zip\t94110\t94110 · San Francisco, CA\tbay-area\t37.75002\t-122.41520\t\n",
        )
        .expect("write good tsv");
        let parsed = parse_places_tsv(&good).expect("parse good tsv");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].kind, GeoPlaceKind::Neighborhood);
        assert_eq!(parsed[0].lat, 37.75993);
        assert_eq!(
            parsed[0].aliases,
            Some(vec!["SF Mission".to_string(), "Mission".to_string()])
        );
        assert_eq!(parsed[1].aliases, None);

        let bad = tmp_root.join("bad.tsv");
        fs::write(
            &bad,
            "kind\tkey\tlabel\tregion\tlat\tlon\taliases\n\
             zip\t00000\tNull Island\tbay-area\t0.0\t0.0\t\n",
        )
        .expect("write bad tsv");
        assert!(parse_places_tsv(&bad).is_err());

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn title_case_if_all_caps_preserves_unicode_accents_and_acronyms() {
        assert_eq!(
            title_case_if_all_caps("STATION CRÉMAZIE"),
            "Station Crémazie"
        );
        assert_eq!(
            title_case_if_all_caps("CÔTE-STE-CATHERINE"),
            "Côte-Ste-Catherine"
        );
        assert_eq!(
            title_case_if_all_caps("STATION ÉDOUARD-MONTPETIT"),
            "Station Édouard-Montpetit"
        );
        assert_eq!(title_case_if_all_caps("STM CRÉMAZIE"), "STM Crémazie");
        assert_eq!(
            title_case_if_all_caps("Station CrÉMazie"),
            "Station Crémazie"
        );
        assert_eq!(
            title_case_if_all_caps("Station CÔTe-Ste-Catherine"),
            "Station Côte-Ste-Catherine"
        );
        assert_eq!(
            title_case_if_all_caps("Station ÉDouard-Montpetit"),
            "Station Édouard-Montpetit"
        );
        assert_eq!(
            title_case_if_all_caps("Station De L'ÉGlise"),
            "Station De L'Église"
        );
        assert_eq!(
            title_case_if_all_caps("Station UniversitÉ De Montreal"),
            "Station Université De Montreal"
        );
        assert_eq!(title_case_if_all_caps("MontréAl"), "Montréal");
        assert_eq!(
            title_case_if_all_caps("Station Crémazie"),
            "Station Crémazie"
        );
        assert_eq!(title_case_if_all_caps("McDonald"), "McDonald");
        assert_eq!(title_case_if_all_caps("LaGuardia"), "LaGuardia");
        assert_eq!(title_case_if_all_caps("Côte-des-Neiges"), "Côte-des-Neiges");
        assert_eq!(title_case_if_all_caps("Saint-Jérôme"), "Saint-Jérôme");
        assert_eq!(
            title_case_if_all_caps("Édouard-Montpetit"),
            "Édouard-Montpetit"
        );
        assert_eq!(title_case_if_all_caps("BART"), "BART");
        assert_eq!(title_case_if_all_caps("STM"), "STM");
        assert_eq!(title_case_if_all_caps("東京駅"), "東京駅");

        assert!(is_mangled_non_ascii_title_run("CrÉMazie"));
        assert!(is_mangled_non_ascii_title_run("CÔTe"));
        assert!(is_mangled_non_ascii_title_run("UniversitÉ"));
        assert!(is_mangled_non_ascii_title_run("ÉDouard"));
        assert!(is_mangled_non_ascii_title_run("MontréAl"));
        assert!(contains_mangled_non_ascii_run("Station CrÉMazie"));
        assert!(contains_mangled_non_ascii_run("Station ÉDouard-Montpetit"));
        assert!(contains_mangled_non_ascii_run("Station De L'ÉGlise"));
        assert!(contains_mangled_non_ascii_run("MontréAl Central"));

        assert!(!is_mangled_non_ascii_title_run("McDonald"));
        assert!(!is_mangled_non_ascii_title_run("LaGuardia"));
        assert!(!is_mangled_non_ascii_title_run("Crémazie"));
        assert!(!contains_mangled_non_ascii_run("BART"));
        assert!(!contains_mangled_non_ascii_run("STM"));
        assert!(!contains_mangled_non_ascii_run("McDonald"));
        assert!(!contains_mangled_non_ascii_run("LaGuardia"));
        assert!(!contains_mangled_non_ascii_run("Côte-des-Neiges"));
        assert!(!contains_mangled_non_ascii_run("Saint-Jérôme"));
        assert!(!contains_mangled_non_ascii_run("Crémazie"));
        assert!(!contains_mangled_non_ascii_run("Édouard-Montpetit"));
        assert!(!contains_mangled_non_ascii_run("東京駅"));
        assert!(!contains_mangled_non_ascii_run("新宿"));
    }

    #[test]
    fn compute_station_trip_counts_computes_weekday_and_weekend_days() {
        use waitgrade_core::types::{CompactTripTuple, FeedRouteRecord, FeedStopRecord};

        let make_trips = |pat_idx: u32, n: usize| -> Vec<CompactTripTuple> {
            (0..n)
                .map(|k| CompactTripTuple {
                    route_idx: 0,
                    pattern_idx: pat_idx,
                    dep_off_idx: 0,
                    t0: 480.0 + (k as f64) * 20.0,
                    arr_off_idx: None,
                })
                .collect()
        };

        let mut shard_a = FeedScheduleShard {
            feed_id: "feed-a".to_string(),
            name: "Feed A".to_string(),
            default_mode: ModeCode::Rail,
            allow_transfers: false,
            transfer_class: waitgrade_core::types::TransferClass::OpenTurnUpAndGo,
            min_guaranteed_conn_min: 0,
            tz_offset_min: -480,
            is_multi_timezone: false,
            default_service_class: waitgrade_core::types::DefaultServiceClass::Regional,
            dates: ServiceDates {
                weekday: "2026-12-09".to_string(),
                saturday: "2026-12-12".to_string(),
                sunday: "2026-12-13".to_string(),
            },
            calendar_end_date: None,
            stops: vec![
                FeedStopRecord {
                    id: "BWAY".to_string(),
                    code: None,
                    slug: "bway".to_string(),
                    name: "Broadway".to_string(),
                    lat: 37.58,
                    lon: -122.36,
                    tz_offset_min: None,
                },
                FeedStopRecord {
                    id: "MLBR".to_string(),
                    code: None,
                    slug: "mlbr".to_string(),
                    name: "Millbrae".to_string(),
                    lat: 37.60,
                    lon: -122.38,
                    tz_offset_min: None,
                },
            ],
            routes: vec![FeedRouteRecord {
                id: "R1".to_string(),
                short_name: "Local".to_string(),
                long_name: "Local".to_string(),
                mode: ModeCode::Rail,
                tier_slug: None,
                tier_name: None,
                tier_tagline: None,
                service_key: None,
                display_short_name: None,
                display_long_name: None,
                color: None,
                text_color: None,
                sort_rank: None,
            }],
            patterns: vec![vec![0, 1], vec![1, 0]],
            pattern_flags: None,
            offsets: vec![vec![0.0, 5.0]],
            weekday: make_trips(1, 10),
            saturday: make_trips(0, 32),
            sunday: make_trips(0, 28),
        };

        let load_index =
            |sh: &FeedScheduleShard| -> (HashMap<String, LoadedShard>, ShardTripCountIndex) {
                let bytes = write_shard_capnp(sh).unwrap();
                let loaded = LoadedShard::from_bytes(&bytes).unwrap();
                let mut map = HashMap::new();
                map.insert("feed-a".to_string(), loaded);
                let idx = ShardTripCountIndex::from_loaded_shards(&map);
                (map, idx)
            };

        let (loaded_map, idx) = load_index(&shard_a);
        let mut feed_stops = BTreeMap::new();
        feed_stops.insert("feed-a".to_string(), vec!["BWAY".to_string()]);
        assert_eq!(
            idx.compute_station_trip_counts(&feed_stops, &loaded_map),
            (10, 28)
        );

        // Multi-stop crosswalk touching BOTH stops on the same patterns must NOT double-count!
        let mut multi_stops = BTreeMap::new();
        multi_stops.insert(
            "feed-a".to_string(),
            vec!["BWAY".to_string(), "MLBR".to_string()],
        );
        assert_eq!(
            idx.compute_station_trip_counts(&multi_stops, &loaded_map),
            (10, 28)
        );

        // When only Saturday runs, weekend_trips equals Saturday count
        shard_a.sunday.clear();
        let (loaded_map_sat, idx_sat) = load_index(&shard_a);
        assert_eq!(
            idx_sat.compute_station_trip_counts(&feed_stops, &loaded_map_sat),
            (10, 32)
        );
    }

    #[test]
    fn resolve_city_slug_uses_locodes_omits_country_and_fails_on_missing() {
        let mut map = IndexMap::new();
        map.insert("Oakland, CA".to_string(), "USOAK".to_string());
        map.insert("Saint-Jérôme, QC".to_string(), "CASJR".to_string());
        map.insert("United States".to_string(), "USAMR".to_string());

        assert_eq!(resolve_city_slug("Oakland, CA", &map).unwrap(), "usoak");
        assert_eq!(
            resolve_city_slug("Saint-Jérôme, QC", &map).unwrap(),
            "casjr"
        );
        assert_eq!(resolve_city_slug("United States", &map).unwrap(), "");
        assert!(resolve_city_slug("Unknown, CA", &map).is_err());

        let empty = IndexMap::new();
        assert_eq!(
            resolve_city_slug("Saint-Jérôme, QC", &empty).unwrap(),
            "saint-jerome-qc"
        );
        assert_eq!(resolve_city_slug("United States", &empty).unwrap(), "");
    }
}

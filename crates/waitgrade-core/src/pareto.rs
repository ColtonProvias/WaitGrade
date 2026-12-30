//! Pareto-optimal itinerary filtering and multi-tier O-D WaitGrade summarization.
//! Reference evaluator for WaitGrade v0.3 corridor and station convenience metrics.

use std::cmp::Ordering;

use crate::headway::{compute_h_eff, compute_weekday_periods, js_round, mod1440, round_to};
use crate::tiers::{format_weekend_grade, pick_worse_day};
use crate::types::{DisplayGrade, DistanceTier, Itinerary, OdDayEvaluation, OdSummary};

fn compute_median(sorted_values: &[f64]) -> f64 {
    let n = sorted_values.len();
    if n == 0 {
        return 0.0;
    }
    let mid = n / 2;
    if n % 2 == 1 {
        sorted_values[mid]
    } else {
        (sorted_values[mid - 1] + sorted_values[mid]) / 2.0
    }
}

/// Applies duration-cap filtering, effective-arrival Pareto dominance pruning (breaking ties in
/// favor of direct single-seat options), and scores the surviving departure set via [`compute_h_eff`].
pub fn filter_and_score_itineraries(
    candidates: &[Itinerary],
    tier: DistanceTier,
) -> (OdDayEvaluation, Vec<Itinerary>) {
    if candidates.is_empty() {
        let empty = compute_h_eff(&[], 0.0, tier);
        return (
            OdDayEvaluation::from_headway(empty, None, None, 0, 0, 0, 0),
            Vec::new(),
        );
    }

    let mut min_direct_dur = f64::INFINITY;
    let mut min_all_dur = f64::INFINITY;
    for c in candidates {
        let dur = c.arr_min - c.dep_min;
        if dur < min_all_dur {
            min_all_dur = dur;
        }
        if c.is_direct && dur < min_direct_dur {
            min_direct_dur = dur;
        }
    }
    let t_base = if min_direct_dur.is_finite() {
        min_direct_dur
    } else {
        min_all_dur
    };
    let dur_cap = (1.25 * t_base).max(t_base + 10.0);

    struct SortItem<'a> {
        c: &'a Itinerary,
        dep4: i64,
        eff_arr4: i64,
        arr4: i64,
        eff_arr: f64,
    }

    let mut sorted: Vec<SortItem<'_>> = Vec::with_capacity(candidates.len());
    for c in candidates {
        if c.is_direct || (c.arr_min - c.dep_min) <= dur_cap + 1e-6 {
            let eff_arr = c.arr_min
                + if c.is_direct {
                    0.0
                } else {
                    c.transfer_penalty_min.unwrap_or(0.0)
                };
            sorted.push(SortItem {
                c,
                dep4: js_round(c.dep_min * 10_000.0) as i64,
                eff_arr4: js_round(eff_arr * 10_000.0) as i64,
                arr4: js_round(c.arr_min * 10_000.0) as i64,
                eff_arr,
            });
        }
    }
    let capped_count = sorted.len();

    sorted.sort_by(|a, b| {
        a.dep4
            .cmp(&b.dep4)
            .then_with(|| a.eff_arr4.cmp(&b.eff_arr4))
            .then_with(|| b.c.is_direct.cmp(&a.c.is_direct))
            .then_with(|| a.arr4.cmp(&b.arr4))
    });

    let mut pareto: Vec<Itinerary> = Vec::new();
    let mut min_eff_arr_later = f64::INFINITY;
    let mut i = capped_count as isize - 1;
    while i >= 0 {
        let dep_val = sorted[i as usize].dep4;
        let mut j = i - 1;
        while j >= 0 && sorted[j as usize].dep4 == dep_val {
            j -= 1;
        }
        let best_entry = &sorted[(j + 1) as usize];
        if best_entry.eff_arr < min_eff_arr_later - 1e-6 {
            pareto.push(best_entry.c.clone());
            min_eff_arr_later = best_entry.eff_arr;
        }
        i = j;
    }
    pareto.reverse();

    let mut pareto_durs: Vec<f64> = pareto.iter().map(|c| c.arr_min - c.dep_min).collect();
    pareto_durs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let p10_idx = (0.1 * (pareto_durs.len().saturating_sub(1)) as f64).floor() as usize;
    let t_fast = pareto_durs[p10_idx];
    let deps_mod: Vec<f64> = pareto.iter().map(|c| mod1440(c.dep_min)).collect();

    let base_metrics = compute_h_eff(&deps_mod, t_fast, tier);
    let mut direct_kept = 0usize;
    let mut transfer_kept = 0usize;
    for c in &pareto {
        if c.is_direct {
            direct_kept += 1;
        } else {
            transfer_kept += 1;
        }
    }

    let min_dur_min = Some(round_to(pareto_durs[0], 1));
    let median_dur_min = Some(round_to(compute_median(&pareto_durs), 1));
    let overtaken_dropped = capped_count - pareto.len();
    let dur_cap_dropped = candidates.len() - capped_count;

    (
        OdDayEvaluation::from_headway(
            base_metrics,
            min_dur_min,
            median_dur_min,
            direct_kept,
            transfer_kept,
            overtaken_dropped,
            dur_cap_dropped,
        ),
        pareto,
    )
}

/// Combines weekday, Saturday, and Sunday evaluations into headline O-D summary grades.
/// Weekend grade reflects the worse of `sat` and `sun` via [`pick_worse_day`].
pub fn build_od_summary(
    wd: &OdDayEvaluation,
    sat: &OdDayEvaluation,
    sun: &OdDayEvaluation,
    dir_wd: Option<&OdDayEvaluation>,
    dir_sat: Option<&OdDayEvaluation>,
    dir_sun: Option<&OdDayEvaluation>,
) -> OdSummary {
    let wk = pick_worse_day(sat, sun);
    let d_wd = dir_wd.unwrap_or(wd);
    let d_wk = match (dir_sat, dir_sun) {
        (Some(ds), Some(du)) => pick_worse_day(ds, du),
        _ => wk,
    };

    let weekday_grade = wd.display_grade;
    let (weekend_grade, is_247_weekend) =
        format_weekend_grade(wk.grade, sat.is_247, sun.is_247, wk.count_raw);
    let (direct_weekend_grade, direct_is_247_weekend) = match (dir_sat, dir_sun) {
        (Some(ds), Some(du)) => {
            format_weekend_grade(d_wk.grade, ds.is_247, du.is_247, d_wk.count_raw)
        }
        _ => (weekend_grade, is_247_weekend),
    };

    OdSummary {
        weekday_grade,
        weekday_h_eff: wd.h_eff.map(|v| round_to(v, 1)),
        weekend_grade,
        weekend_h_eff: wk.h_eff.map(|v| round_to(v, 1)),
        direct_weekday_grade: d_wd.display_grade,
        direct_weekday_h_eff: d_wd.h_eff.map(|v| round_to(v, 1)),
        direct_weekend_grade,
        direct_weekend_h_eff: d_wk.h_eff.map(|v| round_to(v, 1)),
        is_247_weekday: wd.is_247,
        is_247_weekend,
        direct_is_247_weekday: d_wd.is_247,
        direct_is_247_weekend,
        condense_daily: weekday_grade == weekend_grade
            && wd.is_247 == is_247_weekend
            && weekday_grade != DisplayGrade::Dash,
    }
}

/// Generates sorted deduplicated departures mod 1440 from curated piecewise headway schedules.
pub fn make_piecewise_departures(
    start_hm: [f64; 2],
    end_hm: [f64; 2],
    blocks: &[[f64; 2]],
) -> Vec<f64> {
    let mut keys = std::collections::BTreeSet::<i64>::new();
    let mut cur = start_hm[0] * 60.0 + start_hm[1];
    let stop = end_hm[0] * 60.0 + end_hm[1];
    let mut b_idx = 0usize;
    while cur <= stop + 1e-6 {
        let rounded = round_to(mod1440(cur), 2);
        keys.insert(js_round(rounded * 100.0) as i64);
        while b_idx + 1 < blocks.len() && cur >= blocks[b_idx][0] {
            b_idx += 1;
        }
        cur += blocks[b_idx][1];
    }
    keys.into_iter().map(|k| k as f64 / 100.0).collect()
}

/// Descriptor for an operator/route service tier displayed alongside the combined corridor grade.
pub struct ServiceTierDef {
    pub slug: String,
    pub name: String,
    pub tagline: String,
    pub badge_note: Option<String>,
}

/// Multi-tier corridor evaluation bundle containing the combined evaluation, per-tier breakdowns,
/// and direct-only baseline summary.
pub struct MultiTierResult {
    pub combined: crate::types::ServiceTierEvaluation,
    pub tiers: Vec<crate::types::ServiceTierEvaluation>,
    pub direct_only_summary: OdSummary,
}

fn evaluate_service_pool(
    wd_candidates: &[Itinerary],
    sat_candidates: &[Itinerary],
    sun_candidates: &[Itinerary],
    tier: DistanceTier,
    predicate: impl Fn(&Itinerary) -> bool,
) -> (OdDayEvaluation, OdDayEvaluation, OdDayEvaluation) {
    let eval_day = |items: &[Itinerary]| {
        let filtered: Vec<Itinerary> = items.iter().filter(|c| predicate(c)).cloned().collect();
        filter_and_score_itineraries(&filtered, tier).0
    };
    (
        eval_day(wd_candidates),
        eval_day(sat_candidates),
        eval_day(sun_candidates),
    )
}

/// Evaluates combined, direct-only, and per-service-tier grades across weekday, Saturday,
/// and Sunday candidate itineraries for an O-D pair.
pub fn evaluate_multi_tier_pair(
    tier: DistanceTier,
    wd_candidates: &[Itinerary],
    sat_candidates: &[Itinerary],
    sun_candidates: &[Itinerary],
    combined_meta: Option<ServiceTierDef>,
    tier_defs: &[ServiceTierDef],
) -> MultiTierResult {
    let comb_meta = combined_meta.unwrap_or_else(|| ServiceTierDef {
        slug: "combined".to_string(),
        name: "Any train".to_string(),
        tagline: "Combined convenience".to_string(),
        badge_note: None,
    });

    let wd_all = filter_and_score_itineraries(wd_candidates, tier).0;
    let sat_all = filter_and_score_itineraries(sat_candidates, tier).0;
    let sun_all = filter_and_score_itineraries(sun_candidates, tier).0;

    let (wd_dir, sat_dir, sun_dir) =
        evaluate_service_pool(wd_candidates, sat_candidates, sun_candidates, tier, |c| {
            c.is_direct
        });

    let wd_all_periods = compute_weekday_periods(&wd_all.departures_mod1440, tier);
    let combined = crate::types::ServiceTierEvaluation {
        slug: comb_meta.slug,
        name: comb_meta.name,
        tagline: comb_meta.tagline,
        badge_note: comb_meta.badge_note,
        summary: build_od_summary(
            &wd_all,
            &sat_all,
            &sun_all,
            Some(&wd_dir),
            Some(&sat_dir),
            Some(&sun_dir),
        ),
        weekday: wd_all,
        saturday: sat_all,
        sunday: sun_all,
        weekday_periods: Some(wd_all_periods),
    };

    let tiers = tier_defs
        .iter()
        .map(|def| {
            let slug = def.slug.as_str();
            let (wd_t, sat_t, sun_t) =
                evaluate_service_pool(wd_candidates, sat_candidates, sun_candidates, tier, |c| {
                    c.service_tier.as_deref() == Some(slug)
                });
            let (wd_td, sat_td, sun_td) =
                evaluate_service_pool(wd_candidates, sat_candidates, sun_candidates, tier, |c| {
                    c.is_direct && c.service_tier.as_deref() == Some(slug)
                });
            let wd_t_periods = compute_weekday_periods(&wd_t.departures_mod1440, tier);

            crate::types::ServiceTierEvaluation {
                slug: def.slug.clone(),
                name: def.name.clone(),
                tagline: def.tagline.clone(),
                badge_note: def.badge_note.clone(),
                summary: build_od_summary(
                    &wd_t,
                    &sat_t,
                    &sun_t,
                    Some(&wd_td),
                    Some(&sat_td),
                    Some(&sun_td),
                ),
                weekday: wd_t,
                saturday: sat_t,
                sunday: sun_t,
                weekday_periods: Some(wd_t_periods),
            }
        })
        .collect();

    let direct_only_summary = build_od_summary(
        &wd_dir,
        &sat_dir,
        &sun_dir,
        Some(&wd_dir),
        Some(&sat_dir),
        Some(&sun_dir),
    );

    MultiTierResult {
        combined,
        tiers,
        direct_only_summary,
    }
}

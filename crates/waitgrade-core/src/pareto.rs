use std::cmp::Ordering;

use crate::headway::{compute_h_eff, js_round, mod1440, round_to};
use crate::tiers::pick_worse_day;
use crate::types::{DistanceTier, DisplayGrade, Itinerary, OdDayEvaluation, OdSummary};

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
        arr4: i64,
    }

    let mut sorted: Vec<SortItem<'_>> = Vec::with_capacity(candidates.len());
    for c in candidates {
        if c.is_direct || (c.arr_min - c.dep_min) <= dur_cap + 1e-6 {
            sorted.push(SortItem {
                c,
                dep4: js_round(c.dep_min * 10_000.0) as i64,
                arr4: js_round(c.arr_min * 10_000.0) as i64,
            });
        }
    }
    let capped_count = sorted.len();

    sorted.sort_by(|a, b| {
        a.dep4
            .cmp(&b.dep4)
            .then_with(|| a.arr4.cmp(&b.arr4))
            .then_with(|| b.c.is_direct.cmp(&a.c.is_direct))
    });

    let mut pareto: Vec<Itinerary> = Vec::new();
    let mut min_arr_later = f64::INFINITY;
    let mut i = capped_count as isize - 1;
    while i >= 0 {
        let dep_val = sorted[i as usize].dep4;
        let mut j = i - 1;
        while j >= 0 && sorted[j as usize].dep4 == dep_val {
            j -= 1;
        }
        let best_in_group = sorted[(j + 1) as usize].c;
        if best_in_group.arr_min < min_arr_later - 1e-6 {
            pareto.push(best_in_group.clone());
            min_arr_later = best_in_group.arr_min;
        }
        i = j;
    }
    pareto.reverse();

    let mut pareto_durs: Vec<f64> = pareto.iter().map(|c| c.arr_min - c.dep_min).collect();
    pareto_durs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let p10_idx = ((0.1 * (pareto_durs.len().saturating_sub(1)) as f64).floor() as usize).max(0);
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
    let weekend_grade = wk.display_grade;

    OdSummary {
        weekday_grade,
        weekday_h_eff: wd.h_eff.map(|v| round_to(v, 1)),
        weekend_grade,
        weekend_h_eff: wk.h_eff.map(|v| round_to(v, 1)),
        direct_weekday_grade: d_wd.display_grade,
        direct_weekday_h_eff: d_wd.h_eff.map(|v| round_to(v, 1)),
        direct_weekend_grade: d_wk.display_grade,
        direct_weekend_h_eff: d_wk.h_eff.map(|v| round_to(v, 1)),
        is_247_weekday: wd.is_247,
        is_247_weekend: wk.is_247,
        condense_daily: weekday_grade == weekend_grade && weekday_grade != DisplayGrade::Dash,
    }
}

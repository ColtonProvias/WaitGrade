//! Effective headway (`H_eff`), time-window spacing, and geodesic distance calculations.
//! Must match `src/core/headway.ts` rounding (`js_round` positive half-up) and modulo semantics bit-for-bit.

use std::collections::{BTreeMap, BTreeSet};

use crate::tiers::{format_display_grade, grade_for_h_eff};
use crate::types::{
    DisplayGrade, DistanceTier, GradeLetter, HeadwayMetrics, TimeWindowMetrics,
    WeekdayPeriodBreakdown,
};

/// Wraps minutes into `[0.0, 1440.0)`, normalizing negative zeros to `0.0`.
pub fn mod1440(x: f64) -> f64 {
    let m = x % 1440.0;
    let wrapped = if m < 0.0 { m + 1440.0 } else { m };
    if wrapped == 0.0 {
        0.0
    } else {
        wrapped
    }
}

/// Rounds half toward `+Infinity` (`floor(x + 0.5)`), matching JavaScript `Math.round`
/// across positive transit timetable values and neutralizing `-0.0`.
#[inline]
pub fn js_round(x: f64) -> f64 {
    let r = (x + 0.5).floor();
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

/// Rounds `value` to `decimals` fractional digits using [`js_round`], matching `roundTo` in TS.
pub fn round_to(value: f64, decimals: u32) -> f64 {
    let factor = match decimals {
        1 => 10.0,
        2 => 100.0,
        4 => 10_000.0,
        6 => 1_000_000.0,
        n => 10_f64.powi(n as i32),
    };
    let r = js_round(value * factor) / factor;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

/// Computes spherical surface distance in kilometers (`R = 6371.0088 km`).
pub fn haversine_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let r = 6371.0088;
    let rad = std::f64::consts::PI / 180.0;
    let p1 = lat1 * rad;
    let p2 = lat2 * rad;
    let dp = (lat2 - lat1) * rad;
    let dl = (lon2 - lon1) * rad;
    let sin_dp = (dp * 0.5).sin();
    let sin_dl = (dl * 0.5).sin();
    let a = sin_dp * sin_dp + p1.cos() * p2.cos() * sin_dl * sin_dl;
    2.0 * r * a.sqrt().min(1.0).asin()
}

#[inline]
fn to_micro_key(v: f64) -> i64 {
    let mut k = js_round(v * 1_000_000.0) as i64;
    if !(0..1_440_000_000).contains(&k) {
        k = 0;
    }
    k
}

fn normalize_sorted_departures(departures_mod1440_input: &[f64]) -> Vec<f64> {
    let mut unique = BTreeSet::<i64>::new();
    for &d in departures_mod1440_input {
        unique.insert(to_micro_key(mod1440(d)));
    }
    unique.into_iter().map(|k| k as f64 / 1_000_000.0).collect()
}

/// Evaluates all-day WaitGrade effective headway (`H_eff`) over the active window
/// `W = max(720, 1080 - t_fast_min)` using exact quadratic excision of the worst gap block.
/// Returns `h_eff = None` and `display_grade = Dash` when no departures exist.
pub fn compute_h_eff(
    departures_mod1440_input: &[f64],
    t_fast_min: f64,
    tier: DistanceTier,
) -> HeadwayMetrics {
    let w = (1080.0 - t_fast_min).max(720.0);
    let m = 1440.0 - w;

    let raw = normalize_sorted_departures(departures_mod1440_input);
    let n = raw.len();

    if n == 0 {
        return HeadwayMetrics {
            count_raw: 0,
            count_active: 0,
            t_fast_min: round_to(t_fast_min, 2),
            w_min: round_to(w, 2),
            m_min: round_to(m, 2),
            h_eff: None,
            sum_sq_min2: None,
            grade: GradeLetter::F,
            display_grade: DisplayGrade::Dash,
            is_247: false,
            max_raw_gap_min: 1440.0,
            excised_window: None,
            departures_mod1440: Vec::new(),
        };
    }

    if n == 1 {
        let grade = grade_for_h_eff(Some(w), tier);
        return HeadwayMetrics {
            count_raw: 1,
            count_active: 1,
            t_fast_min: round_to(t_fast_min, 2),
            w_min: round_to(w, 2),
            m_min: round_to(m, 2),
            h_eff: Some(round_to(w, 4)),
            sum_sq_min2: Some(js_round(w * w) as i64),
            grade,
            display_grade: format_display_grade(grade, false, 1),
            is_247: false,
            max_raw_gap_min: 1440.0,
            excised_window: Some([
                round_to(mod1440(raw[0] + 1.0), 2),
                round_to(mod1440(raw[0] + 1.0 + m), 2),
            ]),
            departures_mod1440: raw,
        };
    }

    let mut max_raw_gap = 1440.0 - raw[n - 1] + raw[0];
    let mut raw_gaps = Vec::with_capacity(n);
    for i in 0..(n - 1) {
        let g = raw[i + 1] - raw[i];
        raw_gaps.push(g);
        if g > max_raw_gap {
            max_raw_gap = g;
        }
    }
    raw_gaps.push(1440.0 - raw[n - 1] + raw[0]);

    let is_247 = match tier {
        DistanceTier::Urban => max_raw_gap <= 30.0 + 1e-6,
        DistanceTier::Regional => max_raw_gap <= 60.0 + 1e-6,
        _ => false,
    };

    if m <= 1e-6 {
        let sum_sq: f64 = raw_gaps.iter().map(|g| g * g).sum();
        let h_eff = sum_sq / w;
        let grade = grade_for_h_eff(Some(h_eff), tier);
        return HeadwayMetrics {
            count_raw: n,
            count_active: n,
            t_fast_min: round_to(t_fast_min, 2),
            w_min: round_to(w, 2),
            m_min: round_to(m, 2),
            h_eff: Some(round_to(h_eff, 4)),
            sum_sq_min2: Some(js_round(sum_sq) as i64),
            grade,
            display_grade: format_display_grade(grade, is_247, n),
            is_247,
            max_raw_gap_min: round_to(max_raw_gap, 2),
            excised_window: Some([0.0, 0.0]),
            departures_mod1440: raw,
        };
    }

    let mut candidate_map = BTreeMap::<i64, f64>::new();
    for &t in &raw {
        candidate_map.entry(to_micro_key(t)).or_insert(t);
        let shifted = mod1440(t - m);
        let raw_k = js_round(shifted * 1_000_000.0) as i64;
        if !(0..1_440_000_000).contains(&raw_k) {
            candidate_map.entry(0).or_insert(0.0);
        } else {
            candidate_map.entry(raw_k).or_insert(shifted);
        }
    }

    let ext_len = 2 * n + 1;
    let mut ext = Vec::with_capacity(ext_len);
    for &t in &raw {
        ext.push(t);
    }
    for &t in &raw {
        ext.push(t + 1440.0);
    }
    ext.push(raw[0] + 2880.0);

    let mut pref_sq = Vec::with_capacity(ext_len);
    pref_sq.push(0.0);
    for i in 0..(2 * n) {
        let g = raw_gaps[i % n];
        pref_sq.push(pref_sq[i] + g * g);
    }

    let mut best_sum_sq = f64::INFINITY;
    let mut best_a = 0.0;
    let mut best_active_count = 0usize;

    let mut left = 0usize;
    let mut right: isize = -1;

    for (_a_key, a) in candidate_map {
        let lo = a + m - 1e-6;
        let hi = a + 1440.0 + 1e-6;
        while left < ext_len && ext[left] < lo {
            left += 1;
        }
        while (right + 1) < ext_len as isize && ext[(right + 1) as usize] <= hi {
            right += 1;
        }
        if right < 0 {
            continue;
        }
        let r = (right as usize).min(left + n - 1);
        if r < left {
            continue;
        }

        let kept_span = ext[r] - ext[left];
        let wrap_gap = (w - kept_span).max(0.0);
        let sum_sq = pref_sq[r] - pref_sq[left] + wrap_gap * wrap_gap;
        let k = if r > left && wrap_gap <= 1e-6 {
            r - left
        } else {
            r - left + 1
        };

        if sum_sq < best_sum_sq - 1e-9 {
            best_sum_sq = sum_sq;
            best_a = a;
            best_active_count = k;
        }
    }

    let h_eff = best_sum_sq / w;
    let grade = grade_for_h_eff(Some(h_eff), tier);
    HeadwayMetrics {
        count_raw: n,
        count_active: best_active_count,
        t_fast_min: round_to(t_fast_min, 2),
        w_min: round_to(w, 2),
        m_min: round_to(m, 2),
        h_eff: Some(round_to(h_eff, 4)),
        sum_sq_min2: Some(js_round(best_sum_sq) as i64),
        grade,
        display_grade: format_display_grade(grade, is_247, n),
        is_247,
        max_raw_gap_min: round_to(max_raw_gap, 2),
        excised_window: Some([round_to(best_a, 2), round_to(mod1440(best_a + m), 2)]),
        departures_mod1440: raw,
    }
}

/// Weekday morning peak window `[07:00, 09:00)` in minutes since midnight.
pub const WEEKDAY_AM_PEAK: (f64, f64) = (420.0, 540.0);
/// Weekday midday base window `[10:00, 15:00)` in minutes since midnight.
pub const WEEKDAY_MIDDAY: (f64, f64) = (600.0, 900.0);
/// Weekday evening peak window `[16:30, 18:30)` in minutes since midnight.
pub const WEEKDAY_PM_PEAK: (f64, f64) = (990.0, 1110.0);
/// Weekday evening base window `[19:00, 23:00)` in minutes since midnight.
pub const WEEKDAY_EVENING: (f64, f64) = (1140.0, 1380.0);

/// Evaluates effective headway (`H_eff` rounded to 1 decimal) strictly inside `[start_min, end_min)`.
/// Accounts for the post-window headway gap to the next departure (wrapping across midnight).
pub fn compute_window_h_eff(
    departures_mod1440_input: &[f64],
    start_min: f64,
    end_min: f64,
    tier: DistanceTier,
) -> TimeWindowMetrics {
    let raw = normalize_sorted_departures(departures_mod1440_input);
    if raw.is_empty() || end_min <= start_min {
        return TimeWindowMetrics {
            h_eff: None,
            grade: DisplayGrade::Dash,
            count: 0,
        };
    }

    let inside: Vec<f64> = raw
        .iter()
        .copied()
        .filter(|&d| d >= start_min && d < end_min)
        .collect();
    if inside.is_empty() {
        return TimeWindowMetrics {
            h_eff: None,
            grade: DisplayGrade::Dash,
            count: 0,
        };
    }

    let mut next_after = raw[0] + 1440.0;
    for &d in &raw {
        if d >= end_min {
            next_after = d;
            break;
        }
    }

    let mut sum_sq = (inside[0] - start_min).powi(2);
    for i in 0..(inside.len() - 1) {
        sum_sq += (inside[i + 1] - inside[i]).powi(2);
    }
    let last_inside = inside[inside.len() - 1];
    sum_sq += (next_after - last_inside).powi(2) - (next_after - end_min).powi(2);

    let raw_h_eff = sum_sq / (end_min - start_min);
    let h_eff = round_to(raw_h_eff, 1);
    let letter = grade_for_h_eff(Some(raw_h_eff), tier);
    TimeWindowMetrics {
        h_eff: Some(h_eff),
        grade: format_display_grade(letter, false, inside.len()),
        count: inside.len(),
    }
}

pub fn compute_weekday_periods(
    departures_mod1440_input: &[f64],
    tier: DistanceTier,
) -> WeekdayPeriodBreakdown {
    WeekdayPeriodBreakdown {
        am_peak: compute_window_h_eff(
            departures_mod1440_input,
            WEEKDAY_AM_PEAK.0,
            WEEKDAY_AM_PEAK.1,
            tier,
        ),
        midday: compute_window_h_eff(
            departures_mod1440_input,
            WEEKDAY_MIDDAY.0,
            WEEKDAY_MIDDAY.1,
            tier,
        ),
        pm_peak: compute_window_h_eff(
            departures_mod1440_input,
            WEEKDAY_PM_PEAK.0,
            WEEKDAY_PM_PEAK.1,
            tier,
        ),
        evening: compute_window_h_eff(
            departures_mod1440_input,
            WEEKDAY_EVENING.0,
            WEEKDAY_EVENING.1,
            tier,
        ),
    }
}

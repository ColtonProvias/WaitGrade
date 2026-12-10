//! Distance-tier headway thresholds, grade ranking, and weekend degradation selection.
//! Keep threshold tables and ranking order strictly aligned with `src/core/tiers.ts`.

use crate::types::{DisplayGrade, DistanceTier, GradeLetter};

/// Canonical WaitGrade distance tiers ordered from shortest (`Urban`) to longest (`LongDistance`).
pub const TIER_ORDER: [DistanceTier; 4] = [
    DistanceTier::Urban,
    DistanceTier::Regional,
    DistanceTier::InterCity,
    DistanceTier::LongDistance,
];

/// Classifies a corridor by geodesic/route distance (`km`) into its WaitGrade distance tier.
pub fn tier_for_distance(km: f64) -> DistanceTier {
    if km < 20.0 {
        DistanceTier::Urban
    } else if km < 100.0 {
        DistanceTier::Regional
    } else if km <= 550.0 {
        DistanceTier::InterCity
    } else {
        DistanceTier::LongDistance
    }
}

fn tier_bounds(tier: DistanceTier) -> &'static [(f64, GradeLetter)] {
    match tier {
        DistanceTier::Urban => &[
            (4.0, GradeLetter::A),
            (7.0, GradeLetter::B),
            (10.0, GradeLetter::C),
            (15.0, GradeLetter::D),
        ],
        DistanceTier::Regional => &[
            (8.0, GradeLetter::A),
            (15.0, GradeLetter::B),
            (20.0, GradeLetter::C),
            (30.0, GradeLetter::D),
        ],
        DistanceTier::InterCity => &[
            (15.0, GradeLetter::A),
            (30.0, GradeLetter::B),
            (45.0, GradeLetter::C),
            (90.0, GradeLetter::D),
        ],
        DistanceTier::LongDistance => &[
            (30.0, GradeLetter::A),
            (60.0, GradeLetter::B),
            (90.0, GradeLetter::C),
            (180.0, GradeLetter::D),
        ],
    }
}

/// Maps effective headway (`h_eff` in minutes) to a base grade letter for `tier`.
/// Returns `GradeLetter::F` when `h_eff` is `None`, non-finite, or exceeds the `D` bound.
pub fn grade_for_h_eff(h_eff: Option<f64>, tier: DistanceTier) -> GradeLetter {
    let Some(v) = h_eff else {
        return GradeLetter::F;
    };
    if !v.is_finite() {
        return GradeLetter::F;
    }
    for &(limit, letter) in tier_bounds(tier) {
        if v <= limit + 1e-9 {
            return letter;
        }
    }
    GradeLetter::F
}

/// Formats a grade letter with optional `★` (24/7) qualifier, returning `Dash` when `count_raw == 0`.
pub fn format_display_grade(grade: GradeLetter, is_247: bool, count_raw: usize) -> DisplayGrade {
    if count_raw == 0 {
        return DisplayGrade::Dash;
    }
    match (grade, is_247) {
        (GradeLetter::A, true) => DisplayGrade::AStar,
        (GradeLetter::B, true) => DisplayGrade::BStar,
        (GradeLetter::C, true) => DisplayGrade::CStar,
        (GradeLetter::D, true) => DisplayGrade::DStar,
        (GradeLetter::F, true) => DisplayGrade::FStar,
        (GradeLetter::A, false) => DisplayGrade::A,
        (GradeLetter::B, false) => DisplayGrade::B,
        (GradeLetter::C, false) => DisplayGrade::C,
        (GradeLetter::D, false) => DisplayGrade::D,
        (GradeLetter::F, false) => DisplayGrade::F,
    }
}

/// Returns total ascending sort rank across all display grades (`A★` = `0` best, `—` = `10` worst).
pub fn display_grade_rank(grade: DisplayGrade) -> u8 {
    match grade {
        DisplayGrade::AStar => 0,
        DisplayGrade::A => 1,
        DisplayGrade::BStar => 2,
        DisplayGrade::B => 3,
        DisplayGrade::CStar => 4,
        DisplayGrade::C => 5,
        DisplayGrade::DStar => 6,
        DisplayGrade::D => 7,
        DisplayGrade::FStar => 8,
        DisplayGrade::F => 9,
        DisplayGrade::Dash => 10,
    }
}

/// Trait exposing optional effective headway for generic weekend day comparison.
pub trait HasHEff {
    fn h_eff(&self) -> Option<f64>;
}

impl HasHEff for crate::types::OdDayEvaluation {
    fn h_eff(&self) -> Option<f64> {
        self.h_eff
    }
}

/// Selects the worse (higher effective headway) of Saturday and Sunday evaluations.
/// Non-finite or `None` headways are treated as `+Infinity`; ties return `sat`.
/// Note: callers combining Saturday and Sunday into a headline weekend grade must
/// compute `is_247_weekend = sat.is_247 && sun.is_247` via [`format_weekend_grade`].
pub fn pick_worse_day<'a, T: HasHEff>(sat: &'a T, sun: &'a T) -> &'a T {
    let s_h = match sat.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    let u_h = match sun.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    if s_h >= u_h {
        sat
    } else {
        sun
    }
}

/// Formats weekend `(display_grade, is_247_weekend)` so a weekend `★` badge requires both
/// Saturday and Sunday to qualify as 24/7 service.
pub fn format_weekend_grade(
    wk_grade: GradeLetter,
    sat_is_247: bool,
    sun_is_247: bool,
    wk_count_raw: usize,
) -> (DisplayGrade, bool) {
    let is_247_weekend = sat_is_247 && sun_is_247;
    (
        format_display_grade(wk_grade, is_247_weekend, wk_count_raw),
        is_247_weekend,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_grade_rank_is_monotonic_with_247_tiers() {
        let order = [
            DisplayGrade::AStar,
            DisplayGrade::A,
            DisplayGrade::BStar,
            DisplayGrade::B,
            DisplayGrade::CStar,
            DisplayGrade::C,
            DisplayGrade::DStar,
            DisplayGrade::D,
            DisplayGrade::FStar,
            DisplayGrade::F,
            DisplayGrade::Dash,
        ];
        for pair in order.windows(2) {
            assert!(
                display_grade_rank(pair[0]) < display_grade_rank(pair[1]),
                "{:?} should rank strictly better than {:?}",
                pair[0],
                pair[1]
            );
        }
    }
}

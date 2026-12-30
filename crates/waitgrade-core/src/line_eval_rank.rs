//! Ranking, direction-selection, and median helpers for line and agency report evaluation.

use std::cmp::Ordering;

use crate::shard_eval::js_locale_cmp;
use crate::tiers::display_grade_rank;
use crate::types::{DisplayGrade, HeadwayMetrics};

pub(crate) fn cmp_metrics_worse_first(a: &HeadwayMetrics, b: &HeadwayMetrics) -> Ordering {
    display_grade_rank(b.display_grade, b.is_247)
        .cmp(&display_grade_rank(a.display_grade, a.is_247))
        .then_with(|| {
            let ah = a.h_eff.unwrap_or(f64::INFINITY);
            let bh = b.h_eff.unwrap_or(f64::INFINITY);
            bh.partial_cmp(&ah).unwrap_or(Ordering::Equal)
        })
        .then_with(|| a.count_raw.cmp(&b.count_raw))
}

pub(crate) struct DaySelection<'a> {
    pub(crate) metrics: &'a HeadwayMetrics,
    pub(crate) deps: &'a [f64],
    pub(crate) used_primary: bool,
}

pub(crate) fn select_stop_day<'a>(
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

pub(crate) fn cmp_grade_heff_worst_first(
    ga: DisplayGrade,
    a_247: bool,
    ha: Option<f64>,
    gb: DisplayGrade,
    b_247: bool,
    hb: Option<f64>,
) -> Ordering {
    display_grade_rank(gb, b_247)
        .cmp(&display_grade_rank(ga, a_247))
        .then_with(|| {
            let av = ha.unwrap_or(f64::INFINITY);
            let bv = hb.unwrap_or(f64::INFINITY);
            bv.partial_cmp(&av).unwrap_or(Ordering::Equal)
        })
}

pub(crate) fn pick_median_grade_pair(
    items: &[(DisplayGrade, bool, Option<f64>, &str)],
) -> (DisplayGrade, bool, Option<f64>) {
    if items.is_empty() {
        return (DisplayGrade::Dash, false, None);
    }
    let mut sorted = items.to_vec();
    sorted.sort_by(|a, b| {
        cmp_grade_heff_worst_first(a.0, a.1, a.2, b.0, b.1, b.2)
            .then_with(|| js_locale_cmp(a.3, b.3))
    });
    let mid = (sorted.len() - 1) / 2;
    (sorted[mid].0, sorted[mid].1, sorted[mid].2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmp_grade_heff_worst_first_ranks_non_247_worse_than_247_for_same_letter() {
        // Arrange
        let non_247 = (DisplayGrade::A, false, Some(3.0));
        let is_247 = (DisplayGrade::A, true, Some(3.5));

        // Act
        let cmp = cmp_grade_heff_worst_first(
            non_247.0, non_247.1, non_247.2, is_247.0, is_247.1, is_247.2,
        );

        // Assert
        assert_eq!(cmp, Ordering::Less);
    }

    #[test]
    fn cmp_grade_heff_worst_first_treats_none_h_eff_as_worse_than_finite() {
        // Arrange
        let missing = (DisplayGrade::B, false, None);
        let finite = (DisplayGrade::B, false, Some(12.0));

        // Act
        let cmp = cmp_grade_heff_worst_first(
            missing.0, missing.1, missing.2, finite.0, finite.1, finite.2,
        );

        // Assert
        assert_eq!(cmp, Ordering::Less);
    }

    #[test]
    fn pick_median_grade_pair_handles_empty_and_all_dash() {
        // Arrange
        let all_dash = [
            (DisplayGrade::Dash, false, None, "alpha"),
            (DisplayGrade::Dash, false, None, "beta"),
        ];

        // Act
        let empty_res = pick_median_grade_pair(&[]);
        let dash_res = pick_median_grade_pair(&all_dash);

        // Assert
        assert_eq!(empty_res, (DisplayGrade::Dash, false, None));
        assert_eq!(dash_res, (DisplayGrade::Dash, false, None));
    }

    #[test]
    fn pick_median_grade_pair_breaks_ties_using_247_and_conservative_lower_middle() {
        // Arrange
        let even_247_vs_plain = [
            (DisplayGrade::B, true, Some(5.0), "line-1"),
            (DisplayGrade::B, false, Some(5.0), "line-2"),
        ];
        let odd_with_none = [
            (DisplayGrade::A, true, Some(3.0), "line-a"),
            (DisplayGrade::C, false, None, "line-c-missing"),
            (DisplayGrade::C, false, Some(9.5), "line-c-finite"),
        ];

        // Act
        let even_median = pick_median_grade_pair(&even_247_vs_plain);
        let odd_median = pick_median_grade_pair(&odd_with_none);

        // Assert
        assert_eq!(even_median, (DisplayGrade::B, false, Some(5.0)));
        assert_eq!(odd_median, (DisplayGrade::C, false, Some(9.5)));
    }
}

//! Station summary metric selection from evaluated tier winners and destination rows.

use std::cmp::Ordering;

use waitgrade_core::headway::round_to;
use waitgrade_core::shard_eval::StationSummaryMetrics;
use waitgrade_core::tiers::display_grade_rank;
use waitgrade_core::types::{BestByTier, DisplayGrade, StationDestinationRow, TierWinner};

fn compare_grade_heff(
    wd_a: (DisplayGrade, bool, Option<f64>),
    we_a: (DisplayGrade, bool, Option<f64>),
    wd_b: (DisplayGrade, bool, Option<f64>),
    we_b: (DisplayGrade, bool, Option<f64>),
) -> Ordering {
    display_grade_rank(wd_a.0, wd_a.1)
        .cmp(&display_grade_rank(wd_b.0, wd_b.1))
        .then_with(|| display_grade_rank(we_a.0, we_a.1).cmp(&display_grade_rank(we_b.0, we_b.1)))
        .then_with(|| {
            wd_a.2
                .unwrap_or(f64::INFINITY)
                .partial_cmp(&wd_b.2.unwrap_or(f64::INFINITY))
                .unwrap_or(Ordering::Equal)
        })
        .then_with(|| {
            we_a.2
                .unwrap_or(f64::INFINITY)
                .partial_cmp(&we_b.2.unwrap_or(f64::INFINITY))
                .unwrap_or(Ordering::Equal)
        })
}

fn finish_metrics(
    wd: (DisplayGrade, bool, Option<f64>),
    we: (DisplayGrade, bool, Option<f64>),
) -> StationSummaryMetrics {
    StationSummaryMetrics {
        wd_grade: Some(wd.0),
        wd_247: wd.1,
        we_grade: Some(we.0),
        we_247: we.1,
        wd_h_eff: wd.2.filter(|v| v.is_finite()).map(|v| round_to(v, 1)),
        we_h_eff: we.2.filter(|v| v.is_finite()).map(|v| round_to(v, 1)),
    }
}

pub(crate) fn pick_summary_metrics_from_best_by_tier(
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
            compare_grade_heff(
                (a.wd_grade, a.wd_247, a.wd_h_eff),
                (a.we_grade, a.we_247, a.we_h_eff),
                (b.wd_grade, b.wd_247, b.wd_h_eff),
                (b.we_grade, b.we_247, b.we_h_eff),
            )
            .then_with(|| a.destination.cmp(&b.destination))
        });
        if let Some(top) = pool.first() {
            return finish_metrics(
                (top.wd_grade, top.wd_247, top.wd_h_eff),
                (top.we_grade, top.we_247, top.we_h_eff),
            );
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
            compare_grade_heff(
                (a.wd_grade, a.wd_247, a.wd_h_eff),
                (a.we_grade, a.we_247, a.we_h_eff),
                (b.wd_grade, b.wd_247, b.wd_h_eff),
                (b.we_grade, b.we_247, b.we_h_eff),
            )
            .then_with(|| a.dest_slug.cmp(&b.dest_slug))
        });
        if let Some(top) = pool.first() {
            return finish_metrics(
                (top.wd_grade, top.wd_247, top.wd_h_eff),
                (top.we_grade, top.we_247, top.we_h_eff),
            );
        }
    }

    StationSummaryMetrics::default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use waitgrade_core::types::{DistanceTier, ModeCode};

    fn winner(
        destination: &str,
        wd: (DisplayGrade, bool, Option<f64>),
        we: (DisplayGrade, bool, Option<f64>),
    ) -> TierWinner {
        TierWinner {
            route: "Test".to_string(),
            destination: destination.to_string(),
            mode: ModeCode::Rail,
            wd_grade: wd.0,
            wd_247: wd.1,
            wd_h_eff: wd.2,
            we_grade: we.0,
            we_247: we.1,
            we_h_eff: we.2,
        }
    }

    fn dest_row(
        dest_slug: &str,
        wd: (DisplayGrade, bool, Option<f64>),
        we: (DisplayGrade, bool, Option<f64>),
    ) -> StationDestinationRow {
        StationDestinationRow {
            dest_slug: dest_slug.to_string(),
            dest_name: dest_slug.to_string(),
            distance_km: 10.0,
            tier: DistanceTier::Urban,
            dur_min: Some(15),
            operator: "Test".to_string(),
            operator_slug: "test".to_string(),
            mode: ModeCode::Metro,
            route_label: None,
            note: None,
            wd_grade: wd.0,
            wd_247: wd.1,
            wd_h_eff: wd.2,
            we_grade: we.0,
            we_247: we.1,
            we_h_eff: we.2,
            sat_h_eff: we.2,
            sun_h_eff: we.2,
            wd_count: 10,
            we_count: 10,
            is_part_week: false,
            direct_wd_grade: None,
            direct_wd_247: false,
            direct_wd_h_eff: None,
            direct_we_grade: None,
            direct_we_247: false,
        }
    }

    #[test]
    fn prefers_247_tier_winner_over_non_247_of_same_grade() {
        // Arrange
        let best = BestByTier {
            urban: Some(winner(
                "Plain A",
                (DisplayGrade::A, false, Some(3.0)),
                (DisplayGrade::B, false, Some(6.0)),
            )),
            regional: Some(winner(
                "All-Day A",
                (DisplayGrade::A, true, Some(3.8)),
                (DisplayGrade::B, true, Some(6.5)),
            )),
            inter_city: None,
            long_distance: None,
        };

        // Act
        let m = pick_summary_metrics_from_best_by_tier(&best, &[]);

        // Assert
        assert_eq!(m.wd_grade, Some(DisplayGrade::A));
        assert!(m.wd_247);
        assert_eq!(m.we_grade, Some(DisplayGrade::B));
        assert!(m.we_247);
        assert_eq!(m.wd_h_eff, Some(3.8));
        assert_eq!(m.we_h_eff, Some(6.5));
    }

    #[test]
    fn falls_back_to_destination_rows_and_prefers_non_dash_and_we_247_tiebreak() {
        // Arrange
        let rows = vec![
            dest_row(
                "weekend-only",
                (DisplayGrade::Dash, false, None),
                (DisplayGrade::A, true, Some(3.0)),
            ),
            dest_row(
                "plain-b",
                (DisplayGrade::B, false, Some(6.0)),
                (DisplayGrade::C, false, Some(9.0)),
            ),
            dest_row(
                "247-we-b",
                (DisplayGrade::B, false, Some(6.0)),
                (DisplayGrade::C, true, Some(9.5)),
            ),
        ];

        // Act
        let m = pick_summary_metrics_from_best_by_tier(&BestByTier::default(), &rows);

        // Assert
        assert_eq!(m.wd_grade, Some(DisplayGrade::B));
        assert!(!m.wd_247);
        assert_eq!(m.we_grade, Some(DisplayGrade::C));
        assert!(m.we_247);
        assert_eq!(m.we_h_eff, Some(9.5));
    }

    #[test]
    fn returns_default_for_empty_and_preserves_dash_when_all_rows_are_dash() {
        // Arrange
        let all_dash = vec![dest_row(
            "inactive",
            (DisplayGrade::Dash, false, None),
            (DisplayGrade::Dash, false, None),
        )];

        // Act
        let empty = pick_summary_metrics_from_best_by_tier(&BestByTier::default(), &[]);
        let dash = pick_summary_metrics_from_best_by_tier(&BestByTier::default(), &all_dash);

        // Assert
        assert_eq!(empty, StationSummaryMetrics::default());
        assert_eq!(dash.wd_grade, Some(DisplayGrade::Dash));
        assert!(!dash.wd_247);
        assert_eq!(dash.we_grade, Some(DisplayGrade::Dash));
        assert!(!dash.we_247);
    }
}

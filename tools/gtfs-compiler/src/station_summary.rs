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

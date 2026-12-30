//! Shared multi-hop bypass and trip-candidate selection rules aligned with ADR 0013 §3.

use std::cmp::Ordering;

use crate::tiers::display_grade_rank;
use crate::transfer_policy::should_suppress_transfers_for_direct_dominance;
use crate::types::{DisplayGrade, TripSnapshot};

/// Effective-headway difference (minutes) within which two candidates are treated as tied.
/// Mirrors `HEFF_TIE_TOLERANCE_MIN` in `src/core/spec-constants.ts`.
pub const HEFF_TIE_TOLERANCE_MIN: f64 = 0.1;

/// Returns `true` only when direct-only service already achieves `A` with 24/7 coverage
/// on both weekdays and weekends, so running multi-hop search cannot improve either grade.
pub fn should_bypass_multihop(direct_candidate: &TripSnapshot) -> bool {
    let summary = &direct_candidate.direct_only_summary;
    summary.weekday_grade == DisplayGrade::A
        && summary.is_247_weekday
        && summary.weekend_grade == DisplayGrade::A
        && summary.is_247_weekend
}

fn candidate_uses_transfers(candidate: &TripSnapshot) -> bool {
    candidate.transfer_summary.is_some()
        || candidate.combined.weekday.transfer_kept > 0
        || candidate.combined.saturday.transfer_kept > 0
        || candidate.combined.sunday.transfer_kept > 0
}

fn compare_day_metric(
    candidate_grade: DisplayGrade,
    candidate_is_247: bool,
    candidate_heff: Option<f64>,
    incumbent_grade: DisplayGrade,
    incumbent_is_247: bool,
    incumbent_heff: Option<f64>,
    suppress_improvement: bool,
) -> Ordering {
    let candidate_rank = display_grade_rank(candidate_grade, candidate_is_247);
    let incumbent_rank = display_grade_rank(incumbent_grade, incumbent_is_247);
    if candidate_rank > incumbent_rank {
        return Ordering::Less;
    }
    if candidate_rank < incumbent_rank {
        return if suppress_improvement {
            Ordering::Equal
        } else {
            Ordering::Greater
        };
    }

    let candidate_norm = candidate_heff.filter(|v| v.is_finite());
    let incumbent_norm = incumbent_heff.filter(|v| v.is_finite());
    match (candidate_norm, incumbent_norm) {
        (None, None) => Ordering::Equal,
        (Some(_), None) => {
            if suppress_improvement {
                Ordering::Equal
            } else {
                Ordering::Greater
            }
        }
        (None, Some(_)) => Ordering::Less,
        (Some(candidate_val), Some(incumbent_val)) => {
            if candidate_val > incumbent_val + HEFF_TIE_TOLERANCE_MIN {
                Ordering::Less
            } else if candidate_val < incumbent_val - HEFF_TIE_TOLERANCE_MIN {
                if suppress_improvement {
                    Ordering::Equal
                } else {
                    Ordering::Greater
                }
            } else {
                Ordering::Equal
            }
        }
    }
}

/// Returns `true` when `candidate` should replace `incumbent` under ADR 0013 §3:
/// weekday is compared first, then weekend, then raw departure counts, while
/// suppressing marginal transfer improvements against dominant direct service.
pub fn is_better_trip_candidate(candidate: &TripSnapshot, incumbent: &TripSnapshot) -> bool {
    let uses_transfers = candidate_uses_transfers(candidate);
    let weekday_suppressed = uses_transfers
        && should_suppress_transfers_for_direct_dominance(
            incumbent.direct_only_summary.weekday_grade,
            incumbent.direct_only_summary.weekday_h_eff,
            candidate.combined.summary.weekday_h_eff,
        );
    let weekend_suppressed = uses_transfers
        && should_suppress_transfers_for_direct_dominance(
            incumbent.direct_only_summary.weekend_grade,
            incumbent.direct_only_summary.weekend_h_eff,
            candidate.combined.summary.weekend_h_eff,
        );

    let weekday_cmp = compare_day_metric(
        candidate.combined.summary.weekday_grade,
        candidate.combined.summary.is_247_weekday,
        candidate.combined.summary.weekday_h_eff,
        incumbent.combined.summary.weekday_grade,
        incumbent.combined.summary.is_247_weekday,
        incumbent.combined.summary.weekday_h_eff,
        weekday_suppressed,
    );
    if weekday_cmp != Ordering::Equal {
        return weekday_cmp == Ordering::Greater;
    }

    let weekend_cmp = compare_day_metric(
        candidate.combined.summary.weekend_grade,
        candidate.combined.summary.is_247_weekend,
        candidate.combined.summary.weekend_h_eff,
        incumbent.combined.summary.weekend_grade,
        incumbent.combined.summary.is_247_weekend,
        incumbent.combined.summary.weekend_h_eff,
        weekend_suppressed,
    );
    if weekend_cmp != Ordering::Equal {
        return weekend_cmp == Ordering::Greater;
    }

    if !weekday_suppressed
        && candidate.combined.weekday.count_raw != incumbent.combined.weekday.count_raw
    {
        return candidate.combined.weekday.count_raw > incumbent.combined.weekday.count_raw;
    }

    if !weekend_suppressed {
        let candidate_weekend_count =
            candidate.combined.saturday.count_raw + candidate.combined.sunday.count_raw;
        let incumbent_weekend_count =
            incumbent.combined.saturday.count_raw + incumbent.combined.sunday.count_raw;
        if candidate_weekend_count != incumbent_weekend_count {
            return candidate_weekend_count > incumbent_weekend_count;
        }
    }

    false
}

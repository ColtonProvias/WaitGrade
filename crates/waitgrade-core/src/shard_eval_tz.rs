//! Timezone shift helpers for shard-pair evaluation windows.

use crate::headway::round_to;
use crate::shard_eval::ShardPairDayData;

#[inline]
pub(crate) fn shift_dep_arr_min(dep_min: f64, arr_min: f64, delta_min: f64) -> (f64, f64) {
    if delta_min.abs() < 0.5 {
        return (dep_min, arr_min);
    }
    let dur = arr_min - dep_min;
    let mut dep = round_to(dep_min + delta_min, 1);
    if dep < 0.0 {
        dep += 1440.0;
    } else if delta_min > 0.0 && dep >= 1440.0 {
        dep -= 1440.0;
    }
    let arr = round_to(dep + dur, 1);
    (dep, arr)
}

pub(crate) fn shift_shard_pair_day_tz(day: &mut ShardPairDayData, delta_min: f64) {
    if delta_min.abs() < 0.5 {
        return;
    }
    for it in &mut day.direct_itins {
        let (dep, arr) = shift_dep_arr_min(it.dep_min, it.arr_min, delta_min);
        it.dep_min = dep;
        it.arr_min = arr;
    }
    for it in &mut day.transfer_itins {
        let (dep, arr) = shift_dep_arr_min(it.dep_min, it.arr_min, delta_min);
        it.dep_min = dep;
        it.arr_min = arr;
    }
    for tr in &mut day.transfer_traces {
        let (dep, arr) = shift_dep_arr_min(tr.dep_min, tr.arr_min, delta_min);
        tr.dep_min = dep;
        tr.arr_min = arr;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shard_eval::SameFeedTransferTrace;
    use crate::types::{DisplayGrade, GradeLetter, Itinerary, OdDayEvaluation};
    use indexmap::IndexSet;

    fn empty_eval() -> OdDayEvaluation {
        OdDayEvaluation {
            count_raw: 0,
            count_active: 0,
            t_fast_min: 0.0,
            w_min: 0.0,
            m_min: 0.0,
            h_eff: None,
            sum_sq_min2: None,
            grade: GradeLetter::F,
            display_grade: DisplayGrade::Dash,
            is_247: false,
            max_raw_gap_min: 0.0,
            excised_window: None,
            departures_mod1440: Vec::new(),
            min_dur_min: None,
            median_dur_min: None,
            direct_kept: 0,
            transfer_kept: 0,
            overtaken_dropped: 0,
            dur_cap_dropped: 0,
        }
    }

    #[test]
    fn shift_dep_arr_min_is_noop_when_delta_below_half_minute() {
        // Arrange
        let (dep, arr) = (480.25, 515.75);

        // Act
        let shifted = shift_dep_arr_min(dep, arr, 0.4);

        // Assert
        assert_eq!(shifted, (dep, arr));
    }

    #[test]
    fn shift_dep_arr_min_wraps_negative_and_positive_midnight_preserving_duration() {
        // Arrange / Act
        let wrapped_neg = shift_dep_arr_min(15.0, 45.0, -60.0);
        let wrapped_pos = shift_dep_arr_min(1410.0, 1450.0, 60.0);
        let normal = shift_dep_arr_min(600.0, 642.5, -120.0);

        // Assert
        assert_eq!(wrapped_neg, (1395.0, 1425.0));
        assert_eq!(wrapped_pos, (30.0, 70.0));
        assert_eq!(normal, (480.0, 522.5));
    }

    #[test]
    fn shift_shard_pair_day_tz_shifts_all_itineraries_and_traces() {
        // Arrange
        let mut day = ShardPairDayData {
            direct_itins: vec![Itinerary {
                dep_min: 600.0,
                arr_min: 630.0,
                is_direct: true,
                route_idx: Some(1),
                service_tier: None,
                transfer_penalty_min: None,
            }],
            transfer_itins: vec![Itinerary {
                dep_min: 10.0,
                arr_min: 55.0,
                is_direct: false,
                route_idx: Some(2),
                service_tier: None,
                transfer_penalty_min: Some(5.0),
            }],
            transfer_traces: vec![SameFeedTransferTrace {
                dep_min: 1420.0,
                arr_min: 1460.0,
                transfer_penalty_min: 4.0,
                o_stop_idx: 0,
                hub_idx: 1,
                d_stop_idx: 2,
                r1_idx: 1,
                r2_idx: 2,
                ride1_min: 15,
                wait_min: 5,
                ride2_min: 20,
                hub_pen_min: 4,
            }],
            eval_with_transfers: empty_eval(),
            eval_direct_only: empty_eval(),
            used_route_indices: IndexSet::new(),
        };

        // Act
        shift_shard_pair_day_tz(&mut day, -60.0);

        // Assert
        assert_eq!(day.direct_itins[0].dep_min, 540.0);
        assert_eq!(day.direct_itins[0].arr_min, 570.0);
        assert_eq!(day.transfer_itins[0].dep_min, 1390.0);
        assert_eq!(day.transfer_itins[0].arr_min, 1435.0);
        assert_eq!(day.transfer_traces[0].dep_min, 1360.0);
        assert_eq!(day.transfer_traces[0].arr_min, 1400.0);
    }

    #[test]
    fn shift_shard_pair_day_tz_skips_mutation_when_delta_is_sub_minute() {
        // Arrange
        let mut day = ShardPairDayData {
            direct_itins: vec![Itinerary {
                dep_min: 600.0,
                arr_min: 630.0,
                is_direct: true,
                route_idx: Some(1),
                service_tier: None,
                transfer_penalty_min: None,
            }],
            transfer_itins: Vec::new(),
            transfer_traces: Vec::new(),
            eval_with_transfers: empty_eval(),
            eval_direct_only: empty_eval(),
            used_route_indices: IndexSet::new(),
        };

        // Act
        shift_shard_pair_day_tz(&mut day, 0.25);

        // Assert
        assert_eq!(day.direct_itins[0].dep_min, 600.0);
        assert_eq!(day.direct_itins[0].arr_min, 630.0);
    }
}

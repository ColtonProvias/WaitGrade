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

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use indexmap::{IndexMap, IndexSet};

use crate::headway::{
    compute_h_eff, compute_weekday_periods, haversine_km, js_round, mod1440, round_to,
};
use crate::pareto::{build_od_summary, filter_and_score_itineraries};
use crate::service_lines::normalized_service_from_record;
use crate::shard_io::{
    shard_stop_indices, DayKind, LoadedShard, ShardView, SAME_ARR_OFFSET_SENTINEL,
    STOP_FLAG_NO_DROPOFF, STOP_FLAG_NO_PICKUP,
};
use crate::tiers::{
    compute_best_by_tier, display_grade_rank, format_weekend_grade, pick_worse_day, slugify_city,
    tier_for_distance,
};
use crate::transfer_policy::{
    effective_board_buffer_min, missed_connection_risk_tenths,
    should_suppress_transfers_for_direct_dominance, ServiceClass,
};
use crate::types::{
    BranchPosition, DisplayGrade, DistanceTier, Itinerary, JourneyLeg, JourneyTransfer, ModeCode,
    OdDayEvaluation, OdSummary, ServiceTierEvaluation, SourceKind, StationDestinationRow,
    StationHubSnapshot, StationImportanceMeta, StationServiceBranch, StationServiceLine,
    StationServiceSummary, TransferKind, TransferSummary, TripSnapshot,
};

pub const DEFAULT_TRANSFER_UPGRADE_LIMIT: usize = 12;

#[inline]
fn same_feed_transfer_window(shard: &LoadedShard, tier: DistanceTier) -> (f64, f64) {
    let cls = match shard.default_service_class {
        crate::types::DefaultServiceClass::Urban => ServiceClass::Urban,
        crate::types::DefaultServiceClass::Regional => ServiceClass::Regional,
        crate::types::DefaultServiceClass::Intercity => ServiceClass::InterCity,
        crate::types::DefaultServiceClass::LongDistance => ServiceClass::LongDistance,
        crate::types::DefaultServiceClass::Auto => match tier {
            DistanceTier::Urban => ServiceClass::Urban,
            DistanceTier::Regional => ServiceClass::Regional,
            DistanceTier::InterCity => ServiceClass::InterCity,
            DistanceTier::LongDistance => ServiceClass::LongDistance,
        },
    };
    let min_buf = effective_board_buffer_min(
        cls,
        true,
        shard.transfer_class,
        shard.transfer_class,
        shard.min_guaranteed_conn_min,
        shard.min_guaranteed_conn_min,
        0,
    );
    (min_buf, min_buf + cls.max_slack_min())
}

#[inline]
fn shift_dep_arr_min(dep_min: f64, arr_min: f64, delta_min: f64) -> (f64, f64) {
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

fn shift_shard_pair_day_tz(day: &mut ShardPairDayData, delta_min: f64) {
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

#[derive(Clone, Debug)]
pub struct SameFeedTransferTrace {
    pub dep_min: f64,
    pub arr_min: f64,
    pub transfer_penalty_min: f64,
    pub o_stop_idx: usize,
    pub hub_idx: usize,
    pub d_stop_idx: usize,
    pub r1_idx: u16,
    pub r2_idx: u16,
    pub ride1_min: u16,
    pub wait_min: u16,
    pub ride2_min: u16,
    pub hub_pen_min: u8,
}

#[derive(Clone, Debug)]
pub struct LegGradeInfo {
    pub from_stop_slug: Option<String>,
    pub to_stop_slug: Option<String>,
    pub wd_grade: DisplayGrade,
    pub we_grade: DisplayGrade,
    pub wd_h_eff: Option<f64>,
    pub we_h_eff: Option<f64>,
    pub tier: DistanceTier,
    pub distance_km: f64,
}

pub struct ShardPairDayData {
    pub direct_itins: Vec<Itinerary>,
    pub transfer_itins: Vec<Itinerary>,
    pub transfer_traces: Vec<SameFeedTransferTrace>,
    pub eval_with_transfers: OdDayEvaluation,
    pub eval_direct_only: OdDayEvaluation,
    pub used_route_indices: IndexSet<u16>,
}

pub struct ShardPairEvalResult {
    pub distance_km: f64,
    pub distance_source: &'static str,
    pub tier: DistanceTier,
    pub weekday: ShardPairDayData,
    pub saturday: ShardPairDayData,
    pub sunday: ShardPairDayData,
    pub summary: OdSummary,
    pub used_route_indices: IndexSet<u16>,
}

#[inline]
pub(crate) fn js_locale_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars();
    let mut ib = b.chars();
    let mut first_case_diff: Option<Ordering> = None;
    loop {
        match (ia.next(), ib.next()) {
            (None, None) => return first_case_diff.unwrap_or(Ordering::Equal),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ca), Some(cb)) => {
                let la = ca.to_lowercase();
                let lb = cb.to_lowercase();
                let base = la.cmp(lb);
                if base != Ordering::Equal {
                    return base;
                }
                if first_case_diff.is_none() && ca != cb {
                    // ICU default collation places lowercase before uppercase when base matches.
                    let ord = match (ca.is_lowercase(), cb.is_lowercase()) {
                        (true, false) => Ordering::Less,
                        (false, true) => Ordering::Greater,
                        _ => ca.cmp(&cb),
                    };
                    first_case_diff = Some(ord);
                }
            }
        }
    }
}

#[inline]
fn float_desc_cmp(b: f64, a: f64) -> Ordering {
    if b == a {
        Ordering::Equal
    } else if b > a {
        Ordering::Greater
    } else {
        Ordering::Less
    }
}

fn collect_pattern_stop_positions(
    view: &ShardView<'_>,
    pat_idx: usize,
    orig_set: &HashSet<usize>,
    dest_set: &HashSet<usize>,
) -> (Vec<usize>, Vec<usize>) {
    let (p_start, p_end) = view.pattern_range(pat_idx);
    let pat_len = (p_end - p_start) as usize;
    let mut orig_positions = Vec::new();
    let mut dest_positions = Vec::new();
    for pos in 0..pat_len {
        let s_idx = view.pattern_stop(p_start, pos);
        let flags = view.pattern_stop_flags(p_start, pos);
        if orig_set.contains(&s_idx) && (flags & STOP_FLAG_NO_PICKUP) == 0 {
            orig_positions.push(pos);
        }
        if dest_set.contains(&s_idx) && (flags & STOP_FLAG_NO_DROPOFF) == 0 {
            dest_positions.push(pos);
        }
    }
    (orig_positions, dest_positions)
}

#[allow(clippy::too_many_arguments)]
fn eval_shard_day(
    shard: &LoadedShard,
    view: &ShardView<'_>,
    day: DayKind,
    orig_set: &HashSet<usize>,
    dest_set: &HashSet<usize>,
    orig_pats: &[usize],
    dest_pats: &[usize],
    orig_dest_positions: &HashMap<usize, (Vec<usize>, Vec<usize>)>,
    tier: DistanceTier,
    allow_transfers: bool,
    disable_transfer_penalty: bool,
) -> ShardPairDayData {
    let derived = &shard.derived;
    let mut direct_itins = Vec::new();
    let mut transfer_itins = Vec::new();
    let mut transfer_traces = Vec::new();
    let mut used_route_indices = IndexSet::<u16>::new();
    let mut direct_min_arr_by_dep = HashMap::<i32, i32>::new();
    let mut direct_limit_by_seg = HashMap::<(usize, usize), usize>::new();
    let mut min_direct_dur = f64::INFINITY;

    for &p_idx in orig_pats {
        let Some((orig_positions, dest_positions)) = orig_dest_positions.get(&p_idx) else {
            continue;
        };
        if orig_positions.is_empty() || dest_positions.is_empty() {
            continue;
        }
        let trip_indices = derived.trips_for_pat(day, p_idx);
        if trip_indices.is_empty() {
            continue;
        }
        let (p_start, p_end) = view.pattern_range(p_idx);
        let pat_len = (p_end - p_start) as usize;

        let mut direct_segs = Vec::<(usize, usize)>::new();
        for m in 0..orig_positions.len() {
            let o_pos = orig_positions[m];
            let next_o_pos = orig_positions.get(m + 1).copied().unwrap_or(pat_len);
            if let Some(&d_pos) = dest_positions
                .iter()
                .find(|&&dp| dp > o_pos && dp < next_o_pos)
            {
                direct_segs.push((o_pos, d_pos));
            }
        }
        if direct_segs.is_empty() {
            continue;
        }

        for &(o_pos, d_pos) in &direct_segs {
            let mut seg_has_direct = false;
            for &t_i in trip_indices {
                let trip = view.day_trip(day, t_i);
                let r_idx = trip.get_route_idx();
                let t0_t = trip.get_t0_tenths();
                let dep_off_idx = trip.get_dep_offset_idx();
                let raw_arr_idx = trip.get_arr_offset_idx();
                let arr_off_idx = if raw_arr_idx == SAME_ARR_OFFSET_SENTINEL {
                    dep_off_idx
                } else {
                    raw_arr_idx
                };

                let dep_t = t0_t + view.offset_tenths(dep_off_idx, o_pos);
                let arr_t = t0_t + view.offset_tenths(arr_off_idx, d_pos);
                if arr_t > dep_t {
                    seg_has_direct = true;
                    let dep = dep_t as f64 / 10.0;
                    let arr = arr_t as f64 / 10.0;
                    let dur = arr - dep;
                    if dur < min_direct_dur {
                        min_direct_dur = dur;
                    }
                    let route = view.route(r_idx);
                    let tier_slug = route
                        .get_tier_slug()
                        .ok()
                        .and_then(|s| s.to_str().ok())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    direct_itins.push(Itinerary {
                        dep_min: dep,
                        arr_min: arr,
                        is_direct: true,
                        route_idx: Some(r_idx),
                        service_tier: tier_slug,
                        transfer_penalty_min: None,
                    });
                    let prev = direct_min_arr_by_dep.entry(dep_t).or_insert(arr_t);
                    if arr_t < *prev {
                        *prev = arr_t;
                    }
                    used_route_indices.insert(r_idx);
                }
            }
            if seg_has_direct {
                direct_limit_by_seg.insert((p_idx, o_pos), d_pos);
            }
        }
    }

    let max_xfer_dur = if min_direct_dur.is_finite() {
        (1.25 * min_direct_dur).max(min_direct_dur + 10.0) + 1e-6
    } else {
        f64::INFINITY
    };
    let has_finite_cap = max_xfer_dur.is_finite();
    let (min_buf, max_wait) = same_feed_transfer_window(shard, tier);

    if allow_transfers && !orig_pats.is_empty() && !dest_pats.is_empty() {
        struct OrigSlotMeta {
            h: usize,
            o_pos: usize,
            j: usize,
            min_dur1: f64,
            max_rem_direct: f64,
        }
        struct DestSlotMeta {
            h: usize,
            j: usize,
            d_pos: usize,
        }

        let get_unique_off_pairs = |trip_indices: &[u32]| -> Vec<(u32, u32)> {
            let mut seen = HashSet::<u64>::new();
            let mut pairs = Vec::new();
            for &t_i in trip_indices {
                let trip = view.day_trip(day, t_i);
                let dep_idx = trip.get_dep_offset_idx();
                let raw_arr = trip.get_arr_offset_idx();
                let arr_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                    dep_idx
                } else {
                    raw_arr
                };
                let key = ((dep_idx as u64) << 32) | (arr_idx as u64);
                if seen.insert(key) {
                    pairs.push((dep_idx, arr_idx));
                }
            }
            pairs
        };

        let mut min_leg1_by_hub = HashMap::<usize, f64>::new();
        let mut orig_pat_slots = IndexMap::<usize, Vec<OrigSlotMeta>>::new();

        for &p_idx in orig_pats {
            let Some((orig_positions, _)) = orig_dest_positions.get(&p_idx) else {
                continue;
            };
            if orig_positions.is_empty() {
                continue;
            }
            let trip_indices = derived.trips_for_pat(day, p_idx);
            if trip_indices.is_empty() {
                continue;
            }
            let off_pairs = get_unique_off_pairs(trip_indices);
            if off_pairs.is_empty() {
                continue;
            }

            let (p_start, p_end) = view.pattern_range(p_idx);
            let pat_len = (p_end - p_start) as usize;
            let mut slots = Vec::new();

            for m in 0..orig_positions.len() {
                let o_pos = orig_positions[m];
                let next_o_pos = orig_positions.get(m + 1).copied().unwrap_or(pat_len);
                let d_pos_direct = direct_limit_by_seg.get(&(p_idx, o_pos)).copied();
                let stop_limit = d_pos_direct.unwrap_or(next_o_pos);
                let mut seen_stop = HashSet::<usize>::new();

                for j in (o_pos + 1)..stop_limit {
                    if (view.pattern_stop_flags(p_start, j) & STOP_FLAG_NO_DROPOFF) != 0 {
                        continue;
                    }
                    let h = view.pattern_stop(p_start, j);
                    if dest_set.contains(&h) || orig_set.contains(&h) || !seen_stop.insert(h) {
                        continue;
                    }
                    let mut min_dur1 = f64::INFINITY;
                    let mut max_rem = if d_pos_direct.is_some() {
                        f64::NEG_INFINITY
                    } else {
                        f64::INFINITY
                    };
                    for &(dep_idx, arr_idx) in &off_pairs {
                        let d1 = (view.offset_tenths(arr_idx, j)
                            - view.offset_tenths(dep_idx, o_pos))
                            as f64
                            / 10.0;
                        if d1 >= 0.0 && d1 < min_dur1 {
                            min_dur1 = d1;
                        }
                        if let Some(d_dir) = d_pos_direct {
                            let rem = (view.offset_tenths(arr_idx, d_dir)
                                - view.offset_tenths(arr_idx, j))
                                as f64
                                / 10.0;
                            if rem > max_rem {
                                max_rem = rem;
                            }
                        }
                    }
                    if !min_dur1.is_finite() {
                        continue;
                    }
                    if has_finite_cap && min_dur1 + 2.0 > max_xfer_dur + 0.2 {
                        continue;
                    }
                    slots.push(OrigSlotMeta {
                        h,
                        o_pos,
                        j,
                        min_dur1,
                        max_rem_direct: max_rem,
                    });
                    let prev = min_leg1_by_hub.entry(h).or_insert(min_dur1);
                    if min_dur1 < *prev {
                        *prev = min_dur1;
                    }
                }
            }
            if !slots.is_empty() {
                orig_pat_slots.insert(p_idx, slots);
            }
        }

        let mut min_leg2_by_hub = HashMap::<usize, f64>::new();
        let mut dest_pat_slots = IndexMap::<usize, Vec<DestSlotMeta>>::new();

        if !min_leg1_by_hub.is_empty() {
            for &p_idx in dest_pats {
                let Some((_, dest_positions)) = orig_dest_positions.get(&p_idx) else {
                    continue;
                };
                if dest_positions.is_empty() {
                    continue;
                }
                let trip_indices = derived.trips_for_pat(day, p_idx);
                if trip_indices.is_empty() {
                    continue;
                }
                let (p_start, _) = view.pattern_range(p_idx);
                let mut raw_slots = Vec::new();
                for m in 0..dest_positions.len() {
                    let d_pos = dest_positions[m];
                    let seg_start = if m == 0 { 0 } else { dest_positions[m - 1] + 1 };
                    let mut seen_hub_in_seg = HashSet::<usize>::new();
                    for j in seg_start..d_pos {
                        if (view.pattern_stop_flags(p_start, j) & STOP_FLAG_NO_PICKUP) != 0 {
                            continue;
                        }
                        let h = view.pattern_stop(p_start, j);
                        if orig_set.contains(&h)
                            || dest_set.contains(&h)
                            || !min_leg1_by_hub.contains_key(&h)
                            || !seen_hub_in_seg.insert(h)
                        {
                            continue;
                        }
                        raw_slots.push((h, j, d_pos));
                    }
                }
                if raw_slots.is_empty() {
                    continue;
                }
                let off_pairs = get_unique_off_pairs(trip_indices);
                if off_pairs.is_empty() {
                    continue;
                }
                let mut valid_slots = Vec::new();
                for (h, j, d_pos) in raw_slots {
                    let mut min_dur2 = f64::INFINITY;
                    for &(dep_idx, arr_idx) in &off_pairs {
                        let d2 = (view.offset_tenths(arr_idx, d_pos)
                            - view.offset_tenths(dep_idx, j))
                            as f64
                            / 10.0;
                        if d2 >= 0.0 && d2 < min_dur2 {
                            min_dur2 = d2;
                        }
                    }
                    if !min_dur2.is_finite() {
                        continue;
                    }
                    if has_finite_cap {
                        if let Some(&min_l1) = min_leg1_by_hub.get(&h) {
                            if min_l1 + 2.0 + min_dur2 > max_xfer_dur + 0.2 {
                                continue;
                            }
                        }
                    }
                    valid_slots.push(DestSlotMeta { h, j, d_pos });
                    let prev = min_leg2_by_hub.entry(h).or_insert(min_dur2);
                    if min_dur2 < *prev {
                        *prev = min_dur2;
                    }
                }
                if !valid_slots.is_empty() {
                    dest_pat_slots.insert(p_idx, valid_slots);
                }
            }
        }

        let mut candidate_hub_min_leg2 = HashMap::<usize, f64>::new();
        for (&h, &min_l2) in &min_leg2_by_hub {
            if let Some(&min_l1) = min_leg1_by_hub.get(&h) {
                if !has_finite_cap || min_l1 + 2.0 + min_l2 <= max_xfer_dur + 0.2 {
                    candidate_hub_min_leg2.insert(h, min_l2);
                }
            }
        }

        if !candidate_hub_min_leg2.is_empty() {
            #[derive(Clone, Copy)]
            struct Leg1 {
                dep_o_t: i32,
                dep_o: f64,
                arr_h: f64,
                r_idx: u16,
                p_idx: usize,
                t_pos: usize,
                o_stop_idx: usize,
            }
            #[derive(Clone, Copy)]
            struct Leg2 {
                dep_h: f64,
                arr_d: f64,
                r_idx: u16,
                p_idx: usize,
                t_pos: usize,
                d_stop_idx: usize,
            }

            let mut leg1_by_hub = IndexMap::<usize, Vec<Leg1>>::new();
            let mut leg2_by_hub = IndexMap::<usize, Vec<Leg2>>::new();

            for (&p_idx, slots) in &orig_pat_slots {
                let (p_start, _) = view.pattern_range(p_idx);
                let trip_indices = derived.trips_for_pat(day, p_idx);
                let mut hub_slots = Vec::new();
                for slot in slots {
                    let Some(&min_leg2) = candidate_hub_min_leg2.get(&slot.h) else {
                        continue;
                    };
                    if has_finite_cap && slot.min_dur1 + min_buf + min_leg2 > max_xfer_dur + 0.2 {
                        continue;
                    }
                    let hub_pen = if disable_transfer_penalty {
                        0.0
                    } else {
                        shard.derived.hub_transfer_penalty[slot.h] as f64
                    };
                    if slot.max_rem_direct.is_finite()
                        && slot.max_rem_direct + 0.2 <= min_buf + min_leg2 + hub_pen
                    {
                        continue;
                    }
                    let o_stop_idx = view.pattern_stop(p_start, slot.o_pos);
                    hub_slots.push((slot.h, slot.o_pos, o_stop_idx, slot.j, min_leg2, hub_pen));
                }
                if hub_slots.is_empty() {
                    continue;
                }

                for (t_pos, &t_i) in trip_indices.iter().enumerate() {
                    let trip = view.day_trip(day, t_i);
                    let r_idx = trip.get_route_idx();
                    let t0_t = trip.get_t0_tenths();
                    let dep_off_idx = trip.get_dep_offset_idx();
                    let raw_arr = trip.get_arr_offset_idx();
                    let arr_off_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                        dep_off_idx
                    } else {
                        raw_arr
                    };

                    for &(h, o_pos, o_stop_idx, j, min_leg2, hub_pen) in &hub_slots {
                        let dep_o_t = t0_t + view.offset_tenths(dep_off_idx, o_pos);
                        let dep_o = dep_o_t as f64 / 10.0;
                        let direct_arr = direct_min_arr_by_dep
                            .get(&dep_o_t)
                            .map(|&a| a as f64 / 10.0);
                        let arr_h_t = t0_t + view.offset_tenths(arr_off_idx, j);
                        let arr_h = arr_h_t as f64 / 10.0;
                        if has_finite_cap
                            && (arr_h - dep_o) + min_buf + min_leg2 - 0.2 > max_xfer_dur
                        {
                            continue;
                        }
                        if let Some(d_arr) = direct_arr {
                            if arr_h + min_buf + min_leg2 + hub_pen - 0.2 >= d_arr {
                                continue;
                            }
                        }
                        leg1_by_hub.entry(h).or_default().push(Leg1 {
                            dep_o_t,
                            dep_o,
                            arr_h,
                            r_idx,
                            p_idx,
                            t_pos,
                            o_stop_idx,
                        });
                    }
                }
            }

            if !leg1_by_hub.is_empty() {
                for (&p_idx, slots) in &dest_pat_slots {
                    let (p_start, _) = view.pattern_range(p_idx);
                    let trip_indices = derived.trips_for_pat(day, p_idx);
                    let mut hub_slots = Vec::new();
                    for slot in slots {
                        if !leg1_by_hub.contains_key(&slot.h) {
                            continue;
                        }
                        if let Some(&min_l1) = min_leg1_by_hub.get(&slot.h) {
                            let d_stop_idx = view.pattern_stop(p_start, slot.d_pos);
                            hub_slots.push((slot.h, slot.j, slot.d_pos, d_stop_idx, min_l1));
                        }
                    }
                    if hub_slots.is_empty() {
                        continue;
                    }

                    for (t_pos, &t_i) in trip_indices.iter().enumerate() {
                        let trip = view.day_trip(day, t_i);
                        let r_idx = trip.get_route_idx();
                        let t0_t = trip.get_t0_tenths();
                        let dep_off_idx = trip.get_dep_offset_idx();
                        let raw_arr = trip.get_arr_offset_idx();
                        let arr_off_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                            dep_off_idx
                        } else {
                            raw_arr
                        };

                        for &(h, j, d_pos, d_stop_idx, min_leg1) in &hub_slots {
                            let arr_d =
                                (t0_t + view.offset_tenths(arr_off_idx, d_pos)) as f64 / 10.0;
                            let dep_h = (t0_t + view.offset_tenths(dep_off_idx, j)) as f64 / 10.0;
                            if has_finite_cap
                                && min_leg1 + 2.0 + (arr_d - dep_h) - 0.2 > max_xfer_dur
                            {
                                continue;
                            }
                            let entries = leg2_by_hub.entry(h).or_default();
                            entries.push(Leg2 {
                                dep_h,
                                arr_d,
                                r_idx,
                                p_idx,
                                t_pos,
                                d_stop_idx,
                            });
                            if (0.0..(max_wait + 120.0)).contains(&dep_h) {
                                entries.push(Leg2 {
                                    dep_h: round_to(dep_h + 1440.0, 1),
                                    arr_d: round_to(arr_d + 1440.0, 1),
                                    r_idx,
                                    p_idx,
                                    t_pos,
                                    d_stop_idx,
                                });
                            }
                        }
                    }
                }
            }

            struct BestXfer {
                dep_o: f64,
                arr_min: f64,
                eff_arr: f64,
                transfer_penalty_min: f64,
                r1_idx: u16,
                r2_idx: u16,
                o_stop_idx: usize,
                hub_idx: usize,
                d_stop_idx: usize,
                arr_h: f64,
                dep_h: f64,
                hub_pen_min: u8,
            }
            let mut best_xfer_by_dep = IndexMap::<i32, BestXfer>::new();

            for (hub_idx, mut leg1s) in leg1_by_hub {
                let Some(leg2s_raw) = leg2_by_hub.get_mut(&hub_idx) else {
                    continue;
                };
                if leg2s_raw.is_empty() {
                    continue;
                }
                leg1s.sort_by(|a, b| a.arr_h.partial_cmp(&b.arr_h).unwrap_or(Ordering::Equal));
                leg2s_raw.sort_by(|a, b| a.dep_h.partial_cmp(&b.dep_h).unwrap_or(Ordering::Equal));
                let Some(&min_leg2) = candidate_hub_min_leg2.get(&hub_idx) else {
                    continue;
                };

                let mut k0 = 0usize;
                let hub_pen_u8 = if disable_transfer_penalty {
                    0
                } else {
                    shard.derived.hub_transfer_penalty[hub_idx]
                };
                let hub_pen = hub_pen_u8 as f64;
                for l1 in leg1s {
                    let existing = best_xfer_by_dep.get(&l1.dep_o_t);
                    let (cur_best_eff, cur_best_arr, cur_is_direct) = match existing {
                        Some(r) => (r.eff_arr, r.arr_min, false),
                        None => match direct_min_arr_by_dep.get(&l1.dep_o_t) {
                            Some(&a) => {
                                let d = a as f64 / 10.0;
                                (d, d, true)
                            }
                            None => (f64::INFINITY, f64::INFINITY, false),
                        },
                    };
                    if has_finite_cap
                        && (l1.arr_h - l1.dep_o) + min_buf + min_leg2 - 0.2 > max_xfer_dur
                    {
                        continue;
                    }
                    if l1.arr_h + min_buf + min_leg2 + hub_pen - 0.2 >= cur_best_eff {
                        continue;
                    }
                    let min_dep = l1.arr_h + min_buf;
                    while k0 < leg2s_raw.len() && leg2s_raw[k0].dep_h < min_dep {
                        k0 += 1;
                    }
                    let max_dep = l1.arr_h + max_wait;
                    let mut best_eff = cur_best_eff;
                    let mut best_arr = cur_best_arr;
                    let mut best_is_direct = cur_is_direct;
                    let mut k = k0;
                    while k < leg2s_raw.len() && leg2s_raw[k].dep_h <= max_dep {
                        let l2 = leg2s_raw[k];
                        if !(l1.p_idx == l2.p_idx && l1.t_pos == l2.t_pos)
                            && l2.arr_d > l1.dep_o
                            && (l2.arr_d - l1.dep_o) <= max_xfer_dur
                        {
                            let wait_m = (l2.dep_h - l1.arr_h).max(0.0);
                            let h_next = leg2s_raw
                                .get(k + 1)
                                .map(|n| n.dep_h - l2.dep_h)
                                .filter(|&g| g > 0.0);
                            let risk_m = if disable_transfer_penalty {
                                0.0
                            } else {
                                missed_connection_risk_tenths(wait_m, h_next, false) as f64 / 10.0
                            };
                            let pen_m = hub_pen + risk_m;
                            let cand_eff = l2.arr_d + pen_m;
                            let is_better = if best_is_direct {
                                cand_eff < best_eff - 1e-9
                            } else {
                                cand_eff < best_eff - 1e-9
                                    || ((cand_eff - best_eff).abs() <= 1e-9
                                        && l2.arr_d < best_arr - 1e-9)
                            };
                            if is_better {
                                best_eff = cand_eff;
                                best_arr = l2.arr_d;
                                best_is_direct = false;
                                best_xfer_by_dep.insert(
                                    l1.dep_o_t,
                                    BestXfer {
                                        dep_o: l1.dep_o,
                                        arr_min: l2.arr_d,
                                        eff_arr: cand_eff,
                                        transfer_penalty_min: pen_m,
                                        r1_idx: l1.r_idx,
                                        r2_idx: l2.r_idx,
                                        o_stop_idx: l1.o_stop_idx,
                                        hub_idx,
                                        d_stop_idx: l2.d_stop_idx,
                                        arr_h: l1.arr_h,
                                        dep_h: l2.dep_h,
                                        hub_pen_min: hub_pen_u8,
                                    },
                                );
                            }
                        }
                        k += 1;
                    }
                }
            }

            for (_, rec) in best_xfer_by_dep {
                let route1 = view.route(rec.r1_idx);
                let tier_slug = route1
                    .get_tier_slug()
                    .ok()
                    .and_then(|s| s.to_str().ok())
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                transfer_itins.push(Itinerary {
                    dep_min: rec.dep_o,
                    arr_min: rec.arr_min,
                    is_direct: false,
                    route_idx: Some(rec.r1_idx),
                    service_tier: tier_slug,
                    transfer_penalty_min: Some(rec.transfer_penalty_min),
                });
                transfer_traces.push(SameFeedTransferTrace {
                    dep_min: rec.dep_o,
                    arr_min: rec.arr_min,
                    transfer_penalty_min: rec.transfer_penalty_min,
                    o_stop_idx: rec.o_stop_idx,
                    hub_idx: rec.hub_idx,
                    d_stop_idx: rec.d_stop_idx,
                    r1_idx: rec.r1_idx,
                    r2_idx: rec.r2_idx,
                    ride1_min: js_round((rec.arr_h - rec.dep_o).max(0.0)) as u16,
                    wait_min: js_round((rec.dep_h - rec.arr_h).max(0.0)) as u16,
                    ride2_min: js_round((rec.arr_min - rec.dep_h).max(0.0)) as u16,
                    hub_pen_min: rec.hub_pen_min,
                });
                used_route_indices.insert(rec.r1_idx);
                used_route_indices.insert(rec.r2_idx);
            }
        }
    }

    let (eval_direct_only, _) = filter_and_score_itineraries(&direct_itins, tier);
    let eval_with_transfers = if allow_transfers && !transfer_itins.is_empty() {
        let mut combined = Vec::with_capacity(direct_itins.len() + transfer_itins.len());
        combined.extend(direct_itins.iter().cloned());
        combined.extend(transfer_itins.iter().cloned());
        filter_and_score_itineraries(&combined, tier).0
    } else {
        eval_direct_only.clone()
    };

    ShardPairDayData {
        direct_itins,
        transfer_itins,
        transfer_traces,
        eval_with_transfers,
        eval_direct_only,
        used_route_indices,
    }
}

pub fn evaluate_pair_from_shard(
    shard: &LoadedShard,
    orig_stop_ids: &[String],
    dest_stop_ids: &[String],
    allow_transfers_override: Option<bool>,
) -> Option<ShardPairEvalResult> {
    evaluate_pair_from_shard_with_options(
        shard,
        orig_stop_ids,
        dest_stop_ids,
        allow_transfers_override,
        false,
    )
}

pub fn evaluate_pair_from_shard_with_options(
    shard: &LoadedShard,
    orig_stop_ids: &[String],
    dest_stop_ids: &[String],
    allow_transfers_override: Option<bool>,
    disable_transfer_penalty: bool,
) -> Option<ShardPairEvalResult> {
    let orig_idxs = shard_stop_indices(shard, orig_stop_ids);
    let orig_set: HashSet<usize> = orig_idxs.iter().copied().collect();
    let dest_idxs: Vec<usize> = shard_stop_indices(shard, dest_stop_ids)
        .into_iter()
        .filter(|idx| !orig_set.contains(idx))
        .collect();
    if orig_idxs.is_empty() || dest_idxs.is_empty() {
        return None;
    }
    let dest_set: HashSet<usize> = dest_idxs.iter().copied().collect();

    shard.with_view(|view| {
        let mut min_raw_km = f64::INFINITY;
        for &oi in &orig_idxs {
            let (o_lat, o_lon) = (view.stop_lat(oi), view.stop_lon(oi));
            for &di in &dest_idxs {
                let km = haversine_km(o_lat, o_lon, view.stop_lat(di), view.stop_lon(di));
                if km < min_raw_km {
                    min_raw_km = km;
                }
            }
        }
        let distance_km = round_to(1.2 * min_raw_km, 1);
        let tier = tier_for_distance(distance_km);
        let allow_xfer = allow_transfers_override.unwrap_or(shard.allow_transfers);

        let mut orig_pats = Vec::new();
        let mut orig_pat_seen = HashSet::new();
        for &oi in &orig_idxs {
            for &p_idx in &shard.derived.patterns_by_stop[oi] {
                if orig_pat_seen.insert(p_idx) {
                    orig_pats.push(p_idx);
                }
            }
        }

        let mut dest_pats = Vec::new();
        let mut dest_pat_seen = HashSet::new();
        for &di in &dest_idxs {
            for &p_idx in &shard.derived.patterns_by_stop[di] {
                if dest_pat_seen.insert(p_idx) {
                    dest_pats.push(p_idx);
                }
            }
        }

        let mut orig_dest_positions = HashMap::new();
        for &p_idx in orig_pats.iter().chain(dest_pats.iter()) {
            orig_dest_positions.entry(p_idx).or_insert_with(|| {
                collect_pattern_stop_positions(view, p_idx, &orig_set, &dest_set)
            });
        }

        let weekday = eval_shard_day(
            shard,
            view,
            DayKind::Weekday,
            &orig_set,
            &dest_set,
            &orig_pats,
            &dest_pats,
            &orig_dest_positions,
            tier,
            allow_xfer,
            disable_transfer_penalty,
        );
        let saturday = eval_shard_day(
            shard,
            view,
            DayKind::Saturday,
            &orig_set,
            &dest_set,
            &orig_pats,
            &dest_pats,
            &orig_dest_positions,
            tier,
            allow_xfer,
            disable_transfer_penalty,
        );
        let sunday = eval_shard_day(
            shard,
            view,
            DayKind::Sunday,
            &orig_set,
            &dest_set,
            &orig_pats,
            &dest_pats,
            &orig_dest_positions,
            tier,
            allow_xfer,
            disable_transfer_penalty,
        );

        let mut used_route_indices = IndexSet::new();
        used_route_indices.extend(weekday.used_route_indices.iter().copied());
        used_route_indices.extend(saturday.used_route_indices.iter().copied());
        used_route_indices.extend(sunday.used_route_indices.iter().copied());

        let summary = build_od_summary(
            &weekday.eval_with_transfers,
            &saturday.eval_with_transfers,
            &sunday.eval_with_transfers,
            Some(&weekday.eval_direct_only),
            Some(&saturday.eval_direct_only),
            Some(&sunday.eval_direct_only),
        );

        Some(ShardPairEvalResult {
            distance_km,
            distance_source: "1.2x_haversine",
            tier,
            weekday,
            saturday,
            sunday,
            summary,
            used_route_indices,
        })
    })
}

pub fn evaluate_leg_direct_grade(
    shard: &LoadedShard,
    from_local_stop_idx: usize,
    to_local_stop_idx: usize,
) -> Option<LegGradeInfo> {
    if from_local_stop_idx == to_local_stop_idx {
        return None;
    }
    let (from_ids, from_slug, to_ids, to_slug) = shard.with_view(|view| {
        let s1 = view.stop(from_local_stop_idx);
        let s2 = view.stop(to_local_stop_idx);
        let id1 = s1
            .get_id()
            .ok()
            .and_then(|t| t.to_str().ok())
            .unwrap_or("")
            .to_string();
        let slug1 = s1
            .get_slug()
            .ok()
            .and_then(|t| t.to_str().ok())
            .unwrap_or("")
            .to_string();
        let id2 = s2
            .get_id()
            .ok()
            .and_then(|t| t.to_str().ok())
            .unwrap_or("")
            .to_string();
        let slug2 = s2
            .get_slug()
            .ok()
            .and_then(|t| t.to_str().ok())
            .unwrap_or("")
            .to_string();

        let collect_for_slug = |slug: &str, fallback_id: String| -> Vec<String> {
            if slug.is_empty() {
                return if fallback_id.is_empty() {
                    Vec::new()
                } else {
                    vec![fallback_id]
                };
            }
            let n_stops = view.num_stops();
            let mut ids = Vec::new();
            for idx in 0..n_stops {
                let st = view.stop(idx);
                if st
                    .get_slug()
                    .ok()
                    .and_then(|t| t.to_str().ok())
                    .is_some_and(|s| s == slug)
                {
                    if let Some(id) = st.get_id().ok().and_then(|t| t.to_str().ok()) {
                        if !id.is_empty() {
                            ids.push(id.to_string());
                        }
                    }
                }
            }
            if ids.is_empty() && !fallback_id.is_empty() {
                ids.push(fallback_id);
            }
            ids
        };

        (
            collect_for_slug(&slug1, id1),
            slug1,
            collect_for_slug(&slug2, id2),
            slug2,
        )
    });

    if from_ids.is_empty() || to_ids.is_empty() {
        return None;
    }

    let res = evaluate_pair_from_shard(shard, &from_ids, &to_ids, Some(false))?;
    let total = res.weekday.eval_direct_only.count_raw
        + res.saturday.eval_direct_only.count_raw
        + res.sunday.eval_direct_only.count_raw;
    if total == 0 {
        return None;
    }

    Some(LegGradeInfo {
        from_stop_slug: if from_slug.is_empty() {
            None
        } else {
            Some(from_slug)
        },
        to_stop_slug: if to_slug.is_empty() {
            None
        } else {
            Some(to_slug)
        },
        wd_grade: res.summary.weekday_grade,
        we_grade: res.summary.weekend_grade,
        wd_h_eff: res.summary.weekday_h_eff,
        we_h_eff: res.summary.weekend_h_eff,
        tier: res.tier,
        distance_km: res.distance_km,
    })
}

pub struct TripShardEntry<'a> {
    pub shard: &'a LoadedShard,
    pub orig_stop_ids: Vec<String>,
    pub dest_stop_ids: Vec<String>,
}

pub fn evaluate_trip_across_shards(
    origin_code: Option<&str>,
    origin_slug: &str,
    origin_name: &str,
    dest_code: Option<&str>,
    dest_slug: &str,
    dest_name: &str,
    shard_entries: &[TripShardEntry<'_>],
) -> Option<TripSnapshot> {
    struct EvalItem<'a> {
        shard: &'a LoadedShard,
        res: ShardPairEvalResult,
    }

    let mut evals = Vec::new();
    let mut origin_tz_opt: Option<(i16, bool)> = None;
    for entry in shard_entries {
        let Some(res) = evaluate_pair_from_shard(
            entry.shard,
            &entry.orig_stop_ids,
            &entry.dest_stop_ids,
            None,
        ) else {
            continue;
        };
        let total_count = res.weekday.eval_with_transfers.count_raw
            + res.saturday.eval_with_transfers.count_raw
            + res.sunday.eval_with_transfers.count_raw;
        if total_count == 0 {
            continue;
        }
        let is_multi_tz = entry.shard.is_multi_timezone;
        let orig_idxs = shard_stop_indices(entry.shard, &entry.orig_stop_ids);
        let stop_tz = entry.shard.resolve_stops_tz_offset_min(&orig_idxs);
        let replace_tz = match origin_tz_opt {
            None => true,
            Some((_, prev_multi_tz)) => prev_multi_tz && !is_multi_tz,
        };
        if replace_tz {
            origin_tz_opt = Some((stop_tz, is_multi_tz));
        }
        evals.push(EvalItem {
            shard: entry.shard,
            res,
        });
    }

    if evals.is_empty() {
        return None;
    }

    let origin_tz = origin_tz_opt.map(|(tz, _)| tz).unwrap_or(0);
    for item in &mut evals {
        let delta_min = (origin_tz - item.shard.effective_tz_offset_min()) as f64;
        if delta_min.abs() >= 0.5 {
            shift_shard_pair_day_tz(&mut item.res.weekday, delta_min);
            shift_shard_pair_day_tz(&mut item.res.saturday, delta_min);
            shift_shard_pair_day_tz(&mut item.res.sunday, delta_min);
        }
    }

    let sum_dist: f64 = evals.iter().map(|e| e.res.distance_km).sum();
    let distance_km = round_to(sum_dist / evals.len() as f64, 1);
    let tier = tier_for_distance(distance_km);

    let pool_day = |pick: fn(&ShardPairEvalResult) -> &ShardPairDayData| -> (OdDayEvaluation, OdDayEvaluation, Vec<Itinerary>) {
        let mut dir = Vec::new();
        let mut all = Vec::new();
        for e in &evals {
            let d = pick(&e.res);
            dir.extend(d.direct_itins.iter().cloned());
            all.extend(d.direct_itins.iter().cloned());
            all.extend(d.transfer_itins.iter().cloned());
        }
        let (m_dir, _) = filter_and_score_itineraries(&dir, tier);
        let (m_all, kept_all) = filter_and_score_itineraries(&all, tier);
        (m_dir, m_all, kept_all)
    };

    let (wd_dir, mut wd_xfer, mut wd_kept) = pool_day(|r| &r.weekday);
    let (sat_dir, mut sat_xfer, mut sat_kept) = pool_day(|r| &r.saturday);
    let (sun_dir, mut sun_xfer, mut sun_kept) = pool_day(|r| &r.sunday);
    if should_suppress_transfers_for_direct_dominance(
        wd_dir.display_grade,
        wd_dir.h_eff,
        wd_xfer.h_eff,
    ) {
        wd_xfer = wd_dir.clone();
        sat_xfer = sat_dir.clone();
        sun_xfer = sun_dir.clone();
        wd_kept.retain(|it| it.is_direct);
        sat_kept.retain(|it| it.is_direct);
        sun_kept.retain(|it| it.is_direct);
    }
    let comb_summary = build_od_summary(
        &wd_xfer,
        &sat_xfer,
        &sun_xfer,
        Some(&wd_dir),
        Some(&sat_dir),
        Some(&sun_dir),
    );

    let has_kept_transfers =
        wd_xfer.transfer_kept > 0 || sat_xfer.transfer_kept > 0 || sun_xfer.transfer_kept > 0;
    let has_kept_direct =
        wd_xfer.direct_kept > 0 || sat_xfer.direct_kept > 0 || sun_xfer.direct_kept > 0;
    let tagline = if evals.len() > 1 {
        let names: Vec<&str> = evals.iter().map(|e| e.shard.name.as_str()).collect();
        format!("Combined ({})", names.join(" + "))
    } else if has_kept_transfers && has_kept_direct {
        format!("{} · direct + timed transfer", evals[0].shard.name)
    } else if has_kept_transfers {
        format!("{} · timed transfer", evals[0].shard.name)
    } else {
        format!("{} · direct service", evals[0].shard.name)
    };

    let combined = ServiceTierEvaluation {
        slug: "combined".to_string(),
        name: "Best route".to_string(),
        tagline,
        badge_note: None,
        summary: comb_summary,
        weekday: wd_xfer.clone(),
        saturday: sat_xfer.clone(),
        sunday: sun_xfer.clone(),
        weekday_periods: Some(compute_weekday_periods(&wd_xfer.departures_mod1440, tier)),
    };

    let score_direct_subset = |wd: &[Itinerary],
                               sat: &[Itinerary],
                               sun: &[Itinerary]|
     -> (ServiceTierEvaluation, usize) {
        let weekday = filter_and_score_itineraries(wd, tier).0;
        let saturday = filter_and_score_itineraries(sat, tier).0;
        let sunday = filter_and_score_itineraries(sun, tier).0;
        let total_count = weekday.count_raw + saturday.count_raw + sunday.count_raw;
        let summary = build_od_summary(
            &weekday,
            &saturday,
            &sunday,
            Some(&weekday),
            Some(&saturday),
            Some(&sunday),
        );
        let weekday_periods = Some(compute_weekday_periods(&weekday.departures_mod1440, tier));
        (
            ServiceTierEvaluation {
                slug: String::new(),
                name: String::new(),
                tagline: String::new(),
                badge_note: None,
                summary,
                weekday,
                saturday,
                sunday,
                weekday_periods,
            },
            total_count,
        )
    };

    let score_full_day = |d: &ShardPairDayData| -> (OdDayEvaluation, OdDayEvaluation) {
        let dir_eval = filter_and_score_itineraries(&d.direct_itins, tier).0;
        let all_eval = if !d.transfer_itins.is_empty() {
            let mut all = Vec::with_capacity(d.direct_itins.len() + d.transfer_itins.len());
            all.extend(d.direct_itins.iter().cloned());
            all.extend(d.transfer_itins.iter().cloned());
            filter_and_score_itineraries(&all, tier).0
        } else {
            dir_eval.clone()
        };
        (dir_eval, all_eval)
    };

    let mut tiers = Vec::new();
    for item in &evals {
        let shard = item.shard;
        let res = &item.res;

        shard.with_view(|view| {
            struct TierBucket {
                name: String,
                tagline: String,
                route_idxs: HashSet<u16>,
            }
            let mut tier_buckets = IndexMap::<String, TierBucket>::new();

            for &r_idx in &res.used_route_indices {
                let route = view.route(r_idx);
                let Some(ts) = route
                    .get_tier_slug()
                    .ok()
                    .and_then(|s| s.to_str().ok())
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let tname = route
                    .get_tier_name()
                    .ok()
                    .and_then(|s| s.to_str().ok())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(ts);
                let ttag = route
                    .get_tier_tagline()
                    .ok()
                    .and_then(|s| s.to_str().ok())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&shard.name);
                let b = tier_buckets
                    .entry(ts.to_string())
                    .or_insert_with(|| TierBucket {
                        name: tname.to_string(),
                        tagline: ttag.to_string(),
                        route_idxs: HashSet::new(),
                    });
                b.route_idxs.insert(r_idx);
            }

            if tier_buckets.len() >= 2 {
                for (slug, b) in tier_buckets {
                    let wd_sub: Vec<Itinerary> = res
                        .weekday
                        .direct_itins
                        .iter()
                        .filter(|it| it.route_idx.is_some_and(|r| b.route_idxs.contains(&r)))
                        .cloned()
                        .collect();
                    let sat_sub: Vec<Itinerary> = res
                        .saturday
                        .direct_itins
                        .iter()
                        .filter(|it| it.route_idx.is_some_and(|r| b.route_idxs.contains(&r)))
                        .cloned()
                        .collect();
                    let sun_sub: Vec<Itinerary> = res
                        .sunday
                        .direct_itins
                        .iter()
                        .filter(|it| it.route_idx.is_some_and(|r| b.route_idxs.contains(&r)))
                        .cloned()
                        .collect();
                    let (mut ev, total) = score_direct_subset(&wd_sub, &sat_sub, &sun_sub);
                    if total == 0 {
                        continue;
                    }
                    ev.slug = slug;
                    ev.name = b.name;
                    ev.tagline = b.tagline;
                    tiers.push(ev);
                }
            } else if evals.len() > 1 {
                let (wd_dir_i, wd_all_i) = score_full_day(&res.weekday);
                let (sat_dir_i, sat_all_i) = score_full_day(&res.saturday);
                let (sun_dir_i, sun_all_i) = score_full_day(&res.sunday);
                let item_summary = build_od_summary(
                    &wd_all_i,
                    &sat_all_i,
                    &sun_all_i,
                    Some(&wd_dir_i),
                    Some(&sat_dir_i),
                    Some(&sun_dir_i),
                );
                let wd_count_raw = wd_all_i.count_raw;
                let weekday_periods =
                    Some(compute_weekday_periods(&wd_all_i.departures_mod1440, tier));
                tiers.push(ServiceTierEvaluation {
                    slug: shard.feed_id.clone(),
                    name: shard.name.clone(),
                    tagline: format!("{wd_count_raw} WD · {}", shard.default_mode.as_str()),
                    badge_note: None,
                    summary: item_summary,
                    weekday: wd_all_i,
                    saturday: sat_all_i,
                    sunday: sun_all_i,
                    weekday_periods,
                });
            } else {
                struct SvcAcc {
                    norm: crate::service_lines::NormalizedFeedService,
                    weekday: Vec<Itinerary>,
                    saturday: Vec<Itinerary>,
                    sunday: Vec<Itinerary>,
                }
                let mut svc_buckets = IndexMap::<String, SvcAcc>::new();
                let mut norm_cache =
                    HashMap::<u16, crate::service_lines::NormalizedFeedService>::new();

                let mut collect_day = |dk: DayKind, itins: &[Itinerary]| {
                    for it in itins {
                        let Some(r_idx) = it.route_idx else {
                            continue;
                        };
                        let norm = norm_cache
                            .entry(r_idx)
                            .or_insert_with(|| {
                                let route = view.route(r_idx);
                                normalized_service_from_record(
                                    route.get_id().unwrap().to_str().unwrap(),
                                    route.get_short_name().unwrap().to_str().unwrap(),
                                    route.get_long_name().unwrap().to_str().unwrap(),
                                    route
                                        .get_service_key()
                                        .ok()
                                        .and_then(|t| t.to_str().ok())
                                        .unwrap_or(""),
                                    route
                                        .get_display_short_name()
                                        .ok()
                                        .and_then(|t| t.to_str().ok())
                                        .unwrap_or(""),
                                    route
                                        .get_display_long_name()
                                        .ok()
                                        .and_then(|t| t.to_str().ok())
                                        .unwrap_or(""),
                                    route
                                        .get_color()
                                        .ok()
                                        .and_then(|t| t.to_str().ok())
                                        .unwrap_or(""),
                                    route
                                        .get_text_color()
                                        .ok()
                                        .and_then(|t| t.to_str().ok())
                                        .unwrap_or(""),
                                    route.get_sort_rank(),
                                )
                            })
                            .clone();
                        let acc = svc_buckets
                            .entry(norm.key.clone())
                            .or_insert_with(|| SvcAcc {
                                norm,
                                weekday: Vec::new(),
                                saturday: Vec::new(),
                                sunday: Vec::new(),
                            });
                        match dk {
                            DayKind::Weekday => acc.weekday.push(it.clone()),
                            DayKind::Saturday => acc.saturday.push(it.clone()),
                            DayKind::Sunday => acc.sunday.push(it.clone()),
                        }
                    }
                };
                collect_day(DayKind::Weekday, &res.weekday.direct_itins);
                collect_day(DayKind::Saturday, &res.saturday.direct_itins);
                collect_day(DayKind::Sunday, &res.sunday.direct_itins);

                let mut candidates: Vec<SvcAcc> = svc_buckets
                    .into_values()
                    .filter(|b| b.weekday.len() + b.saturday.len() + b.sunday.len() > 0)
                    .collect();
                if candidates.len() >= 2 {
                    candidates.sort_by(|a, b| {
                        b.weekday
                            .len()
                            .cmp(&a.weekday.len())
                            .then_with(|| a.norm.sort_rank.cmp(&b.norm.sort_rank))
                            .then_with(|| js_locale_cmp(&a.norm.short_name, &b.norm.short_name))
                            .then_with(|| js_locale_cmp(&a.norm.key, &b.norm.key))
                    });
                    for b in candidates.into_iter().take(8) {
                        let (mut ev, total) =
                            score_direct_subset(&b.weekday, &b.saturday, &b.sunday);
                        if total == 0 {
                            continue;
                        }
                        let safe_key = sanitize_lower_alnum_dash(&b.norm.key);
                        ev.slug = format!("svc-{safe_key}");
                        ev.tagline = match &b.norm.long_name {
                            Some(ln) if ln != &b.norm.short_name => {
                                format!("{} · {ln}", shard.name)
                            }
                            _ => format!("{} · direct service", shard.name),
                        };
                        ev.name = b.norm.short_name;
                        tiers.push(ev);
                    }
                }
            }
        });
    }

    let mut operators = Vec::new();
    let mut seen_op = HashSet::new();
    let mut modes = Vec::new();
    let mut seen_mode = HashSet::new();
    for e in &evals {
        if seen_op.insert(e.shard.name.as_str()) {
            operators.push(e.shard.name.clone());
        }
        if seen_mode.insert(e.shard.default_mode) {
            modes.push(e.shard.default_mode);
        }
    }

    let fastest_dur_min = wd_xfer
        .min_dur_min
        .or(sat_xfer.min_dur_min)
        .or(sun_xfer.min_dur_min);
    let median_dur_min = wd_xfer
        .median_dur_min
        .or(sat_xfer.median_dur_min)
        .or(sun_xfer.median_dur_min);

    let direct_only_summary = build_od_summary(
        &wd_dir,
        &sat_dir,
        &sun_dir,
        Some(&wd_dir),
        Some(&sat_dir),
        Some(&sun_dir),
    );

    let (rep_kept, rep_day_idx) = if wd_kept.iter().any(|it| !it.is_direct) {
        (&wd_kept, 0usize)
    } else if sat_kept.iter().any(|it| !it.is_direct) {
        (&sat_kept, 1usize)
    } else if sun_kept.iter().any(|it| !it.is_direct) {
        (&sun_kept, 2usize)
    } else if !wd_kept.is_empty() {
        (&wd_kept, 0usize)
    } else if !sat_kept.is_empty() {
        (&sat_kept, 1usize)
    } else {
        (&sun_kept, 2usize)
    };
    let direct_cnt = rep_kept.iter().filter(|it| it.is_direct).count();
    let xfer_cnt = rep_kept.len().saturating_sub(direct_cnt);

    let transfer_summary = if xfer_cnt > 0 {
        fn pick_traces<'a>(
            item: &'a EvalItem<'_>,
            rep_day_idx: usize,
        ) -> &'a [SameFeedTransferTrace] {
            match rep_day_idx {
                0 => &item.res.weekday.transfer_traces,
                1 => &item.res.saturday.transfer_traces,
                _ => &item.res.sunday.transfer_traces,
            }
        }

        struct Matched<'a> {
            eval_idx: usize,
            trace: &'a SameFeedTransferTrace,
            hub_name: String,
            orig_name: String,
            dest_name: String,
            svc1: String,
            mode1: ModeCode,
            svc2: String,
            mode2: ModeCode,
        }

        let mut matched = Vec::<Matched<'_>>::new();
        let mut hub_counts = HashMap::<String, usize>::new();

        for kp in rep_kept.iter().filter(|it| !it.is_direct) {
            let pen = kp.transfer_penalty_min.unwrap_or(0.0);
            let mut found: Option<(usize, &SameFeedTransferTrace)> = None;
            for (ei, item) in evals.iter().enumerate() {
                if let Some(tr) = pick_traces(item, rep_day_idx).iter().find(|t| {
                    (t.dep_min - kp.dep_min).abs() <= 1e-4
                        && (t.arr_min - kp.arr_min).abs() <= 1e-4
                        && (t.transfer_penalty_min - pen).abs() <= 1e-4
                }) {
                    found = Some((ei, tr));
                    break;
                }
            }
            let Some((ei, tr)) = found else {
                continue;
            };
            let shard = evals[ei].shard;
            let (hub_name, orig_name, dest_name, svc1, mode1, svc2, mode2) =
                shard.with_view(|view| {
                    let s_name = |idx: usize| -> String {
                        view.stop(idx)
                            .get_name()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("")
                            .to_string()
                    };
                    let r_meta = |r_idx: u16| -> (String, ModeCode) {
                        let r = view.route(r_idx);
                        let rid = r.get_id().ok().and_then(|s| s.to_str().ok()).unwrap_or("");
                        let rs = r
                            .get_short_name()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let rl = r
                            .get_long_name()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let skey = r
                            .get_service_key()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let dsn = r
                            .get_display_short_name()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let dln = r
                            .get_display_long_name()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let color = r
                            .get_color()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let text_color = r
                            .get_text_color()
                            .ok()
                            .and_then(|s| s.to_str().ok())
                            .unwrap_or("");
                        let norm = normalized_service_from_record(
                            rid,
                            rs,
                            rl,
                            skey,
                            dsn,
                            dln,
                            color,
                            text_color,
                            r.get_sort_rank(),
                        );
                        let m = r
                            .get_mode()
                            .map(ModeCode::from_capnp)
                            .unwrap_or(shard.default_mode);
                        (norm.short_name, m)
                    };
                    let (sv1, m1) = r_meta(tr.r1_idx);
                    let (sv2, m2) = r_meta(tr.r2_idx);
                    (
                        s_name(tr.hub_idx),
                        s_name(tr.o_stop_idx),
                        s_name(tr.d_stop_idx),
                        sv1,
                        m1,
                        sv2,
                        m2,
                    )
                });
            *hub_counts.entry(hub_name.clone()).or_insert(0) += 1;
            matched.push(Matched {
                eval_idx: ei,
                trace: tr,
                hub_name,
                orig_name,
                dest_name,
                svc1,
                mode1,
                svc2,
                mode2,
            });
        }

        let mut hubs_sorted: Vec<(String, usize)> = hub_counts.into_iter().collect();
        hubs_sorted.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| js_locale_cmp(&a.0, &b.0)));
        let transfer_hubs: Vec<String> = hubs_sorted.into_iter().take(3).map(|(h, _)| h).collect();

        let target_med = median_dur_min.unwrap_or_else(|| fastest_dur_min.unwrap_or(0.0));
        let mut group_counts = HashMap::<(usize, usize, String, String), usize>::new();
        for m in &matched {
            *group_counts
                .entry((m.eval_idx, m.trace.hub_idx, m.svc1.clone(), m.svc2.clone()))
                .or_insert(0) += 1;
        }

        matched
            .iter()
            .max_by(|a, b| {
                let ca = group_counts
                    .get(&(a.eval_idx, a.trace.hub_idx, a.svc1.clone(), a.svc2.clone()))
                    .copied()
                    .unwrap_or(0);
                let cb = group_counts
                    .get(&(b.eval_idx, b.trace.hub_idx, b.svc1.clone(), b.svc2.clone()))
                    .copied()
                    .unwrap_or(0);
                let da = ((a.trace.arr_min - a.trace.dep_min) - target_med).abs();
                let db = ((b.trace.arr_min - b.trace.dep_min) - target_med).abs();
                let mid_a = (mod1440(a.trace.dep_min) - 720.0).abs();
                let mid_b = (mod1440(b.trace.dep_min) - 720.0).abs();
                ca.cmp(&cb)
                    .then_with(|| db.partial_cmp(&da).unwrap_or(Ordering::Equal))
                    .then_with(|| mid_b.partial_cmp(&mid_a).unwrap_or(Ordering::Equal))
            })
            .map(|rep| {
                let shard = evals[rep.eval_idx].shard;
                let tr = rep.trace;
                let g1 = evaluate_leg_direct_grade(shard, tr.o_stop_idx, tr.hub_idx);
                let g2 = evaluate_leg_direct_grade(shard, tr.hub_idx, tr.d_stop_idx);

                let leg1 = JourneyLeg {
                    feed_id: shard.feed_id.clone(),
                    operator: shard.name.clone(),
                    service_name: rep.svc1.clone(),
                    mode: rep.mode1,
                    from_stop_name: rep.orig_name.clone(),
                    to_stop_name: rep.hub_name.clone(),
                    from_stop_slug: g1.as_ref().and_then(|g| g.from_stop_slug.clone()),
                    to_stop_slug: g1.as_ref().and_then(|g| g.to_stop_slug.clone()),
                    ride_min_typical: Some(tr.ride1_min),
                    wd_grade: g1.as_ref().map(|g| g.wd_grade),
                    we_grade: g1.as_ref().map(|g| g.we_grade),
                    wd_h_eff: g1.as_ref().and_then(|g| g.wd_h_eff),
                    we_h_eff: g1.as_ref().and_then(|g| g.we_h_eff),
                    tier: g1.as_ref().map(|g| g.tier),
                    distance_km: g1.as_ref().map(|g| g.distance_km),
                    transfer_after: Some(JourneyTransfer {
                        at_stop_name: rep.hub_name.clone(),
                        to_stop_name: None,
                        at_stop_slug: g1.as_ref().and_then(|g| g.to_stop_slug.clone()),
                        to_stop_slug: None,
                        walk_min: 0,
                        kind: Some(TransferKind::InStation),
                        wait_min_typical: tr.wait_min,
                        penalty_min: Some(tr.hub_pen_min),
                        label: None,
                    }),
                };

                let leg2 = JourneyLeg {
                    feed_id: shard.feed_id.clone(),
                    operator: shard.name.clone(),
                    service_name: rep.svc2.clone(),
                    mode: rep.mode2,
                    from_stop_name: rep.hub_name.clone(),
                    to_stop_name: rep.dest_name.clone(),
                    from_stop_slug: g2.as_ref().and_then(|g| g.from_stop_slug.clone()),
                    to_stop_slug: g2.as_ref().and_then(|g| g.to_stop_slug.clone()),
                    ride_min_typical: Some(tr.ride2_min),
                    wd_grade: g2.as_ref().map(|g| g.wd_grade),
                    we_grade: g2.as_ref().map(|g| g.we_grade),
                    wd_h_eff: g2.as_ref().and_then(|g| g.wd_h_eff),
                    we_h_eff: g2.as_ref().and_then(|g| g.we_h_eff),
                    tier: g2.as_ref().map(|g| g.tier),
                    distance_km: g2.as_ref().map(|g| g.distance_km),
                    transfer_after: None,
                };

                let hub_desc = if transfer_hubs.len() <= 1 {
                    format!("at {}", rep.hub_name)
                } else {
                    format!("via {}", transfer_hubs.join(", "))
                };
                let (day_ctx, dir_tag, dir_grade, dir_wait_opt) = match rep_day_idx {
                    0 => (
                        "weekday",
                        "WD",
                        direct_only_summary.weekday_grade.as_str(),
                        direct_only_summary.weekday_h_eff,
                    ),
                    1 => (
                        "Saturday",
                        "WE",
                        direct_only_summary.weekend_grade.as_str(),
                        direct_only_summary.weekend_h_eff,
                    ),
                    _ => (
                        "Sunday",
                        "WE",
                        direct_only_summary.weekend_grade.as_str(),
                        direct_only_summary.weekend_h_eff,
                    ),
                };
                let mix_desc = if direct_cnt > 0 {
                    let dir_wait = dir_wait_opt
                        .map(|h| format!(" · {:.1}m", h))
                        .unwrap_or_default();
                    format!(
                        "{direct_cnt} direct + {xfer_cnt} 1-transfer {day_ctx} departures (direct alone: {dir_tag} {dir_grade}{dir_wait})"
                    )
                } else {
                    format!(
                        "{xfer_cnt} timed 1-transfer {day_ctx} departures (no direct service)"
                    )
                };
                let pen_desc = if tr.hub_pen_min > 0 {
                    format!("+{}m station transfer penalty", tr.hub_pen_min)
                } else {
                    "0m transfer penalty".to_string()
                };
                let (min_buf_f, max_wait_f) = same_feed_transfer_window(evals[0].shard, tier);
                let (min_buf_i, max_wait_i) = (min_buf_f as i64, max_wait_f as i64);
                let calculation_note = format!(
                    "Combined {mix_desc} using timed {min_buf_i}–{max_wait_i}m connections {hub_desc} ({pen_desc} included as a connection cushion)."
                );

                TransferSummary {
                    max_transfers: 1,
                    typical_transfers: if xfer_cnt >= direct_cnt { 1 } else { 0 },
                    includes_walk_transfer: false,
                    total_walk_min_typical: 0,
                    spans_multiple_days: fastest_dur_min.is_some_and(|d| d >= 1440.0),
                    direct_trip_count: Some(direct_cnt),
                    transfer_trip_count: Some(xfer_cnt),
                    transfer_hubs: if transfer_hubs.is_empty() {
                        None
                    } else {
                        Some(transfer_hubs)
                    },
                    calculation_note: Some(calculation_note),
                    access_walk: None,
                    egress_walk: None,
                    representative_legs: vec![leg1, leg2],
                    bottleneck_note: None,
                }
            })
    } else {
        None
    };

    let mut feed_ids: Vec<String> = evals.iter().map(|e| e.shard.feed_id.clone()).collect();
    feed_ids.sort();
    feed_ids.dedup();

    Some(TripSnapshot {
        origin_code: origin_code
            .map(str::to_string)
            .unwrap_or_else(|| origin_slug.to_uppercase()),
        origin_slug: origin_slug.to_string(),
        origin_name: origin_name.to_string(),
        dest_code: dest_code
            .map(str::to_string)
            .unwrap_or_else(|| dest_slug.to_uppercase()),
        dest_slug: dest_slug.to_string(),
        dest_name: dest_name.to_string(),
        distance_km,
        distance_source: evals[0].res.distance_source.to_string(),
        tier,
        operators,
        modes,
        fastest_dur_min,
        median_dur_min,
        combined,
        tiers,
        direct_only_summary,
        dates: evals[0].shard.dates.clone(),
        source: "GTFS Schedule Snapshot".to_string(),
        source_kind: SourceKind::Gtfs,
        feed_ids: (!feed_ids.is_empty()).then_some(feed_ids),
        comparisons: None,
        transfer_summary,
    })
}

pub(crate) fn sanitize_lower_alnum_dash(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_dash = false;
    for ch in s.chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_lowercase() || low.is_ascii_digit() {
            out.push(low);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "line".to_string()
    } else {
        out
    }
}

fn sanitize_service_id_key(s: &str) -> String {
    let mut mapped = String::with_capacity(s.len());
    let mut in_bad = false;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            mapped.push(ch);
            in_bad = false;
        } else if !in_bad {
            mapped.push('-');
            in_bad = true;
        }
    }
    let trimmed = mapped.strip_prefix('-').unwrap_or(&mapped);
    let trimmed = trimmed.strip_suffix('-').unwrap_or(trimmed);
    if trimmed.is_empty() {
        "line".to_string()
    } else {
        trimmed.to_string()
    }
}

fn score_packed_direct_day(
    packed: &mut [(i32, i32)],
    tier: DistanceTier,
) -> (crate::types::HeadwayMetrics, Option<f64>) {
    if packed.is_empty() {
        return (compute_h_eff(&[], 0.0, tier), None);
    }
    packed.sort_unstable();

    let mut kept_deps = Vec::with_capacity(packed.len());
    let mut kept_durs = Vec::with_capacity(packed.len());
    let mut min_arr_later = i32::MAX;
    let mut i = packed.len() as isize - 1;
    while i >= 0 {
        let dep10 = packed[i as usize].0;
        let mut j = i - 1;
        while j >= 0 && packed[j as usize].0 == dep10 {
            j -= 1;
        }
        let (_, arr10) = packed[(j + 1) as usize];
        if arr10 < min_arr_later {
            kept_deps.push(mod1440(dep10 as f64 / 10.0));
            kept_durs.push((arr10 - dep10) as f64 / 10.0);
            min_arr_later = arr10;
        }
        i = j;
    }

    kept_deps.reverse();
    kept_durs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let p10_idx = (0.1 * (kept_durs.len().saturating_sub(1)) as f64).floor() as usize;
    let t_fast = kept_durs[p10_idx];
    let metrics = compute_h_eff(&kept_deps, t_fast, tier);
    (metrics, Some(round_to(kept_durs[0], 1)))
}

#[derive(Clone)]
pub(crate) struct TermStopInfo {
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) lat: f64,
    pub(crate) lon: f64,
}

#[derive(Clone)]
pub(crate) struct ServicePatternSeq {
    pub(crate) slugs: Vec<String>,
    pub(crate) term_stop: TermStopInfo,
    pub(crate) trips: usize,
}

pub(crate) fn merge_spine_order(seqs: &[ServicePatternSeq]) -> Vec<String> {
    if seqs.is_empty() {
        return Vec::new();
    }
    let mut sorted: Vec<(&ServicePatternSeq, String)> =
        seqs.iter().map(|s| (s, s.slugs.join(","))).collect();
    sorted.sort_by(|a, b| {
        b.0.slugs
            .len()
            .cmp(&a.0.slugs.len())
            .then_with(|| b.0.trips.cmp(&a.0.trips))
            .then_with(|| js_locale_cmp(&a.1, &b.1))
    });

    let mut out = sorted[0].0.slugs.clone();
    let mut in_out: HashSet<String> = out.iter().cloned().collect();

    for (seq_item, _) in sorted.iter().skip(1) {
        let seq = &seq_item.slugs;
        let mut last_anchor_idx: isize = -1;
        for (i, slug) in seq.iter().enumerate() {
            if in_out.contains(slug) {
                last_anchor_idx = out.iter().position(|x| x == slug).unwrap() as isize;
            } else {
                let mut next_anchor_idx: isize = -1;
                for candidate in &seq[(i + 1)..] {
                    if in_out.contains(candidate) {
                        next_anchor_idx = out.iter().position(|x| x == candidate).unwrap() as isize;
                        break;
                    }
                }
                let insert_at = if last_anchor_idx >= 0
                    && (next_anchor_idx == -1 || last_anchor_idx < next_anchor_idx)
                {
                    (last_anchor_idx + 1) as usize
                } else if next_anchor_idx >= 0 {
                    next_anchor_idx as usize
                } else {
                    out.len()
                };
                out.insert(insert_at, slug.clone());
                in_out.insert(slug.clone());
                last_anchor_idx = insert_at as isize;
            }
        }
    }
    out
}

fn split_service_branches(
    pats: &[ServicePatternSeq],
    orig_lat: f64,
    orig_lon: f64,
) -> Vec<StationServiceBranch> {
    if pats.is_empty() {
        return Vec::new();
    }
    let n = pats.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    fn union(parent: &mut [usize], a: usize, b: usize) {
        let ra = find(parent, a);
        let rb = find(parent, b);
        if ra != rb {
            parent[ra] = rb;
        }
    }

    let mut owner_by_stop = HashMap::<String, usize>::new();
    for (i, p) in pats.iter().enumerate() {
        for slug in &p.slugs {
            if let Some(&prev) = owner_by_stop.get(slug) {
                union(&mut parent, prev, i);
            } else {
                owner_by_stop.insert(slug.clone(), i);
            }
        }
    }

    let mut comps = IndexMap::<usize, Vec<&ServicePatternSeq>>::new();
    for (i, p) in pats.iter().enumerate() {
        let r = find(&mut parent, i);
        comps.entry(r).or_default().push(p);
    }

    let raw_cos = (orig_lat * std::f64::consts::PI / 180.0).cos();
    let cos_lat = if raw_cos == 0.0 { 1.0 } else { raw_cos };

    struct BuiltBranch {
        direction_label: String,
        dest_slugs: Vec<String>,
        total_trips: usize,
        d_lat: f64,
        d_lon: f64,
        before_score: f64,
        position: BranchPosition,
    }

    let mut built = Vec::with_capacity(comps.len());
    for g in comps.into_values() {
        let owned_g: Vec<ServicePatternSeq> = g.iter().map(|&p| p.clone()).collect();
        let ordered = merge_spine_order(&owned_g);
        let total_trips: usize = g.iter().map(|p| p.trips).sum();
        let mut d_lat_sum = 0.0;
        let mut d_lon_sum = 0.0;
        let mut w_sum = 0.0;

        struct TermAcc {
            name: String,
            slug: String,
            trips: usize,
            max_len: usize,
            longest_slugs: HashSet<String>,
        }
        let mut by_term = IndexMap::<String, TermAcc>::new();

        for p in &g {
            let w = (p.trips.max(1)) as f64;
            d_lat_sum += (p.term_stop.lat - orig_lat) * w;
            d_lon_sum += (p.term_stop.lon - orig_lon) * cos_lat * w;
            w_sum += w;
            by_term
                .entry(p.term_stop.slug.clone())
                .and_modify(|prev| {
                    prev.trips += p.trips;
                    if p.slugs.len() > prev.max_len {
                        prev.max_len = p.slugs.len();
                        prev.longest_slugs = p.slugs.iter().cloned().collect();
                    }
                })
                .or_insert_with(|| TermAcc {
                    name: p.term_stop.name.clone(),
                    slug: p.term_stop.slug.clone(),
                    trips: p.trips,
                    max_len: p.slugs.len(),
                    longest_slugs: p.slugs.iter().cloned().collect(),
                });
        }

        let all_terms: Vec<TermAcc> = by_term.into_values().collect();
        let major_terms: Vec<TermAcc> = all_terms
            .iter()
            .filter(|t| (t.trips as f64) >= (total_trips as f64) * 0.12)
            .map(|t| TermAcc {
                name: t.name.clone(),
                slug: t.slug.clone(),
                trips: t.trips,
                max_len: t.max_len,
                longest_slugs: t.longest_slugs.clone(),
            })
            .collect();
        let base_terms = if major_terms.is_empty() {
            all_terms
        } else {
            major_terms
        };
        let max_branch_len = base_terms.iter().map(|t| t.max_len).max().unwrap_or(0);
        let deep_terms: Vec<TermAcc> = base_terms
            .iter()
            .filter(|t| (t.max_len as f64) >= (max_branch_len as f64) * 0.5)
            .map(|t| TermAcc {
                name: t.name.clone(),
                slug: t.slug.clone(),
                trips: t.trips,
                max_len: t.max_len,
                longest_slugs: t.longest_slugs.clone(),
            })
            .collect();
        let mut pool = if deep_terms.is_empty() {
            base_terms
        } else {
            deep_terms
        };
        pool.sort_by(|a, b| {
            b.max_len
                .cmp(&a.max_len)
                .then_with(|| b.trips.cmp(&a.trips))
                .then_with(|| js_locale_cmp(&a.slug, &b.slug))
        });

        let mut chosen_names = Vec::new();
        if let Some(t0) = pool.first() {
            chosen_names.push(t0.name.clone());
            for cand in pool.iter().skip(1) {
                if !t0.longest_slugs.contains(&cand.slug) {
                    chosen_names.push(cand.name.clone());
                    break;
                }
            }
        }
        let direction_label = if chosen_names.is_empty() {
            "Terminus".to_string()
        } else {
            chosen_names.join(" / ")
        };

        built.push(BuiltBranch {
            direction_label,
            dest_slugs: ordered,
            total_trips,
            d_lat: d_lat_sum / w_sum.max(1.0),
            d_lon: d_lon_sum / w_sum.max(1.0),
            before_score: 0.0,
            position: BranchPosition::After,
        });
    }

    let sum_abs_lat: f64 = built
        .iter()
        .map(|b| b.d_lat.abs() * (b.total_trips.max(1) as f64))
        .sum();
    let sum_abs_lon: f64 = built
        .iter()
        .map(|b| b.d_lon.abs() * (b.total_trips.max(1) as f64))
        .sum();
    let is_north_south = sum_abs_lat >= sum_abs_lon;
    for b in &mut built {
        b.before_score = if is_north_south { b.d_lat } else { -b.d_lon };
        b.position = if b.before_score >= 0.0 {
            BranchPosition::Before
        } else {
            BranchPosition::After
        };
    }
    if built.len() == 2 && (built[0].before_score >= 0.0) == (built[1].before_score >= 0.0) {
        if built[0].before_score >= built[1].before_score {
            built[0].position = BranchPosition::Before;
            built[1].position = BranchPosition::After;
        } else {
            built[1].position = BranchPosition::Before;
            built[0].position = BranchPosition::After;
        }
    }

    built.sort_by(|a, b| {
        let pa = if a.position == BranchPosition::Before {
            0
        } else {
            1
        };
        let pb = if b.position == BranchPosition::Before {
            0
        } else {
            1
        };
        pa.cmp(&pb)
            .then_with(|| b.total_trips.cmp(&a.total_trips))
            .then_with(|| js_locale_cmp(&a.direction_label, &b.direction_label))
    });

    built
        .into_iter()
        .map(|b| StationServiceBranch {
            direction_label: b.direction_label,
            dest_slugs: b.dest_slugs,
            position: Some(b.position),
        })
        .collect()
}

pub struct HubShardEntry<'a> {
    pub shard: &'a LoadedShard,
    pub stop_ids: Vec<String>,
}

/// Evaluates outgoing station hub destinations, service lines, and headline tier winners across
/// participating schedule shards.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_station_hub_from_shards(
    code: Option<&str>,
    slug: &str,
    name: &str,
    location: &str,
    city_opt: Option<&str>,
    city_slug_opt: Option<&str>,
    shard_entries: &[HubShardEntry<'_>],
    station_importance: Option<&HashMap<String, StationImportanceMeta>>,
    max_destinations: Option<usize>,
    transfer_upgrade_limit: Option<usize>,
) -> StationHubSnapshot {
    let total_limit = max_destinations.unwrap_or(usize::MAX);
    let has_finite_limit = max_destinations.is_some();
    let n_shards = shard_entries.len();
    let lead_limit: usize = if n_shards > 1 { 16 } else { 12 };
    let opp_quota = if has_finite_limit {
        if n_shards <= 1 {
            total_limit
        } else {
            total_limit.div_ceil(n_shards).max(4)
        }
    } else if n_shards <= 1 {
        12
    } else {
        lead_limit.div_ceil(n_shards).max(4)
    };

    struct ServiceAccEntry {
        id: String,
        operator_slug: String,
        operator: String,
        mode: ModeCode,
        short_name: String,
        long_name: Option<String>,
        color: String,
        text_color: Option<String>,
        sort_rank: u16,
        wd_trips: usize,
        orig_lat: f64,
        orig_lon: f64,
        pats: Vec<ServicePatternSeq>,
    }

    struct ScoredCandidate<'a> {
        shard: &'a LoadedShard,
        orig_stop_ids: &'a [String],
        stop_ids: Vec<String>,
        dest_slug: String,
        score: f64,
        dot: f64,
        row: StationDestinationRow,
    }

    let mut services = Vec::with_capacity(n_shards);
    let mut sample_dates = IndexMap::new();
    let mut feed_queues: Vec<Vec<ScoredCandidate<'_>>> = Vec::with_capacity(n_shards);
    let mut service_acc = IndexMap::<String, ServiceAccEntry>::new();
    let day_kinds = [DayKind::Weekday, DayKind::Saturday, DayKind::Sunday];

    for entry in shard_entries {
        let shard = entry.shard;
        services.push(StationServiceSummary {
            slug: shard.feed_id.clone(),
            name: shard.name.clone(),
            mode: shard.default_mode,
        });
        sample_dates.insert(shard.name.clone(), shard.dates.weekday.clone());

        let orig_idxs = shard_stop_indices(shard, &entry.stop_ids);
        if orig_idxs.is_empty() {
            feed_queues.push(Vec::new());
            continue;
        }
        let orig_set: HashSet<usize> = orig_idxs.iter().copied().collect();

        shard.with_view(|view| {
            let mut orig_lat = 0.0;
            let mut orig_lon = 0.0;
            for &oi in &orig_idxs {
                orig_lat += view.stop_lat(oi);
                orig_lon += view.stop_lon(oi);
            }
            orig_lat /= orig_idxs.len() as f64;
            orig_lon /= orig_idxs.len() as f64;

            let mut pat_set = IndexSet::<usize>::new();
            for &oi in &orig_idxs {
                for &p_idx in &shard.derived.patterns_by_stop[oi] {
                    pat_set.insert(p_idx);
                }
            }

            struct DestBucket {
                slug: String,
                stop_idxs: IndexSet<usize>,
                stop_hits: IndexMap<usize, usize>,
                hits: usize,
                is_term: bool,
                labels: IndexSet<String>,
                weekday: Vec<(i32, i32)>,
                saturday: Vec<(i32, i32)>,
                sunday: Vec<(i32, i32)>,
            }
            let mut buckets = IndexMap::<String, DestBucket>::new();

            for p_idx in pat_set {
                let (p_start, p_end) = view.pattern_range(p_idx);
                let pat_len = (p_end - p_start) as usize;
                if pat_len < 2 {
                    continue;
                }
                let mut o_positions = Vec::new();
                for k in 0..(pat_len - 1) {
                    if orig_set.contains(&view.pattern_stop(p_start, k))
                        && (view.pattern_stop_flags(p_start, k) & STOP_FLAG_NO_PICKUP) == 0
                    {
                        o_positions.push(k);
                    }
                }
                if o_positions.is_empty() {
                    continue;
                }

                let mut total_trips_for_pat = 0usize;
                let mut route_labels_for_pat = IndexSet::<String>::new();
                for &dk in &day_kinds {
                    let list = shard.derived.trips_for_pat(dk, p_idx);
                    total_trips_for_pat += list.len();
                    for &t_i in list {
                        if route_labels_for_pat.len() >= 3 {
                            break;
                        }
                        let rm = view.route(view.day_trip(dk, t_i).get_route_idx());
                        let sn = rm.get_short_name().unwrap().to_str().unwrap();
                        let ln = rm.get_long_name().unwrap().to_str().unwrap();
                        let lbl = if !sn.is_empty() {
                            sn
                        } else if !ln.is_empty() {
                            ln
                        } else {
                            &shard.name
                        };
                        if !lbl.is_empty() {
                            route_labels_for_pat.insert(lbl.to_string());
                        }
                    }
                }
                if total_trips_for_pat == 0 {
                    continue;
                }

                struct DestEntryMeta {
                    slug: String,
                    o_pos: usize,
                    d_pos: usize,
                }
                let mut dest_entries = Vec::new();
                let mut pat_slug_set = IndexSet::<String>::new();
                let last_pos = pat_len - 1;

                for m in 0..o_positions.len() {
                    let o_pos = o_positions[m];
                    let seg_end = o_positions.get(m + 1).copied().unwrap_or(pat_len);
                    let mut seen_dest_in_seg = HashSet::<String>::new();

                    for j in (o_pos + 1)..seg_end {
                        if (view.pattern_stop_flags(p_start, j) & STOP_FLAG_NO_DROPOFF) != 0 {
                            continue;
                        }
                        let d_idx = view.pattern_stop(p_start, j);
                        if orig_set.contains(&d_idx) {
                            continue;
                        }
                        let dest_slug_raw = view.stop(d_idx).get_slug().unwrap().to_str().unwrap();
                        if dest_slug_raw == slug || seen_dest_in_seg.contains(dest_slug_raw) {
                            continue;
                        }
                        seen_dest_in_seg.insert(dest_slug_raw.to_string());
                        pat_slug_set.insert(dest_slug_raw.to_string());

                        let bucket =
                            buckets.entry(dest_slug_raw.to_string()).or_insert_with(|| {
                                DestBucket {
                                    slug: dest_slug_raw.to_string(),
                                    stop_idxs: IndexSet::new(),
                                    stop_hits: IndexMap::new(),
                                    hits: 0,
                                    is_term: false,
                                    labels: IndexSet::new(),
                                    weekday: Vec::new(),
                                    saturday: Vec::new(),
                                    sunday: Vec::new(),
                                }
                            });
                        bucket.stop_idxs.insert(d_idx);
                        *bucket.stop_hits.entry(d_idx).or_insert(0) += total_trips_for_pat;
                        bucket.hits += total_trips_for_pat;
                        if j == last_pos && total_trips_for_pat >= 4 {
                            bucket.is_term = true;
                        }
                        for lbl in &route_labels_for_pat {
                            if bucket.labels.len() < 3 {
                                bucket.labels.insert(lbl.clone());
                            }
                        }
                        dest_entries.push(DestEntryMeta {
                            slug: bucket.slug.clone(),
                            o_pos,
                            d_pos: j,
                        });
                    }
                }

                if dest_entries.is_empty() {
                    continue;
                }

                struct RCount {
                    wd: usize,
                    total: usize,
                }
                let mut r_counts = IndexMap::<u16, RCount>::new();
                for &dk in &day_kinds {
                    let list = shard.derived.trips_for_pat(dk, p_idx);
                    if list.is_empty() {
                        continue;
                    }
                    for &t_i in list {
                        let trip = view.day_trip(dk, t_i);
                        let r_idx = trip.get_route_idx();
                        let rc = r_counts.entry(r_idx).or_insert(RCount { wd: 0, total: 0 });
                        rc.total += 1;
                        if matches!(dk, DayKind::Weekday) {
                            rc.wd += 1;
                        }
                        let t0_t = trip.get_t0_tenths();
                        let dep_off_idx = trip.get_dep_offset_idx();
                        let raw_arr = trip.get_arr_offset_idx();
                        let arr_off_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                            dep_off_idx
                        } else {
                            raw_arr
                        };
                        for de in &dest_entries {
                            let dep10 = t0_t + view.offset_tenths(dep_off_idx, de.o_pos);
                            if dep10 < 0 {
                                continue;
                            }
                            let arr10 = t0_t + view.offset_tenths(arr_off_idx, de.d_pos);
                            if arr10 > dep10 && arr10 < 1_048_576 {
                                let b = buckets.get_mut(&de.slug).unwrap();
                                match dk {
                                    DayKind::Weekday => b.weekday.push((dep10, arr10)),
                                    DayKind::Saturday => b.saturday.push((dep10, arr10)),
                                    DayKind::Sunday => b.sunday.push((dep10, arr10)),
                                }
                            }
                        }
                    }
                }

                let first_o_pos = o_positions[0];
                let mut term_stop_idx = view.pattern_stop(p_start, last_pos);
                for k in ((first_o_pos + 1)..=last_pos).rev() {
                    let cand_idx = view.pattern_stop(p_start, k);
                    let cname = view.stop(cand_idx).get_name().unwrap().to_str().unwrap();
                    let upper = cname.to_ascii_uppercase();
                    if !upper.contains("NOT A PUBLIC STOP") && !upper.contains("POCKET TRACK") {
                        term_stop_idx = cand_idx;
                        break;
                    }
                }
                let tstop = view.stop(term_stop_idx);
                let term_info = TermStopInfo {
                    name: tstop.get_name().unwrap().to_str().unwrap().to_string(),
                    slug: tstop.get_slug().unwrap().to_str().unwrap().to_string(),
                    lat: view.stop_lat(term_stop_idx),
                    lon: view.stop_lon(term_stop_idx),
                };
                let pat_slugs: Vec<String> = pat_slug_set.into_iter().collect();

                for (r_idx, rc) in r_counts {
                    let route = view.route(r_idx);
                    let rid = route.get_id().unwrap().to_str().unwrap();
                    let rsn = route.get_short_name().unwrap().to_str().unwrap();
                    let rln = route.get_long_name().unwrap().to_str().unwrap();
                    let skey = route
                        .get_service_key()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    let dsn = route
                        .get_display_short_name()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    let dln = route
                        .get_display_long_name()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    let color = route
                        .get_color()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    let text_color = route
                        .get_text_color()
                        .ok()
                        .and_then(|t| t.to_str().ok())
                        .unwrap_or("");
                    let rmode = ModeCode::from_capnp(route.get_mode().unwrap());
                    let norm = normalized_service_from_record(
                        rid,
                        rsn,
                        rln,
                        skey,
                        dsn,
                        dln,
                        color,
                        text_color,
                        route.get_sort_rank(),
                    );
                    let acc_key = format!("{}:{}", shard.feed_id, norm.key);
                    let acc = service_acc.entry(acc_key).or_insert_with(|| {
                        let safe_key = sanitize_service_id_key(&norm.key);
                        ServiceAccEntry {
                            id: format!("{}__{}", shard.feed_id, safe_key),
                            operator_slug: shard.feed_id.clone(),
                            operator: shard.name.clone(),
                            mode: rmode,
                            short_name: norm.short_name,
                            long_name: norm.long_name,
                            color: norm.color,
                            text_color: norm.text_color,
                            sort_rank: norm.sort_rank,
                            wd_trips: 0,
                            orig_lat,
                            orig_lon,
                            pats: Vec::new(),
                        }
                    });
                    acc.wd_trips += rc.wd;
                    acc.pats.push(ServicePatternSeq {
                        slugs: pat_slugs.clone(),
                        term_stop: term_info.clone(),
                        trips: rc.total,
                    });
                }
            }

            if buckets.is_empty() {
                feed_queues.push(Vec::new());
                return;
            }

            let mut max_direct_hits = 1usize;
            let mut far_lat = 0.0;
            let mut far_lon = 0.0;
            let mut far_dist2 = 0.0;
            let mut best_d_by_slug = HashMap::<String, usize>::with_capacity(buckets.len());

            for bucket in buckets.values() {
                if bucket.hits > max_direct_hits {
                    max_direct_hits = bucket.hits;
                }
                let mut best_d_idx: Option<usize> = None;
                let mut best_hits = 0usize;
                for (&d_idx, &h) in &bucket.stop_hits {
                    if best_d_idx.is_none() || h > best_hits {
                        best_hits = h;
                        best_d_idx = Some(d_idx);
                    }
                }
                let Some(d_idx) = best_d_idx else {
                    continue;
                };
                best_d_by_slug.insert(bucket.slug.clone(), d_idx);
                let d_lat = view.stop_lat(d_idx) - orig_lat;
                let d_lon = view.stop_lon(d_idx) - orig_lon;
                let d2 = d_lat * d_lat + d_lon * d_lon;
                if d2 > far_dist2 {
                    far_dist2 = d2;
                    far_lat = d_lat;
                    far_lon = d_lon;
                }
            }

            let far_len_raw = far_lat.hypot(far_lon);
            let far_len = if far_len_raw == 0.0 { 1.0 } else { far_len_raw };
            let u_lat = far_lat / far_len;
            let u_lon = far_lon / far_len;

            let mut scored = Vec::with_capacity(buckets.len());
            for mut bucket in buckets.into_values() {
                let Some(&best_d_idx) = best_d_by_slug.get(&bucket.slug) else {
                    continue;
                };
                let mut min_raw_km = f64::INFINITY;
                for &oi in &orig_idxs {
                    let (o_lat, o_lon) = (view.stop_lat(oi), view.stop_lon(oi));
                    for &di in &bucket.stop_idxs {
                        let km = haversine_km(o_lat, o_lon, view.stop_lat(di), view.stop_lon(di));
                        if km < min_raw_km {
                            min_raw_km = km;
                        }
                    }
                }
                let distance_km = round_to(1.2 * min_raw_km, 1);
                let tier = tier_for_distance(distance_km);

                let (wd_m, wd_min_dur) = score_packed_direct_day(&mut bucket.weekday, tier);
                let (sat_m, sat_min_dur) = score_packed_direct_day(&mut bucket.saturday, tier);
                let (sun_m, sun_min_dur) = score_packed_direct_day(&mut bucket.sunday, tier);
                if wd_m.count_raw == 0 && sat_m.count_raw == 0 && sun_m.count_raw == 0 {
                    continue;
                }

                struct PackedWrapper {
                    m: crate::types::HeadwayMetrics,
                    min_dur: Option<f64>,
                }
                impl crate::tiers::HasHEff for PackedWrapper {
                    fn h_eff(&self) -> Option<f64> {
                        self.m.h_eff
                    }
                }
                let sat_w = PackedWrapper {
                    m: sat_m,
                    min_dur: sat_min_dur,
                };
                let sun_w = PackedWrapper {
                    m: sun_m,
                    min_dur: sun_min_dur,
                };
                let wk_w = pick_worse_day(&sat_w, &sun_w);

                let dur_min = wd_min_dur
                    .map(|d| js_round(d) as i64)
                    .or_else(|| wk_w.min_dur.map(|d| js_round(d) as i64));
                let is_part_week =
                    wd_m.count_raw == 0 || sat_w.m.count_raw == 0 || sun_w.m.count_raw == 0;
                let we_count = if sat_w.m.count_raw.min(sun_w.m.count_raw) == 0 {
                    sat_w.m.count_raw.max(sun_w.m.count_raw)
                } else {
                    wk_w.m.count_raw
                };
                let (we_grade, _) = format_weekend_grade(
                    wk_w.m.grade,
                    sat_w.m.is_247,
                    sun_w.m.is_247,
                    wk_w.m.count_raw,
                );

                let route_label = if bucket.labels.is_empty() {
                    shard.name.clone()
                } else {
                    bucket
                        .labels
                        .iter()
                        .cloned()
                        .collect::<Vec<_>>()
                        .join(" · ")
                };

                let dest_st = view.stop(best_d_idx);
                let dest_name = dest_st.get_name().unwrap().to_str().unwrap().to_string();
                let dest_slug = dest_st.get_slug().unwrap().to_str().unwrap().to_string();
                let d_lat = view.stop_lat(best_d_idx);
                let d_lon = view.stop_lon(best_d_idx);

                let row = StationDestinationRow {
                    dest_slug: dest_slug.clone(),
                    dest_name,
                    distance_km,
                    tier,
                    dur_min,
                    operator: shard.name.clone(),
                    operator_slug: shard.feed_id.clone(),
                    mode: shard.default_mode,
                    route_label: Some(route_label),
                    note: None,
                    wd_grade: wd_m.display_grade,
                    wd_h_eff: wd_m.h_eff.map(|v| round_to(v, 1)),
                    we_grade,
                    we_h_eff: wk_w.m.h_eff.map(|v| round_to(v, 1)),
                    sat_h_eff: sat_w.m.h_eff.map(|v| round_to(v, 1)),
                    sun_h_eff: sun_w.m.h_eff.map(|v| round_to(v, 1)),
                    wd_count: wd_m.count_raw,
                    we_count,
                    is_part_week,
                    direct_wd_grade: None,
                    direct_wd_h_eff: None,
                };

                let imp_meta = station_importance.and_then(|m| m.get(&dest_slug));
                let svc_count = imp_meta.map(|m| m.service_count).unwrap_or(1);
                let is_featured = imp_meta.and_then(|m| m.is_featured).unwrap_or(false);
                let norm_direct = bucket.hits as f64 / max_direct_hits as f64;
                let norm_vol = shard.derived.stop_volume[best_d_idx] as f64
                    / shard.derived.max_stop_volume as f64;
                let hub_bonus = if svc_count >= 3 {
                    1.6
                } else if svc_count == 2 {
                    1.2
                } else {
                    0.0
                };
                let feat_bonus = if is_featured { 0.7 } else { 0.0 };
                let term_bonus = if bucket.is_term {
                    0.25 * norm_direct
                } else if shard.derived.is_terminus[best_d_idx] {
                    0.2
                } else {
                    0.0
                };
                let local_penalty =
                    if distance_km < 1.5 && svc_count < 2 && !is_featured && !bucket.is_term {
                        0.25
                    } else {
                        0.0
                    };
                let score = norm_direct + 0.75 * norm_vol + hub_bonus + feat_bonus + term_bonus
                    - local_penalty;
                let dot = (d_lat - orig_lat) * u_lat + (d_lon - orig_lon) * u_lon;

                let stop_ids: Vec<String> = bucket
                    .stop_idxs
                    .iter()
                    .map(|&idx| {
                        view.stop(idx)
                            .get_id()
                            .unwrap()
                            .to_str()
                            .unwrap()
                            .to_string()
                    })
                    .collect();

                scored.push(ScoredCandidate {
                    shard,
                    orig_stop_ids: &entry.stop_ids,
                    stop_ids,
                    dest_slug,
                    score,
                    dot,
                    row,
                });
            }

            scored.sort_by(|a, b| {
                float_desc_cmp(b.score, a.score)
                    .then_with(|| js_locale_cmp(&a.dest_slug, &b.dest_slug))
            });

            let pos_idxs: Vec<usize> = (0..scored.len())
                .filter(|&i| scored[i].dot >= 0.0)
                .collect();
            let neg_idxs: Vec<usize> = (0..scored.len()).filter(|&i| scored[i].dot < 0.0).collect();
            let mut order_idxs = Vec::with_capacity(scored.len());
            let mut picked = HashSet::<usize>::new();

            if !pos_idxs.is_empty() && !neg_idxs.is_empty() {
                let (large, small) = if pos_idxs.len() > neg_idxs.len() {
                    (&pos_idxs, &neg_idxs)
                } else {
                    (&neg_idxs, &pos_idxs)
                };
                let min_opp = small.len().min((opp_quota / 3).max(2));
                let head_main = (opp_quota.saturating_sub(min_opp)).max(1);
                for &idx in large.iter().take(head_main) {
                    order_idxs.push(idx);
                    picked.insert(idx);
                }
                for &idx in small.iter().take(min_opp) {
                    if picked.insert(idx) {
                        order_idxs.push(idx);
                    }
                }
            }
            for idx in 0..scored.len() {
                if picked.insert(idx) {
                    order_idxs.push(idx);
                }
            }

            let mut opt_scored: Vec<Option<ScoredCandidate<'_>>> =
                scored.into_iter().map(Some).collect();
            let ordered: Vec<ScoredCandidate<'_>> = order_idxs
                .into_iter()
                .map(|idx| opt_scored[idx].take().unwrap())
                .collect();
            feed_queues.push(ordered);
        });
    }

    let xfer_limit = transfer_upgrade_limit.unwrap_or(DEFAULT_TRANSFER_UPGRADE_LIMIT);
    if xfer_limit > 0 {
        let mut xfer_q_indices: Vec<usize> = feed_queues
            .iter()
            .enumerate()
            .filter(|(_, q)| !q.is_empty() && q[0].shard.allow_transfers)
            .map(|(i, _)| i)
            .collect();
        let mut x_cursors = vec![0usize; xfer_q_indices.len()];
        let mut xfer_done = 0usize;
        let mut x_progressed = true;
        while xfer_done < xfer_limit && x_progressed {
            x_progressed = false;
            for f in 0..xfer_q_indices.len() {
                if xfer_done >= xfer_limit {
                    break;
                }
                let q = &mut feed_queues[xfer_q_indices[f]];
                while x_cursors[f] < q.len() {
                    let cur = x_cursors[f];
                    x_cursors[f] += 1;
                    let cand = &mut q[cur];
                    let wd_a = matches!(cand.row.wd_grade, DisplayGrade::AStar | DisplayGrade::A);
                    let we_a = matches!(cand.row.we_grade, DisplayGrade::AStar | DisplayGrade::A);
                    if wd_a && we_a {
                        continue;
                    }
                    x_progressed = true;
                    let res = evaluate_pair_from_shard(
                        cand.shard,
                        cand.orig_stop_ids,
                        &cand.stop_ids,
                        Some(true),
                    );
                    xfer_done += 1;
                    if let Some(res) = res {
                        let wd = &res.weekday.eval_with_transfers;
                        let sat = &res.saturday.eval_with_transfers;
                        let sun = &res.sunday.eval_with_transfers;
                        if wd.count_raw > 0 || sat.count_raw > 0 || sun.count_raw > 0 {
                            let wk = pick_worse_day(sat, sun);
                            let dur_min = wd
                                .min_dur_min
                                .map(|d| js_round(d) as i64)
                                .or_else(|| wk.min_dur_min.map(|d| js_round(d) as i64));
                            let we_count = if sat.count_raw.min(sun.count_raw) == 0 {
                                sat.count_raw.max(sun.count_raw)
                            } else {
                                wk.count_raw
                            };
                            let upgraded =
                                res.summary.direct_weekday_grade != res.summary.weekday_grade;
                            cand.row.dur_min = dur_min;
                            cand.row.wd_grade = res.summary.weekday_grade;
                            cand.row.wd_h_eff = res.summary.weekday_h_eff;
                            cand.row.we_grade = res.summary.weekend_grade;
                            cand.row.we_h_eff = res.summary.weekend_h_eff;
                            cand.row.sat_h_eff = sat.h_eff.map(|v| round_to(v, 1));
                            cand.row.sun_h_eff = sun.h_eff.map(|v| round_to(v, 1));
                            cand.row.wd_count = wd.count_raw;
                            cand.row.we_count = we_count;
                            cand.row.is_part_week =
                                wd.count_raw == 0 || sat.count_raw == 0 || sun.count_raw == 0;
                            if upgraded {
                                cand.row.direct_wd_grade = Some(res.summary.direct_weekday_grade);
                                cand.row.direct_wd_h_eff = Some(res.summary.direct_weekday_h_eff);
                            } else {
                                cand.row.direct_wd_grade = None;
                                cand.row.direct_wd_h_eff = None;
                            }
                        }
                    }
                    break;
                }
            }
        }
        let _ = &mut xfer_q_indices;
    }

    let by_dest_priority = |a: &ScoredCandidate<'_>, b: &ScoredCandidate<'_>| -> Ordering {
        display_grade_rank(a.row.wd_grade)
            .cmp(&display_grade_rank(b.row.wd_grade))
            .then_with(|| {
                display_grade_rank(a.row.we_grade).cmp(&display_grade_rank(b.row.we_grade))
            })
            .then_with(|| float_desc_cmp(b.score, a.score))
            .then_with(|| {
                a.row
                    .dur_min
                    .unwrap_or(9999)
                    .cmp(&b.row.dur_min.unwrap_or(9999))
            })
            .then_with(|| js_locale_cmp(&a.row.operator_slug, &b.row.operator_slug))
            .then_with(|| js_locale_cmp(&a.dest_slug, &b.dest_slug))
    };

    let destinations: Vec<StationDestinationRow> = if has_finite_limit {
        let mut selected = Vec::new();
        let mut cursors = vec![0usize; feed_queues.len()];
        let mut flat: Vec<Vec<Option<ScoredCandidate<'_>>>> = feed_queues
            .into_iter()
            .map(|q| q.into_iter().map(Some).collect())
            .collect();
        let mut progressed = true;
        while selected.len() < total_limit && progressed {
            progressed = false;
            for f in 0..flat.len() {
                if selected.len() >= total_limit {
                    break;
                }
                if cursors[f] < flat[f].len() {
                    selected.push(flat[f][cursors[f]].take().unwrap());
                    cursors[f] += 1;
                    progressed = true;
                }
            }
        }
        selected.sort_by(&by_dest_priority);
        selected.into_iter().map(|s| s.row).collect()
    } else {
        let mut lead_cands = Vec::new();
        let mut cursors = vec![0usize; feed_queues.len()];
        let mut flat: Vec<Vec<Option<ScoredCandidate<'_>>>> = feed_queues
            .into_iter()
            .map(|q| q.into_iter().map(Some).collect())
            .collect();
        let mut progressed = true;
        while lead_cands.len() < lead_limit && progressed {
            progressed = false;
            for f in 0..flat.len() {
                if lead_cands.len() >= lead_limit {
                    break;
                }
                if cursors[f] < flat[f].len() {
                    lead_cands.push(flat[f][cursors[f]].take().unwrap());
                    cursors[f] += 1;
                    progressed = true;
                }
            }
        }
        let mut remaining_cands = Vec::new();
        for f in 0..flat.len() {
            for item in flat[f].iter_mut().skip(cursors[f]) {
                if let Some(cand) = item.take() {
                    remaining_cands.push(cand);
                }
            }
        }
        lead_cands.sort_by(&by_dest_priority);
        remaining_cands.sort_by(&by_dest_priority);
        lead_cands
            .into_iter()
            .chain(remaining_cands)
            .map(|c| c.row)
            .collect()
    };

    let best_by_tier = compute_best_by_tier(&destinations);

    let valid_pairs: HashSet<String> = destinations
        .iter()
        .map(|d| format!("{}:{}", d.operator_slug, d.dest_slug))
        .collect();
    let mut ranked_lines: Vec<(u16, StationServiceLine)> = Vec::new();
    for acc in service_acc.into_values() {
        let raw_branches = split_service_branches(&acc.pats, acc.orig_lat, acc.orig_lon);
        let mut branches = Vec::new();
        for br in raw_branches {
            let dest_slugs: Vec<String> = br
                .dest_slugs
                .into_iter()
                .filter(|dslug| valid_pairs.contains(&format!("{}:{}", acc.operator_slug, dslug)))
                .collect();
            if !dest_slugs.is_empty() {
                branches.push(StationServiceBranch {
                    direction_label: br.direction_label,
                    dest_slugs,
                    position: br.position,
                });
            }
        }
        if branches.is_empty() {
            continue;
        }
        ranked_lines.push((
            acc.sort_rank,
            StationServiceLine {
                id: acc.id,
                operator_slug: acc.operator_slug,
                operator: acc.operator,
                mode: acc.mode,
                short_name: acc.short_name,
                long_name: acc.long_name,
                color: acc.color,
                text_color: acc.text_color,
                wd_trips: acc.wd_trips,
                branches,
            },
        ));
    }

    let mut op_wd_totals = HashMap::<String, usize>::new();
    for (_, l) in &ranked_lines {
        *op_wd_totals.entry(l.operator_slug.clone()).or_insert(0) += l.wd_trips;
    }
    ranked_lines.sort_by(|(rank_a, a), (rank_b, b)| {
        let tot_b = op_wd_totals.get(&b.operator_slug).copied().unwrap_or(0);
        let tot_a = op_wd_totals.get(&a.operator_slug).copied().unwrap_or(0);
        tot_b
            .cmp(&tot_a)
            .then_with(|| js_locale_cmp(&a.operator_slug, &b.operator_slug))
            .then_with(|| rank_a.cmp(rank_b))
            .then_with(|| b.wd_trips.cmp(&a.wd_trips))
            .then_with(|| js_locale_cmp(&a.short_name, &b.short_name))
    });
    let built_lines: Vec<StationServiceLine> =
        ranked_lines.into_iter().map(|(_, line)| line).collect();

    let city = city_opt.unwrap_or(location);
    let city_slug = city_slug_opt
        .map(str::to_string)
        .unwrap_or_else(|| slugify_city(city));

    StationHubSnapshot {
        id: crate::entity_id::is_canonical_entity_id(slug).then(|| slug.to_string()),
        code: code
            .map(str::to_string)
            .unwrap_or_else(|| slug.to_uppercase()),
        slug: slug.to_string(),
        name: name.to_string(),
        short_name: Some(name.to_uppercase()),
        city: city.to_string(),
        city_slug,
        location: location.to_string(),
        source_kind: SourceKind::Gtfs,
        services,
        sample_dates,
        best_by_tier,
        destinations,
        service_lines: Some(built_lines),
    }
}

/// Headline weekday and weekend grades and effective headways for a station hub.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct StationSummaryMetrics {
    pub wd_grade: Option<DisplayGrade>,
    pub we_grade: Option<DisplayGrade>,
    pub wd_h_eff: Option<f64>,
    pub we_h_eff: Option<f64>,
}

/// Fast station summary evaluator for non-featured stations included in `index.json`.
/// Selects the highest-frequency direct destinations per distance tier in each feed shard
/// instead of materializing full corridor tables or service spines, keeping directory
/// grade computation exact on primary direct tiers while reducing runtime by >50x.
pub fn evaluate_station_summary_metrics_from_shards(
    hub_slug: &str,
    shard_entries: &[HubShardEntry<'_>],
) -> StationSummaryMetrics {
    #[derive(Clone)]
    struct SummaryCandidate {
        dest_slug: String,
        wd_grade: DisplayGrade,
        we_grade: DisplayGrade,
        wd_h_eff: Option<f64>,
        we_h_eff: Option<f64>,
    }

    let mut best: Option<SummaryCandidate> = None;

    for entry in shard_entries {
        let shard = entry.shard;
        let orig_idxs = shard_stop_indices(shard, &entry.stop_ids);
        if orig_idxs.is_empty() {
            continue;
        }
        let orig_set: HashSet<usize> = orig_idxs.iter().copied().collect();
        let best_ref = &mut best;

        shard.with_view(|view| {
            let mut pat_set = IndexSet::<usize>::new();
            for &oi in &orig_idxs {
                for &p_idx in &shard.derived.patterns_by_stop[oi] {
                    pat_set.insert(p_idx);
                }
            }
            if pat_set.is_empty() {
                return;
            }

            struct MetaBucket {
                hits: usize,
                stop_idxs: IndexSet<usize>,
            }
            let mut meta_by_slug = IndexMap::<String, MetaBucket>::new();
            let mut slug_cache = HashMap::<usize, String>::new();

            for &p_idx in &pat_set {
                let total_trips_for_pat =
                    shard.derived.trips_for_pat(DayKind::Weekday, p_idx).len()
                        + shard.derived.trips_for_pat(DayKind::Saturday, p_idx).len()
                        + shard.derived.trips_for_pat(DayKind::Sunday, p_idx).len();
                if total_trips_for_pat == 0 {
                    continue;
                }
                let (p_start, p_end) = view.pattern_range(p_idx);
                let pat_len = (p_end - p_start) as usize;
                if pat_len < 2 {
                    continue;
                }
                let mut o_positions = Vec::new();
                for k in 0..(pat_len - 1) {
                    if orig_set.contains(&view.pattern_stop(p_start, k))
                        && (view.pattern_stop_flags(p_start, k) & STOP_FLAG_NO_PICKUP) == 0
                    {
                        o_positions.push(k);
                    }
                }
                if o_positions.is_empty() {
                    continue;
                }
                for m in 0..o_positions.len() {
                    let o_pos = o_positions[m];
                    let seg_end = o_positions.get(m + 1).copied().unwrap_or(pat_len);
                    let mut seen_dest = HashSet::<String>::new();
                    for j in (o_pos + 1)..seg_end {
                        if (view.pattern_stop_flags(p_start, j) & STOP_FLAG_NO_DROPOFF) != 0 {
                            continue;
                        }
                        let d_idx = view.pattern_stop(p_start, j);
                        if orig_set.contains(&d_idx) {
                            continue;
                        }
                        let d_slug = slug_cache
                            .entry(d_idx)
                            .or_insert_with(|| {
                                view.stop(d_idx)
                                    .get_slug()
                                    .unwrap()
                                    .to_str()
                                    .unwrap()
                                    .to_string()
                            })
                            .clone();
                        if d_slug == hub_slug || !seen_dest.insert(d_slug.clone()) {
                            continue;
                        }
                        let b = meta_by_slug.entry(d_slug).or_insert_with(|| MetaBucket {
                            hits: 0,
                            stop_idxs: IndexSet::new(),
                        });
                        b.hits += total_trips_for_pat;
                        b.stop_idxs.insert(d_idx);
                    }
                }
            }

            if meta_by_slug.is_empty() {
                return;
            }

            let mut by_tier: [Vec<(String, usize, DistanceTier)>; 4] =
                [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
            for (d_slug, meta) in &meta_by_slug {
                let mut min_raw_km = f64::INFINITY;
                for &oi in &orig_idxs {
                    let (o_lat, o_lon) = (view.stop_lat(oi), view.stop_lon(oi));
                    for &di in &meta.stop_idxs {
                        let km = haversine_km(o_lat, o_lon, view.stop_lat(di), view.stop_lon(di));
                        if km < min_raw_km {
                            min_raw_km = km;
                        }
                    }
                }
                let distance_km = round_to(1.2 * min_raw_km, 1);
                let tier = tier_for_distance(distance_km);
                let t_idx = match tier {
                    DistanceTier::Urban => 0,
                    DistanceTier::Regional => 1,
                    DistanceTier::InterCity => 2,
                    DistanceTier::LongDistance => 3,
                };
                by_tier[t_idx].push((d_slug.clone(), meta.hits, tier));
            }

            let mut selected_tiers = std::collections::BTreeMap::<String, DistanceTier>::new();
            for list in &mut by_tier {
                list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                for (d_slug, _, tier) in list.iter().take(2) {
                    selected_tiers.insert(d_slug.clone(), *tier);
                }
            }
            if selected_tiers.is_empty() {
                return;
            }

            struct PackedTimes {
                weekday: Vec<(i32, i32)>,
                saturday: Vec<(i32, i32)>,
                sunday: Vec<(i32, i32)>,
            }
            let mut packed_by_slug = IndexMap::<String, PackedTimes>::new();
            for d_slug in selected_tiers.keys() {
                packed_by_slug.insert(
                    d_slug.clone(),
                    PackedTimes {
                        weekday: Vec::new(),
                        saturday: Vec::new(),
                        sunday: Vec::new(),
                    },
                );
            }

            let day_kinds = [DayKind::Weekday, DayKind::Saturday, DayKind::Sunday];
            for &p_idx in &pat_set {
                let (p_start, p_end) = view.pattern_range(p_idx);
                let pat_len = (p_end - p_start) as usize;
                if pat_len < 2 {
                    continue;
                }
                let mut o_positions = Vec::new();
                for k in 0..(pat_len - 1) {
                    if orig_set.contains(&view.pattern_stop(p_start, k))
                        && (view.pattern_stop_flags(p_start, k) & STOP_FLAG_NO_PICKUP) == 0
                    {
                        o_positions.push(k);
                    }
                }
                if o_positions.is_empty() {
                    continue;
                }
                let mut dest_entries: Vec<(String, usize, usize)> = Vec::new();
                for m in 0..o_positions.len() {
                    let o_pos = o_positions[m];
                    let seg_end = o_positions.get(m + 1).copied().unwrap_or(pat_len);
                    let mut seen_dest = HashSet::<String>::new();
                    for j in (o_pos + 1)..seg_end {
                        if (view.pattern_stop_flags(p_start, j) & STOP_FLAG_NO_DROPOFF) != 0 {
                            continue;
                        }
                        let d_idx = view.pattern_stop(p_start, j);
                        if orig_set.contains(&d_idx) {
                            continue;
                        }
                        let Some(d_slug) = slug_cache.get(&d_idx) else {
                            continue;
                        };
                        if !selected_tiers.contains_key(d_slug) || !seen_dest.insert(d_slug.clone())
                        {
                            continue;
                        }
                        dest_entries.push((d_slug.clone(), o_pos, j));
                    }
                }
                if dest_entries.is_empty() {
                    continue;
                }

                for &dk in &day_kinds {
                    let list = shard.derived.trips_for_pat(dk, p_idx);
                    if list.is_empty() {
                        continue;
                    }
                    for &t_i in list {
                        let trip = view.day_trip(dk, t_i);
                        let t0_t = trip.get_t0_tenths();
                        let dep_off_idx = trip.get_dep_offset_idx();
                        let raw_arr = trip.get_arr_offset_idx();
                        let arr_off_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                            dep_off_idx
                        } else {
                            raw_arr
                        };
                        for (d_slug, o_pos, d_pos) in &dest_entries {
                            let dep10 = t0_t + view.offset_tenths(dep_off_idx, *o_pos);
                            if dep10 < 0 {
                                continue;
                            }
                            let arr10 = t0_t + view.offset_tenths(arr_off_idx, *d_pos);
                            if arr10 > dep10 && arr10 < 1_048_576 {
                                let p = packed_by_slug.get_mut(d_slug).unwrap();
                                match dk {
                                    DayKind::Weekday => p.weekday.push((dep10, arr10)),
                                    DayKind::Saturday => p.saturday.push((dep10, arr10)),
                                    DayKind::Sunday => p.sunday.push((dep10, arr10)),
                                }
                            }
                        }
                    }
                }
            }

            struct PackedDayWrapper {
                m: crate::types::HeadwayMetrics,
            }
            impl crate::tiers::HasHEff for PackedDayWrapper {
                fn h_eff(&self) -> Option<f64> {
                    self.m.h_eff
                }
            }

            for (d_slug, mut p) in packed_by_slug {
                let tier = selected_tiers[&d_slug];
                let (wd_m, _) = score_packed_direct_day(&mut p.weekday, tier);
                let (sat_m, _) = score_packed_direct_day(&mut p.saturday, tier);
                let (sun_m, _) = score_packed_direct_day(&mut p.sunday, tier);
                if wd_m.count_raw == 0 && sat_m.count_raw == 0 && sun_m.count_raw == 0 {
                    continue;
                }
                let sat_w = PackedDayWrapper { m: sat_m };
                let sun_w = PackedDayWrapper { m: sun_m };
                let wk_w = pick_worse_day(&sat_w, &sun_w);
                let (we_grade, _) = format_weekend_grade(
                    wk_w.m.grade,
                    sat_w.m.is_247,
                    sun_w.m.is_247,
                    wk_w.m.count_raw,
                );
                let cand = SummaryCandidate {
                    dest_slug: d_slug,
                    wd_grade: wd_m.display_grade,
                    we_grade,
                    wd_h_eff: wd_m.h_eff.filter(|v| v.is_finite()).map(|v| round_to(v, 1)),
                    we_h_eff: wk_w
                        .m
                        .h_eff
                        .filter(|v| v.is_finite())
                        .map(|v| round_to(v, 1)),
                };
                *best_ref = Some(match best_ref.take() {
                    None => cand,
                    Some(cur) => {
                        let cand_has_wd = cand.wd_grade != DisplayGrade::Dash;
                        let cur_has_wd = cur.wd_grade != DisplayGrade::Dash;
                        let better = if cand_has_wd != cur_has_wd {
                            cand_has_wd
                        } else {
                            display_grade_rank(cand.wd_grade)
                                .cmp(&display_grade_rank(cur.wd_grade))
                                .then_with(|| {
                                    display_grade_rank(cand.we_grade)
                                        .cmp(&display_grade_rank(cur.we_grade))
                                })
                                .then_with(|| {
                                    cand.wd_h_eff
                                        .unwrap_or(f64::INFINITY)
                                        .partial_cmp(&cur.wd_h_eff.unwrap_or(f64::INFINITY))
                                        .unwrap_or(Ordering::Equal)
                                })
                                .then_with(|| {
                                    cand.we_h_eff
                                        .unwrap_or(f64::INFINITY)
                                        .partial_cmp(&cur.we_h_eff.unwrap_or(f64::INFINITY))
                                        .unwrap_or(Ordering::Equal)
                                })
                                .then_with(|| cand.dest_slug.cmp(&cur.dest_slug))
                                .is_lt()
                        };
                        if better {
                            cand
                        } else {
                            cur
                        }
                    }
                });
            }
        });
    }

    match best {
        Some(c) => StationSummaryMetrics {
            wd_grade: Some(c.wd_grade),
            we_grade: Some(c.we_grade),
            wd_h_eff: c.wd_h_eff,
            we_h_eff: c.we_h_eff,
        },
        None => StationSummaryMetrics::default(),
    }
}

/// Fast station summary evaluator returning `(wd_grade, we_grade)` for callers needing grades only.
pub fn evaluate_station_summary_from_shards(
    hub_slug: &str,
    shard_entries: &[HubShardEntry<'_>],
) -> (Option<DisplayGrade>, Option<DisplayGrade>) {
    let m = evaluate_station_summary_metrics_from_shards(hub_slug, shard_entries);
    (m.wd_grade, m.we_grade)
}

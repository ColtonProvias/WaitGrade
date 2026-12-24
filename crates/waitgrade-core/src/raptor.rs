use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap, HashSet};

use indexmap::IndexSet;

use crate::headway::{compute_weekday_periods, haversine_km, js_round, mod1440, round_to};
use crate::pareto::{build_od_summary, filter_and_score_itineraries};
use crate::service_lines::normalized_service_from_record;
use crate::shard_eval::evaluate_leg_direct_grade;
use crate::shard_io::{
    shard_stop_indices, DayKind, LoadedShard, LoadedTransferGraph, SAME_ARR_OFFSET_SENTINEL,
    STOP_FLAG_NO_DROPOFF, STOP_FLAG_NO_PICKUP,
};
use crate::tiers::tier_for_distance;
use crate::transfer_policy::{
    compute_transfer_edge_penalty_tenths, day_kind_for_offset, effective_board_buffer_min,
    missed_connection_risk_tenths, progressive_hop_penalty_tenths,
    should_suppress_transfers_for_direct_dominance, tier_day_horizon, tier_max_transfers,
    walk_eligible, ServiceClass, TransferEdgePenaltyInput,
};
use crate::types::{
    DefaultServiceClass, DistanceTier, Itinerary, JourneyLeg, JourneyTransfer, ModeCode,
    OdDayEvaluation, ServiceDates, ServiceTierEvaluation, SourceKind, TransferKind,
    TransferSummary, TripSnapshot,
};

pub struct MultihopEndpoint<'a> {
    pub code: Option<&'a str>,
    pub slug: &'a str,
    pub name: &'a str,
    pub feed_stops: &'a [(String, Vec<String>)],
}

const NO_WALK_EDGE_IDX: u16 = u16::MAX;

#[derive(Clone)]
struct NodeWalkEdge {
    target: usize,
    walk_min: u8,
    kind: TransferKind,
    is_cross_feed: bool,
    label: Option<String>,
    transfer_type: u8,
    guaranteed: bool,
}

struct NodeInfo {
    shard_idx: usize,
    local_stop_idx: usize,
    lat: f64,
    lon: f64,
    hub_pen: u8,
    is_origin: bool,
    is_dest: bool,
    walk_edges: Vec<NodeWalkEdge>,
    rev_walk_sources: Vec<usize>,
}

struct PatMeta {
    shard_idx: usize,
    pat_idx: usize,
    stops: Vec<usize>,
    flags: Vec<u8>,
}

struct ShardPrecomp<'a> {
    shard: &'a LoadedShard,
    node_offset: usize,
    route_classes: Vec<ServiceClass>,
    route_modes: Vec<ModeCode>,
}

#[derive(Clone)]
struct PatTrip {
    trip_uid: u64,
    day_shift: i32,
    route_idx: u32,
    service_class: ServiceClass,
    dep_off_idx: u32,
    arr_off_idx: u32,
    t0_utc_t: i32,
    first_dep_utc_t: i32,
}

#[derive(Copy, Clone)]
struct TransferStepInfo {
    at_stop_node: u32,
    to_stop_node: u32,
    walk_min: u8,
    kind: TransferKind,
    wait_tenths: i32,
    penalty_tenths: i32,
    walk_edge_idx: u16,
}

#[derive(Copy, Clone)]
struct OfferNode {
    board_node: u32,
    alight_node: u32,
    shard_idx: u16,
    route_idx: u32,
    trip_uid: u64,
    day_shift: i8,
    board_dep_utc_t: i32,
    alight_arr_utc_t: i32,
    next_offer_id: Option<u32>,
    transfer_after: Option<TransferStepInfo>,
    final_phys_arr_t: i32,
    suffix_penalty_t: i32,
    transfers_rem: u8,
    walk_sum_min: u16,
    has_egress_walk: bool,
}

#[derive(Copy, Clone)]
struct OfferRef {
    dep_t: i32,
    eff_arr_t: i32,
    suffix_min_eff_t: i32,
    offer_id: u32,
    service_class: ServiceClass,
}

#[derive(Clone)]
struct EvalCandidate {
    itinerary: Itinerary,
    dep_utc_t: i32,
    phys_arr_utc_t: i32,
    eff_arr_utc_t: i32,
    root_offer_id: u32,
    access_walk: Option<TransferStepInfo>,
    total_transfers: u8,
    total_walk_min: u16,
}

#[derive(Clone)]
struct UnpackedTrace {
    dep_local_min: f64,
    phys_dur_min: f64,
    total_transfers: u8,
    total_walk_min: u16,
    includes_walk: bool,
    access_walk: Option<TransferStepInfo>,
    legs: Vec<OfferNode>,
}

struct DayOutcome {
    eval_direct: OdDayEvaluation,
    eval_all: OdDayEvaluation,
    kept_traces: Vec<UnpackedTrace>,
}

fn capnp_str(res: capnp::Result<capnp::text::Reader<'_>>) -> &str {
    crate::capnp_text::text_or_none(res).unwrap_or("")
}

fn node_stop_name_slug(node: &NodeInfo, shards: &[ShardPrecomp<'_>]) -> (String, String) {
    shards[node.shard_idx].shard.with_view(|view| {
        let st = view.stop(node.local_stop_idx);
        (
            capnp_str(st.get_name()).to_string(),
            capnp_str(st.get_slug()).to_string(),
        )
    })
}

fn route_service_short_name(shard: &LoadedShard, route_idx: u32) -> String {
    shard.with_view(|view| {
        let r = view.route(route_idx);
        normalized_service_from_record(
            capnp_str(r.get_id()),
            capnp_str(r.get_short_name()),
            capnp_str(r.get_long_name()),
            capnp_str(r.get_service_key()),
            capnp_str(r.get_display_short_name()),
            capnp_str(r.get_display_long_name()),
            capnp_str(r.get_color()),
            capnp_str(r.get_text_color()),
            r.get_sort_rank(),
        )
        .short_name
    })
}

fn transfer_step_label<'a>(step: &TransferStepInfo, nodes: &'a [NodeInfo]) -> Option<&'a str> {
    (step.walk_edge_idx != NO_WALK_EDGE_IDX)
        .then(|| {
            nodes[step.at_stop_node as usize]
                .walk_edges
                .get(step.walk_edge_idx as usize)
                .and_then(|we| we.label.as_deref())
        })
        .flatten()
}

fn count_route_dir_wd_departures(
    shard: &LoadedShard,
    route_idx: u32,
    board_stop_idx: usize,
    alight_stop_idx: usize,
) -> usize {
    shard.with_view(|view| {
        let mut total = 0usize;
        for &p_idx in &shard.derived.patterns_by_stop[board_stop_idx] {
            let (p_start, p_end) = view.pattern_range(p_idx);
            let pat_len = (p_end - p_start) as usize;
            let mut found_board = false;
            let mut valid_dir = false;
            for pos in 0..pat_len {
                let s_idx = view.pattern_stop(p_start, pos);
                let flags = view.pattern_stop_flags(p_start, pos);
                if s_idx == alight_stop_idx && found_board && (flags & STOP_FLAG_NO_DROPOFF) == 0 {
                    valid_dir = true;
                    break;
                }
                if s_idx == board_stop_idx && (flags & STOP_FLAG_NO_PICKUP) == 0 {
                    found_board = true;
                }
            }
            if !valid_dir {
                continue;
            }
            for &t_i in shard.derived.trips_for_pat(DayKind::Weekday, p_idx) {
                if view.day_trip(DayKind::Weekday, t_i).get_route_idx() == route_idx {
                    total += 1;
                }
            }
        }
        total
    })
}

fn precompute_shard(shard: &LoadedShard, node_offset: usize) -> ShardPrecomp<'_> {
    let (route_classes, route_modes) = shard.with_view(|view| {
        let num_routes = view.num_routes();
        let default_cls = shard.default_service_class;
        let mut modes = Vec::with_capacity(num_routes);
        let mut needs_span = default_cls == DefaultServiceClass::Intercity;
        for r_idx in 0..num_routes {
            let mode = view
                .route(r_idx as u32)
                .get_mode()
                .map(ModeCode::from_capnp)
                .unwrap_or(shard.default_mode);
            if default_cls == DefaultServiceClass::Auto && mode == ModeCode::Hsr {
                needs_span = true;
            }
            modes.push(mode);
        }

        let mut max_span_by_route = if needs_span {
            vec![0_i32; num_routes]
        } else {
            Vec::new()
        };
        if needs_span {
            for dk in [DayKind::Weekday, DayKind::Saturday, DayKind::Sunday] {
                let n = view.day_len(dk);
                for i in 0..n {
                    let tr = view.day_trip(dk, i);
                    let r_idx = tr.get_route_idx() as usize;
                    if max_span_by_route[r_idx] >= 3600 {
                        continue;
                    }
                    let p_idx = tr.get_pattern_idx() as usize;
                    let pat_len = view.pattern_len(p_idx);
                    if pat_len < 2 {
                        continue;
                    }
                    let dep_off = tr.get_dep_offset_idx();
                    let raw_arr = tr.get_arr_offset_idx();
                    let arr_off = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                        dep_off
                    } else {
                        raw_arr
                    };
                    let span =
                        view.offset_tenths(arr_off, pat_len - 1) - view.offset_tenths(dep_off, 0);
                    if span > max_span_by_route[r_idx] {
                        max_span_by_route[r_idx] = span;
                    }
                }
            }
        }

        let mut classes = Vec::with_capacity(num_routes);
        for (r_idx, &mode) in modes.iter().enumerate() {
            let span_t = max_span_by_route.get(r_idx).copied().unwrap_or(0);
            let cls = match default_cls {
                DefaultServiceClass::Urban => ServiceClass::Urban,
                DefaultServiceClass::Regional => ServiceClass::Regional,
                DefaultServiceClass::Intercity => {
                    if span_t >= 3600 {
                        ServiceClass::LongDistance
                    } else {
                        ServiceClass::InterCity
                    }
                }
                DefaultServiceClass::LongDistance => ServiceClass::LongDistance,
                DefaultServiceClass::Auto => match mode {
                    ModeCode::Metro
                    | ModeCode::Lrt
                    | ModeCode::Brt
                    | ModeCode::Bus
                    | ModeCode::Ferry => ServiceClass::Urban,
                    ModeCode::Hsr => {
                        if span_t >= 3600 {
                            ServiceClass::LongDistance
                        } else {
                            ServiceClass::InterCity
                        }
                    }
                    ModeCode::Rail => ServiceClass::Regional,
                },
            };
            classes.push(cls);
        }
        (classes, modes)
    });

    ShardPrecomp {
        shard,
        node_offset,
        route_classes,
        route_modes,
    }
}

#[allow(clippy::too_many_arguments)]
fn evaluate_multihop_day(
    base_day: DayKind,
    shards: &[ShardPrecomp<'_>],
    nodes: &[NodeInfo],
    orig_nodes: &[usize],
    orig_access_walks: &[(usize, u16, NodeWalkEdge)],
    orig_walk_target_mask: &[bool],
    surviving_pats: &[PatMeta],
    orig_min_legs: &[usize],
    dest_min_legs: &[usize],
    tier: DistanceTier,
    max_transfers: usize,
    day_horizon: i32,
    orig_tz_min: f64,
    disable_transfer_penalty: bool,
) -> DayOutcome {
    let mut arena: Vec<OfferNode> = Vec::new();
    let num_nodes = nodes.len();
    let mut offers_by_round: Vec<Vec<Vec<OfferRef>>> =
        vec![vec![Vec::new(); num_nodes]; max_transfers + 1];

    let max_horizon_min: i32 = match tier {
        DistanceTier::Urban => 360,
        DistanceTier::Regional => 720,
        DistanceTier::InterCity => 2160,
        DistanceTier::LongDistance => 7200,
    };
    let orig_tz_i32 = orig_tz_min as i32;
    let win_min_utc_t = -orig_tz_i32 * 10 - 600;
    let win_max_utc_t = (1440 - orig_tz_i32 + max_horizon_min) * 10;

    // Prebuild unrolled UTC trips per surviving pattern
    let mut pat_trips: Vec<Vec<PatTrip>> = Vec::with_capacity(surviving_pats.len());
    for pm in surviving_pats {
        let sp = &shards[pm.shard_idx];
        let tz_min = sp.shard.effective_tz_offset_min() as i32;
        let last_pos = pm.stops.len() - 1;
        let mut trips_vec = Vec::new();
        sp.shard.with_view(|view| {
            for day_shift in -1..=day_horizon {
                let dk = day_kind_for_offset(base_day, day_shift);
                let shift_utc_t = day_shift * 14_400 - tz_min * 10;
                let pat_trip_idxs = sp.shard.derived.trips_for_pat(dk, pm.pat_idx);
                for &t_i in pat_trip_idxs {
                    let tr = view.day_trip(dk, t_i);
                    let r_idx = tr.get_route_idx();
                    let dep_off_idx = tr.get_dep_offset_idx();
                    let raw_arr = tr.get_arr_offset_idx();
                    let arr_off_idx = if raw_arr == SAME_ARR_OFFSET_SENTINEL {
                        dep_off_idx
                    } else {
                        raw_arr
                    };
                    let t0_utc_t = tr.get_t0_tenths() + shift_utc_t;
                    let first_dep_utc_t = t0_utc_t + view.offset_tenths(dep_off_idx, 0);
                    let last_arr_utc_t = t0_utc_t + view.offset_tenths(arr_off_idx, last_pos);
                    if last_arr_utc_t < win_min_utc_t || first_dep_utc_t > win_max_utc_t {
                        continue;
                    }
                    let trip_uid = ((pm.shard_idx as u64) << 48)
                        | (((day_shift + 16) as u64) << 32)
                        | (t_i as u64);
                    trips_vec.push(PatTrip {
                        trip_uid,
                        day_shift,
                        route_idx: r_idx,
                        service_class: sp.route_classes[r_idx as usize],
                        dep_off_idx,
                        arr_off_idx,
                        t0_utc_t,
                        first_dep_utc_t,
                    });
                }
            }
        });
        trips_vec.sort_by_key(|t| (t.first_dep_utc_t, t.trip_uid));
        pat_trips.push(trips_vec);
    }

    let finalize_round_offers =
        |round_offers: &mut [Vec<OfferRef>], arena: &[OfferNode]| -> Vec<Option<ServiceClass>> {
            let mut max_cls_by_node = vec![None; round_offers.len()];
            for (n_idx, list) in round_offers.iter_mut().enumerate() {
                if list.is_empty() {
                    continue;
                }
                list.sort_by(|a, b| {
                    a.dep_t
                        .cmp(&b.dep_t)
                        .then_with(|| a.service_class.cmp(&b.service_class))
                        .then_with(|| a.eff_arr_t.cmp(&b.eff_arr_t))
                        .then_with(|| {
                            let oa = &arena[a.offer_id as usize];
                            let ob = &arena[b.offer_id as usize];
                            oa.final_phys_arr_t
                                .cmp(&ob.final_phys_arr_t)
                                .then_with(|| oa.transfers_rem.cmp(&ob.transfers_rem))
                                .then_with(|| oa.walk_sum_min.cmp(&ob.walk_sum_min))
                        })
                });
                let mut write = 0usize;
                let mut max_cls: Option<ServiceClass> = None;
                for read in 0..list.len() {
                    if write > 0
                        && list[write - 1].dep_t == list[read].dep_t
                        && list[write - 1].service_class == list[read].service_class
                    {
                        continue;
                    }
                    let oref = list[read];
                    list[write] = oref;
                    write += 1;
                    max_cls = Some(match max_cls {
                        None => oref.service_class,
                        Some(prev) => prev.max(oref.service_class),
                    });
                }
                list.truncate(write);
                let mut run_min = i32::MAX;
                for oref in list.iter_mut().rev() {
                    if oref.eff_arr_t < run_min {
                        run_min = oref.eff_arr_t;
                    }
                    oref.suffix_min_eff_t = run_min;
                }
                max_cls_by_node[n_idx] = max_cls;
            }
            max_cls_by_node
        };

    // Round r = 0: final transit leg reaching destination (directly or via 1 egress walk)
    for (p_idx_surv, pm) in surviving_pats.iter().enumerate() {
        if !pm.stops.iter().any(|&n| dest_min_legs[n] == 0) {
            continue;
        }
        let sp = &shards[pm.shard_idx];
        let pat_len = pm.stops.len();
        sp.shard.with_view(|view| {
            for tr in &pat_trips[p_idx_surv] {
                #[derive(Copy, Clone)]
                struct BestSuffix {
                    eff_arr_t: i32,
                    phys_arr_t: i32,
                    penalty_t: i32,
                    walk_min: u16,
                    alight_node: usize,
                    alight_arr_t: i32,
                    egress: Option<TransferStepInfo>,
                }
                let mut best_after: Option<BestSuffix> = None;

                for pos in (0..pat_len).rev() {
                    let node = pm.stops[pos];
                    let stop_flags = pm.flags[pos];
                    if pos < pat_len - 1 && (stop_flags & STOP_FLAG_NO_PICKUP) == 0 {
                        if let Some(best) = best_after {
                            let can_board_here = orig_min_legs[node] <= max_transfers
                                && (orig_min_legs[node] > 0
                                    || nodes[node].is_origin
                                    || orig_walk_target_mask[node]);
                            if can_board_here {
                                let dep_t = tr.t0_utc_t + view.offset_tenths(tr.dep_off_idx, pos);
                                if best.phys_arr_t > dep_t {
                                    let offer_id = arena.len() as u32;
                                    arena.push(OfferNode {
                                        board_node: node as u32,
                                        alight_node: best.alight_node as u32,
                                        shard_idx: pm.shard_idx as u16,
                                        route_idx: tr.route_idx,
                                        trip_uid: tr.trip_uid,
                                        day_shift: tr.day_shift as i8,
                                        board_dep_utc_t: dep_t,
                                        alight_arr_utc_t: best.alight_arr_t,
                                        next_offer_id: None,
                                        transfer_after: best.egress,
                                        final_phys_arr_t: best.phys_arr_t,
                                        suffix_penalty_t: best.penalty_t,
                                        transfers_rem: if best.egress.is_some() { 1 } else { 0 },
                                        walk_sum_min: best.walk_min,
                                        has_egress_walk: best.egress.is_some(),
                                    });
                                    offers_by_round[0][node].push(OfferRef {
                                        dep_t,
                                        eff_arr_t: best.eff_arr_t,
                                        suffix_min_eff_t: best.eff_arr_t,
                                        offer_id,
                                        service_class: tr.service_class,
                                    });
                                }
                            }
                        }
                    }

                    if pos > 0
                        && dest_min_legs[node] == 0
                        && (stop_flags & STOP_FLAG_NO_DROPOFF) == 0
                    {
                        let arr_t = tr.t0_utc_t + view.offset_tenths(tr.arr_off_idx, pos);
                        let mut cand_opt: Option<BestSuffix> = None;
                        if nodes[node].is_dest {
                            cand_opt = Some(BestSuffix {
                                eff_arr_t: arr_t,
                                phys_arr_t: arr_t,
                                penalty_t: 0,
                                walk_min: 0,
                                alight_node: node,
                                alight_arr_t: arr_t,
                                egress: None,
                            });
                        } else {
                            for (we_idx, we) in nodes[node].walk_edges.iter().enumerate() {
                                if !nodes[we.target].is_dest {
                                    continue;
                                }
                                let phys_t = arr_t + (we.walk_min as i32) * 10;
                                let pen_t = if disable_transfer_penalty {
                                    0
                                } else {
                                    let to_sh = shards[nodes[we.target].shard_idx].shard;
                                    compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
                                        hub_pen_u: nodes[node].hub_pen,
                                        hub_pen_v: nodes[we.target].hub_pen,
                                        walk_min: we.walk_min,
                                        is_cross_feed: we.is_cross_feed,
                                        from_class: sp.shard.transfer_class,
                                        to_class: to_sh.transfer_class,
                                        transfer_type: we.transfer_type,
                                        hop_index_1based: 1,
                                    })
                                };
                                let eff_t = phys_t + pen_t;
                                if cand_opt
                                    .is_none_or(|p| (eff_t, phys_t) < (p.eff_arr_t, p.phys_arr_t))
                                {
                                    cand_opt = Some(BestSuffix {
                                        eff_arr_t: eff_t,
                                        phys_arr_t: phys_t,
                                        penalty_t: pen_t,
                                        walk_min: we.walk_min as u16,
                                        alight_node: node,
                                        alight_arr_t: arr_t,
                                        egress: Some(TransferStepInfo {
                                            at_stop_node: node as u32,
                                            to_stop_node: we.target as u32,
                                            walk_min: we.walk_min,
                                            kind: we.kind,
                                            wait_tenths: 0,
                                            penalty_tenths: pen_t,
                                            walk_edge_idx: we_idx as u16,
                                        }),
                                    });
                                }
                            }
                        }

                        if let Some(cand) = cand_opt {
                            if best_after.is_none_or(|p| {
                                (cand.eff_arr_t, cand.phys_arr_t) < (p.eff_arr_t, p.phys_arr_t)
                            }) {
                                best_after = Some(cand);
                            }
                        }
                    }
                }
            }
        });
    }
    let mut prev_max_class = finalize_round_offers(&mut offers_by_round[0], &arena);

    const ALL_CLASSES: [ServiceClass; 4] = [
        ServiceClass::Urban,
        ServiceClass::Regional,
        ServiceClass::InterCity,
        ServiceClass::LongDistance,
    ];

    // Exact mask & time horizon of nodes/departures reachable by `is_last_round` (or direct origin/access-walk)
    let mut penultimate_board_mask = orig_walk_target_mask.to_vec();
    for &o in orig_nodes {
        penultimate_board_mask[o] = true;
    }
    let mut max_last_round_arr_t = i32::MIN;
    for (p_idx_surv, pm) in surviving_pats.iter().enumerate() {
        let Some(first_o) =
            pm.stops.iter().enumerate().position(|(pos, &n)| {
                nodes[n].is_origin && (pm.flags[pos] & STOP_FLAG_NO_PICKUP) == 0
            })
        else {
            continue;
        };
        let sp = &shards[pm.shard_idx];
        let allow_xfers = sp.shard.allow_transfers;
        let mut last_drop = first_o;
        for pos in (first_o + 1)..pm.stops.len() {
            let u = pm.stops[pos];
            if (pm.flags[pos] & STOP_FLAG_NO_DROPOFF) != 0 || nodes[u].is_dest {
                continue;
            }
            last_drop = pos;
            penultimate_board_mask[u] |= allow_xfers;
            for we in &nodes[u].walk_edges {
                if !nodes[we.target].is_dest && (we.is_cross_feed || allow_xfers) {
                    penultimate_board_mask[we.target] = true;
                }
            }
        }
        if last_drop > first_o {
            let pat_same_tz = (sp.shard.effective_tz_offset_min() as f64 - orig_tz_min).abs() < 0.5;
            sp.shard.with_view(|view| {
                for tr in &pat_trips[p_idx_surv] {
                    let ok = if pat_same_tz {
                        tr.day_shift == 0
                    } else {
                        (-1..=1).contains(&tr.day_shift)
                    };
                    if ok {
                        max_last_round_arr_t = max_last_round_arr_t
                            .max(tr.t0_utc_t + view.offset_tenths(tr.arr_off_idx, last_drop));
                    }
                }
            });
        }
    }
    let max_gap_t = shards
        .iter()
        .map(|s| (s.shard.min_guaranteed_conn_min as i32) * 10)
        .max()
        .unwrap_or(0)
        .max(300);
    let max_slack_t = shards
        .iter()
        .flat_map(|s| s.route_classes.iter())
        .map(|c| js_round(c.max_slack_min() * 10.0) as i32)
        .max()
        .unwrap_or(100);
    let max_penultimate_dep_t = max_last_round_arr_t
        .saturating_add(max_gap_t)
        .saturating_add(max_slack_t);

    // Rounds r = 1 ..= max_transfers
    for r in 1..=max_transfers {
        let is_last_round = r == max_transfers;
        let is_penultimate = r + 1 == max_transfers;
        let mut node_has_prev_or_walk = vec![false; num_nodes];
        for node in 0..num_nodes {
            if nodes[node].is_dest {
                continue;
            }
            let allow_xfers = shards[nodes[node].shard_idx].shard.allow_transfers;
            node_has_prev_or_walk[node] = (allow_xfers && !offers_by_round[r - 1][node].is_empty())
                || nodes[node].walk_edges.iter().any(|we| {
                    !nodes[we.target].is_dest
                        && (we.is_cross_feed || allow_xfers)
                        && !offers_by_round[r - 1][we.target].is_empty()
                });
        }

        let max_prefix_legs = max_transfers - r;
        let can_board_node = |node: usize| -> bool {
            if is_last_round {
                nodes[node].is_origin
            } else if is_penultimate {
                penultimate_board_mask[node]
            } else {
                orig_min_legs[node] <= max_prefix_legs
                    && (orig_min_legs[node] > 0
                        || nodes[node].is_origin
                        || orig_walk_target_mask[node])
            }
        };

        for (p_idx_surv, pm) in surviving_pats.iter().enumerate() {
            let pat_len = pm.stops.len();
            let Some(first_board_pos) = (0..pat_len - 1).find(|&pos| {
                (pm.flags[pos] & STOP_FLAG_NO_PICKUP) == 0 && can_board_node(pm.stops[pos])
            }) else {
                continue;
            };
            let Some(last_alight_pos) = ((first_board_pos + 1)..pat_len).rev().find(|&pos| {
                node_has_prev_or_walk[pm.stops[pos]] && (pm.flags[pos] & STOP_FLAG_NO_DROPOFF) == 0
            }) else {
                continue;
            };
            let sp = &shards[pm.shard_idx];
            let pat_same_tz = (sp.shard.effective_tz_offset_min() as f64 - orig_tz_min).abs() < 0.5;

            sp.shard.with_view(|view| {
                for tr in &pat_trips[p_idx_surv] {
                    if is_last_round
                        && ((pat_same_tz && tr.day_shift != 0)
                            || (!pat_same_tz && !(-1..=1).contains(&tr.day_shift)))
                    {
                        continue;
                    }
                    if is_penultimate
                        && pat_same_tz
                        && tr.day_shift > 0
                        && tr.first_dep_utc_t > max_penultimate_dep_t
                    {
                        continue;
                    }
                    let tr_slack_min = tr.service_class.max_slack_min();
                    let slack_by_cls = ALL_CLASSES
                        .map(|cls| js_round(tr_slack_min.max(cls.max_slack_min()) * 10.0) as i32);

                    #[derive(Copy, Clone)]
                    struct BestNext {
                        eff_arr_t: i32,
                        phys_arr_t: i32,
                        penalty_t: i32,
                        transfers_rem: u8,
                        walk_sum_min: u16,
                        alight_node: usize,
                        alight_arr_t: i32,
                        next_offer_id: u32,
                        transfer_info: TransferStepInfo,
                        has_egress_walk: bool,
                    }
                    let mut best_after: Option<BestNext> = None;

                    for pos in (first_board_pos..=last_alight_pos).rev() {
                        let node = pm.stops[pos];
                        let stop_flags = pm.flags[pos];

                        if pos < last_alight_pos && (stop_flags & STOP_FLAG_NO_PICKUP) == 0 {
                            if let Some(best) = best_after {
                                if can_board_node(node) {
                                    let dep_t =
                                        tr.t0_utc_t + view.offset_tenths(tr.dep_off_idx, pos);
                                    if best.phys_arr_t > dep_t {
                                        let offer_id = arena.len() as u32;
                                        arena.push(OfferNode {
                                            board_node: node as u32,
                                            alight_node: best.alight_node as u32,
                                            shard_idx: pm.shard_idx as u16,
                                            route_idx: tr.route_idx,
                                            trip_uid: tr.trip_uid,
                                            day_shift: tr.day_shift as i8,
                                            board_dep_utc_t: dep_t,
                                            alight_arr_utc_t: best.alight_arr_t,
                                            next_offer_id: Some(best.next_offer_id),
                                            transfer_after: Some(best.transfer_info),
                                            final_phys_arr_t: best.phys_arr_t,
                                            suffix_penalty_t: best.penalty_t,
                                            transfers_rem: best.transfers_rem,
                                            walk_sum_min: best.walk_sum_min,
                                            has_egress_walk: best.has_egress_walk,
                                        });
                                        offers_by_round[r][node].push(OfferRef {
                                            dep_t,
                                            eff_arr_t: best.eff_arr_t,
                                            suffix_min_eff_t: best.eff_arr_t,
                                            offer_id,
                                            service_class: tr.service_class,
                                        });
                                    }
                                }
                            }
                        }

                        if pos > first_board_pos
                            && node_has_prev_or_walk[node]
                            && (stop_flags & STOP_FLAG_NO_DROPOFF) == 0
                        {
                            let arr_t = tr.t0_utc_t + view.offset_tenths(tr.arr_off_idx, pos);

                            let mut eval_target =
                                |target_node: usize,
                                 walk_min: u8,
                                 kind: TransferKind,
                                 is_cross_feed: bool,
                                 transfer_type: u8,
                                 guaranteed: bool,
                                 walk_edge_idx: u16| {
                                    let target_list = &offers_by_round[r - 1][target_node];
                                    let (false, Some(node_max_cls)) =
                                        (target_list.is_empty(), prev_max_class[target_node])
                                    else {
                                        return;
                                    };
                                    let to_sh = shards[nodes[target_node].shard_idx].shard;
                                    let is_guar = guaranteed || transfer_type == 1;
                                    let walk_t = (walk_min as i32) * 10;
                                    let buf_by_cls = ALL_CLASSES.map(|cls| {
                                        js_round(
                                            effective_board_buffer_min(
                                                cls,
                                                !is_cross_feed,
                                                sp.shard.transfer_class,
                                                to_sh.transfer_class,
                                                sp.shard.min_guaranteed_conn_min,
                                                to_sh.min_guaranteed_conn_min,
                                                transfer_type,
                                            ) * 10.0,
                                        ) as i32
                                    });
                                    let eff_buf_t = buf_by_cls[node_max_cls as usize];
                                    let eff_slack_t = slack_by_cls[node_max_cls as usize];
                                    let lo_t = arr_t + walk_t.max(buf_by_cls[0]);
                                    let hi_t = arr_t + walk_t.max(eff_buf_t) + eff_slack_t;
                                    if target_list[0].dep_t > hi_t
                                        || target_list[target_list.len() - 1].dep_t < lo_t
                                    {
                                        return;
                                    }
                                    let base_pen_hop1_t = if disable_transfer_penalty {
                                        0
                                    } else {
                                        compute_transfer_edge_penalty_tenths(
                                            TransferEdgePenaltyInput {
                                                hub_pen_u: nodes[node].hub_pen,
                                                hub_pen_v: nodes[target_node].hub_pen,
                                                walk_min,
                                                is_cross_feed,
                                                from_class: sp.shard.transfer_class,
                                                to_class: to_sh.transfer_class,
                                                transfer_type,
                                                hop_index_1based: 1,
                                            },
                                        )
                                    };
                                    let start_idx = target_list.partition_point(|o| o.dep_t < lo_t);
                                    if start_idx >= target_list.len()
                                        || best_after.is_some_and(|p| {
                                            target_list[start_idx]
                                                .suffix_min_eff_t
                                                .saturating_add(base_pen_hop1_t)
                                                > p.eff_arr_t
                                        })
                                    {
                                        return;
                                    }
                                    for (off_i, oref) in target_list[start_idx..].iter().enumerate()
                                    {
                                        if oref.dep_t > hi_t
                                            || best_after.is_some_and(|p| {
                                                oref.suffix_min_eff_t
                                                    .saturating_add(base_pen_hop1_t)
                                                    > p.eff_arr_t
                                            })
                                        {
                                            break;
                                        }
                                        if best_after.is_some_and(|p| {
                                            oref.eff_arr_t.saturating_add(base_pen_hop1_t)
                                                > p.eff_arr_t
                                        }) {
                                            continue;
                                        }
                                        let cls_idx = oref.service_class as usize;
                                        let min_gap_t = walk_t.max(buf_by_cls[cls_idx]);
                                        let wait_t = oref.dep_t - arr_t;
                                        if wait_t < min_gap_t
                                            || wait_t > min_gap_t + slack_by_cls[cls_idx]
                                        {
                                            continue;
                                        }
                                        let next_off = &arena[oref.offer_id as usize];
                                        let xfers_rem = next_off.transfers_rem + 1;
                                        if next_off.trip_uid == tr.trip_uid
                                            || xfers_rem > max_transfers as u8
                                        {
                                            continue;
                                        }
                                        let edge_pen_t = if disable_transfer_penalty {
                                            0
                                        } else {
                                            let base_t = base_pen_hop1_t
                                                + progressive_hop_penalty_tenths(xfers_rem);
                                            let wait_after_walk_m =
                                                (wait_t - walk_t).max(0) as f64 / 10.0;
                                            let h_next = target_list
                                                .get(start_idx + off_i + 1)
                                                .map(|n| (n.dep_t - oref.dep_t) as f64 / 10.0)
                                                .filter(|&g| g > 0.0);
                                            base_t
                                                + missed_connection_risk_tenths(
                                                    wait_after_walk_m,
                                                    h_next,
                                                    is_guar,
                                                )
                                        };
                                        let total_pen_t = next_off.suffix_penalty_t + edge_pen_t;
                                        let phys_t = next_off.final_phys_arr_t;
                                        let eff_t = phys_t + total_pen_t;
                                        let walk_sum = next_off.walk_sum_min + walk_min as u16;
                                        if best_after.is_none_or(|p| {
                                            (eff_t, phys_t, xfers_rem, walk_sum)
                                                < (
                                                    p.eff_arr_t,
                                                    p.phys_arr_t,
                                                    p.transfers_rem,
                                                    p.walk_sum_min,
                                                )
                                        }) {
                                            best_after = Some(BestNext {
                                                eff_arr_t: eff_t,
                                                phys_arr_t: phys_t,
                                                penalty_t: total_pen_t,
                                                transfers_rem: xfers_rem,
                                                walk_sum_min: walk_sum,
                                                alight_node: node,
                                                alight_arr_t: arr_t,
                                                next_offer_id: oref.offer_id,
                                                transfer_info: TransferStepInfo {
                                                    at_stop_node: node as u32,
                                                    to_stop_node: target_node as u32,
                                                    walk_min,
                                                    kind,
                                                    wait_tenths: (wait_t - walk_t).max(0),
                                                    penalty_tenths: edge_pen_t,
                                                    walk_edge_idx,
                                                },
                                                has_egress_walk: next_off.has_egress_walk,
                                            });
                                        }
                                    }
                                };

                            if sp.shard.allow_transfers {
                                eval_target(
                                    node,
                                    0,
                                    TransferKind::InStation,
                                    false,
                                    0,
                                    false,
                                    NO_WALK_EDGE_IDX,
                                );
                            }
                            for (we_idx, we) in nodes[node].walk_edges.iter().enumerate() {
                                if !nodes[we.target].is_dest
                                    && (we.is_cross_feed || sp.shard.allow_transfers)
                                {
                                    eval_target(
                                        we.target,
                                        we.walk_min,
                                        we.kind,
                                        we.is_cross_feed,
                                        we.transfer_type,
                                        we.guaranteed,
                                        we_idx as u16,
                                    );
                                }
                            }
                        }
                    }
                }
            });
        }
        prev_max_class = finalize_round_offers(&mut offers_by_round[r], &arena);
    }

    let mut candidates: Vec<EvalCandidate> = Vec::new();
    let mut push_candidate = |oref: &OfferRef,
                              same_tz: bool,
                              ready_offset_t: i32,
                              extra_pen_t: i32,
                              access_walk: Option<TransferStepInfo>,
                              extra_xfers: u8,
                              extra_walk_min: u16| {
        let off = &arena[oref.offer_id as usize];
        if (off.transfers_rem as usize) + (extra_xfers as usize) > max_transfers {
            return;
        }
        let dep_utc_t = off.board_dep_utc_t - ready_offset_t;
        let dep_local = dep_utc_t as f64 / 10.0 + orig_tz_min;
        let allow = if same_tz {
            off.day_shift == 0
        } else {
            (0.0..1440.0).contains(&dep_local)
        };
        if !allow {
            return;
        }
        let arr_local = off.final_phys_arr_t as f64 / 10.0 + orig_tz_min;
        if arr_local <= dep_local {
            return;
        }
        let total_pen_t = off.suffix_penalty_t + extra_pen_t;
        let is_direct = access_walk.is_none() && off.transfers_rem == 0 && !off.has_egress_walk;
        candidates.push(EvalCandidate {
            itinerary: Itinerary {
                dep_min: dep_local,
                arr_min: arr_local,
                is_direct,
                route_idx: None,
                service_tier: None,
                transfer_penalty_min: (!is_direct).then_some(total_pen_t as f64 / 10.0),
            },
            dep_utc_t,
            phys_arr_utc_t: off.final_phys_arr_t,
            eff_arr_utc_t: off.final_phys_arr_t + total_pen_t,
            root_offer_id: oref.offer_id,
            access_walk,
            total_transfers: off.transfers_rem + extra_xfers,
            total_walk_min: off.walk_sum_min + extra_walk_min,
        });
    };

    for round_offers in offers_by_round.iter().take(max_transfers + 1) {
        for &o_node in orig_nodes {
            let board_tz = shards[nodes[o_node].shard_idx]
                .shard
                .effective_tz_offset_min() as f64;
            let same_tz = (board_tz - orig_tz_min).abs() < 0.5;
            for oref in &round_offers[o_node] {
                push_candidate(oref, same_tz, 0, 0, None, 0, 0);
            }
        }
    }

    for round_offers in offers_by_round.iter().take(max_transfers) {
        for &(o_node, we_idx, ref we) in orig_access_walks {
            let access_pen_t = if disable_transfer_penalty {
                0
            } else {
                let from_sh = shards[nodes[o_node].shard_idx].shard;
                let to_sh = shards[nodes[we.target].shard_idx].shard;
                compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
                    hub_pen_u: nodes[o_node].hub_pen,
                    hub_pen_v: nodes[we.target].hub_pen,
                    walk_min: we.walk_min,
                    is_cross_feed: we.is_cross_feed,
                    from_class: from_sh.transfer_class,
                    to_class: to_sh.transfer_class,
                    transfer_type: we.transfer_type,
                    hop_index_1based: 1,
                })
            };
            let target_tz = shards[nodes[we.target].shard_idx]
                .shard
                .effective_tz_offset_min() as f64;
            let same_tz = (target_tz - orig_tz_min).abs() < 0.5;
            let acc_step = Some(TransferStepInfo {
                at_stop_node: o_node as u32,
                to_stop_node: we.target as u32,
                walk_min: we.walk_min,
                kind: we.kind,
                wait_tenths: 0,
                penalty_tenths: access_pen_t,
                walk_edge_idx: we_idx,
            });
            let ready_offset_t = (we.walk_min as i32) * 10;
            for oref in &round_offers[we.target] {
                push_candidate(
                    oref,
                    same_tz,
                    ready_offset_t,
                    access_pen_t,
                    acc_step,
                    1,
                    we.walk_min as u16,
                );
            }
        }
    }

    let direct_itins: Vec<Itinerary> = candidates
        .iter()
        .filter(|c| c.itinerary.is_direct)
        .map(|c| c.itinerary.clone())
        .collect();
    let all_itins: Vec<Itinerary> = candidates.iter().map(|c| c.itinerary.clone()).collect();

    let (eval_direct, _) = filter_and_score_itineraries(&direct_itins, tier);
    let (eval_all, pareto_kept) = filter_and_score_itineraries(&all_itins, tier);

    let mut kept_traces = Vec::with_capacity(pareto_kept.len());
    for kp in &pareto_kept {
        if let Some(best_match) = candidates
            .iter()
            .filter(|c| {
                (c.itinerary.dep_min - kp.dep_min).abs() <= 1e-4
                    && (c.itinerary.arr_min - kp.arr_min).abs() <= 1e-4
                    && c.itinerary.is_direct == kp.is_direct
                    && (c.itinerary.transfer_penalty_min.unwrap_or(0.0)
                        - kp.transfer_penalty_min.unwrap_or(0.0))
                    .abs()
                        <= 1e-4
            })
            .min_by_key(|c| (c.total_transfers, c.total_walk_min, c.eff_arr_utc_t))
        {
            let mut legs = Vec::new();
            let mut cur_id = Some(best_match.root_offer_id);
            while let Some(id) = cur_id {
                let node = arena[id as usize];
                cur_id = node.next_offer_id;
                legs.push(node);
            }
            kept_traces.push(UnpackedTrace {
                dep_local_min: best_match.itinerary.dep_min,
                phys_dur_min: (best_match.phys_arr_utc_t - best_match.dep_utc_t) as f64 / 10.0,
                total_transfers: best_match.total_transfers,
                total_walk_min: best_match.total_walk_min,
                includes_walk: best_match.total_walk_min > 0,
                access_walk: best_match.access_walk,
                legs,
            });
        }
    }

    DayOutcome {
        eval_direct,
        eval_all,
        kept_traces,
    }
}

fn to_journey_transfer(
    step: &TransferStepInfo,
    nodes: &[NodeInfo],
    shards: &[ShardPrecomp<'_>],
) -> JourneyTransfer {
    let (at_name, at_slug) = node_stop_name_slug(&nodes[step.at_stop_node as usize], shards);
    let (to_name, to_slug) = if step.at_stop_node == step.to_stop_node {
        (at_name.clone(), at_slug.clone())
    } else {
        node_stop_name_slug(&nodes[step.to_stop_node as usize], shards)
    };
    let differ = step.at_stop_node != step.to_stop_node && to_name != at_name;
    JourneyTransfer {
        at_stop_name: at_name,
        to_stop_name: differ.then_some(to_name),
        at_stop_slug: (!at_slug.is_empty()).then_some(at_slug),
        to_stop_slug: (differ && !to_slug.is_empty()).then_some(to_slug),
        walk_min: step.walk_min,
        kind: Some(step.kind),
        wait_min_typical: js_round((step.wait_tenths.max(0) as f64) / 10.0) as u16,
        penalty_min: Some(js_round((step.penalty_tenths.max(0) as f64) / 10.0) as u8),
        label: transfer_step_label(step, nodes).map(str::to_string),
    }
}

pub fn evaluate_multihop_trip(
    origin: &MultihopEndpoint<'_>,
    dest: &MultihopEndpoint<'_>,
    shards: &HashMap<String, &LoadedShard>,
    transfers: &LoadedTransferGraph,
    disable_transfer_penalty: bool,
) -> Option<TripSnapshot> {
    evaluate_multihop_trip_with_graphs(origin, dest, shards, &[transfers], disable_transfer_penalty)
}

pub fn evaluate_multihop_trip_with_graphs(
    origin: &MultihopEndpoint<'_>,
    dest: &MultihopEndpoint<'_>,
    shards: &HashMap<String, &LoadedShard>,
    transfer_graphs: &[&LoadedTransferGraph],
    disable_transfer_penalty: bool,
) -> Option<TripSnapshot> {
    let feed_order: BTreeSet<&str> = shards.keys().map(String::as_str).collect();
    if feed_order.is_empty() {
        return None;
    }

    let mut feed_to_sidx = HashMap::<&str, usize>::new();
    let mut shard_precomps = Vec::<ShardPrecomp<'_>>::new();
    let mut nodes = Vec::<NodeInfo>::new();

    for fid in feed_order {
        let sh = *shards.get(fid)?;
        let s_idx = shard_precomps.len();
        feed_to_sidx.insert(fid, s_idx);
        let node_offset = nodes.len();
        sh.with_view(|view| {
            let n_stops = view.num_stops();
            nodes.reserve(n_stops);
            for (st_i, &hub_pen) in sh
                .derived
                .hub_transfer_penalty
                .iter()
                .enumerate()
                .take(n_stops)
            {
                nodes.push(NodeInfo {
                    shard_idx: s_idx,
                    local_stop_idx: st_i,
                    lat: view.stop_lat(st_i),
                    lon: view.stop_lon(st_i),
                    hub_pen,
                    is_origin: false,
                    is_dest: false,
                    walk_edges: Vec::new(),
                    rev_walk_sources: Vec::new(),
                });
            }
        });
        shard_precomps.push(precompute_shard(sh, node_offset));
    }

    let mut orig_nodes = Vec::<usize>::new();
    let mut orig_node_set = HashSet::<usize>::new();
    let mut orig_tz_opt: Option<(i16, ServiceDates, bool)> = None;
    for (fid, stop_ids) in origin.feed_stops {
        let Some(&s_idx) = feed_to_sidx.get(fid.as_str()) else {
            continue;
        };
        let sp = &shard_precomps[s_idx];
        let is_multi_tz = sp.shard.is_multi_timezone;
        for st_idx in shard_stop_indices(sp.shard, stop_ids) {
            let n_id = sp.node_offset + st_idx;
            if orig_node_set.insert(n_id) {
                nodes[n_id].is_origin = true;
                orig_nodes.push(n_id);
                if orig_tz_opt
                    .as_ref()
                    .is_none_or(|(_, _, prev)| *prev && !is_multi_tz)
                {
                    orig_tz_opt = Some((
                        sp.shard.effective_stop_tz_offset_min(st_idx),
                        sp.shard.dates.clone(),
                        is_multi_tz,
                    ));
                }
            }
        }
    }

    let mut dest_nodes = Vec::<usize>::new();
    let mut dest_node_set = HashSet::<usize>::new();
    for (fid, stop_ids) in dest.feed_stops {
        let Some(&s_idx) = feed_to_sidx.get(fid.as_str()) else {
            continue;
        };
        let sp = &shard_precomps[s_idx];
        for st_idx in shard_stop_indices(sp.shard, stop_ids) {
            let n_id = sp.node_offset + st_idx;
            if !orig_node_set.contains(&n_id) && dest_node_set.insert(n_id) {
                nodes[n_id].is_dest = true;
                dest_nodes.push(n_id);
            }
        }
    }

    if orig_nodes.is_empty() || dest_nodes.is_empty() {
        return None;
    }

    let (orig_tz_i16, primary_dates, _) = orig_tz_opt?;
    let orig_tz_min = orig_tz_i16 as f64;

    let mut min_raw_km = f64::INFINITY;
    for &on in &orig_nodes {
        for &dn in &dest_nodes {
            min_raw_km = min_raw_km.min(haversine_km(
                nodes[on].lat,
                nodes[on].lon,
                nodes[dn].lat,
                nodes[dn].lon,
            ));
        }
    }
    let distance_km = round_to(1.2 * min_raw_km, 1);
    let tier = tier_for_distance(distance_km);
    let max_transfers = tier_max_transfers(tier);
    let max_rounds = max_transfers + 1;
    let day_horizon = tier_day_horizon(tier);

    // Populate walk edges filtered by tier eligibility cap directly from `&[&LoadedTransferGraph]`
    for (s_idx, sp_u) in shard_precomps.iter().enumerate() {
        let active_graphs: Vec<&LoadedTransferGraph> = transfer_graphs
            .iter()
            .copied()
            .filter(|tg| tg.connected_feeds(&sp_u.shard.feed_id).is_some())
            .collect();
        if active_graphs.is_empty() {
            continue;
        }
        let multi_graph = active_graphs.len() > 1;
        sp_u.shard.with_view(|view| {
            let n_stops = view.num_stops();
            for st_i in 0..n_stops {
                let stop_id_u = capnp_str(view.stop(st_i).get_id());
                let u = sp_u.node_offset + st_i;
                let mut built = Vec::new();
                for tg in &active_graphs {
                    for e in tg.edges_from(&sp_u.shard.feed_id, stop_id_u) {
                        if e.transfer_type == 3 || !walk_eligible(e.kind, e.walk_min, tier) {
                            continue;
                        }
                        let Some(&to_sidx) = feed_to_sidx.get(e.to_feed.as_str()) else {
                            continue;
                        };
                        let sp_v = &shard_precomps[to_sidx];
                        let Some(&v_local) = sp_v.shard.derived.stop_idx_by_id.get(&e.to_stop_id)
                        else {
                            continue;
                        };
                        let v = sp_v.node_offset + v_local;
                        if v == u {
                            continue;
                        }
                        built.push(NodeWalkEdge {
                            target: v,
                            walk_min: e.walk_min,
                            kind: e.kind,
                            is_cross_feed: s_idx != to_sidx,
                            label: e.label.clone(),
                            transfer_type: e.transfer_type,
                            guaranteed: e.guaranteed,
                        });
                    }
                }
                if built.is_empty() {
                    continue;
                }
                built.sort_by_key(|a| (a.walk_min, a.target));
                if multi_graph {
                    built.dedup_by(|a, b| {
                        a.target == b.target
                            && a.walk_min == b.walk_min
                            && a.kind == b.kind
                            && a.transfer_type == b.transfer_type
                            && a.guaranteed == b.guaranteed
                    });
                }
                nodes[u].walk_edges = built;
            }
        });
    }
    for u in 0..nodes.len() {
        let targets: Vec<usize> = nodes[u].walk_edges.iter().map(|we| we.target).collect();
        for v in targets {
            nodes[v].rev_walk_sources.push(u);
        }
    }

    let mut best_walk_by_target: HashMap<usize, (usize, u16, NodeWalkEdge)> = HashMap::new();
    for &o in &orig_nodes {
        for (we_idx, we) in nodes[o].walk_edges.iter().enumerate() {
            if nodes[we.target].is_origin {
                continue;
            }
            let key = (we.walk_min, we.is_cross_feed as u8, o);
            if best_walk_by_target
                .get(&we.target)
                .is_none_or(|(po, _, pwe)| key < (pwe.walk_min, pwe.is_cross_feed as u8, *po))
            {
                best_walk_by_target.insert(we.target, (o, we_idx as u16, we.clone()));
            }
        }
    }
    let mut orig_access_walks: Vec<(usize, u16, NodeWalkEdge)> =
        best_walk_by_target.into_values().collect();
    orig_access_walks.sort_by_key(|(o, _, we)| (we.target, *o));
    let mut orig_walk_target_mask = vec![false; nodes.len()];
    for (_, _, we) in &orig_access_walks {
        orig_walk_target_mask[we.target] = true;
    }

    // Extract static pattern stop sequences across all loaded shards
    let mut all_pats = Vec::<PatMeta>::new();
    for (s_idx, sp) in shard_precomps.iter().enumerate() {
        sp.shard.with_view(|view| {
            let num_p = view.num_patterns();
            for p_idx in 0..num_p {
                let total_trips = sp.shard.derived.weekday_by_pat[p_idx].len()
                    + sp.shard.derived.saturday_by_pat[p_idx].len()
                    + sp.shard.derived.sunday_by_pat[p_idx].len();
                if total_trips == 0 {
                    continue;
                }
                let (ps, pe) = view.pattern_range(p_idx);
                let len = (pe - ps) as usize;
                if len < 2 {
                    continue;
                }
                let mut stops = Vec::with_capacity(len);
                let mut flags = Vec::with_capacity(len);
                for k in 0..len {
                    stops.push(sp.node_offset + view.pattern_stop(ps, k));
                    flags.push(view.pattern_stop_flags(ps, k));
                }
                all_pats.push(PatMeta {
                    shard_idx: s_idx,
                    pat_idx: p_idx,
                    stops,
                    flags,
                });
            }
        });
    }

    // Bidirectional static BFS pruning up to `max_rounds` transit legs
    let inf = max_rounds + 10;
    let num_nodes = nodes.len();
    let mut orig_min_legs = vec![inf; num_nodes];
    for &on in &orig_nodes {
        orig_min_legs[on] = 0;
        for we in &nodes[on].walk_edges {
            orig_min_legs[we.target] = 0;
        }
    }
    for round in 1..=max_rounds {
        let mut newly_reached = Vec::new();
        for pm in &all_pats {
            let mut min_board_leg = inf;
            for (pos, &n) in pm.stops.iter().enumerate() {
                let f = pm.flags[pos];
                if (f & STOP_FLAG_NO_DROPOFF) == 0
                    && orig_min_legs[n] > round
                    && min_board_leg < round
                {
                    orig_min_legs[n] = round;
                    newly_reached.push(n);
                }
                if (f & STOP_FLAG_NO_PICKUP) == 0
                    && orig_min_legs[n] < round
                    && orig_min_legs[n] < min_board_leg
                {
                    min_board_leg = orig_min_legs[n];
                }
            }
        }
        for n in newly_reached {
            for we in &nodes[n].walk_edges {
                if orig_min_legs[we.target] > round {
                    orig_min_legs[we.target] = round;
                }
            }
        }
    }

    let mut dest_min_legs = vec![inf; num_nodes];
    for &dn in &dest_nodes {
        dest_min_legs[dn] = 0;
        for &src in &nodes[dn].rev_walk_sources {
            dest_min_legs[src] = 0;
        }
    }
    for round in 1..=max_rounds {
        let mut newly_reached = Vec::new();
        for pm in &all_pats {
            let mut min_alight_leg = inf;
            for (pos, &n) in pm.stops.iter().enumerate().rev() {
                let f = pm.flags[pos];
                if (f & STOP_FLAG_NO_PICKUP) == 0
                    && dest_min_legs[n] > round
                    && min_alight_leg < round
                {
                    dest_min_legs[n] = round;
                    newly_reached.push(n);
                }
                if (f & STOP_FLAG_NO_DROPOFF) == 0
                    && dest_min_legs[n] < round
                    && dest_min_legs[n] < min_alight_leg
                {
                    min_alight_leg = dest_min_legs[n];
                }
            }
        }
        for n in newly_reached {
            for &src in &nodes[n].rev_walk_sources {
                if dest_min_legs[src] > round {
                    dest_min_legs[src] = round;
                }
            }
        }
    }

    let surviving_pats: Vec<PatMeta> = all_pats
        .into_iter()
        .filter(|pm| {
            let mut best_board = inf;
            for (pos, &n) in pm.stops.iter().enumerate() {
                let f = pm.flags[pos];
                if (f & STOP_FLAG_NO_DROPOFF) == 0
                    && best_board + 1 + dest_min_legs[n] <= max_rounds
                {
                    return true;
                }
                if (f & STOP_FLAG_NO_PICKUP) == 0 && orig_min_legs[n] < best_board {
                    best_board = orig_min_legs[n];
                }
            }
            false
        })
        .collect();

    if surviving_pats.is_empty() {
        return None;
    }

    let eval_day = |dk: DayKind| {
        evaluate_multihop_day(
            dk,
            &shard_precomps,
            &nodes,
            &orig_nodes,
            &orig_access_walks,
            &orig_walk_target_mask,
            &surviving_pats,
            &orig_min_legs,
            &dest_min_legs,
            tier,
            max_transfers,
            day_horizon,
            orig_tz_min,
            disable_transfer_penalty,
        )
    };
    let mut wd = eval_day(DayKind::Weekday);
    let mut sat = eval_day(DayKind::Saturday);
    let mut sun = eval_day(DayKind::Sunday);
    let direct_suppressed = should_suppress_transfers_for_direct_dominance(
        wd.eval_direct.display_grade,
        wd.eval_direct.h_eff,
        wd.eval_all.h_eff,
    );
    if direct_suppressed {
        for d in [&mut wd, &mut sat, &mut sun] {
            d.eval_all = d.eval_direct.clone();
            d.kept_traces.retain(|t| t.total_transfers == 0);
        }
    }

    if wd.eval_all.count_raw + sat.eval_all.count_raw + sun.eval_all.count_raw == 0 {
        return None;
    }

    let mut used_op_set = IndexSet::<usize>::new();
    let mut used_mode_set = IndexSet::<ModeCode>::new();
    let mut max_xfers = 0_u8;
    for tr in wd
        .kept_traces
        .iter()
        .chain(&sat.kept_traces)
        .chain(&sun.kept_traces)
    {
        max_xfers = max_xfers.max(tr.total_transfers);
        for leg in &tr.legs {
            let s_idx = leg.shard_idx as usize;
            used_op_set.insert(s_idx);
            used_mode_set.insert(shard_precomps[s_idx].route_modes[leg.route_idx as usize]);
        }
    }

    let operators: Vec<String> = used_op_set
        .iter()
        .map(|&si| shard_precomps[si].shard.name.clone())
        .collect();
    let modes: Vec<ModeCode> = used_mode_set.into_iter().collect();

    let fastest_dur_min = wd
        .eval_all
        .min_dur_min
        .or(sat.eval_all.min_dur_min)
        .or(sun.eval_all.min_dur_min);
    let median_dur_min = wd
        .eval_all
        .median_dur_min
        .or(sat.eval_all.median_dur_min)
        .or(sun.eval_all.median_dur_min);

    let day_pools = [&wd.kept_traces, &sat.kept_traces, &sun.kept_traces];
    let rep_pool: &[UnpackedTrace] = day_pools
        .into_iter()
        .find(|p| p.iter().any(|t| t.total_transfers > 0))
        .or_else(|| day_pools.into_iter().find(|p| !p.is_empty()))
        .unwrap_or(&sun.kept_traces);

    let target_med = median_dur_min.or(fastest_dur_min).unwrap_or(0.0);
    let mut xfer_counts = HashMap::<u8, usize>::new();
    for tr in rep_pool {
        *xfer_counts.entry(tr.total_transfers).or_insert(0) += 1;
    }
    let modal_xfers = xfer_counts
        .into_iter()
        .max_by(|(xa, ca), (xb, cb)| ca.cmp(cb).then_with(|| xb.cmp(xa)))
        .map_or(0, |(x, _)| x);
    let rep_trace = rep_pool
        .iter()
        .filter(|tr| tr.total_transfers == modal_xfers)
        .min_by(|a, b| {
            let da = (a.phys_dur_min - target_med).abs();
            let db = (b.phys_dur_min - target_med).abs();
            let day_a = (mod1440(a.dep_local_min) - 720.0).abs();
            let day_b = (mod1440(b.dep_local_min) - 720.0).abs();
            a.total_walk_min
                .cmp(&b.total_walk_min)
                .then_with(|| da.partial_cmp(&db).unwrap_or(Ordering::Equal))
                .then_with(|| day_a.partial_cmp(&day_b).unwrap_or(Ordering::Equal))
        });

    let transfer_summary = if direct_suppressed {
        None
    } else {
        rep_trace.map(|rep| {
        let mut representative_legs = Vec::with_capacity(rep.legs.len());
        let mut egress_walk = None;
        let mut sparse_note: Option<(usize, String)> = None;
        let mut max_walk_step: Option<(u8, String)> = None;
        let mut max_wait_step: Option<(u16, String)> = None;

        let direct_trip_count = rep_pool.iter().filter(|t| t.total_transfers == 0).count();
        let transfer_trip_count = rep_pool.len().saturating_sub(direct_trip_count);

        let mut stop_name_cache = HashMap::<u32, String>::new();
        let mut cached_stop_name = |node_id: u32| -> String {
            stop_name_cache
                .entry(node_id)
                .or_insert_with(|| node_stop_name_slug(&nodes[node_id as usize], &shard_precomps).0)
                .clone()
        };

        let mut hub_freq = HashMap::<String, usize>::new();
        let mut bump_hub = |step: &TransferStepInfo| {
            let from_n = cached_stop_name(step.at_stop_node);
            let to_n = cached_stop_name(step.to_stop_node);
            let key = if step.at_stop_node != step.to_stop_node && from_n != to_n {
                format!("{from_n} → {to_n}")
            } else {
                from_n
            };
            *hub_freq.entry(key).or_insert(0) += 1;
        };
        for tr in rep_pool {
            if let Some(ref acc) = tr.access_walk {
                bump_hub(acc);
            }
            for o in &tr.legs {
                if let Some(ref step) = o.transfer_after {
                    bump_hub(step);
                }
            }
        }
        let mut hubs_sorted: Vec<(String, usize)> = hub_freq.into_iter().collect();
        hubs_sorted.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let transfer_hubs: Vec<String> =
            hubs_sorted.into_iter().take(3).map(|(h, _)| h).collect();

        let mut record_walk_step =
            |step: &TransferStepInfo, jt: &JourneyTransfer, to_name: String| {
                if step.walk_min >= 15
                    && max_walk_step
                        .as_ref()
                        .is_none_or(|(prev_w, _)| step.walk_min > *prev_w)
                {
                    let lbl = transfer_step_label(step, &nodes)
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("{} → {to_name}", jt.at_stop_name));
                    max_walk_step = Some((step.walk_min, lbl));
                }
            };

        let access_walk = rep.access_walk.as_ref().map(|acc| {
            let jt = to_journey_transfer(acc, &nodes, &shard_precomps);
            record_walk_step(acc, &jt, cached_stop_name(acc.to_stop_node));
            jt
        });

        for o in &rep.legs {
            let sp = &shard_precomps[o.shard_idx as usize];
            let board_idx = o.board_node as usize;
            let alight_idx = o.alight_node as usize;
            let svc_name = route_service_short_name(sp.shard, o.route_idx);
            let from_name = cached_stop_name(o.board_node);
            let to_name = cached_stop_name(o.alight_node);
            let ride_min = js_round(((o.alight_arr_utc_t - o.board_dep_utc_t).max(0) as f64) / 10.0) as u16;
            let leg_grade = evaluate_leg_direct_grade(
                sp.shard,
                nodes[board_idx].local_stop_idx,
                nodes[alight_idx].local_stop_idx,
            );
            let wd_freq = count_route_dir_wd_departures(
                sp.shard,
                o.route_idx,
                nodes[board_idx].local_stop_idx,
                nodes[alight_idx].local_stop_idx,
            );
            if wd_freq > 0 && wd_freq <= 4 {
                let desc = format!("{} {} ({from_name} → {to_name})", sp.shard.name, svc_name);
                if sparse_note.as_ref().is_none_or(|(prev_c, _)| wd_freq < *prev_c) {
                    sparse_note = Some((wd_freq, desc));
                }
            }

            let transfer_after = if o.next_offer_id.is_some() {
                o.transfer_after.as_ref().map(|step| {
                    let jt = to_journey_transfer(step, &nodes, &shard_precomps);
                    record_walk_step(step, &jt, cached_stop_name(step.to_stop_node));
                    if jt.wait_min_typical >= 60
                        && max_wait_step
                            .as_ref()
                            .is_none_or(|(prev_m, _)| jt.wait_min_typical > *prev_m)
                    {
                        max_wait_step = Some((jt.wait_min_typical, jt.at_stop_name.clone()));
                    }
                    jt
                })
            } else {
                if let Some(ref step) = o.transfer_after {
                    let jt = to_journey_transfer(step, &nodes, &shard_precomps);
                    record_walk_step(step, &jt, cached_stop_name(step.to_stop_node));
                    egress_walk = Some(jt);
                }
                None
            };

            representative_legs.push(JourneyLeg {
                feed_id: sp.shard.feed_id.clone(),
                operator: sp.shard.name.clone(),
                service_name: svc_name,
                mode: sp.route_modes[o.route_idx as usize],
                from_stop_name: from_name,
                to_stop_name: to_name,
                from_stop_slug: leg_grade.as_ref().and_then(|g| g.from_stop_slug.clone()),
                to_stop_slug: leg_grade.as_ref().and_then(|g| g.to_stop_slug.clone()),
                ride_min_typical: Some(ride_min),
                wd_grade: leg_grade.as_ref().map(|g| g.wd_grade),
                we_grade: leg_grade.as_ref().map(|g| g.we_grade),
                wd_h_eff: leg_grade.as_ref().and_then(|g| g.wd_h_eff),
                we_h_eff: leg_grade.as_ref().and_then(|g| g.we_h_eff),
                tier: leg_grade.as_ref().map(|g| g.tier),
                distance_km: leg_grade.as_ref().map(|g| g.distance_km),
                transfer_after,
            });
        }

        let bottleneck_note = if let Some((cnt, desc)) = sparse_note {
            Some(format!("Limited by {cnt}×/day segment: {desc}"))
        } else if let Some((w_min, lbl)) = max_walk_step {
            Some(format!("Includes {w_min}m walkable transfer ({lbl})"))
        } else if let Some((wait_m, hub)) = max_wait_step {
            Some(format!("Longest connection layover ~{wait_m}m at {hub}"))
        } else {
            None
        };

        let mix_desc = if direct_trip_count > 0 {
            format!("{direct_trip_count} direct + {transfer_trip_count} multi-leg departures")
        } else {
            format!("{transfer_trip_count} multi-leg departures (no direct service)")
        };
        let hubs_desc = if transfer_hubs.is_empty() {
            String::new()
        } else {
            format!(" via {}", transfer_hubs.join(", "))
        };
        let calculation_note = format!(
            "Best-case schedule combines {mix_desc}{hubs_desc} using UTC-normalized Range-RAPTOR with tier boarding buffers, slack caps, and discomfort penalties max(P_hub) + 1.0 × walk_min + cross-agency + progressive hop friction + missed-connection risk on arrivals while leaving physical ride durations unmodified."
        );

        TransferSummary {
            max_transfers: max_xfers,
            typical_transfers: rep.total_transfers,
            includes_walk_transfer: rep.includes_walk,
            total_walk_min_typical: rep.total_walk_min,
            spans_multiple_days: rep.phys_dur_min >= 1440.0
                || fastest_dur_min.is_some_and(|d| d >= 1440.0),
            direct_trip_count: Some(direct_trip_count),
            transfer_trip_count: Some(transfer_trip_count),
            transfer_hubs: (!transfer_hubs.is_empty()).then_some(transfer_hubs),
            calculation_note: Some(calculation_note),
            access_walk,
            egress_walk,
            representative_legs,
            bottleneck_note,
        }
        })
    };

    let summary = build_od_summary(
        &wd.eval_all,
        &sat.eval_all,
        &sun.eval_all,
        Some(&wd.eval_direct),
        Some(&sat.eval_direct),
        Some(&sun.eval_direct),
    );
    let direct_only_summary = build_od_summary(
        &wd.eval_direct,
        &sat.eval_direct,
        &sun.eval_direct,
        Some(&wd.eval_direct),
        Some(&sat.eval_direct),
        Some(&sun.eval_direct),
    );

    let xfer_word = if max_xfers == 1 {
        "transfer"
    } else {
        "transfers"
    };
    let tagline_suffix = if max_xfers == 0 {
        "direct".to_string()
    } else if transfer_summary
        .as_ref()
        .is_some_and(|t| t.includes_walk_transfer)
    {
        format!("up to {max_xfers} {xfer_word} + walk")
    } else {
        format!("up to {max_xfers} {xfer_word}")
    };
    let tagline = if operators.is_empty() {
        tagline_suffix
    } else {
        format!("{} · {tagline_suffix}", operators.join(" + "))
    };

    let combined = ServiceTierEvaluation {
        slug: "combined".to_string(),
        name: "Best route".to_string(),
        tagline,
        badge_note: None,
        summary,
        weekday: wd.eval_all.clone(),
        saturday: sat.eval_all,
        sunday: sun.eval_all,
        weekday_periods: Some(compute_weekday_periods(
            &wd.eval_all.departures_mod1440,
            tier,
        )),
    };

    let mut feed_ids: Vec<String> = used_op_set
        .iter()
        .map(|&si| shard_precomps[si].shard.feed_id.clone())
        .collect();
    feed_ids.sort();
    feed_ids.dedup();
    let code_or_upper = |ep: &MultihopEndpoint<'_>| {
        ep.code
            .map(str::to_string)
            .unwrap_or_else(|| ep.slug.to_uppercase())
    };

    Some(TripSnapshot {
        origin_code: code_or_upper(origin),
        origin_slug: origin.slug.to_string(),
        origin_name: origin.name.to_string(),
        dest_code: code_or_upper(dest),
        dest_slug: dest.slug.to_string(),
        dest_name: dest.name.to_string(),
        distance_km,
        distance_source: "1.2x_haversine".to_string(),
        tier,
        operators,
        modes,
        fastest_dur_min,
        median_dur_min,
        combined,
        tiers: Vec::new(),
        direct_only_summary,
        dates: primary_dates,
        source: "GTFS Schedule Snapshot (Multi-Agency)".to_string(),
        source_kind: SourceKind::Gtfs,
        feed_ids: (!feed_ids.is_empty()).then_some(feed_ids),
        comparisons: None,
        transfer_summary,
    })
}

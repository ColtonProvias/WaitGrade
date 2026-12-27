use crate::transfer_policy::ServiceClass;
use crate::types::{Itinerary, TransferKind};

/// Unique trip identifier across loaded shards and day shifts.
/// Uses explicit fields instead of a bit-packed `u64` to avoid `u16` shard overflow above 65,535 feeds.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct TripUid {
    pub(crate) shard_idx: u32,
    pub(crate) day_shift: i8,
    pub(crate) trip_idx: u32,
}

impl TripUid {
    #[inline]
    pub(crate) fn new(shard_idx: u32, day_shift: i8, trip_idx: u32) -> Self {
        Self {
            shard_idx,
            day_shift,
            trip_idx,
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) struct TransferStepInfo {
    pub(crate) at_stop_node: u32,
    pub(crate) to_stop_node: u32,
    pub(crate) walk_min: u8,
    pub(crate) kind: TransferKind,
    pub(crate) wait_tenths: i32,
    pub(crate) penalty_tenths: i32,
    pub(crate) walk_edge_idx: u32,
}

#[derive(Copy, Clone)]
pub(crate) struct OfferNode {
    pub(crate) board_node: u32,
    pub(crate) alight_node: u32,
    pub(crate) shard_idx: u32,
    pub(crate) route_idx: u32,
    pub(crate) trip_uid: TripUid,
    pub(crate) day_shift: i8,
    pub(crate) board_dep_utc_t: i32,
    pub(crate) alight_arr_utc_t: i32,
    pub(crate) next_offer_id: Option<u32>,
    pub(crate) transfer_after: Option<TransferStepInfo>,
    pub(crate) final_phys_arr_t: i32,
    pub(crate) suffix_penalty_t: i32,
    pub(crate) transfers_rem: u8,
    pub(crate) walk_sum_min: u16,
    pub(crate) has_egress_walk: bool,
}

#[derive(Copy, Clone)]
pub(crate) struct OfferRef {
    pub(crate) dep_t: i32,
    pub(crate) eff_arr_t: i32,
    pub(crate) suffix_min_eff_t: i32,
    pub(crate) offer_id: u32,
    pub(crate) service_class: ServiceClass,
}

#[derive(Clone)]
pub(crate) struct EvalCandidate {
    pub(crate) itinerary: Itinerary,
    pub(crate) dep_utc_t: i32,
    pub(crate) phys_arr_utc_t: i32,
    pub(crate) eff_arr_utc_t: i32,
    pub(crate) root_offer_id: u32,
    pub(crate) access_walk: Option<TransferStepInfo>,
    pub(crate) total_transfers: u8,
    pub(crate) total_walk_min: u16,
}

#[derive(Clone)]
pub(crate) struct UnpackedTrace {
    pub(crate) dep_local_min: f64,
    pub(crate) phys_dur_min: f64,
    pub(crate) total_transfers: u8,
    pub(crate) total_walk_min: u16,
    pub(crate) includes_walk: bool,
    pub(crate) access_walk: Option<TransferStepInfo>,
    pub(crate) legs: Vec<OfferNode>,
}

/// Sorts each node's offers by `(dep_t, service_class, transfers_rem, eff_arr_t,
/// final_phys_arr_t, walk_sum_min)`, retains the Pareto frontier within each
/// `(dep_t, service_class)` group (favoring fewer transfers on `eff_arr_t` ties),
/// and recomputes suffix minimum `eff_arr_t` and per-node maximum service class.
pub(crate) fn finalize_round_offers(
    round_offers: &mut [Vec<OfferRef>],
    arena: &[OfferNode],
) -> Vec<Option<ServiceClass>> {
    let mut max_cls_by_node = vec![None; round_offers.len()];
    for (n_idx, list) in round_offers.iter_mut().enumerate() {
        if list.is_empty() {
            continue;
        }
        list.sort_by(|a, b| {
            let oa = &arena[a.offer_id as usize];
            let ob = &arena[b.offer_id as usize];
            a.dep_t
                .cmp(&b.dep_t)
                .then_with(|| a.service_class.cmp(&b.service_class))
                .then_with(|| oa.transfers_rem.cmp(&ob.transfers_rem))
                .then_with(|| a.eff_arr_t.cmp(&b.eff_arr_t))
                .then_with(|| oa.final_phys_arr_t.cmp(&ob.final_phys_arr_t))
                .then_with(|| oa.walk_sum_min.cmp(&ob.walk_sum_min))
        });
        let mut write = 0usize;
        let mut max_cls: Option<ServiceClass> = None;
        let mut prev_dep_t: i32 = 0;
        let mut prev_cls: Option<ServiceClass> = None;
        let mut group_min_eff: Option<i32> = None;
        for read in 0..list.len() {
            let oref = list[read];
            let same_group = prev_cls == Some(oref.service_class) && prev_dep_t == oref.dep_t;
            let keep = if !same_group {
                prev_dep_t = oref.dep_t;
                prev_cls = Some(oref.service_class);
                group_min_eff = Some(oref.eff_arr_t);
                true
            } else if group_min_eff.is_none_or(|min_eff| oref.eff_arr_t < min_eff) {
                group_min_eff = Some(oref.eff_arr_t);
                true
            } else {
                false
            };
            if !keep {
                continue;
            }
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
}

pub(crate) fn unpack_traces(
    pareto_kept: &[Itinerary],
    candidates: &[EvalCandidate],
    arena: &[OfferNode],
) -> Vec<UnpackedTrace> {
    let mut kept_traces = Vec::with_capacity(pareto_kept.len());
    for kp in pareto_kept {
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
    kept_traces
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_offer(
        arena: &mut Vec<OfferNode>,
        dep_t: i32,
        eff_arr_t: i32,
        final_phys_arr_t: i32,
        transfers_rem: u8,
        walk_sum_min: u16,
        service_class: ServiceClass,
    ) -> OfferRef {
        let offer_id = arena.len() as u32;
        arena.push(OfferNode {
            board_node: 0,
            alight_node: 1,
            shard_idx: 0,
            route_idx: 0,
            trip_uid: TripUid {
                shard_idx: 0,
                day_shift: 0,
                trip_idx: offer_id,
            },
            day_shift: 0,
            board_dep_utc_t: dep_t,
            alight_arr_utc_t: final_phys_arr_t,
            next_offer_id: None,
            transfer_after: None,
            final_phys_arr_t,
            suffix_penalty_t: eff_arr_t - final_phys_arr_t,
            transfers_rem,
            walk_sum_min,
            has_egress_walk: transfers_rem > 0 && walk_sum_min > 0,
        });
        OfferRef {
            dep_t,
            eff_arr_t,
            suffix_min_eff_t: eff_arr_t,
            offer_id,
            service_class,
        }
    }

    #[test]
    fn preserves_fewer_transfers_when_more_transfers_is_faster() {
        let mut arena = Vec::new();
        let o_direct = push_offer(&mut arena, 4800, 5100, 5100, 0, 0, ServiceClass::Urban);
        let o_egress = push_offer(&mut arena, 4800, 5030, 4970, 1, 2, ServiceClass::Urban);
        let mut round_offers = vec![vec![o_egress, o_direct]];

        let max_cls = finalize_round_offers(&mut round_offers, &arena);
        assert_eq!(max_cls, vec![Some(ServiceClass::Urban)]);
        assert_eq!(round_offers[0].len(), 2);
        assert_eq!(round_offers[0][0].offer_id, o_direct.offer_id);
        assert_eq!(round_offers[0][1].offer_id, o_egress.offer_id);
        assert_eq!(round_offers[0][0].suffix_min_eff_t, 5030);
        assert_eq!(round_offers[0][1].suffix_min_eff_t, 5030);
    }

    #[test]
    fn tie_on_eff_arr_prefers_fewer_transfers_over_lower_phys_arr() {
        let mut arena = Vec::new();
        let o_direct = push_offer(&mut arena, 4800, 5000, 5000, 0, 0, ServiceClass::Urban);
        let o_egress = push_offer(&mut arena, 4800, 5000, 4940, 1, 2, ServiceClass::Urban);
        let mut round_offers = vec![vec![o_egress, o_direct]];

        finalize_round_offers(&mut round_offers, &arena);
        assert_eq!(round_offers[0].len(), 1);
        assert_eq!(round_offers[0][0].offer_id, o_direct.offer_id);
    }

    #[test]
    fn faster_fewer_transfers_drops_slower_more_transfers() {
        let mut arena = Vec::new();
        let o_direct = push_offer(&mut arena, 4800, 4950, 4950, 0, 0, ServiceClass::Urban);
        let o_egress = push_offer(&mut arena, 4800, 5010, 4950, 1, 2, ServiceClass::Urban);
        let mut round_offers = vec![vec![o_egress, o_direct]];

        finalize_round_offers(&mut round_offers, &arena);
        assert_eq!(round_offers[0].len(), 1);
        assert_eq!(round_offers[0][0].offer_id, o_direct.offer_id);
    }

    #[test]
    fn duplicate_key_keeps_best_eff_phys_and_walk() {
        let mut arena = Vec::new();
        let o_slow = push_offer(&mut arena, 4800, 5050, 5050, 1, 2, ServiceClass::Urban);
        let o_high_phys = push_offer(&mut arena, 4800, 5000, 4980, 1, 2, ServiceClass::Urban);
        let o_high_walk = push_offer(&mut arena, 4800, 5000, 4960, 1, 5, ServiceClass::Urban);
        let o_best = push_offer(&mut arena, 4800, 5000, 4960, 1, 2, ServiceClass::Urban);
        let mut round_offers = vec![vec![o_slow, o_high_phys, o_high_walk, o_best]];

        finalize_round_offers(&mut round_offers, &arena);
        assert_eq!(round_offers[0].len(), 1);
        assert_eq!(round_offers[0][0].offer_id, o_best.offer_id);
    }

    #[test]
    fn suffix_min_eff_t_is_non_decreasing_left_to_right() {
        let mut arena = Vec::new();
        let o1 = push_offer(&mut arena, 4800, 5300, 5300, 0, 0, ServiceClass::Urban);
        let o2 = push_offer(&mut arena, 4800, 5100, 5040, 1, 2, ServiceClass::Urban);
        let o3 = push_offer(&mut arena, 4900, 5200, 5200, 0, 0, ServiceClass::Urban);
        let o4 = push_offer(&mut arena, 5000, 5050, 5050, 0, 0, ServiceClass::Regional);
        let o5 = push_offer(&mut arena, 5100, 5400, 5400, 0, 0, ServiceClass::Urban);
        let mut round_offers = vec![vec![o5, o2, o4, o1, o3]];

        let max_cls = finalize_round_offers(&mut round_offers, &arena);
        assert_eq!(max_cls, vec![Some(ServiceClass::Regional)]);
        let list = &round_offers[0];
        assert_eq!(list.len(), 5);
        for pair in list.windows(2) {
            assert!(pair[0].suffix_min_eff_t <= pair[1].suffix_min_eff_t);
        }
        assert_eq!(list[0].suffix_min_eff_t, 5050);
        assert_eq!(list[1].suffix_min_eff_t, 5050);
        assert_eq!(list[2].suffix_min_eff_t, 5050);
        assert_eq!(list[3].suffix_min_eff_t, 5050);
        assert_eq!(list[4].suffix_min_eff_t, 5400);
    }

    #[test]
    fn u32_indices_preserve_values_above_u16_max() {
        let shard_idx: u32 = 70_000;
        let walk_edge_idx: u32 = 80_000;
        let trip_idx: u32 = 123_456;
        let uid = TripUid {
            shard_idx,
            day_shift: -1,
            trip_idx,
        };
        let step = TransferStepInfo {
            at_stop_node: 1,
            to_stop_node: 2,
            walk_min: 3,
            kind: TransferKind::InStation,
            wait_tenths: 20,
            penalty_tenths: 10,
            walk_edge_idx,
        };
        let node = OfferNode {
            board_node: 0,
            alight_node: 1,
            shard_idx,
            route_idx: 0,
            trip_uid: uid,
            day_shift: -1,
            board_dep_utc_t: 4800,
            alight_arr_utc_t: 5000,
            next_offer_id: None,
            transfer_after: Some(step),
            final_phys_arr_t: 5000,
            suffix_penalty_t: 0,
            transfers_rem: 0,
            walk_sum_min: 3,
            has_egress_walk: true,
        };
        assert_eq!(node.shard_idx, 70_000);
        assert_eq!(node.trip_uid.shard_idx, 70_000);
        assert_eq!(node.trip_uid.day_shift, -1);
        assert_eq!(node.trip_uid.trip_idx, 123_456);
        assert_eq!(node.transfer_after.unwrap().walk_edge_idx, 80_000);
        assert_ne!(
            TripUid {
                shard_idx: 1,
                day_shift: 0,
                trip_idx: 0
            },
            TripUid {
                shard_idx: 65_537,
                day_shift: 0,
                trip_idx: 0
            }
        );
    }
}

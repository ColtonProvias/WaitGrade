//! Same-stop GTFS transfer rule aggregation and cross-stop walk-edge population
//! for the multi-hop RAPTOR router.

use std::collections::{HashMap, HashSet};

use crate::raptor::{capnp_str, NodeInfo, NodeWalkEdge, ShardPrecomp};
use crate::transfer_graph_io::LoadedTransferGraph;
use crate::transfer_policy::walk_eligible;
use crate::types::DistanceTier;

/// Aggregated GTFS `transfers.txt` semantics for same-stop transfers (`v == u`).
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct SameStopTransferRule {
    pub(crate) blocked: bool,
    pub(crate) transfer_type: u8,
    pub(crate) guaranteed: bool,
    pub(crate) walk_min: u8,
}

impl SameStopTransferRule {
    /// Applies a same-stop transfer edge with precedence sticky `3` > `1` > `2`,
    /// taking the minimum `walk_min` on equal-type ties and OR-ing `guaranteed` for type `2`.
    fn apply_edge(&mut self, transfer_type: u8, guaranteed: bool, walk_min: u8) {
        match transfer_type {
            3 => self.blocked = true,
            1 => {
                if self.transfer_type != 1 {
                    self.transfer_type = 1;
                    self.walk_min = walk_min;
                } else {
                    self.walk_min = self.walk_min.min(walk_min);
                }
                self.guaranteed = true;
            }
            2 if self.transfer_type != 1 => {
                if self.transfer_type != 2 {
                    self.transfer_type = 2;
                    self.guaranteed = guaranteed;
                    self.walk_min = walk_min;
                } else {
                    self.guaranteed |= guaranteed;
                    self.walk_min = self.walk_min.min(walk_min);
                }
            }
            _ => {}
        }
    }
}

/// Populates per-node `walk_edges`, `same_stop` transfer rules, and reverse walk
/// adjacency from the loaded transfer graphs for the given distance tier.
pub(crate) fn populate_node_transfers(
    shard_precomps: &[ShardPrecomp<'_>],
    transfer_graphs: &[&LoadedTransferGraph],
    feed_to_sidx: &HashMap<&str, usize>,
    tier: DistanceTier,
    nodes: &mut [NodeInfo],
) {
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
                let mut same_stop = SameStopTransferRule::default();
                let mut blocked_targets = HashSet::<usize>::new();
                for tg in &active_graphs {
                    for e in tg.edges_from(&sp_u.shard.feed_id, stop_id_u) {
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
                            same_stop.apply_edge(e.transfer_type, e.guaranteed, e.walk_min);
                            continue;
                        }
                        if e.transfer_type == 3 {
                            blocked_targets.insert(v);
                            continue;
                        }
                        if !walk_eligible(e.kind, e.walk_min, tier) {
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
                nodes[u].same_stop = same_stop;
                // Filter post-loop so transfer_type = 3 in any active graph blocks edges from other graphs.
                if !blocked_targets.is_empty() {
                    built.retain(|we| !blocked_targets.contains(&we.target));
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
}

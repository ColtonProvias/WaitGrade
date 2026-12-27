//! Writes each feed's schedule shard and reports per-feed size and graph telemetry
//! (ADR 0007), so shard growth is visible in compile logs before larger networks launch.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;

use rayon::prelude::*;
use waitgrade_core::transfer_types::TransferEdgeRecord;
use waitgrade_core::types::FeedScheduleShard;

/// Formats the telemetry line for one feed's shard.
fn telemetry_line_with_count(
    feed_id: &str,
    shard_bytes: usize,
    shard: &FeedScheduleShard,
    edge_count: usize,
) -> String {
    format!(
        "[shard] {feed_id}: {:.1} KB | {} stops | {} routes | {} patterns | {edge_count} transfer edges",
        shard_bytes as f64 / 1024.0,
        shard.stops.len(),
        shard.routes.len(),
        shard.patterns.len(),
    )
}

#[cfg(test)]
fn telemetry_line(
    feed_id: &str,
    shard_bytes: usize,
    shard: &FeedScheduleShard,
    edges: &[TransferEdgeRecord],
) -> String {
    let edge_count = edges
        .iter()
        .filter(|e| e.from_feed == feed_id || e.to_feed == feed_id)
        .count();
    telemetry_line_with_count(feed_id, shard_bytes, shard, edge_count)
}

/// Writes `feeds/<id>.schedule.capnp.bin` for every feed in parallel and prints its
/// telemetry line in deterministic sorted order.
pub(crate) fn write_feed_shards(
    out_root: &Path,
    capnp_blobs: &BTreeMap<String, Vec<u8>>,
    feed_shards: &HashMap<String, FeedScheduleShard>,
    edges: &[TransferEdgeRecord],
) -> Result<(), String> {
    let mut edge_counts = HashMap::<&str, usize>::new();
    for e in edges {
        *edge_counts.entry(e.from_feed.as_str()).or_insert(0) += 1;
        if e.to_feed != e.from_feed {
            *edge_counts.entry(e.to_feed.as_str()).or_insert(0) += 1;
        }
    }

    let entries: Vec<(&String, &Vec<u8>)> = capnp_blobs.iter().collect();
    entries.par_iter().try_for_each(|(feed_id, bytes)| {
        let capnp_path = out_root.join(format!("feeds/{feed_id}.schedule.capnp.bin"));
        fs::write(&capnp_path, bytes).map_err(|e| format!("write {}: {e}", capnp_path.display()))
    })?;

    for (feed_id, bytes) in capnp_blobs {
        if let Some(shard) = feed_shards.get(feed_id) {
            let count = edge_counts.get(feed_id.as_str()).copied().unwrap_or(0);
            println!(
                "{}",
                telemetry_line_with_count(feed_id, bytes.len(), shard, count)
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use waitgrade_core::transfer_policy::default_transfer_class;
    use waitgrade_core::transfer_types::TransferKind;
    use waitgrade_core::types::{DefaultServiceClass, ModeCode, ServiceDates};

    fn one_pattern_shard() -> FeedScheduleShard {
        FeedScheduleShard {
            feed_id: "bart".to_string(),
            name: "BART".to_string(),
            default_mode: ModeCode::Rail,
            allow_transfers: true,
            tz_offset_min: -480,
            is_multi_timezone: false,
            default_service_class: DefaultServiceClass::Auto,
            transfer_class: default_transfer_class(ModeCode::Rail, DefaultServiceClass::Auto),
            min_guaranteed_conn_min: 0,
            dates: ServiceDates {
                weekday: "2026-10-14".to_string(),
                saturday: "2026-10-17".to_string(),
                sunday: "2026-10-18".to_string(),
            },
            calendar_end_date: None,
            stops: Vec::new(),
            routes: Vec::new(),
            patterns: vec![vec![0, 1]],
            pattern_flags: None,
            offsets: Vec::new(),
            weekday: Vec::new(),
            saturday: Vec::new(),
            sunday: Vec::new(),
            transfers: Vec::new(),
        }
    }

    fn edge(from_feed: &str, to_feed: &str) -> TransferEdgeRecord {
        TransferEdgeRecord {
            from_feed: from_feed.to_string(),
            from_stop_id: "a".to_string(),
            to_feed: to_feed.to_string(),
            to_stop_id: "b".to_string(),
            walk_min: 3,
            kind: TransferKind::StreetWalk,
            label: None,
            transfer_type: 0,
            guaranteed: false,
        }
    }

    #[test]
    fn telemetry_reports_size_counts_and_edges() {
        let shard = one_pattern_shard();
        let edges = [
            edge("bart", "muni"),
            edge("caltrain", "bart"),
            edge("muni", "vta"),
        ];
        assert_eq!(
            telemetry_line("bart", 2048, &shard, &edges),
            "[shard] bart: 2.0 KB | 0 stops | 0 routes | 1 patterns | 2 transfer edges"
        );
    }
}

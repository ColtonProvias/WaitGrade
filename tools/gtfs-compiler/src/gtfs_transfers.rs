//! Targeted GTFS helper (`#35` decision) extending WaitGrade's hand-rolled CSV
//! parser with `transfers.txt` `transfer_type` semantics (`0|1|2|3`) and optional
//! `frequencies.txt` headway expansion (`exact_times = 0|1`, `>24:00:00` support).

use std::collections::{BTreeMap, HashMap, HashSet};

use indexmap::IndexMap;
use waitgrade_core::headway::{haversine_km, js_round};
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::types::{
    FeedScheduleShard, FeedTransferRecord, TransferEdgeRecord, TransferKind,
};

use crate::gtfs::GtfsFeed;

/// Parsed row from GTFS `transfers.txt`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedTransferRow {
    pub from_stop_id: String,
    pub to_stop_id: String,
    pub transfer_type: u8,
    pub min_transfer_time_sec: Option<u32>,
}

impl ParsedTransferRow {
    /// Converts a GTFS `transfers.txt` row into a `TransferEdgeRecord`, including
    /// `transfer_type == 3` as a blocking edge (`walk_min: 0`, `guaranteed: false`).
    pub fn into_edge_record(
        self,
        feed_id: &str,
        kind: TransferKind,
        label: Option<String>,
    ) -> TransferEdgeRecord {
        let walk_min = if self.transfer_type == 3 {
            0
        } else {
            self.min_transfer_time_sec
                .map(|sec| sec.div_ceil(60).min(u8::MAX as u32) as u8)
                .unwrap_or(0)
        };
        let guaranteed = self.transfer_type == 1;
        TransferEdgeRecord {
            from_feed: feed_id.to_string(),
            from_stop_id: self.from_stop_id,
            to_feed: feed_id.to_string(),
            to_stop_id: self.to_stop_id,
            walk_min,
            kind,
            label,
            transfer_type: self.transfer_type,
            guaranteed,
        }
    }
}

/// Parses a GTFS `transfers.txt` `transfer_type` field into `0|1|2|3`.
/// Empty or unrecognized values fall back to `0` (recommended transfer point).
#[inline]
pub fn parse_transfer_type(raw: &str) -> u8 {
    match raw.trim() {
        "1" => 1,
        "2" => 2,
        "3" => 3,
        _ => 0,
    }
}

/// Parses a GTFS `HH:MM:SS` timestamp (including `>= 24:00:00` overnight times) into seconds.
pub fn parse_gtfs_time_secs(raw: &str) -> Option<u32> {
    let mut parts = raw.trim().split(':');
    let h: u32 = parts.next()?.trim().parse().ok()?;
    let m: u32 = parts.next()?.trim().parse().ok()?;
    let s: u32 = parts.next()?.trim().parse().ok()?;
    if parts.next().is_some() || m >= 60 || s >= 60 {
        return None;
    }
    Some(h * 3600 + m * 60 + s)
}

/// Parsed row from GTFS `frequencies.txt`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrequencyWindow {
    pub trip_id: String,
    pub start_secs: u32,
    pub end_secs: u32,
    pub headway_secs: u32,
    /// `0` = frequency-based (not exactly scheduled), `1` = exact schedule-based.
    pub exact_times: u8,
}

/// Safety ceiling on expanded departures per `frequencies.txt` window to guard against
/// malformed feeds specifying tiny headways across huge intervals.
pub const MAX_FREQ_DEPARTURES_PER_WINDOW: usize = 10_000;

impl FrequencyWindow {
    /// Expands this window into departure offsets (in seconds from service midnight).
    /// Handles overnight `>= 24:00:00` windows cleanly and caps expansion at
    /// [`MAX_FREQ_DEPARTURES_PER_WINDOW`].
    pub fn expand_departure_secs(&self) -> Vec<u32> {
        if self.headway_secs == 0 || self.end_secs <= self.start_secs {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut cur = self.start_secs;
        while cur < self.end_secs && out.len() < MAX_FREQ_DEPARTURES_PER_WINDOW {
            out.push(cur);
            cur = match cur.checked_add(self.headway_secs) {
                Some(next) => next,
                None => break,
            };
        }
        out
    }
}

/// Returns the total number of expanded departures across all `frequencies.txt` windows
/// for a trip, bounded per window by [`MAX_FREQ_DEPARTURES_PER_WINDOW`].
pub fn expanded_departure_count(windows: &[FrequencyWindow]) -> usize {
    windows
        .iter()
        .map(|w| {
            if w.headway_secs == 0 || w.end_secs <= w.start_secs {
                return 0;
            }
            let span = u64::from(w.end_secs - w.start_secs);
            let hw = u64::from(w.headway_secs);
            let count = span.div_ceil(hw);
            usize::try_from(count)
                .unwrap_or(MAX_FREQ_DEPARTURES_PER_WINDOW)
                .min(MAX_FREQ_DEPARTURES_PER_WINDOW)
        })
        .sum()
}

/// Expands all `frequencies.txt` windows for a trip into departure seconds sorted ascending.
pub fn expand_trip_departure_secs(windows: &[FrequencyWindow]) -> Vec<u32> {
    let mut deps = Vec::new();
    for w in windows {
        deps.extend(w.expand_departure_secs());
    }
    deps.sort_unstable();
    deps
}

/// Parses optional GTFS `frequencies.txt` bytes (with optional UTF-8 BOM) into a map
/// keyed by `trip_id`.
pub fn parse_frequencies_csv(
    bytes: &[u8],
) -> Result<HashMap<String, Vec<FrequencyWindow>>, String> {
    let clean = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(clean);
    let headers = rdr
        .headers()
        .map_err(|e| format!("frequencies.txt headers: {e}"))?
        .clone();
    let idx = |name: &str| headers.iter().position(|h| h == name);
    let (Some(i_trip), Some(i_start), Some(i_end), Some(i_hw)) = (
        idx("trip_id"),
        idx("start_time"),
        idx("end_time"),
        idx("headway_secs"),
    ) else {
        return Ok(HashMap::new());
    };
    let i_exact = idx("exact_times");

    let mut by_trip: HashMap<String, Vec<FrequencyWindow>> = HashMap::new();
    for rec in rdr.records() {
        let rec = rec.map_err(|e| format!("frequencies.txt row: {e}"))?;
        let trip_id = rec.get(i_trip).unwrap_or("").trim();
        let (Some(start_secs), Some(end_secs)) = (
            rec.get(i_start).and_then(parse_gtfs_time_secs),
            rec.get(i_end).and_then(parse_gtfs_time_secs),
        ) else {
            continue;
        };
        let Ok(headway_secs) = rec.get(i_hw).unwrap_or("").trim().parse::<u32>() else {
            continue;
        };
        if trip_id.is_empty() || headway_secs == 0 || end_secs <= start_secs {
            continue;
        }
        let exact_times = i_exact
            .and_then(|i| rec.get(i))
            .map(|v| u8::from(v.trim() == "1"))
            .unwrap_or(0);
        by_trip
            .entry(trip_id.to_string())
            .or_default()
            .push(FrequencyWindow {
                trip_id: trip_id.to_string(),
                start_secs,
                end_secs,
                headway_secs,
                exact_times,
            });
    }
    Ok(by_trip)
}

/// Reads raw `transfers.txt` rows into [`ParsedTransferRow`] records.
/// Rows scoped to a specific route or trip are skipped so they never become
/// blanket stop-to-stop blocks or timed transfers.
pub fn parse_transfer_rules_csv(bytes: Option<&[u8]>) -> Result<Vec<ParsedTransferRow>, String> {
    let Some(raw) = bytes else {
        return Ok(Vec::new());
    };
    let clean = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(raw);
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(true)
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(clean);
    let headers = rdr
        .headers()
        .map_err(|e| format!("transfers.txt header error: {e}"))?;
    let idx = |name: &str| headers.iter().position(|h| h == name);
    let i_from = idx("from_stop_id");
    let i_to = idx("to_stop_id");
    let i_type = idx("transfer_type");
    let i_min = idx("min_transfer_time");
    let scope_cols = [
        idx("from_route_id"),
        idx("to_route_id"),
        idx("from_trip_id"),
        idx("to_trip_id"),
    ];
    let mut out = Vec::new();
    for row in rdr.records() {
        let rec = row.map_err(|e| format!("transfers.txt row error: {e}"))?;
        if scope_cols
            .iter()
            .flatten()
            .any(|&i| rec.get(i).is_some_and(|v| !v.trim().is_empty()))
        {
            continue;
        }
        let from_stop_id = i_from.and_then(|i| rec.get(i)).unwrap_or("").trim();
        let to_stop_id = i_to.and_then(|i| rec.get(i)).unwrap_or("").trim();
        if from_stop_id.is_empty() || to_stop_id.is_empty() {
            continue;
        }
        let transfer_type = i_type
            .and_then(|i| rec.get(i))
            .map(parse_transfer_type)
            .unwrap_or(0);
        let min_transfer_time_sec = i_min
            .and_then(|i| rec.get(i))
            .and_then(|v| v.trim().parse::<u32>().ok());
        out.push(ParsedTransferRow {
            from_stop_id: from_stop_id.to_string(),
            to_stop_id: to_stop_id.to_string(),
            transfer_type,
            min_transfer_time_sec,
        });
    }
    Ok(out)
}

fn canon_stop<'a>(feed: &'a GtfsFeed, id: &'a str) -> &'a str {
    feed.stop_to_canon.get(id).map(String::as_str).unwrap_or(id)
}

/// Builds a canonical stop-ID remap from GTFS `transfers.txt` using union-find.
/// Any pair marked `transfer_type == 3` in either direction is excluded from merging,
/// even when another row also lists the same pair as `0`, `1`, or `2`.
pub fn build_merge_transfer_remap(
    feed: &GtfsFeed,
    explicit_targets: &HashSet<String>,
    trip_counts: &HashMap<String, usize>,
) -> HashMap<String, String> {
    let blocked_pairs: HashSet<(&str, &str)> = feed
        .transfers
        .iter()
        .filter(|tr| tr.transfer_type == 3)
        .map(|tr| {
            (
                canon_stop(feed, &tr.from_stop_id),
                canon_stop(feed, &tr.to_stop_id),
            )
        })
        .collect();

    let cids: Vec<String> = feed.canonical_meta.keys().cloned().collect();
    let idx_by_cid: HashMap<&str, usize> = cids
        .iter()
        .enumerate()
        .map(|(i, c)| (c.as_str(), i))
        .collect();
    let mut parent: Vec<usize> = (0..cids.len()).collect();
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    for tr in &feed.transfers {
        let a = canon_stop(feed, &tr.from_stop_id);
        let b = canon_stop(feed, &tr.to_stop_id);
        if tr.transfer_type == 3
            || a == b
            || blocked_pairs.contains(&(a, b))
            || blocked_pairs.contains(&(b, a))
        {
            continue;
        }
        if let (Some(&ia), Some(&ib)) = (idx_by_cid.get(a), idx_by_cid.get(b)) {
            let ra = find(&mut parent, ia);
            let rb = find(&mut parent, ib);
            if ra != rb {
                parent[rb] = ra;
            }
        }
    }
    let mut comps = IndexMap::<usize, Vec<String>>::new();
    for (i, cid) in cids.into_iter().enumerate() {
        let root = find(&mut parent, i);
        comps.entry(root).or_default().push(cid);
    }
    let mut tr_remap = HashMap::new();
    for mut members in comps.into_values() {
        if members.len() <= 1 {
            continue;
        }
        members.sort_by(|a, b| {
            let a_exp = explicit_targets.contains(a);
            let b_exp = explicit_targets.contains(b);
            b_exp
                .cmp(&a_exp)
                .then_with(|| {
                    trip_counts
                        .get(b)
                        .copied()
                        .unwrap_or(0)
                        .cmp(&trip_counts.get(a).copied().unwrap_or(0))
                })
                .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
                .then_with(|| a.cmp(b))
        });
        let rep = members[0].clone();
        for m in &members {
            if m != &rep {
                tr_remap.insert(m.clone(), rep.clone());
            }
        }
    }
    tr_remap
}

fn transfer_type_precedence(transfer_type: u8) -> u8 {
    match transfer_type {
        3 => 3,
        1 => 2,
        2 => 1,
        _ => 0,
    }
}

/// Canonicalizes `feed.transfers` for `transfer_type` in `{1, 2, 3}` against active
/// shard stop IDs, deduplicating deterministically with precedence `3 > 1 > 2` and
/// smaller `walk_min` on ties for `1`/`2`.
pub fn canonicalize_feed_transfers(
    feed: &GtfsFeed,
    active_stop_ids: &HashMap<&str, usize>,
) -> Vec<FeedTransferRecord> {
    let mut deduped = BTreeMap::<(String, String), FeedTransferRecord>::new();
    for tr in &feed.transfers {
        if !matches!(tr.transfer_type, 1..=3) {
            continue;
        }
        let from_id = feed
            .stop_to_canon
            .get(&tr.from_stop_id)
            .map(String::as_str)
            .unwrap_or(&tr.from_stop_id);
        let to_id = feed
            .stop_to_canon
            .get(&tr.to_stop_id)
            .map(String::as_str)
            .unwrap_or(&tr.to_stop_id);
        if !active_stop_ids.contains_key(from_id) || !active_stop_ids.contains_key(to_id) {
            continue;
        }
        let walk_min = if tr.transfer_type == 3 {
            0
        } else {
            tr.min_transfer_time_sec
                .map(|s| s.div_ceil(60).min(u8::MAX as u32) as u8)
                .unwrap_or(0)
        };
        let key = (from_id.to_string(), to_id.to_string());
        let cand = FeedTransferRecord {
            from_stop_id: key.0.clone(),
            to_stop_id: key.1.clone(),
            transfer_type: tr.transfer_type,
            walk_min,
        };
        match deduped.get_mut(&key) {
            None => {
                deduped.insert(key, cand);
            }
            Some(existing) => {
                let new_prec = transfer_type_precedence(cand.transfer_type);
                let old_prec = transfer_type_precedence(existing.transfer_type);
                if new_prec > old_prec
                    || (new_prec == old_prec && cand.walk_min < existing.walk_min)
                {
                    *existing = cand;
                }
            }
        }
    }
    deduped.into_values().collect()
}

/// Emits GTFS `transfers.txt` rules (`transfer_type` 1/2/3) stored on feed shards as
/// Layer 1.5 edges, after CUE Layer 1 overrides and before Layer 2/3 generated walks.
pub(crate) fn emit_gtfs_feed_transfers(
    feed_shards: &HashMap<String, FeedScheduleShard>,
    shard_stop_lookup: &HashMap<String, HashMap<String, usize>>,
    blocked: &mut HashSet<(String, String, String, String)>,
    edge_map: &mut BTreeMap<(String, String, String, String), TransferEdgeRecord>,
) {
    let mut feed_ids: Vec<&String> = feed_shards.keys().collect();
    feed_ids.sort();
    for f_id in feed_ids {
        let Some(sh) = feed_shards.get(f_id) else {
            continue;
        };
        if sh.transfers.is_empty() {
            continue;
        }
        let Some(stop_map) = shard_stop_lookup.get(f_id) else {
            continue;
        };
        for tr in &sh.transfers {
            if !matches!(tr.transfer_type, 1..=3) {
                continue;
            }
            let (Some(&from_idx), Some(&to_idx)) =
                (stop_map.get(&tr.from_stop_id), stop_map.get(&tr.to_stop_id))
            else {
                continue;
            };
            let key = (
                f_id.clone(),
                tr.from_stop_id.clone(),
                f_id.clone(),
                tr.to_stop_id.clone(),
            );
            if blocked.contains(&key) || edge_map.contains_key(&key) {
                continue;
            }
            let kind = if tr.from_stop_id == tr.to_stop_id {
                TransferKind::InStation
            } else {
                let s_from = &sh.stops[from_idx];
                let s_to = &sh.stops[to_idx];
                // Match Layer 3's 120 m SameComplex cutoff; default to SameComplex when coords are missing.
                const SAME_COMPLEX_MAX_DIST_M: f64 = 120.0;
                if is_valid_coord(s_from.lat, s_from.lon) && is_valid_coord(s_to.lat, s_to.lon) {
                    let dist_m =
                        js_round(haversine_km(s_from.lat, s_from.lon, s_to.lat, s_to.lon) * 1000.0);
                    if dist_m <= SAME_COMPLEX_MAX_DIST_M {
                        TransferKind::SameComplex
                    } else {
                        TransferKind::StreetWalk
                    }
                } else {
                    TransferKind::SameComplex
                }
            };
            if tr.transfer_type == 3 {
                blocked.insert(key.clone());
            }
            let walk_min = u8::from(tr.transfer_type != 3) * tr.walk_min;
            edge_map.insert(
                key,
                TransferEdgeRecord {
                    from_feed: f_id.clone(),
                    from_stop_id: tr.from_stop_id.clone(),
                    to_feed: f_id.clone(),
                    to_stop_id: tr.to_stop_id.clone(),
                    walk_min,
                    kind,
                    label: None,
                    transfer_type: tr.transfer_type,
                    guaranteed: tr.transfer_type == 1,
                },
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_transfer_type_semantics() {
        assert_eq!(parse_transfer_type(""), 0);
        assert_eq!(parse_transfer_type("0"), 0);
        assert_eq!(parse_transfer_type("1"), 1);
        assert_eq!(parse_transfer_type("2"), 2);
        assert_eq!(parse_transfer_type("3"), 3);

        let timed = ParsedTransferRow {
            from_stop_id: "A".to_string(),
            to_stop_id: "B".to_string(),
            transfer_type: 1,
            min_transfer_time_sec: None,
        }
        .into_edge_record("bart", TransferKind::InStation, None);
        assert!(timed.guaranteed);
        assert_eq!(timed.transfer_type, 1);
        assert_eq!(timed.walk_min, 0);

        let blocked = ParsedTransferRow {
            from_stop_id: "A".to_string(),
            to_stop_id: "C".to_string(),
            transfer_type: 3,
            min_transfer_time_sec: Some(300),
        }
        .into_edge_record("bart", TransferKind::InStation, None);
        assert!(!blocked.guaranteed);
        assert_eq!(blocked.transfer_type, 3);
        assert_eq!(blocked.walk_min, 0);

        let min_time = ParsedTransferRow {
            from_stop_id: "A".to_string(),
            to_stop_id: "D".to_string(),
            transfer_type: 2,
            min_transfer_time_sec: Some(250),
        }
        .into_edge_record("bart", TransferKind::SameComplex, None);
        assert!(!min_time.guaranteed);
        assert_eq!(min_time.walk_min, 5); // ceil(250/60) = 5
    }

    #[test]
    fn test_frequencies_expansion_and_overnight_times() {
        let csv_data = "\u{FEFF}trip_id,start_time,end_time,headway_secs,exact_times\n\
                        T1,06:00:00,07:00:00,900,1\n\
                        T2,24:30:00,25:30:00,1800,0\n\
                        T3,08:00:00,08:00:00,600,0\n";
        let map = parse_frequencies_csv(csv_data.as_bytes()).expect("parse frequencies");
        assert_eq!(map.len(), 2);

        let t1 = &map["T1"][0];
        assert_eq!(t1.exact_times, 1);
        assert_eq!(t1.expand_departure_secs(), vec![21600, 22500, 23400, 24300]);

        let t2 = &map["T2"][0];
        assert_eq!(t2.exact_times, 0);
        assert_eq!(t2.expand_departure_secs(), vec![88200, 90000]);
    }
}

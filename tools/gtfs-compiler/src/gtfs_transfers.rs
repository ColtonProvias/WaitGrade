//! Targeted GTFS helper (`#35` decision) extending WaitGrade's hand-rolled CSV
//! parser with `transfers.txt` `transfer_type` semantics (`0|1|2|3`) and optional
//! `frequencies.txt` headway expansion (`exact_times = 0|1`, `>24:00:00` support).

use std::collections::HashMap;

use waitgrade_core::types::{TransferEdgeRecord, TransferKind};

/// Parsed row from GTFS `transfers.txt`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedTransferRow {
    pub from_stop_id: String,
    pub to_stop_id: String,
    pub transfer_type: u8,
    pub min_transfer_time_sec: Option<u32>,
}

impl ParsedTransferRow {
    /// Converts a GTFS `transfers.txt` row into a `TransferEdgeRecord`, returning `None`
    /// for `transfer_type == 3` (transfers not possible between stops).
    pub fn into_edge_record(
        self,
        feed_id: &str,
        kind: TransferKind,
        label: Option<String>,
    ) -> Option<TransferEdgeRecord> {
        if self.transfer_type == 3 {
            return None;
        }
        let walk_min = self
            .min_transfer_time_sec
            .map(|sec| sec.div_ceil(60).min(u8::MAX as u32) as u8)
            .unwrap_or(0);
        let guaranteed = self.transfer_type == 1;
        Some(TransferEdgeRecord {
            from_feed: feed_id.to_string(),
            from_stop_id: self.from_stop_id,
            to_feed: feed_id.to_string(),
            to_stop_id: self.to_stop_id,
            walk_min,
            kind,
            label,
            transfer_type: self.transfer_type,
            guaranteed,
        })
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

/// Reads raw `transfers.txt` rows `(from_stop_id, to_stop_id, min_transfer_time)` into `TransferRule`s.
pub fn parse_transfer_rules_csv(
    bytes: Option<&[u8]>,
) -> Result<Vec<crate::gtfs::TransferRule>, String> {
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
    let i_from = headers.iter().position(|h| h == "from_stop_id");
    let i_to = headers.iter().position(|h| h == "to_stop_id");
    let i_min = headers.iter().position(|h| h == "min_transfer_time");
    let mut out = Vec::new();
    for row in rdr.records() {
        let rec = row.map_err(|e| format!("transfers.txt row error: {e}"))?;
        let from_stop_id = i_from.and_then(|i| rec.get(i)).unwrap_or("").to_string();
        let to_stop_id = i_to.and_then(|i| rec.get(i)).unwrap_or("").to_string();
        let min_transfer_time = i_min.and_then(|i| rec.get(i)).unwrap_or("").to_string();
        if !from_stop_id.is_empty() && !to_stop_id.is_empty() {
            out.push(crate::gtfs::TransferRule {
                from_stop_id,
                to_stop_id,
                min_transfer_time,
            });
        }
    }
    Ok(out)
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
        .into_edge_record("bart", TransferKind::InStation, None)
        .expect("type 1 retained");
        assert!(timed.guaranteed);
        assert_eq!(timed.transfer_type, 1);
        assert_eq!(timed.walk_min, 0);

        let blocked = ParsedTransferRow {
            from_stop_id: "A".to_string(),
            to_stop_id: "C".to_string(),
            transfer_type: 3,
            min_transfer_time_sec: None,
        }
        .into_edge_record("bart", TransferKind::InStation, None);
        assert!(blocked.is_none());

        let min_time = ParsedTransferRow {
            from_stop_id: "A".to_string(),
            to_stop_id: "D".to_string(),
            transfer_type: 2,
            min_transfer_time_sec: Some(250),
        }
        .into_edge_record("bart", TransferKind::SameComplex, None)
        .expect("type 2 retained");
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

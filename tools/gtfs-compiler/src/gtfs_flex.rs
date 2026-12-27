//! GTFS-Flex and demand-responsive transit (DRT) detection and stripping helpers.
//!
//! Identifies on-demand pickup/drop-off rules (`pickup_type` / `drop_off_type` of
//! `2` or `3`) and zone-based Flex rows (`location_group_id`, `location_id`,
//! pickup/drop-off windows, or `stop_id` entries declared in `location_groups.txt`)
//! so WaitGrade only grades fixed-route scheduled departures.

use std::collections::HashSet;

use crate::gtfs_csv::{col_at, read_csv_table_cols};

/// Parses optional GTFS `location_groups.txt` bytes (handling UTF-8 BOM and trimming)
/// into the set of declared `location_group_id` values.
pub fn parse_location_group_ids_csv(bytes: Option<&[u8]>) -> Result<HashSet<String>, String> {
    let mut ids = HashSet::new();
    read_csv_table_cols(bytes, ["location_group_id"], |rec, &[i_id]| {
        let id = col_at(rec, i_id).trim();
        if !id.is_empty() {
            ids.insert(id.to_string());
        }
    })?;
    Ok(ids)
}

/// Returns `true` when a GTFS `pickup_type` or `drop_off_type` value indicates
/// phone-arranged (`2`) or driver-coordinated (`3`) demand-responsive service.
#[inline]
pub fn is_flex_or_drt_pickup_dropoff(raw: &str) -> bool {
    matches!(raw.trim(), "2" | "3")
}

/// Returns `true` when a `stop_times.txt` row represents a GTFS-Flex zone or
/// booking-window stop rather than a fixed-schedule stop.
#[inline]
pub fn is_flex_zone_stop_time(
    stop_id: &str,
    location_group_id: &str,
    location_id: &str,
    start_window: &str,
    end_window: &str,
    location_group_ids: &HashSet<String>,
) -> bool {
    !location_group_id.trim().is_empty()
        || !location_id.trim().is_empty()
        || !start_window.trim().is_empty()
        || !end_window.trim().is_empty()
        || (!stop_id.trim().is_empty() && location_group_ids.contains(stop_id.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_location_group_ids_with_bom_and_whitespace() {
        let raw = "\u{FEFF}location_group_id,location_group_name\n ZONE_A , North Zone \n,\nZONE_B,South Zone\n";
        let ids = parse_location_group_ids_csv(Some(raw.as_bytes())).expect("parse groups");
        assert_eq!(ids.len(), 2);
        assert!(ids.contains("ZONE_A"));
        assert!(ids.contains("ZONE_B"));
        assert!(parse_location_group_ids_csv(None).expect("none").is_empty());
    }

    #[test]
    fn detects_drt_pickup_dropoff_types() {
        assert!(!is_flex_or_drt_pickup_dropoff(""));
        assert!(!is_flex_or_drt_pickup_dropoff("0"));
        assert!(!is_flex_or_drt_pickup_dropoff("1"));
        assert!(is_flex_or_drt_pickup_dropoff("2"));
        assert!(is_flex_or_drt_pickup_dropoff(" 3 "));
    }

    #[test]
    fn detects_flex_zone_stop_times() {
        let groups: HashSet<String> = ["ZONE_1".to_string()].into_iter().collect();
        assert!(!is_flex_zone_stop_time("S1", "", "", "", "", &groups));
        assert!(is_flex_zone_stop_time("ZONE_1", "", "", "", "", &groups));
        assert!(is_flex_zone_stop_time("S1", "LG1", "", "", "", &groups));
        assert!(is_flex_zone_stop_time("S1", "", "LOC1", "", "", &groups));
        assert!(is_flex_zone_stop_time(
            "S1", "", "", "08:00:00", "", &groups
        ));
        assert!(is_flex_zone_stop_time(
            "S1", "", "", "", "09:00:00", &groups
        ));
    }
}

//! Stale-feed and catastrophic stop-drop quarantine checks before promoting a compiled shard.

use std::fs;
use std::path::Path;

use waitgrade_core::shard_io::read_shard_capnp;
use waitgrade_core::types::FeedScheduleShard;

/// Prefix attached to quarantine rejection errors so callers can distinguish
/// fail-closed data-quality rejections from transient I/O or compiler errors.
pub const QUARANTINE_ERROR_PREFIX: &str = "QUARANTINE:";

/// Minimum prior stop count before a >50% stop-count drop triggers quarantine,
/// avoiding false-positive quarantines on small shuttle or ferry feeds.
pub const CATASTROPHIC_STOP_DROP_MIN_PRIOR_STOPS: usize = 5;

/// Maximum fractional drop tolerated relative to a prior shard before quarantine,
/// allowing normal seasonal service pruning while blocking truncated feeds.
pub const CATASTROPHIC_STOP_DROP_MAX_DROP_RATIO: f64 = 0.5;

/// Validates a newly compiled shard against empty-weekday, expired-calendar, and
/// catastrophic stop-drop rules when `strict_quarantine` is enabled or a `prior_shard`
/// is provided.
pub fn validate_shard_quarantine(
    feed_id: &str,
    new_shard: &FeedScheduleShard,
    target_iso_date: &str,
    has_upcoming_weekday_service: bool,
    prior_shard: Option<&FeedScheduleShard>,
    strict_quarantine: bool,
) -> Result<(), String> {
    if !strict_quarantine && prior_shard.is_none() {
        return Ok(());
    }
    if new_shard.stops.is_empty() || new_shard.weekday.is_empty() {
        return Err(format!(
            "{QUARANTINE_ERROR_PREFIX} feed '{feed_id}' has 0 active representative weekday trips (stops={}, weekday_trips={})",
            new_shard.stops.len(),
            new_shard.weekday.len()
        ));
    }
    if !has_upcoming_weekday_service {
        let cal_end = new_shard.calendar_end_date.as_deref().unwrap_or("unknown");
        return Err(format!(
            "{QUARANTINE_ERROR_PREFIX} feed '{feed_id}' calendar expired relative to {target_iso_date} (0 active weekday trips in upcoming window; calendar_end_date={cal_end})"
        ));
    }
    if let Some(prior) = prior_shard {
        let prior_len = prior.stops.len();
        let new_len = new_shard.stops.len();
        let catastrophic_drop = prior_len >= CATASTROPHIC_STOP_DROP_MIN_PRIOR_STOPS
            && (new_len as f64)
                < (prior_len as f64) * (1.0 - CATASTROPHIC_STOP_DROP_MAX_DROP_RATIO);
        if catastrophic_drop {
            return Err(format!(
                "{QUARANTINE_ERROR_PREFIX} feed '{feed_id}' catastrophic stop drop ({new_len} vs prior {prior_len} stops)"
            ));
        }
    }
    Ok(())
}

/// Reads an optional existing Cap'n Proto schedule shard from disk for quarantine comparison.
pub fn load_prior_shard_if_exists(
    path: Option<&Path>,
) -> Result<Option<FeedScheduleShard>, String> {
    let Some(p) = path else {
        return Ok(None);
    };
    if !p.exists() {
        return Ok(None);
    }
    let bytes =
        fs::read(p).map_err(|e| format!("failed reading prior shard {}: {e}", p.display()))?;
    let shard = read_shard_capnp(&bytes)
        .map_err(|e| format!("failed decoding prior shard {}: {e}", p.display()))?;
    Ok(Some(shard))
}

/// Convenience wrapper for `assemble.rs` to enforce quarantine rules and non-empty
/// shard checks with an optional prior shard path.
pub(crate) fn check_compiled_shard_quarantine(
    feed_id: &str,
    new_shard: &FeedScheduleShard,
    feed: &crate::gtfs::GtfsFeed,
    target_iso_date: &str,
    prior_shard: Option<&Path>,
    strict_quarantine: bool,
) -> Result<(), String> {
    if strict_quarantine || prior_shard.is_some() {
        let has_upcoming =
            feed.has_upcoming_weekday_service(target_iso_date, &std::collections::HashSet::new());
        let prior = load_prior_shard_if_exists(prior_shard)?;
        validate_shard_quarantine(
            feed_id,
            new_shard,
            target_iso_date,
            has_upcoming,
            prior.as_ref(),
            strict_quarantine,
        )?;
    }
    let total_trips = new_shard.weekday.len() + new_shard.saturday.len() + new_shard.sunday.len();
    if new_shard.stops.is_empty() || total_trips == 0 {
        return Err(format!(
            "compiled feed '{feed_id}' produced empty schedule shard (stops={}, trips={total_trips})",
            new_shard.stops.len()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use waitgrade_core::transfer_policy::default_transfer_class;
    use waitgrade_core::types::{
        CompactTripTuple, DefaultServiceClass, FeedStopRecord, ModeCode, ServiceDates,
    };

    fn make_shard(
        stop_count: usize,
        weekday_trips: usize,
        cal_end: Option<&str>,
    ) -> FeedScheduleShard {
        let stops = (0..stop_count)
            .map(|i| FeedStopRecord {
                id: format!("S{i}"),
                code: None,
                slug: format!("s{i}"),
                name: format!("Stop {i}"),
                lat: 37.7,
                lon: -122.4,
                tz_offset_min: None,
            })
            .collect();
        let weekday = (0..weekday_trips)
            .map(|i| CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0 + i as f64,
                arr_off_idx: None,
            })
            .collect();
        FeedScheduleShard {
            feed_id: "test".to_string(),
            name: "Test".to_string(),
            default_mode: ModeCode::Rail,
            allow_transfers: true,
            tz_offset_min: 0,
            is_multi_timezone: false,
            default_service_class: DefaultServiceClass::Auto,
            transfer_class: default_transfer_class(ModeCode::Rail, DefaultServiceClass::Auto),
            min_guaranteed_conn_min: 0,
            dates: ServiceDates {
                weekday: "2026-12-09".to_string(),
                saturday: "2026-12-12".to_string(),
                sunday: "2026-12-13".to_string(),
            },
            calendar_end_date: cal_end.map(str::to_string),
            stops,
            routes: Vec::new(),
            patterns: Vec::new(),
            pattern_flags: None,
            offsets: Vec::new(),
            weekday,
            saturday: Vec::new(),
            sunday: Vec::new(),
            transfers: Vec::new(),
        }
    }

    #[test]
    fn rejects_zero_weekday_trips() {
        let shard = make_shard(5, 0, Some("2027-06-01"));
        let err = validate_shard_quarantine("demo", &shard, "2026-12-09", true, None, true)
            .expect_err("should quarantine 0 weekday trips");
        assert!(err.starts_with(QUARANTINE_ERROR_PREFIX));
        assert!(err.contains("0 active representative weekday trips"));
    }

    #[test]
    fn rejects_expired_calendar() {
        let shard = make_shard(5, 3, Some("2020-02-29"));
        let err = validate_shard_quarantine("demo", &shard, "2026-12-09", false, None, true)
            .expect_err("should quarantine expired calendar");
        assert!(err.starts_with(QUARANTINE_ERROR_PREFIX));
        assert!(err.contains("2020-02-29"));
    }

    #[test]
    fn catastrophic_stop_drop_thresholds() {
        let prior_10 = make_shard(10, 4, Some("2027-06-01"));
        let dropped_4 = make_shard(4, 4, Some("2027-06-01"));
        let err = validate_shard_quarantine(
            "demo",
            &dropped_4,
            "2026-12-09",
            true,
            Some(&prior_10),
            false,
        )
        .expect_err("10 -> 4 should quarantine");
        assert!(err.starts_with(QUARANTINE_ERROR_PREFIX));
        assert!(err.contains("4 vs prior 10 stops"));

        let ok_6 = make_shard(6, 4, Some("2027-06-01"));
        assert!(validate_shard_quarantine(
            "demo",
            &ok_6,
            "2026-12-09",
            true,
            Some(&prior_10),
            true,
        )
        .is_ok());

        let prior_3 = make_shard(3, 4, Some("2027-06-01"));
        let small_2 = make_shard(2, 4, Some("2027-06-01"));
        assert!(validate_shard_quarantine(
            "demo",
            &small_2,
            "2026-12-09",
            true,
            Some(&prior_3),
            true,
        )
        .is_ok());
    }

    #[test]
    fn allows_non_strict_without_prior_shard() {
        let shard = make_shard(5, 0, Some("2020-02-29"));
        assert!(
            validate_shard_quarantine("demo", &shard, "2026-12-09", false, None, false).is_ok()
        );
    }
}

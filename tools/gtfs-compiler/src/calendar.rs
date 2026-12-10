//! UTC civil calendar arithmetic and GTFS `YYYYMMDD` / ISO-8601 `YYYY-MM-DD` helpers
//! matching JavaScript `Date.getUTCDay()` and epoch day conventions.

use std::time::{SystemTime, UNIX_EPOCH};

/// Howard Hinnant civil-from-days / days-from-civil UTC calendar math (`0 = 1970-01-01`).
pub fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = i64::from(y) - i64::from(m <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (i64::from(m) + if m > 2 { -3 } else { 9 }) + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Converts UTC epoch days (`0 = 1970-01-01`) back to `(year, month, day)`.
pub fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let yr = y + i64::from(m <= 2);
    (yr as i32, m as u32, d as u32)
}

/// Day of week matching JS `Date.getUTCDay()`: `0 = Sun`, `1 = Mon`, ..., `6 = Sat`.
pub fn dow_sun0(days_since_epoch: i64) -> usize {
    (days_since_epoch + 4).rem_euclid(7) as usize
}

/// Parses a GTFS `YYYYMMDD` date string into UTC epoch days, returning `None` if malformed.
pub fn parse_gtfs_ymd_days(ymd: &str) -> Option<i64> {
    let clean = ymd.trim();
    if clean.len() < 8 {
        return None;
    }
    let y: i32 = clean.get(0..4)?.parse().ok()?;
    let m: u32 = clean.get(4..6)?.parse().ok()?;
    let d: u32 = clean.get(6..8)?.parse().ok()?;
    Some(days_from_civil(y, m, d))
}

/// Parses an ISO-8601 `YYYY-MM-DD` string into UTC epoch days, returning `None` if malformed.
pub fn parse_iso_days(iso: &str) -> Option<i64> {
    let mut parts = iso.trim().split('-');
    let y: i32 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    let d: u32 = parts.next()?.parse().ok()?;
    Some(days_from_civil(y, m, d))
}

/// Formats UTC epoch days as ISO-8601 `YYYY-MM-DD`.
pub fn format_iso_days(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Formats UTC epoch days as compact GTFS `YYYYMMDD`.
pub fn format_ymd_days(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}{m:02}{d:02}")
}

/// Returns today's current UTC epoch days (`0 = 1970-01-01`).
pub fn today_utc_days() -> i64 {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    secs.div_euclid(86_400)
}

/// Returns today's current UTC calendar date formatted as `YYYY-MM-DD`.
pub fn today_utc_iso() -> String {
    format_iso_days(today_utc_days())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_roundtrip_and_dow() {
        let d = parse_iso_days("2026-12-09").unwrap(); // Wednesday
        assert_eq!(dow_sun0(d), 3);
        assert_eq!(format_iso_days(d), "2026-12-09");
        assert_eq!(format_ymd_days(d), "20261209");

        let sat = parse_gtfs_ymd_days("20261212").unwrap();
        assert_eq!(dow_sun0(sat), 6);
        let sun = parse_gtfs_ymd_days("20261206").unwrap();
        assert_eq!(dow_sun0(sun), 0);
    }
}

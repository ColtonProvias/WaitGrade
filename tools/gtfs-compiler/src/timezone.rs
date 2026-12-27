//! Global IANA timezone and coordinate-to-timezone resolution for the offline GTFS compiler.
//!
//! Kept strictly inside `tools/gtfs-compiler` so `waitgrade-core` and `waitgrade-wasm`
//! carry zero embedded TZDB or polygon-tile weight.

use std::sync::LazyLock;

use tzf_rs::DefaultFinder;
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::shard_io::infer_tz_offset_from_lon;

/// Reference UTC timestamps (2026-01-15T12:00:00Z and 2026-07-15T12:00:00Z) used to extract
/// each IANA zone's standard (non-DST) UTC offset in both hemispheres.
const JAN_REF_UNIX: i64 = 1_768_478_400;
const JUL_REF_UNIX: i64 = 1_784_116_800;

/// Resolves any IANA timezone name (or legacy POSIX abbreviation) into its standard (non-DST)
/// UTC offset in minutes.
pub fn iana_to_standard_offset_min(tz: &str) -> Option<i16> {
    let trimmed = tz.trim();
    if trimmed.is_empty() {
        return None;
    }

    if let Some(tz_ref) = tzdb::tz_by_name(trimmed) {
        let jan = tz_ref
            .find_local_time_type(JAN_REF_UNIX)
            .ok()
            .map(|t| (t.ut_offset() / 60) as i16);
        let jul = tz_ref
            .find_local_time_type(JUL_REF_UNIX)
            .ok()
            .map(|t| (t.ut_offset() / 60) as i16);
        if let (Some(j), Some(u)) = (jan, jul) {
            return Some(j.min(u));
        }
        if let Some(offset) = jan.or(jul) {
            return Some(offset);
        }
        if let Some(std_type) = tz_ref.local_time_types().iter().find(|t| !t.is_dst()) {
            return Some((std_type.ut_offset() / 60) as i16);
        }
    }

    match trimmed.to_ascii_uppercase().as_str() {
        "PST" | "PST8PDT" => Some(-480),
        "MST" | "MST7MDT" => Some(-420),
        "CST" | "CST6CDT" => Some(-360),
        "EST" | "EST5EDT" => Some(-300),
        "UTC" | "GMT" => Some(0),
        _ => None,
    }
}

/// Coordinate-to-IANA finder over the bundled `tzf-dist` timezone boundaries, built once.
static TZ_FINDER: LazyLock<DefaultFinder> = LazyLock::new(DefaultFinder::new);

/// Looks up the IANA timezone covering `(lat, lon)`, or `None` when no zone covers it.
fn lookup_iana(lat: f64, lon: f64) -> Option<String> {
    // tzf-rs takes longitude first and returns "" when no zone covers the point.
    let name = TZ_FINDER.get_tz_name(lon, lat);
    (!name.is_empty()).then(|| name.to_owned())
}

/// Resolves `(lat, lon)` coordinates to an IANA timezone name via embedded timezone boundaries.
pub fn infer_iana_from_coords(lat: f64, lon: f64) -> Option<String> {
    if !is_valid_coord(lat, lon) {
        return None;
    }
    lookup_iana(lat, lon)
}

/// Resolves `(lat, lon)` coordinates to standard (non-DST) UTC offset minutes using
/// embedded global timezone polygons, falling back to `15°` longitude bands offshore.
pub fn infer_tz_offset_from_coords(lat: f64, lon: f64) -> Option<i16> {
    if !is_valid_coord(lat, lon) {
        return None;
    }
    if let Some(iana) = lookup_iana(lat, lon) {
        if let Some(offset) = iana_to_standard_offset_min(&iana) {
            return Some(offset);
        }
    }
    infer_tz_offset_from_lon(lat, lon)
}

/// Resolves per-stop timezone offset using priority (1) parent/stop `stop_timezone` via full IANA
/// TZDB, then (2) coordinate-to-IANA lookup when `is_multi_timezone` is enabled.
pub fn resolve_stop_tz_offset_min(
    parent_tz: &str,
    stop_tz: &str,
    lat: f64,
    lon: f64,
    is_multi_timezone: bool,
) -> Option<i16> {
    iana_to_standard_offset_min(parent_tz)
        .or_else(|| iana_to_standard_offset_min(stop_tz))
        .or_else(|| {
            is_multi_timezone
                .then(|| infer_tz_offset_from_coords(lat, lon))
                .flatten()
        })
}

/// Extracts the first non-empty valid IANA `agency_timezone` from raw GTFS `agency.txt` bytes.
pub fn parse_agency_timezone_csv(bytes: Option<&[u8]>) -> Result<Option<String>, String> {
    let Some(raw) = bytes else {
        return Ok(None);
    };
    let clean = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(raw);
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .trim(csv::Trim::All)
        .from_reader(clean);
    let headers = match rdr.headers() {
        Ok(h) => h.clone(),
        Err(_) => return Ok(None),
    };
    let tz_col = headers
        .iter()
        .position(|h| h.trim().trim_start_matches('\u{feff}') == "agency_timezone");
    let Some(idx) = tz_col else {
        return Ok(None);
    };
    for rec in rdr.records().flatten() {
        let tz = rec.get(idx).map(str::trim).unwrap_or("");
        if !tz.is_empty() && iana_to_standard_offset_min(tz).is_some() {
            return Ok(Some(tz.to_string()));
        }
    }
    Ok(None)
}

/// Resolves feed-level standard UTC offset minutes using priority (3) `agency_timezone`
/// via full IANA TZDB, falling back to (4) `cfg_tz_offset_min`.
pub fn resolve_feed_tz_offset_min(agency_tz: Option<&str>, cfg_tz_offset_min: i16) -> i16 {
    agency_tz
        .and_then(iana_to_standard_offset_min)
        .unwrap_or(cfg_tz_offset_min)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iana_lookup_covers_global_zones_and_southern_hemisphere_standard_time() {
        assert_eq!(
            iana_to_standard_offset_min("America/Los_Angeles"),
            Some(-480)
        );
        assert_eq!(iana_to_standard_offset_min("America/Denver"), Some(-420));
        assert_eq!(iana_to_standard_offset_min("America/Chicago"), Some(-360));
        assert_eq!(iana_to_standard_offset_min("America/New_York"), Some(-300));
        assert_eq!(iana_to_standard_offset_min("America/St_Johns"), Some(-210));
        assert_eq!(iana_to_standard_offset_min("Europe/London"), Some(0));
        assert_eq!(iana_to_standard_offset_min("Europe/Dublin"), Some(0));
        assert_eq!(iana_to_standard_offset_min("Europe/Paris"), Some(60));
        assert_eq!(iana_to_standard_offset_min("Europe/Berlin"), Some(60));
        assert_eq!(iana_to_standard_offset_min("Europe/Helsinki"), Some(120));
        assert_eq!(iana_to_standard_offset_min("Asia/Kolkata"), Some(330));
        assert_eq!(iana_to_standard_offset_min("Asia/Kathmandu"), Some(345));
        assert_eq!(iana_to_standard_offset_min("Asia/Tokyo"), Some(540));
        assert_eq!(iana_to_standard_offset_min("Australia/Sydney"), Some(600));
        assert_eq!(iana_to_standard_offset_min("Pacific/Auckland"), Some(720));
        assert_eq!(iana_to_standard_offset_min("PST"), Some(-480));
        assert_eq!(iana_to_standard_offset_min("CST"), Some(-360));
        assert_eq!(iana_to_standard_offset_min("Not/A_Zone"), None);
        assert_eq!(iana_to_standard_offset_min(""), None);
    }

    #[test]
    fn coord_lookup_covers_europe_asia_oceania_and_north_america() {
        // London, Paris, Berlin
        assert_eq!(infer_tz_offset_from_coords(51.5074, -0.1278), Some(0));
        assert_eq!(infer_tz_offset_from_coords(48.8566, 2.3522), Some(60));
        assert_eq!(infer_tz_offset_from_coords(52.5200, 13.4050), Some(60));
        // Tokyo, Mumbai, Sydney
        assert_eq!(infer_tz_offset_from_coords(35.6812, 139.7671), Some(540));
        assert_eq!(infer_tz_offset_from_coords(19.0760, 72.8777), Some(330));
        assert_eq!(infer_tz_offset_from_coords(-33.8688, 151.2093), Some(600));
        // North America (SF, Denver, Chicago, Indianapolis, NYC)
        assert_eq!(infer_tz_offset_from_coords(37.7749, -122.4194), Some(-480));
        assert_eq!(infer_tz_offset_from_coords(39.7392, -104.9903), Some(-420));
        assert_eq!(infer_tz_offset_from_coords(41.8781, -87.6298), Some(-360));
        assert_eq!(infer_tz_offset_from_coords(39.7684, -86.1581), Some(-300));
        assert_eq!(infer_tz_offset_from_coords(40.7128, -74.0060), Some(-300));
        // Invalid / null island rejected
        assert_eq!(infer_tz_offset_from_coords(0.0, 0.0), None);
        assert_eq!(infer_tz_offset_from_coords(f64::NAN, 10.0), None);
    }

    #[test]
    fn coord_lookup_returns_current_iana_names() {
        // A swapped (lat, lon) order would put San Francisco at an invalid latitude.
        assert_eq!(
            infer_iana_from_coords(37.7749, -122.4194).as_deref(),
            Some("America/Los_Angeles")
        );
        // Ciudad Juarez got its own zone in 2022, and Kyiv's name changed from Kiev
        // in 2022; both must resolve and convert to standard offsets via tzdb.
        assert_eq!(
            infer_iana_from_coords(31.6904, -106.4245).as_deref(),
            Some("America/Ciudad_Juarez")
        );
        assert_eq!(infer_tz_offset_from_coords(31.6904, -106.4245), Some(-420));
        assert_eq!(
            infer_iana_from_coords(50.4501, 30.5234).as_deref(),
            Some("Europe/Kyiv")
        );
        assert_eq!(infer_tz_offset_from_coords(50.4501, 30.5234), Some(120));
    }
}

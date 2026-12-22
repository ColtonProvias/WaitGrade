//! Generic shard-driven service-line resolution, WCAG contrast normalization, and hub penalties.
//! Agency branding/color tables live in GTFS `routes.txt` and CUE feed configs, persisted into
//! Cap'n Proto `RouteRecord` during compilation rather than hardcoded here.

/// Default WaitGrade transit pill background color when GTFS `route_color` and CUE defaults are absent.
pub const DEFAULT_ROUTE_COLOR: &str = "#005EA5";
/// Default dark ink token paired with light route pills.
pub const DARK_INK_COLOR: &str = "#0B0D10";
/// Default light ink token paired with dark route pills.
pub const LIGHT_INK_COLOR: &str = "#FFFFFF";
/// Minimum WCAG AA contrast ratio enforced on pill text labels.
pub const MIN_WCAG_CONTRAST: f64 = 4.5;

/// Normalized rider-facing transit line metadata loaded from Cap'n Proto `RouteRecord`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedFeedService {
    pub key: String,
    pub short_name: String,
    pub long_name: Option<String>,
    pub color: String,
    pub text_color: Option<String>,
    pub sort_rank: u16,
}

/// Normalizes a raw 6-digit hex color string (with or without leading `#`) to `#RRGGBB` uppercase.
pub fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let hex = trimmed.strip_prefix('#').unwrap_or(trimmed);
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(format!("#{}", hex.to_ascii_uppercase()))
}

fn parse_rgb(hex: &str) -> Option<(u8, u8, u8)> {
    let norm = normalize_hex_color(hex)?;
    let digits = &norm[1..];
    let r = u8::from_str_radix(&digits[0..2], 16).ok()?;
    let g = u8::from_str_radix(&digits[2..4], 16).ok()?;
    let b = u8::from_str_radix(&digits[4..6], 16).ok()?;
    Some((r, g, b))
}

fn linearize_channel(c: u8) -> f64 {
    let srgb = f64::from(c) / 255.0;
    if srgb <= 0.04045 {
        srgb / 12.92
    } else {
        ((srgb + 0.055) / 1.055).powf(2.4)
    }
}

/// Computes WCAG 2.x relative luminance (`0.0` black .. `1.0` white) for a 6-digit hex color.
pub fn relative_luminance(hex: &str) -> Option<f64> {
    let (r, g, b) = parse_rgb(hex)?;
    Some(
        0.2126 * linearize_channel(r)
            + 0.7152 * linearize_channel(g)
            + 0.0722 * linearize_channel(b),
    )
}

/// Computes WCAG 2.x contrast ratio (`1.0` .. `21.0`) between two 6-digit hex colors.
pub fn contrast_ratio(a: &str, b: &str) -> Option<f64> {
    let la = relative_luminance(a)?;
    let lb = relative_luminance(b)?;
    let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
    Some((hi + 0.05) / (lo + 0.05))
}

/// Picks an accessible (`>= 4.5:1`) foreground text color for `bg_hex`, honoring `preferred_text`
/// when it passes contrast and otherwise falling back to `#FFFFFF`, `#0B0D10`, or `#000000`.
pub fn pick_accessible_text_color(bg_hex: &str, preferred_text: Option<&str>) -> String {
    let bg = normalize_hex_color(bg_hex).unwrap_or_else(|| DEFAULT_ROUTE_COLOR.to_string());
    if let Some(pref) = preferred_text.and_then(normalize_hex_color) {
        if contrast_ratio(&bg, &pref).is_some_and(|ratio| ratio >= MIN_WCAG_CONTRAST) {
            return pref;
        }
    }
    let white_ratio = contrast_ratio(&bg, LIGHT_INK_COLOR).unwrap_or(1.0);
    let dark_ratio = contrast_ratio(&bg, DARK_INK_COLOR).unwrap_or(1.0);
    if dark_ratio > white_ratio {
        if dark_ratio >= MIN_WCAG_CONTRAST {
            return DARK_INK_COLOR.to_string();
        }
    } else if white_ratio >= MIN_WCAG_CONTRAST {
        return LIGHT_INK_COLOR.to_string();
    }
    let black_ratio = contrast_ratio(&bg, "#000000").unwrap_or(1.0);
    if black_ratio >= white_ratio {
        "#000000".to_string()
    } else {
        LIGHT_INK_COLOR.to_string()
    }
}

/// Resolves normalized rider-facing line branding from pre-computed Cap'n Proto `RouteRecord`
/// fields (v2+ shards), falling back cleanly to raw GTFS route fields for legacy v1 fixtures.
#[allow(clippy::too_many_arguments)]
pub fn normalized_service_from_record(
    route_id: &str,
    route_short_name: &str,
    route_long_name: &str,
    service_key: &str,
    display_short_name: &str,
    display_long_name: &str,
    color: &str,
    text_color: &str,
    sort_rank: u16,
) -> NormalizedFeedService {
    let is_v1_fallback = color.is_empty()
        && text_color.is_empty()
        && service_key.is_empty()
        && display_short_name.is_empty();

    let sn = if !display_short_name.trim().is_empty() {
        display_short_name.trim()
    } else if !route_short_name.trim().is_empty() {
        route_short_name.trim()
    } else if !route_long_name.trim().is_empty() {
        route_long_name.trim()
    } else {
        route_id.trim()
    };

    let key = if !service_key.trim().is_empty() {
        service_key.trim().to_string()
    } else {
        route_id.trim().to_string()
    };

    let long_name = if !display_long_name.trim().is_empty() {
        Some(display_long_name.trim().to_string())
    } else if !route_long_name.trim().is_empty() && route_long_name.trim() != sn {
        Some(route_long_name.trim().to_string())
    } else {
        None
    };

    let bg = normalize_hex_color(color).unwrap_or_else(|| DEFAULT_ROUTE_COLOR.to_string());
    let pref_fg = (!text_color.trim().is_empty()).then_some(text_color);
    let fg = pick_accessible_text_color(&bg, pref_fg);

    NormalizedFeedService {
        key,
        short_name: sn.to_string(),
        long_name,
        color: bg,
        text_color: Some(fg),
        sort_rank: if is_v1_fallback { 999 } else { sort_rank },
    }
}

/// Hub-size transfer penalty in minutes (`4m`..`9m`) calibrated from distinct lines at the hub.
pub fn hub_transfer_penalty_min(distinct_service_count: usize) -> u8 {
    if distinct_service_count <= 2 {
        4
    } else if distinct_service_count <= 4 {
        5
    } else if distinct_service_count <= 7 {
        7
    } else {
        9
    }
}

#[inline]
pub fn is_valid_coord(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && lon.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon)
        && !(lat.abs() < 1e-6 && lon.abs() < 1e-6)
}

#[inline]
pub fn is_public_stop_name(name: &str) -> bool {
    let up = name.to_ascii_uppercase();
    !up.contains("NOT A PUBLIC STOP") && !up.contains("POCKET TRACK")
}

pub fn truncate_slug(base: &str, max_len: usize) -> String {
    if max_len == 0 {
        return String::new();
    }
    let mut end = base.len().min(max_len);
    while end > 0 && !base.is_char_boundary(end) {
        end -= 1;
    }
    let trimmed = base[..end].trim_end_matches('-');
    if trimmed.is_empty() {
        let fb = "line";
        let fb_end = fb.len().min(max_len);
        fb[..fb_end].to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn allocate_line_slug(raw_key: &str, used: &mut std::collections::HashSet<String>) -> String {
    let base = crate::shard_eval::sanitize_lower_alnum_dash(raw_key);
    let cand = truncate_slug(&base, 128);
    if used.insert(cand.clone()) {
        return cand;
    }
    let mut n = 2usize;
    loop {
        let suffix = format!("-{n}");
        let max_base = 128usize.saturating_sub(suffix.len());
        let prefix = truncate_slug(&base, max_base);
        let next = format!("{prefix}{suffix}");
        if used.insert(next.clone()) {
            return next;
        }
        n += 1;
    }
}

pub fn sanitize_service_id_key(s: &str) -> String {
    let mut mapped = String::with_capacity(s.len());
    let mut in_bad = false;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            mapped.push(ch);
            in_bad = false;
        } else if !in_bad {
            mapped.push('-');
            in_bad = true;
        }
    }
    let trimmed = mapped.strip_prefix('-').unwrap_or(&mapped);
    let trimmed = trimmed.strip_suffix('-').unwrap_or(trimmed);
    if trimmed.is_empty() {
        "line".to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contrast_selection_enforces_wcag_aa_across_all_luminances() {
        let samples = [
            ("005EA5", Some("FFFFFF")),
            ("FCCC0A", Some("FFFFFF")),
            ("00A1DE", Some("000000")),
            ("FF6319", None),
            ("808080", None),
            ("767676", None),
            ("0099D8", Some("CCCCCC")),
            ("FFFF00", None),
        ];
        for (bg, pref) in samples {
            let norm_bg = normalize_hex_color(bg).unwrap();
            let fg = pick_accessible_text_color(&norm_bg, pref);
            let ratio = contrast_ratio(&norm_bg, &fg).unwrap();
            assert!(
                ratio >= MIN_WCAG_CONTRAST,
                "bg {norm_bg} fg {fg} ratio {ratio:.2} < {MIN_WCAG_CONTRAST}"
            );
        }
        assert_eq!(
            pick_accessible_text_color("#005EA5", Some("FFFFFF")),
            "#FFFFFF"
        );
        assert_eq!(
            pick_accessible_text_color("#FCCC0A", Some("FFFFFF")),
            "#0B0D10"
        );
    }

    #[test]
    fn normalized_service_uses_v2_fields_and_falls_back_for_v1() {
        let v2 = normalized_service_from_record(
            "6X",
            "6X",
            "Pelham Bay Express",
            "6",
            "6",
            "Lexington Ave Local / Express",
            "008033",
            "FFFFFF",
            5,
        );
        assert_eq!(v2.key, "6");
        assert_eq!(v2.short_name, "6");
        assert_eq!(
            v2.long_name.as_deref(),
            Some("Lexington Ave Local / Express")
        );
        assert_eq!(v2.color, "#008033");
        assert_eq!(v2.text_color.as_deref(), Some("#FFFFFF"));
        assert_eq!(v2.sort_rank, 5);

        let v1 = normalized_service_from_record("R1", "R1", "Route One", "", "", "", "", "", 0);
        assert_eq!(v1.key, "R1");
        assert_eq!(v1.short_name, "R1");
        assert_eq!(v1.long_name.as_deref(), Some("Route One"));
        assert_eq!(v1.color, DEFAULT_ROUTE_COLOR);
        assert_eq!(v1.text_color.as_deref(), Some("#FFFFFF"));
        assert_eq!(v1.sort_rank, 999);
    }

    #[test]
    fn hub_transfer_penalties_match_calibrated_tiers() {
        assert_eq!(hub_transfer_penalty_min(1), 4);
        assert_eq!(hub_transfer_penalty_min(2), 4);
        assert_eq!(hub_transfer_penalty_min(3), 5);
        assert_eq!(hub_transfer_penalty_min(4), 5);
        assert_eq!(hub_transfer_penalty_min(5), 7);
        assert_eq!(hub_transfer_penalty_min(7), 7);
        assert_eq!(hub_transfer_penalty_min(8), 9);
    }
}

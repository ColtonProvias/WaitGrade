//! Generic shard-driven service-line resolution, WCAG contrast normalization, and hub penalties.
//! Agency branding/color tables live in GTFS `routes.txt` and CUE feed configs, persisted into
//! Cap'n Proto `RouteRecord` during compilation rather than hardcoded here.

use std::collections::{HashMap, HashSet};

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

fn normalize_tier_label_part(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .flat_map(char::to_lowercase)
        .collect()
}

/// Canonical grouping key and slug seed for single-feed auto-tier deduplication.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AutoTierKey {
    pub bucket_key: String,
    pub slug_base: String,
    pub has_explicit_slug: bool,
}

/// Computes the deduplication bucket key and slug seed for a single-feed auto-tier card
/// without altering `norm.key` for other callers.
pub fn auto_tier_grouping_key(
    route_id: &str,
    service_key: &str,
    norm: &NormalizedFeedService,
) -> AutoTierKey {
    let short_norm = normalize_tier_label_part(&norm.short_name);
    let long_norm = norm
        .long_name
        .as_deref()
        .map(normalize_tier_label_part)
        .filter(|ln| !ln.is_empty() && ln != &short_norm)
        .unwrap_or_default();
    let bucket_key = format!("{short_norm}\0{long_norm}");
    let trimmed_rid = route_id.trim();
    let trimmed_skey = service_key.trim();
    let has_explicit_slug =
        !trimmed_skey.is_empty() && !trimmed_skey.eq_ignore_ascii_case(trimmed_rid);
    let slug_base = if has_explicit_slug {
        trimmed_skey.to_string()
    } else if !norm.short_name.trim().is_empty() {
        norm.short_name.trim().to_string()
    } else {
        norm.key.clone()
    };
    AutoTierKey {
        bucket_key,
        slug_base,
        has_explicit_slug,
    }
}

/// Allocates a unique `svc-*` slug for an auto-tier card, disambiguating shared base slugs
/// with `long_name` first and then a numeric suffix (`-2`, `-3`, ...).
pub fn allocate_auto_tier_slug(
    slug_base: &str,
    long_name: Option<&str>,
    short_name: &str,
    base_slug_counts: &HashMap<String, usize>,
    used: &mut HashSet<String>,
) -> String {
    let base = format!(
        "svc-{}",
        crate::shard_eval::sanitize_lower_alnum_dash(slug_base)
    );
    let mut preferred = base.clone();
    if base_slug_counts.get(&base).copied().unwrap_or(0) > 1 {
        if let Some(ln) = long_name {
            let ln_norm = normalize_tier_label_part(ln);
            if !ln_norm.is_empty() && ln_norm != normalize_tier_label_part(short_name) {
                preferred = format!(
                    "{base}-{}",
                    crate::shard_eval::sanitize_lower_alnum_dash(ln)
                );
            }
        }
    }
    if used.insert(preferred.clone()) {
        return preferred;
    }
    let mut n = 2usize;
    loop {
        let next = format!("{preferred}-{n}");
        if used.insert(next.clone()) {
            return next;
        }
        n += 1;
    }
}

/// Groups single-feed direct itineraries by [`AutoTierKey::bucket_key`], preserves explicit
/// branded slugs and lowest `sort_rank` across merged routes, and emits up to 8 deduplicated
/// auto-tier cards.
pub(crate) fn build_single_feed_auto_tiers(
    shard_name: &str,
    weekday: &[crate::types::Itinerary],
    saturday: &[crate::types::Itinerary],
    sunday: &[crate::types::Itinerary],
    mut resolve_route: impl FnMut(u32) -> (NormalizedFeedService, AutoTierKey),
    mut score_fn: impl FnMut(
        &[crate::types::Itinerary],
        &[crate::types::Itinerary],
        &[crate::types::Itinerary],
    ) -> (crate::types::ServiceTierEvaluation, usize),
) -> Vec<crate::types::ServiceTierEvaluation> {
    struct SvcAcc {
        norm: NormalizedFeedService,
        bucket_key: String,
        slug_base: String,
        has_explicit_slug: bool,
        weekday: Vec<crate::types::Itinerary>,
        saturday: Vec<crate::types::Itinerary>,
        sunday: Vec<crate::types::Itinerary>,
    }
    let mut svc_buckets = indexmap::IndexMap::<String, SvcAcc>::new();
    let mut norm_cache = HashMap::<u32, (NormalizedFeedService, AutoTierKey)>::new();
    let mut collect_day = |dk: u8, itins: &[crate::types::Itinerary]| {
        for it in itins {
            let Some(r_idx) = it.route_idx else { continue };
            let (norm, tk) = norm_cache
                .entry(r_idx)
                .or_insert_with(|| resolve_route(r_idx))
                .clone();
            let acc = svc_buckets
                .entry(tk.bucket_key.clone())
                .and_modify(|a| {
                    a.norm.sort_rank = a.norm.sort_rank.min(norm.sort_rank);
                    if !a.has_explicit_slug && tk.has_explicit_slug {
                        a.slug_base = tk.slug_base.clone();
                        a.has_explicit_slug = true;
                    }
                })
                .or_insert_with(|| SvcAcc {
                    norm,
                    bucket_key: tk.bucket_key,
                    slug_base: tk.slug_base,
                    has_explicit_slug: tk.has_explicit_slug,
                    weekday: Vec::new(),
                    saturday: Vec::new(),
                    sunday: Vec::new(),
                });
            match dk {
                0 => acc.weekday.push(it.clone()),
                1 => acc.saturday.push(it.clone()),
                _ => acc.sunday.push(it.clone()),
            }
        }
    };
    collect_day(0, weekday);
    collect_day(1, saturday);
    collect_day(2, sunday);
    let mut candidates: Vec<SvcAcc> = svc_buckets
        .into_values()
        .filter(|b| b.weekday.len() + b.saturday.len() + b.sunday.len() > 0)
        .collect();
    if candidates.len() < 2 {
        return Vec::new();
    }
    candidates.sort_by(|a, b| {
        b.weekday
            .len()
            .cmp(&a.weekday.len())
            .then_with(|| a.norm.sort_rank.cmp(&b.norm.sort_rank))
            .then_with(|| crate::shard_eval::js_locale_cmp(&a.norm.short_name, &b.norm.short_name))
            .then_with(|| crate::shard_eval::js_locale_cmp(&a.bucket_key, &b.bucket_key))
    });
    let selected: Vec<SvcAcc> = candidates.into_iter().take(8).collect();
    let mut base_slug_counts = HashMap::<String, usize>::new();
    for b in &selected {
        let base = format!(
            "svc-{}",
            crate::shard_eval::sanitize_lower_alnum_dash(&b.slug_base)
        );
        *base_slug_counts.entry(base).or_insert(0) += 1;
    }
    let mut used_slugs = HashSet::<String>::new();
    let mut out = Vec::new();
    for b in selected {
        let (mut ev, total) = score_fn(&b.weekday, &b.saturday, &b.sunday);
        if total == 0 {
            continue;
        }
        ev.slug = allocate_auto_tier_slug(
            &b.slug_base,
            b.norm.long_name.as_deref(),
            &b.norm.short_name,
            &base_slug_counts,
            &mut used_slugs,
        );
        ev.tagline = match &b.norm.long_name {
            Some(ln) if ln != &b.norm.short_name => format!("{shard_name} · {ln}"),
            _ => format!("{shard_name} · direct service"),
        };
        ev.name = b.norm.short_name;
        out.push(ev);
    }
    out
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

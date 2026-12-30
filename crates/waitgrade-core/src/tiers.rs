//! Distance-tier headway thresholds, grade ranking, and weekend degradation selection.
//! Keep threshold tables and ranking order strictly aligned with `src/core/tiers.ts`.

use crate::types::{DisplayGrade, DistanceTier, GradeLetter};

/// Canonical WaitGrade distance tiers ordered from shortest (`Urban`) to longest (`LongDistance`).
pub const TIER_ORDER: [DistanceTier; 4] = [
    DistanceTier::Urban,
    DistanceTier::Regional,
    DistanceTier::InterCity,
    DistanceTier::LongDistance,
];

/// Classifies a corridor by geodesic/route distance (`km`) into its WaitGrade distance tier.
pub fn tier_for_distance(km: f64) -> DistanceTier {
    if km < 20.0 {
        DistanceTier::Urban
    } else if km < 100.0 {
        DistanceTier::Regional
    } else if km <= 550.0 {
        DistanceTier::InterCity
    } else {
        DistanceTier::LongDistance
    }
}

fn tier_bounds(tier: DistanceTier) -> &'static [(f64, GradeLetter)] {
    match tier {
        DistanceTier::Urban => &[
            (4.0, GradeLetter::A),
            (7.0, GradeLetter::B),
            (10.0, GradeLetter::C),
            (15.0, GradeLetter::D),
        ],
        DistanceTier::Regional => &[
            (8.0, GradeLetter::A),
            (15.0, GradeLetter::B),
            (20.0, GradeLetter::C),
            (30.0, GradeLetter::D),
        ],
        DistanceTier::InterCity => &[
            (15.0, GradeLetter::A),
            (30.0, GradeLetter::B),
            (45.0, GradeLetter::C),
            (90.0, GradeLetter::D),
        ],
        DistanceTier::LongDistance => &[
            (30.0, GradeLetter::A),
            (60.0, GradeLetter::B),
            (90.0, GradeLetter::C),
            (180.0, GradeLetter::D),
        ],
    }
}

/// Maps effective headway (`h_eff` in minutes) to a base grade letter for `tier`.
/// Returns `GradeLetter::F` when `h_eff` is `None`, non-finite, or exceeds the `D` bound.
pub fn grade_for_h_eff(h_eff: Option<f64>, tier: DistanceTier) -> GradeLetter {
    let Some(v) = h_eff else {
        return GradeLetter::F;
    };
    if !v.is_finite() {
        return GradeLetter::F;
    }
    for &(limit, letter) in tier_bounds(tier) {
        if v <= limit + 1e-9 {
            return letter;
        }
    }
    GradeLetter::F
}

/// Formats a base grade letter as a [`DisplayGrade`], returning `Dash` when `count_raw == 0`.
pub fn format_display_grade(grade: GradeLetter, count_raw: usize) -> DisplayGrade {
    if count_raw == 0 {
        return DisplayGrade::Dash;
    }
    match grade {
        GradeLetter::A => DisplayGrade::A,
        GradeLetter::B => DisplayGrade::B,
        GradeLetter::C => DisplayGrade::C,
        GradeLetter::D => DisplayGrade::D,
        GradeLetter::F => DisplayGrade::F,
    }
}

/// Returns total ascending sort rank across display grades (`A`+24/7 = `0` best, `—` = `10` worst).
pub fn display_grade_rank(grade: DisplayGrade, is_247: bool) -> u8 {
    match (grade, is_247) {
        (DisplayGrade::A, true) => 0,
        (DisplayGrade::A, false) => 1,
        (DisplayGrade::B, true) => 2,
        (DisplayGrade::B, false) => 3,
        (DisplayGrade::C, true) => 4,
        (DisplayGrade::C, false) => 5,
        (DisplayGrade::D, true) => 6,
        (DisplayGrade::D, false) => 7,
        (DisplayGrade::F, true) => 8,
        (DisplayGrade::F, false) => 9,
        (DisplayGrade::Dash, _) => 10,
    }
}

/// Returns descending base-letter rank (`A` = `4` .. `F` = `0`, `—` = `-1` strictly below `F`).
pub fn equity_grade_rank(grade: DisplayGrade) -> i8 {
    match grade {
        DisplayGrade::A => 4,
        DisplayGrade::B => 3,
        DisplayGrade::C => 2,
        DisplayGrade::D => 1,
        DisplayGrade::F => 0,
        DisplayGrade::Dash => -1,
    }
}

fn base_letter_rank_str(raw: &str) -> Option<i8> {
    let s = raw.trim();
    if s.is_empty() || s == "-" || s == "—" {
        return None;
    }
    let upper = s.to_ascii_uppercase();
    if upper == "NONE" || upper == "N/A" {
        return None;
    }
    match upper.as_str() {
        "A" => Some(4),
        "B" => Some(3),
        "C" => Some(2),
        "D" => Some(1),
        "F" => Some(0),
        _ => None,
    }
}

/// Returns `true` when weekend service drops by at least two base letter grades relative to
/// weekday service, or drops from any active weekday grade (`A`–`F`) to `—` (no weekend service).
/// Matches `isWeekendCliff` in `src/core/tiers.ts`.
pub fn is_weekend_cliff(wd: &str, we: &str) -> bool {
    let Some(wd_rank) = base_letter_rank_str(wd) else {
        return false;
    };
    let Some(we_rank) = base_letter_rank_str(we) else {
        return true;
    };
    wd_rank - we_rank >= 2
}

/// Returns `true` when service runs on at least one representative day (weekday, Saturday,
/// or Sunday) and is absent on at least one other day. Zero-service (`0/0/0`) stops or
/// corridors return `false` because they have no scheduled boarding service rather than
/// part-week service.
#[inline]
pub fn is_part_week(wd_count: usize, sat_count: usize, sun_count: usize) -> bool {
    (wd_count > 0 || sat_count > 0 || sun_count > 0)
        && (wd_count == 0 || sat_count == 0 || sun_count == 0)
}

/// Trait exposing optional effective headway for generic weekend day comparison.
pub trait HasHEff {
    fn h_eff(&self) -> Option<f64>;
}

impl HasHEff for crate::types::OdDayEvaluation {
    fn h_eff(&self) -> Option<f64> {
        self.h_eff
    }
}

/// Selects the worse (higher effective headway) of Saturday and Sunday evaluations.
/// Non-finite or `None` headways are treated as `+Infinity`; ties return `sat`.
/// Note: callers combining Saturday and Sunday into a headline weekend grade must
/// compute `is_247_weekend = wk_count_raw > 0 && sat.is_247 && sun.is_247` via [`format_weekend_grade`].
pub fn pick_worse_day<'a, T: HasHEff>(sat: &'a T, sun: &'a T) -> &'a T {
    let s_h = match sat.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    let u_h = match sun.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    if s_h >= u_h {
        sat
    } else {
        sun
    }
}

/// Formats weekend `(display_grade, is_247_weekend)` so a weekend 24/7 qualifier requires
/// active service (`wk_count_raw > 0`) and both Saturday and Sunday qualifying as 24/7.
pub fn format_weekend_grade(
    wk_grade: GradeLetter,
    sat_is_247: bool,
    sun_is_247: bool,
    wk_count_raw: usize,
) -> (DisplayGrade, bool) {
    let is_247_weekend = wk_count_raw > 0 && sat_is_247 && sun_is_247;
    (format_display_grade(wk_grade, wk_count_raw), is_247_weekend)
}

/// Folds common Latin diacritics to their lowercase ASCII equivalents without extra crates.
pub fn fold_latin_diacritic(ch: char) -> Option<&'static str> {
    Some(match ch {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' | 'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å'
        | 'Ā' | 'Ă' | 'Ą' => "a",
        'æ' | 'Æ' => "ae",
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' | 'Ç' | 'Ć' | 'Ĉ' | 'Ċ' | 'Č' => "c",
        'ď' | 'đ' | 'Ď' | 'Đ' => "d",
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' | 'È' | 'É' | 'Ê' | 'Ë' | 'Ē' | 'Ĕ'
        | 'Ė' | 'Ę' | 'Ě' => "e",
        'ğ' | 'ĝ' | 'ġ' | 'ģ' | 'Ğ' | 'Ĝ' | 'Ġ' | 'Ģ' => "g",
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' | 'İ' | 'Ì' | 'Í' | 'Î' | 'Ï' | 'Ĩ'
        | 'Ī' | 'Ĭ' | 'Į' => "i",
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' | 'Ĺ' | 'Ļ' | 'Ľ' | 'Ŀ' | 'Ł' => "l",
        'ñ' | 'ń' | 'ņ' | 'ň' | 'Ñ' | 'Ń' | 'Ņ' | 'Ň' => "n",
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' | 'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' | 'Ø'
        | 'Ō' | 'Ŏ' | 'Ő' => "o",
        'œ' | 'Œ' => "oe",
        'ŕ' | 'ŗ' | 'ř' | 'Ŕ' | 'Ŗ' | 'Ř' => "r",
        'ś' | 'ŝ' | 'ş' | 'š' | 'Ś' | 'Ŝ' | 'Ş' | 'Š' => "s",
        'ß' | 'ẞ' => "ss",
        'ţ' | 'ť' | 'ŧ' | 'Ţ' | 'Ť' | 'Ŧ' => "t",
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' | 'Ù' | 'Ú' | 'Û' | 'Ü' | 'Ũ'
        | 'Ū' | 'Ŭ' | 'Ů' | 'Ű' | 'Ų' => "u",
        'ý' | 'ÿ' | 'ŷ' | 'Ý' | 'Ÿ' | 'Ŷ' => "y",
        'ź' | 'ż' | 'ž' | 'Ź' | 'Ż' | 'Ž' => "z",
        _ => return None,
    })
}

/// Converts an arbitrary name into a lowercase ASCII hyphenated slug, folding common Latin
/// diacritics, eliding apostrophes, and returning `fallback` when empty.
/// Matches `slugifyCity` in `src/core/config-types.ts`.
pub fn slugify_with_fallback(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.chars() {
        let low = ch.to_ascii_lowercase();
        if low == '\'' || low == '’' {
            continue;
        }
        if low.is_ascii_lowercase() || low.is_ascii_digit() {
            out.push(low);
            prev_dash = false;
        } else if let Some(folded) = fold_latin_diacritic(ch) {
            out.push_str(folded);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        fallback.to_string()
    } else {
        out
    }
}

/// Converts a display city name into a URL-safe lowercase hyphenated slug matching `slugifyCity`.
pub fn slugify_city(city: &str) -> String {
    slugify_with_fallback(city, "location")
}

/// Selects the strongest direct corridor in each distance tier with deterministic tie-breaking:
/// `wdGrade` rank -> `weGrade` rank -> `wdHEff` -> `weHEff` -> `wdCount` desc -> `operatorSlug` -> `destSlug`.
pub fn compute_best_by_tier(
    rows: &[crate::types::StationDestinationRow],
) -> crate::types::BestByTier {
    use crate::types::{BestByTier, TierWinner};
    use std::cmp::Ordering;

    let mut best = BestByTier::default();
    for tier in TIER_ORDER {
        let mut eligible: Vec<&crate::types::StationDestinationRow> = rows
            .iter()
            .filter(|r| r.tier == tier && r.wd_grade != DisplayGrade::Dash)
            .collect();
        if eligible.is_empty() {
            eligible = rows
                .iter()
                .filter(|r| r.tier == tier && r.we_grade != DisplayGrade::Dash)
                .collect();
        }
        if eligible.is_empty() {
            continue;
        }
        eligible.sort_by(|a, b| {
            display_grade_rank(a.wd_grade, a.wd_247)
                .cmp(&display_grade_rank(b.wd_grade, b.wd_247))
                .then_with(|| {
                    display_grade_rank(a.we_grade, a.we_247)
                        .cmp(&display_grade_rank(b.we_grade, b.we_247))
                })
                .then_with(|| {
                    a.wd_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.wd_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| {
                    a.we_h_eff
                        .unwrap_or(f64::INFINITY)
                        .partial_cmp(&b.we_h_eff.unwrap_or(f64::INFINITY))
                        .unwrap_or(Ordering::Equal)
                })
                .then_with(|| b.wd_count.cmp(&a.wd_count))
                .then_with(|| a.operator_slug.cmp(&b.operator_slug))
                .then_with(|| a.dest_slug.cmp(&b.dest_slug))
        });
        let w = eligible[0];
        let winner = Some(TierWinner {
            route: w.route_label.clone().unwrap_or_else(|| w.operator.clone()),
            destination: w.dest_name.clone(),
            mode: w.mode,
            wd_grade: w.wd_grade,
            wd_247: w.wd_247,
            wd_h_eff: w.wd_h_eff,
            we_grade: w.we_grade,
            we_247: w.we_247,
            we_h_eff: w.we_h_eff,
        });
        match tier {
            DistanceTier::Urban => best.urban = winner,
            DistanceTier::Regional => best.regional = winner,
            DistanceTier::InterCity => best.inter_city = winner,
            DistanceTier::LongDistance => best.long_distance = winner,
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_grade_rank_is_monotonic_with_247_tiers() {
        let order = [
            (DisplayGrade::A, true),
            (DisplayGrade::A, false),
            (DisplayGrade::B, true),
            (DisplayGrade::B, false),
            (DisplayGrade::C, true),
            (DisplayGrade::C, false),
            (DisplayGrade::D, true),
            (DisplayGrade::D, false),
            (DisplayGrade::F, true),
            (DisplayGrade::F, false),
            (DisplayGrade::Dash, false),
        ];
        for pair in order.windows(2) {
            assert!(
                display_grade_rank(pair[0].0, pair[0].1) < display_grade_rank(pair[1].0, pair[1].1),
                "{:?} should rank strictly better than {:?}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn slugify_city_matches_url_rules() {
        assert_eq!(slugify_city("San Francisco, CA"), "san-francisco-ca");
        assert_eq!(slugify_city("O'Hare, IL"), "ohare-il");
        assert_eq!(slugify_city("  Montréal, QC "), "montreal-qc");
        assert_eq!(slugify_city("Saint-Jérôme, QC"), "saint-jerome-qc");
        assert_eq!(slugify_city("St. Louis, MO"), "st-louis-mo");
        assert_eq!(slugify_city("---"), "location");
    }

    #[test]
    fn weekend_cliff_and_equity_rank_match_spec() {
        assert!(is_weekend_cliff("A", "C"));
        assert!(is_weekend_cliff("B", "D"));
        assert!(is_weekend_cliff("C", "F"));
        assert!(is_weekend_cliff("D", "—"));
        assert!(is_weekend_cliff("F", "—"));
        assert!(!is_weekend_cliff("B", "C"));
        assert!(!is_weekend_cliff("C", "D"));
        assert!(!is_weekend_cliff("D", "F"));
        assert!(!is_weekend_cliff("—", "F"));
        assert!(!is_weekend_cliff("—", "—"));
        assert!(!is_weekend_cliff("none", "F"));
        // Star suffixes are no longer accepted.
        assert!(!is_weekend_cliff("B*", "D"));

        assert!(equity_grade_rank(DisplayGrade::F) > equity_grade_rank(DisplayGrade::Dash));
        assert_eq!(equity_grade_rank(DisplayGrade::A), 4);
        assert_eq!(equity_grade_rank(DisplayGrade::Dash), -1);
    }

    #[test]
    fn compute_best_by_tier_falls_back_to_weekend_only_corridors() {
        use crate::types::{ModeCode, StationDestinationRow};

        let make_row = |dest_slug: &str,
                        tier: DistanceTier,
                        wd_grade: DisplayGrade,
                        wd_h_eff: Option<f64>,
                        we_grade: DisplayGrade,
                        we_h_eff: Option<f64>| StationDestinationRow {
            dest_slug: dest_slug.to_string(),
            dest_name: dest_slug.to_uppercase(),
            distance_km: 12.0,
            tier,
            dur_min: Some(15),
            operator: "Caltrain".to_string(),
            operator_slug: "caltrain".to_string(),
            mode: ModeCode::Rail,
            route_label: Some("Local Weekend".to_string()),
            note: None,
            wd_grade,
            wd_247: false,
            wd_h_eff,
            we_grade,
            we_247: false,
            we_h_eff,
            sat_h_eff: we_h_eff,
            sun_h_eff: we_h_eff,
            wd_count: 0,
            we_count: 33,
            is_part_week: true,
            direct_wd_grade: None,
            direct_wd_247: false,
            direct_wd_h_eff: None,
            direct_we_grade: None,
            direct_we_247: false,
        };

        let rows = vec![
            make_row(
                "ussfo-mlbr",
                DistanceTier::Urban,
                DisplayGrade::Dash,
                None,
                DisplayGrade::F,
                Some(35.9),
            ),
            make_row(
                "ussjc-dir",
                DistanceTier::Regional,
                DisplayGrade::Dash,
                None,
                DisplayGrade::F,
                Some(31.7),
            ),
            make_row(
                "ussfo-inactive",
                DistanceTier::InterCity,
                DisplayGrade::Dash,
                None,
                DisplayGrade::Dash,
                None,
            ),
        ];

        let best = compute_best_by_tier(&rows);
        let urban = best.urban.expect("weekend-only Urban tier must be kept");
        assert_eq!(urban.wd_grade, DisplayGrade::Dash);
        assert_eq!(urban.we_grade, DisplayGrade::F);
        assert_eq!(urban.we_h_eff, Some(35.9));

        let regional = best
            .regional
            .expect("weekend-only Regional tier must be kept");
        assert_eq!(regional.wd_grade, DisplayGrade::Dash);
        assert_eq!(regional.we_grade, DisplayGrade::F);
        assert_eq!(regional.we_h_eff, Some(31.7));

        assert!(
            best.inter_city.is_none(),
            "corridor with Dash on both weekday and weekend must stay None"
        );
    }

    #[test]
    fn is_part_week_excludes_zero_and_full_service_combinations() {
        let cases = [
            (0, 0, 0, false),
            (10, 10, 10, false),
            (10, 0, 0, true),
            (0, 10, 0, true),
            (0, 0, 10, true),
            (10, 10, 0, true),
            (10, 0, 10, true),
            (0, 10, 10, true),
        ];
        for (wd, sat, sun, expected) in cases {
            assert_eq!(
                is_part_week(wd, sat, sun),
                expected,
                "is_part_week({wd}, {sat}, {sun})"
            );
        }
    }
}

//! Parity tests for `waitgrade_core::tiers` (`compute_best_by_tier`, `fold_latin_diacritic`,
//! `slugify_city`) and `waitgrade_core::shard_eval::js_locale_cmp`.

use std::cmp::Ordering;

use waitgrade_core::shard_eval::js_locale_cmp;
use waitgrade_core::tiers::{compute_best_by_tier, fold_latin_diacritic, slugify_city};
use waitgrade_core::types::{DisplayGrade, DistanceTier, ModeCode, StationDestinationRow};

fn make_row(
    dest_slug: &str,
    operator_slug: &str,
    tier: DistanceTier,
    wd: (DisplayGrade, Option<f64>),
    we: (DisplayGrade, Option<f64>),
    wd_count: usize,
) -> StationDestinationRow {
    StationDestinationRow {
        dest_slug: dest_slug.to_string(),
        dest_name: dest_slug.to_uppercase(),
        distance_km: 12.0,
        tier,
        dur_min: Some(15),
        operator: operator_slug.to_string(),
        operator_slug: operator_slug.to_string(),
        mode: ModeCode::Rail,
        route_label: Some(format!("{operator_slug}-{dest_slug}")),
        note: None,
        wd_grade: wd.0,
        wd_247: false,
        wd_h_eff: wd.1,
        we_grade: we.0,
        we_247: false,
        we_h_eff: we.1,
        sat_h_eff: we.1,
        sun_h_eff: we.1,
        wd_count,
        we_count: 12,
        is_part_week: wd_count == 0,
        direct_wd_grade: None,
        direct_wd_247: false,
        direct_wd_h_eff: None,
        direct_we_grade: None,
        direct_we_247: false,
    }
}

#[test]
fn compute_best_by_tier_returns_none_for_inactive_and_prefers_weekday() {
    let rows = vec![
        make_row(
            "inactive",
            "op-a",
            DistanceTier::Urban,
            (DisplayGrade::Dash, None),
            (DisplayGrade::Dash, None),
            0,
        ),
        make_row(
            "we-only",
            "op-a",
            DistanceTier::Regional,
            (DisplayGrade::Dash, None),
            (DisplayGrade::F, Some(35.0)),
            0,
        ),
        make_row(
            "we-only-b",
            "op-b",
            DistanceTier::InterCity,
            (DisplayGrade::Dash, None),
            (DisplayGrade::A, Some(10.0)),
            0,
        ),
        make_row(
            "wd-present",
            "op-a",
            DistanceTier::InterCity,
            (DisplayGrade::C, Some(25.0)),
            (DisplayGrade::D, Some(40.0)),
            10,
        ),
    ];

    let best = compute_best_by_tier(&rows);
    assert!(best.urban.is_none(), "Dash/Dash tier must stay None");
    assert!(best.long_distance.is_none(), "empty tier must stay None");

    let Some(regional) = best.regional else {
        panic!("expected weekend-only Regional winner");
    };
    assert_eq!(regional.destination, "WE-ONLY");
    assert_eq!(regional.wd_grade, DisplayGrade::Dash);
    assert_eq!(regional.we_grade, DisplayGrade::F);
    assert_eq!(regional.we_h_eff, Some(35.0));

    let Some(inter_city) = best.inter_city else {
        panic!("expected weekday-operating InterCity winner");
    };
    assert_eq!(inter_city.destination, "WD-PRESENT");
    assert_eq!(inter_city.wd_grade, DisplayGrade::C);
}

#[test]
fn compute_best_by_tier_breaks_ties_deterministically() {
    let rows = vec![
        make_row(
            "dest-b",
            "op-b",
            DistanceTier::Urban,
            (DisplayGrade::B, Some(6.0)),
            (DisplayGrade::C, Some(9.0)),
            40,
        ),
        make_row(
            "dest-a",
            "op-a",
            DistanceTier::Urban,
            (DisplayGrade::B, Some(6.0)),
            (DisplayGrade::C, Some(9.0)),
            40,
        ),
        make_row(
            "dest-more-trips",
            "op-z",
            DistanceTier::Urban,
            (DisplayGrade::B, Some(6.0)),
            (DisplayGrade::C, Some(9.0)),
            80,
        ),
    ];

    let best = compute_best_by_tier(&rows);
    let Some(urban) = best.urban else {
        panic!("expected Urban winner");
    };
    assert_eq!(urban.destination, "DEST-MORE-TRIPS");

    let op_tie_rows = vec![rows[0].clone(), rows[1].clone()];
    let op_best = compute_best_by_tier(&op_tie_rows);
    let Some(op_urban) = op_best.urban else {
        panic!("expected Urban winner for operator tie-break");
    };
    assert_eq!(op_urban.destination, "DEST-A");
}

#[test]
fn fold_latin_diacritic_covers_eastern_european_turkish_and_sharp_s() {
    let cases = [
        ('ğ', Some("g")),
        ('ĝ', Some("g")),
        ('ġ', Some("g")),
        ('ģ', Some("g")),
        ('Ğ', Some("g")),
        ('Ĝ', Some("g")),
        ('Ġ', Some("g")),
        ('Ģ', Some("g")),
        ('ĺ', Some("l")),
        ('ļ', Some("l")),
        ('ľ', Some("l")),
        ('ŀ', Some("l")),
        ('ł', Some("l")),
        ('Ĺ', Some("l")),
        ('Ļ', Some("l")),
        ('Ľ', Some("l")),
        ('Ŀ', Some("l")),
        ('Ł', Some("l")),
        ('ı', Some("i")),
        ('İ', Some("i")),
        ('ß', Some("ss")),
        ('ẞ', Some("ss")),
        ('a', None),
        ('新', None),
    ];
    for (ch, expected) in cases {
        assert_eq!(
            fold_latin_diacritic(ch),
            expected,
            "fold_latin_diacritic({ch:?})"
        );
    }
}

#[test]
fn slugify_city_matches_real_world_diacritic_vectors() {
    let cases = [
        ("Gießen, Germany", "giessen-germany"),
        ("København, Denmark", "kobenhavn-denmark"),
        ("Næstved, Denmark", "naestved-denmark"),
        ("Cœur d'Alene, ID", "coeur-dalene-id"),
        ("Đakovo, Croatia", "dakovo-croatia"),
        ("Łódź, Poland", "lodz-poland"),
        ("Muğla, Turkey", "mugla-turkey"),
        ("İstanbul, Turkey", "istanbul-turkey"),
        ("Diyarbakır, Turkey", "diyarbakir-turkey"),
        ("GROẞSTADT", "grossstadt"),
    ];
    for (input, expected) in cases {
        assert_eq!(slugify_city(input), expected, "slugify_city({input:?})");
    }
}

#[test]
fn js_locale_cmp_orders_case_insensitively_with_lower_before_upper() {
    assert_eq!(js_locale_cmp("alpha", "Beta"), Ordering::Less);
    assert_eq!(js_locale_cmp("Beta", "alpha"), Ordering::Greater);
    assert_eq!(js_locale_cmp("abc", "ABC"), Ordering::Less);
    assert_eq!(js_locale_cmp("ABC", "abc"), Ordering::Greater);
    assert_eq!(js_locale_cmp("aBc", "abC"), Ordering::Greater);
    assert_eq!(js_locale_cmp("ab", "abc"), Ordering::Less);
    assert_eq!(js_locale_cmp("abc", "ab"), Ordering::Greater);
    assert_eq!(js_locale_cmp("same", "same"), Ordering::Equal);
}

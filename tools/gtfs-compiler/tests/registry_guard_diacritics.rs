//! Tests for script-preserving diacritic folding in `normalize_station_name_for_match`.

use gtfs_compiler::registry::normalize_station_name_for_match;

#[test]
fn normalizes_extended_latin_diacritics_and_sharp_s() {
    let cases = [
        ("łódź", "lodz"),
        ("ŁÓDŹ", "lodz"),
        ("šibenik", "sibenik"),
        ("Šibenik", "sibenik"),
        ("žilina", "zilina"),
        ("Žilina", "zilina"),
        ("řeka", "reka"),
        ("Řeka", "reka"),
        ("şişli", "sisli"),
        ("Şişli", "sisli"),
        ("muğla", "mugla"),
        ("MuĞla", "mugla"),
        ("đakovo", "dakovo"),
        ("Đakovo", "dakovo"),
        ("gießen", "giessen"),
        ("GROẞSTADT", "grossstadt"),
        ("næstved", "naestved"),
        ("Ærø", "aero"),
        ("cœur", "coeur"),
        ("Œuvre", "oeuvre"),
        ("københavn", "kobenhavn"),
        ("Østerport", "osterport"),
        ("İstanbul", "istanbul"),
        ("Diyarbakır", "diyarbakir"),
    ];
    for (input, expected) in cases {
        assert_eq!(
            normalize_station_name_for_match(input),
            expected,
            "normalize_station_name_for_match({input:?})"
        );
    }
}

#[test]
fn preserves_cjk_folds_fullwidth_ascii_and_collapses_whitespace() {
    assert_eq!(normalize_station_name_for_match("新宿"), "新宿");
    assert_eq!(normalize_station_name_for_match("ＡＢＣ"), "abc");
    assert_eq!(
        normalize_station_name_for_match("  İstanbul　—  Central /   Station!  "),
        "istanbul central station"
    );
}

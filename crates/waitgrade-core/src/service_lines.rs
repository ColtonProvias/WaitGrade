//! Transit agency line normalization, color palettes, sort ordering, and hub penalties.
//! Keep rules strictly synchronized with `src/design-system/service-lines.ts`.

/// Normalized rider-facing transit line metadata derived from GTFS route fields.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedFeedService {
    pub key: String,
    pub short_name: String,
    pub long_name: Option<String>,
    pub color: String,
    pub text_color: Option<String>,
}

const MTA_SUBWAY_ORDER: [&str; 25] = [
    "1", "2", "3", "4", "5", "6", "7", "A", "C", "E", "B", "D", "F", "M", "G", "J", "Z", "L", "N",
    "Q", "R", "W", "S", "SI", "SIR",
];

fn to_title_case(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut prev_is_word = false;
    for ch in lower.chars() {
        let is_word = ch.is_ascii_alphanumeric() || ch == '_';
        if is_word && !prev_is_word {
            out.push(ch.to_ascii_uppercase());
        } else {
            out.push(ch);
        }
        prev_is_word = is_word;
    }
    out
}

fn contains_ci(haystack: &str, needle: &str) -> bool {
    haystack
        .to_ascii_lowercase()
        .contains(&needle.to_ascii_lowercase())
}

fn strip_suffix_ci<'a>(s: &'a str, suffix: &str) -> &'a str {
    if s.len() >= suffix.len() {
        let split = s.len() - suffix.len();
        if s.is_char_boundary(split) && s[split..].eq_ignore_ascii_case(suffix) {
            return &s[..split];
        }
    }
    s
}

fn mta_subway_palette(raw: &str) -> (&'static str, Option<&'static str>) {
    match raw {
        "1" | "2" | "3" => ("#D62820", Some("#FFFFFF")),
        "4" | "5" | "6" => ("#008033", Some("#FFFFFF")),
        "7" => ("#B933AD", Some("#FFFFFF")),
        "A" | "C" | "E" | "SI" | "SIR" => ("#0039A6", Some("#FFFFFF")),
        "B" | "D" | "F" | "M" => ("#FF6319", Some("#0B0D10")),
        "G" => ("#6CBE45", Some("#0B0D10")),
        "J" | "Z" => ("#996633", Some("#FFFFFF")),
        "L" | "S" => ("#6D6E71", Some("#FFFFFF")),
        "N" | "Q" | "R" | "W" => ("#FCCC0A", Some("#0B0D10")),
        _ => ("#005EA5", Some("#FFFFFF")),
    }
}

fn bart_palette(base: &str) -> (&'static str, Option<&'static str>) {
    match base {
        "Yellow" => ("#F5C400", Some("#0B0D10")),
        "Red" => ("#E11A2B", Some("#FFFFFF")),
        "Blue" => ("#0099D8", Some("#0B0D10")),
        "Green" => ("#00843D", Some("#FFFFFF")),
        "Orange" => ("#F7931D", Some("#0B0D10")),
        "Grey" => ("#676E76", Some("#FFFFFF")),
        _ => ("#005EA5", Some("#FFFFFF")),
    }
}

fn muni_palette(sn: &str) -> (&'static str, Option<&'static str>) {
    match sn {
        "J" => ("#D48806", Some("#0B0D10")),
        "K" => ("#00769E", Some("#FFFFFF")),
        "L" => ("#7A3E9D", Some("#FFFFFF")),
        "M" => ("#008752", Some("#FFFFFF")),
        "N" => ("#005EA5", Some("#FFFFFF")),
        "T" => ("#C8102E", Some("#FFFFFF")),
        "F" => ("#8C6239", Some("#FFFFFF")),
        _ => ("#005EA5", Some("#FFFFFF")),
    }
}

fn cta_palette(id: &str) -> (&'static str, Option<&'static str>) {
    match id {
        "Red" => ("#C60C30", Some("#FFFFFF")),
        "Blue" => ("#00A1DE", Some("#0B0D10")),
        "Brn" => ("#62361B", Some("#FFFFFF")),
        "G" => ("#008330", Some("#FFFFFF")),
        "Org" => ("#F9461C", Some("#0B0D10")),
        "P" => ("#522398", Some("#FFFFFF")),
        "Pink" => ("#E27EA6", Some("#0B0D10")),
        "Y" => ("#F9E300", Some("#0B0D10")),
        _ => ("#005EA5", Some("#FFFFFF")),
    }
}

/// Normalizes raw GTFS route identifiers and display labels into branded `NormalizedFeedService`
/// entries. Keep rules strictly synchronized with `normalizeFeedService` in
/// `src/design-system/service-lines.ts`.
pub fn normalize_feed_service(
    feed_id: &str,
    route_id: &str,
    route_short_name: &str,
    route_long_name: &str,
) -> NormalizedFeedService {
    let f = feed_id.to_ascii_lowercase();

    if f == "mta-subway" {
        let raw = if route_short_name.is_empty() {
            route_id
        } else {
            route_short_name
        }
        .trim();
        if raw == "7" || raw == "7X" {
            let (color, text) = mta_subway_palette("7");
            return NormalizedFeedService {
                key: "7".to_string(),
                short_name: "7".to_string(),
                long_name: Some("Flushing Local / Express".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        if raw == "6" || raw == "6X" {
            let (color, text) = mta_subway_palette("6");
            return NormalizedFeedService {
                key: "6".to_string(),
                short_name: "6".to_string(),
                long_name: Some("Lexington Ave Local / Express".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        if raw == "F" || raw == "FX" {
            let (color, text) = mta_subway_palette("F");
            return NormalizedFeedService {
                key: "F".to_string(),
                short_name: "F".to_string(),
                long_name: Some("6 Ave Local / Express".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        if route_id == "GS" || raw == "GS" {
            let (color, text) = mta_subway_palette("S");
            return NormalizedFeedService {
                key: "GS".to_string(),
                short_name: "S".to_string(),
                long_name: Some("42 St Shuttle".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        if route_id == "FS" || raw == "FS" {
            let (color, text) = mta_subway_palette("S");
            return NormalizedFeedService {
                key: "FS".to_string(),
                short_name: "S".to_string(),
                long_name: Some("Franklin Av Shuttle".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        if route_id == "H" || raw == "H" {
            let (color, text) = mta_subway_palette("S");
            return NormalizedFeedService {
                key: "H".to_string(),
                short_name: "S".to_string(),
                long_name: Some("Rockaway Park Shuttle".to_string()),
                color: color.to_string(),
                text_color: text.map(str::to_string),
            };
        }
        let (color, text) = mta_subway_palette(raw);
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: raw.to_string(),
            long_name: if route_long_name.is_empty() {
                None
            } else {
                Some(route_long_name.to_string())
            },
            color: color.to_string(),
            text_color: text.map(str::to_string),
        };
    }

    if f == "bart" {
        let base_src = if !route_short_name.is_empty() {
            route_short_name
        } else if !route_long_name.is_empty() {
            route_long_name
        } else {
            route_id
        };
        let stripped = strip_suffix_ci(strip_suffix_ci(base_src, "-N"), "-S").trim();
        let label = if stripped == "Grey" {
            "OAK Connector".to_string()
        } else {
            format!("{stripped} Line")
        };
        let (color, text) = bart_palette(stripped);
        return NormalizedFeedService {
            key: stripped.to_lowercase(),
            short_name: label,
            long_name: Some("BART".to_string()),
            color: color.to_string(),
            text_color: text.map(str::to_string),
        };
    }

    if f == "caltrain" {
        return NormalizedFeedService {
            key: "mainline".to_string(),
            short_name: "Caltrain".to_string(),
            long_name: Some("Mainline".to_string()),
            color: "#CE2029".to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "vta" {
        let id = route_id.trim();
        let sn = if !route_short_name.is_empty() {
            route_short_name
        } else if !route_long_name.is_empty() {
            route_long_name
        } else {
            id
        };
        let is_blue = id == "Blue" || contains_ci(sn, "blue");
        let is_green = id == "Green" || contains_ci(sn, "green");
        let color = if is_blue {
            "#0072CE"
        } else if is_green {
            "#00843D"
        } else {
            "#E87722"
        };
        let text_color = if is_blue || is_green {
            "#FFFFFF"
        } else {
            "#0B0D10"
        };
        return NormalizedFeedService {
            key: id.to_lowercase(),
            short_name: sn.to_string(),
            long_name: if route_long_name.is_empty() {
                None
            } else {
                Some(route_long_name.to_string())
            },
            color: color.to_string(),
            text_color: Some(text_color.to_string()),
        };
    }

    if f == "muni" {
        let sn = if route_short_name.is_empty() {
            route_id
        } else {
            route_short_name
        }
        .trim();
        let (color, text) = muni_palette(sn);
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: sn.to_string(),
            long_name: if route_long_name.is_empty() {
                None
            } else {
                Some(to_title_case(route_long_name))
            },
            color: color.to_string(),
            text_color: text.map(str::to_string),
        };
    }

    if f == "cta" {
        let (color, text) = cta_palette(route_id);
        let sn = if !route_long_name.is_empty() {
            route_long_name
        } else if !route_short_name.is_empty() {
            route_short_name
        } else {
            route_id
        };
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: sn.to_string(),
            long_name: None,
            color: color.to_string(),
            text_color: text.map(str::to_string),
        };
    }

    if f == "njt-rail" {
        let ln = if !route_long_name.is_empty() {
            route_long_name
        } else if !route_short_name.is_empty() {
            route_short_name
        } else {
            route_id
        }
        .trim();
        let raw_sn = route_short_name.trim();
        let mapped = match raw_sn {
            "NJCLL" => "NJCL",
            "BNTNM" => "BNTN",
            other => other,
        };
        let sn = if mapped.is_empty() { ln } else { mapped };
        let color = if sn == "NEC" {
            "#CE2029"
        } else if sn == "MNE" || sn == "MNEG" {
            "#007A3D"
        } else {
            "#005EA5"
        };
        return NormalizedFeedService {
            key: ln.to_lowercase(),
            short_name: sn.to_string(),
            long_name: if ln != sn { Some(ln.to_string()) } else { None },
            color: color.to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "mnr" {
        let ln = if !route_long_name.is_empty() {
            route_long_name
        } else if !route_short_name.is_empty() {
            route_short_name
        } else {
            route_id
        }
        .trim();
        let color = if contains_ci(ln, "hudson") {
            "#008330"
        } else if contains_ci(ln, "harlem") {
            "#0039A6"
        } else {
            "#D6002E"
        };
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: ln.to_string(),
            long_name: None,
            color: color.to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "lirr" {
        let ln = if !route_long_name.is_empty() {
            route_long_name
        } else if !route_short_name.is_empty() {
            route_short_name
        } else {
            route_id
        }
        .trim();
        let sn = strip_suffix_ci(ln, " Branch").trim();
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: sn.to_string(),
            long_name: if ln != sn { Some(ln.to_string()) } else { None },
            color: "#0039A6".to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "metra" {
        let sn = if route_short_name.is_empty() {
            route_id
        } else {
            route_short_name
        }
        .trim();
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: sn.to_string(),
            long_name: if !route_long_name.is_empty() && route_long_name != sn {
                Some(route_long_name.to_string())
            } else {
                None
            },
            color: "#00539B".to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "path" {
        let ln = if !route_long_name.is_empty() {
            Some(route_long_name.to_string())
        } else if !route_short_name.is_empty() {
            Some(route_short_name.to_string())
        } else {
            None
        };
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: "PATH".to_string(),
            long_name: ln,
            color: "#005EA5".to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "smart" {
        return NormalizedFeedService {
            key: "smart".to_string(),
            short_name: "SMART".to_string(),
            long_name: Some("Main Line".to_string()),
            color: "#007A3D".to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    if f == "amtrak" {
        let sn = if !route_long_name.is_empty() {
            route_long_name
        } else if !route_short_name.is_empty() {
            route_short_name
        } else {
            route_id
        }
        .trim();
        let is_acela = contains_ci(sn, "acela");
        return NormalizedFeedService {
            key: route_id.to_string(),
            short_name: sn.to_string(),
            long_name: None,
            color: if is_acela { "#0B0D10" } else { "#005EA5" }.to_string(),
            text_color: Some("#FFFFFF".to_string()),
        };
    }

    let sn = if !route_short_name.is_empty() {
        route_short_name
    } else if !route_long_name.is_empty() {
        route_long_name
    } else {
        route_id
    }
    .trim();
    NormalizedFeedService {
        key: route_id.to_string(),
        short_name: sn.to_string(),
        long_name: if !route_long_name.is_empty() && route_long_name != sn {
            Some(route_long_name.to_string())
        } else {
            None
        },
        color: "#005EA5".to_string(),
        text_color: Some("#FFFFFF".to_string()),
    }
}

/// Deterministic display sort rank for a normalized transit line (`500` fallback for MTA, `999` else).
/// Keep in sync with `serviceLineSortRank` in `src/design-system/service-lines.ts`.
pub fn service_line_sort_rank(feed_id: &str, short_name: &str) -> usize {
    if feed_id.eq_ignore_ascii_case("mta-subway") {
        let t = short_name.trim();
        for (idx, item) in MTA_SUBWAY_ORDER.iter().enumerate() {
            if *item == t {
                return idx;
            }
        }
        return 500;
    }
    999
}

/// Hub-size transfer penalty in minutes (`4m`..`9m`) calibrated from distinct lines at the hub.
/// Keep in sync with `hubTransferPenaltyMin` in `src/design-system/service-lines.ts`.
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

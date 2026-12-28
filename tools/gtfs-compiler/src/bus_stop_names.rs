//! Bus stop name normalization, intersection matching, and directional display
//! suffix stripping for opposite-side stop pairing.

use std::collections::HashSet;

use crate::gtfs::strip_directional_platform_display_suffix;

const JACCARD_PAIR_MAX_METERS: f64 = 50.0;
const JACCARD_MIN_SCORE: f64 = 0.5;

#[derive(Clone, Debug)]
pub(crate) struct NormalizedStopName {
    stem: String,
    intersection_pair: Option<(String, String)>,
    tokens: HashSet<String>,
}

fn is_directional_or_side_word(tok: &str) -> bool {
    matches!(
        tok,
        "nb" | "sb"
            | "eb"
            | "wb"
            | "northbound"
            | "southbound"
            | "eastbound"
            | "westbound"
            | "fs"
            | "ns"
            | "opp"
            | "opposite"
            | "inbound"
            | "outbound"
            | "ib"
            | "ob"
    )
}

fn clean_segment_tokens(raw: &str) -> Vec<String> {
    let spaced: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect();
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let mut out = Vec::with_capacity(words.len());
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        if (w == "far" || w == "near") && words.get(i + 1) == Some(&"side") {
            i += 2;
            continue;
        }
        if (w == "bay" || w == "stop" || w == "platform")
            && words.get(i + 1).is_some_and(|n| {
                !n.is_empty() && n.len() <= 3 && n.chars().any(|c| c.is_ascii_digit())
            })
        {
            i += 2;
            continue;
        }
        if is_directional_or_side_word(w) {
            i += 1;
            continue;
        }
        out.push(w.to_string());
        i += 1;
    }
    out
}

fn split_intersection_parts(raw: &str) -> Option<(String, String)> {
    let lower = raw.to_ascii_lowercase();
    let parts: Vec<&str> = if lower.contains('&') {
        lower.split('&').collect()
    } else if lower.contains('/') {
        lower.split('/').collect()
    } else if lower.contains(" at ") {
        lower.split(" at ").collect()
    } else if lower.contains(" and ") {
        lower.split(" and ").collect()
    } else {
        return None;
    };
    if parts.len() != 2 {
        return None;
    }
    let a = clean_segment_tokens(parts[0]).join(" ");
    let b = clean_segment_tokens(parts[1]).join(" ");
    if a.is_empty() || b.is_empty() {
        return None;
    }
    if a <= b {
        Some((a, b))
    } else {
        Some((b, a))
    }
}

pub(crate) fn normalize_bus_stop_name(raw: &str) -> NormalizedStopName {
    let intersection_pair = split_intersection_parts(raw);
    let tokens_vec = clean_segment_tokens(raw)
        .into_iter()
        .filter(|t| t != "at" && t != "and")
        .collect::<Vec<_>>();
    let stem = tokens_vec.join(" ");
    let tokens: HashSet<String> = tokens_vec.into_iter().collect();
    NormalizedStopName {
        stem,
        intersection_pair,
        tokens,
    }
}

fn token_jaccard(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count();
    let union = a.union(b).count();
    if union == 0 {
        0.0
    } else {
        inter as f64 / union as f64
    }
}

pub(crate) fn names_compatible(
    a: &NormalizedStopName,
    b: &NormalizedStopName,
    dist_m: f64,
) -> bool {
    if a.stem.is_empty() || b.stem.is_empty() {
        return true;
    }
    if a.stem == b.stem {
        return true;
    }
    if a.intersection_pair.is_some() && a.intersection_pair == b.intersection_pair {
        return true;
    }
    dist_m <= JACCARD_PAIR_MAX_METERS && token_jaccard(&a.tokens, &b.tokens) >= JACCARD_MIN_SCORE
}

pub(crate) fn strip_bus_directional_display_suffix(raw: &str) -> String {
    if let Some(stripped) = strip_directional_platform_display_suffix(raw) {
        return stripped;
    }
    let mut trimmed = raw.trim().to_string();
    const SUFFIXES: &[&str] = &[
        " (NB)",
        " (SB)",
        " (EB)",
        " (WB)",
        " (Northbound)",
        " (Southbound)",
        " (Eastbound)",
        " (Westbound)",
        " (IB)",
        " (OB)",
        " (Inbound)",
        " (Outbound)",
        " (FS)",
        " (NS)",
        " (Far Side)",
        " (Near Side)",
        " NB",
        " SB",
        " EB",
        " WB",
        " Northbound",
        " Southbound",
        " Eastbound",
        " Westbound",
        " Inbound",
        " Outbound",
        " IB",
        " OB",
        " FS",
        " NS",
    ];
    for suffix in SUFFIXES {
        if let Some(cut) = trimmed.len().checked_sub(suffix.len()) {
            if cut > 0
                && trimmed
                    .get(cut..)
                    .is_some_and(|tail| tail.eq_ignore_ascii_case(suffix))
            {
                trimmed.truncate(cut);
                trimmed = trimmed.trim().trim_end_matches('-').trim().to_string();
                break;
            }
        }
    }
    trimmed
}

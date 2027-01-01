//! Compiled-snapshot regression test verifying spatial city assignment for national/regional feeds.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod fixture_support;

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use gtfs_compiler::geo_polygon::{apply_city_rollup, AdminBoundaryIndex};
use serde_json::Value;
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::tiers::slugify_city;

fn require_snapshots() -> bool {
    std::env::var("WAITGRADE_REQUIRE_SNAPSHOTS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || std::env::var("CI").is_ok()
}

fn load_places_city_anchors(places_path: &Path) -> HashMap<String, (f64, f64)> {
    let text = fs::read_to_string(places_path).unwrap();
    let mut anchors: HashMap<String, (f64, f64)> = HashMap::new();
    for line in text.lines().skip(1) {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 6 || cols[0] != "city" {
            continue;
        }
        let Ok(lat) = cols[4].parse::<f64>() else {
            continue;
        };
        let Ok(lon) = cols[5].parse::<f64>() else {
            continue;
        };
        if !is_valid_coord(lat, lon) {
            continue;
        }
        let label = cols[2].trim();
        anchors.entry(label.to_string()).or_insert((lat, lon));
        anchors.entry(slugify_city(label)).or_insert((lat, lon));
        if let (Some(aliases), Some((_, suffix))) = (cols.get(6), label.rsplit_once(", ")) {
            for alias in aliases.split('|').map(str::trim).filter(|a| !a.is_empty()) {
                let cand = format!("{alias}, {}", suffix.trim());
                anchors.entry(cand.clone()).or_insert((lat, lon));
                anchors.entry(slugify_city(&cand)).or_insert((lat, lon));
            }
        }
    }
    anchors
}

fn find_station<'a>(stations: &'a [Value], name: &str, feed: &str) -> &'a Value {
    let hits: Vec<&Value> = stations
        .iter()
        .filter(|s| {
            s["name"].as_str() == Some(name)
                && s["feeds"]
                    .as_array()
                    .map(|arr| arr.iter().any(|f| f.as_str() == Some(feed)))
                    .unwrap_or(false)
        })
        .collect();
    assert!(
        !hits.is_empty(),
        "expected station '{name}' in feed '{feed}'"
    );
    hits[0]
}

const NATIONAL_HUB_ANCHORS: &[(&str, f64, f64)] = &[
    ("Zurich, Switzerland", 47.3769, 8.5417),
    ("Paris, France", 48.8566, 2.3522),
    ("Berlin, Germany", 52.5200, 13.4050),
];

const NATIONAL_HUB_MAX_RADIUS_KM: f64 = 35.0;

const MISATTRIBUTED_CITY_TOKENS: &[&str] =
    &["basel", "genève", "geneva", "lausanne", "lyon", "frankfurt"];

fn load_geo_stop_coords(v1_dir: &Path) -> HashMap<String, (f64, f64)> {
    let mut coords_by_slug: HashMap<String, (f64, f64)> = HashMap::new();
    for entry in fs::read_dir(v1_dir.join("geo")).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.ends_with(".stops.json") {
            continue;
        }
        let doc: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        if let Some(stops) = doc["stops"].as_array() {
            for stop in stops {
                if let (Some(slug), Some(lat), Some(lon)) = (
                    stop["slug"].as_str(),
                    stop["lat"].as_f64(),
                    stop["lon"].as_f64(),
                ) {
                    if is_valid_coord(lat, lon) {
                        coords_by_slug.insert(slug.to_string(), (lat, lon));
                    }
                }
            }
        }
    }
    coords_by_slug
}

fn find_misattributed_hub_stations(
    stations: &[Value],
    coords_by_slug: &HashMap<String, (f64, f64)>,
) -> Vec<String> {
    let mut violations = Vec::new();
    for s in stations {
        let city = s["city"].as_str().unwrap_or("");
        let Some(&(_, hub_lat, hub_lon)) = NATIONAL_HUB_ANCHORS
            .iter()
            .find(|&&(hub_city, _, _)| hub_city == city)
        else {
            continue;
        };
        let raw_name = s["name"].as_str().unwrap_or("");
        let slug = s["slug"].as_str().unwrap_or("");
        if let Some(&(lat, lon)) = coords_by_slug.get(slug) {
            let dist = haversine_km(lat, lon, hub_lat, hub_lon);
            if dist > NATIONAL_HUB_MAX_RADIUS_KM {
                violations.push(format!(
                    "station '{raw_name}' ({slug}) at ({lat:.4}, {lon:.4}) is {dist:.1} km from '{city}'"
                ));
            }
        } else {
            let name_lower = raw_name.to_lowercase();
            if let Some(tok) = MISATTRIBUTED_CITY_TOKENS
                .iter()
                .find(|&&tok| name_lower.contains(tok))
            {
                violations.push(format!(
                    "station '{raw_name}' ({slug}) without coordinates contains '{tok}' and is attributed to '{city}'"
                ));
            }
        }
    }
    violations
}

#[test]
fn compiled_snapshot_assigns_national_feed_cities_accurately() {
    if std::env::var("WAITGRADE_SNAPSHOT_MODE").as_deref() == Ok("synthetic") {
        eprintln!("Skipping compiled_snapshot_assigns_national_feed_cities_accurately: WAITGRADE_SNAPSHOT_MODE=synthetic");
        return;
    }
    let repo_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let v1_dir = repo_root.join("public/data/v1");
    let index_path = v1_dir.join("index.json");
    if !index_path.is_file() {
        assert!(!require_snapshots(), "Missing {}", index_path.display());
        return;
    }

    let idx: Value = serde_json::from_str(&fs::read_to_string(&index_path).unwrap()).unwrap();
    let stations = idx["stations"].as_array().unwrap();
    let entity_idx: Value =
        serde_json::from_str(&fs::read_to_string(v1_dir.join("entity-index.json")).unwrap())
            .unwrap();
    let loc_aliases = entity_idx["locationAliases"].as_object().unwrap();
    let resolve_locode = |code: &str| -> String {
        let id = loc_aliases
            .get(code)
            .and_then(Value::as_str)
            .unwrap_or_else(|| panic!("missing locationAlias for {code}"));
        assert!(
            waitgrade_core::entity_id::is_canonical_entity_id(id),
            "locationAlias {code} -> {id} is not a canonical UUIDv4"
        );
        id.to_string()
    };

    // Zero country-level location files or aliases
    let loc_dir = v1_dir.join("locations");
    for code in ["usamr", "chxxx", "frxxx", "dexxx", "caxxx", "jpxxx"] {
        assert!(
            !loc_dir.join(format!("{code}.json")).exists(),
            "unexpected country-level location file {code}.json"
        );
        assert!(
            !loc_aliases.contains_key(code),
            "unexpected country-level locationAlias {code}"
        );
    }

    // Load station coordinates from v1/geo/*.stops.json (locations/*.json omit lat/lon)
    let coords_by_slug = load_geo_stop_coords(&v1_dir);

    // Ensure stations attributed to national hubs are within the hub radius (token fallback if coord-less)
    let hub_violations = find_misattributed_hub_stations(stations, &coords_by_slug);
    assert!(
        hub_violations.is_empty(),
        "Found {} station(s) misattributed to a national hub:\n{}",
        hub_violations.len(),
        hub_violations.join("\n")
    );

    // Specific reproduction station assertions
    let expected = [
        ("Lyon Perrache", "fr-sncf", "Lyon, France", "frlyo"),
        ("Lyon Gorge de Loup", "fr-sncf", "Lyon, France", "frlyo"),
        ("Lyon Saint-Paul", "fr-sncf", "Lyon, France", "frlyo"),
        (
            "Basel, Aeschenplatz",
            "ch-sbb",
            "Basel, Switzerland",
            "chbsl",
        ),
        ("Genève, Bel-Air", "ch-sbb", "Geneva, Switzerland", "chgva"),
        ("Lausanne, Flon", "ch-sbb", "Lausanne, Switzerland", "chqls"),
        (
            "Frankfurt (Main) Flughafen Fernbahnhof",
            "de-fernverkehr",
            "Frankfurt, Germany",
            "defra",
        ),
        ("New Haven-State St", "mnr", "New Haven, CT", "usnhv"),
    ];
    for (name, feed, exp_city, exp_locode) in expected {
        let exp_id = resolve_locode(exp_locode);
        assert!(
            loc_dir.join(format!("{exp_id}.json")).is_file(),
            "missing locations/{exp_id}.json for {exp_locode}"
        );
        let s = find_station(stations, name, feed);
        assert_eq!(s["city"].as_str(), Some(exp_city), "wrong city for {name}");
        assert_eq!(
            s["citySlug"].as_str(),
            Some(exp_id.as_str()),
            "wrong citySlug for {name} (expected UUID for {exp_locode})"
        );
    }

    let usnyc_id = resolve_locode("usnyc");
    let west_haven = find_station(stations, "West Haven", "mnr");
    assert_ne!(
        west_haven["city"].as_str(),
        Some("New York, NY"),
        "West Haven must not be attributed to New York, NY"
    );
    assert_ne!(
        west_haven["citySlug"].as_str(),
        Some(usnyc_id.as_str()),
        "West Haven must not carry usnyc Location UUID citySlug"
    );

    // Bounding-radius guard across locations anchored in the build-time gazetteer cache.
    let places_path = repo_root.join(".cache/geo/places.tsv");
    if !places_path.is_file() {
        eprintln!(
            "Skipping bounding-radius guard: {} not present",
            places_path.display()
        );
        return;
    }
    let anchors = load_places_city_anchors(&places_path);
    let boundaries_path = repo_root.join(".cache/geo/admin-boundaries.json");
    let boundary_guard = if boundaries_path.is_file() {
        let index = AdminBoundaryIndex::load(&boundaries_path).unwrap();
        let rollup_rules = fixture_support::export_cue_config(&repo_root).city_rollup_rules;
        Some((index, rollup_rules))
    } else {
        None
    };
    let mut violations = Vec::new();
    let mut checked_total = 0usize;
    let mut checked_by_loc: HashMap<String, usize> = HashMap::new();
    for entry in fs::read_dir(&loc_dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let doc: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let city = doc["city"].as_str().unwrap_or("");
        let anchor = anchors
            .get(city)
            .or_else(|| anchors.get(&slugify_city(city)));
        let Some(&(clat, clon)) = anchor else {
            continue;
        };
        let Some(loc_stations) = doc["stations"].as_array() else {
            continue;
        };
        for st in loc_stations {
            let Some(slug) = st["slug"].as_str() else {
                continue;
            };
            let Some(&(lat, lon)) = coords_by_slug.get(slug) else {
                continue;
            };
            checked_total += 1;
            *checked_by_loc.entry(stem.clone()).or_default() += 1;
            let dist = haversine_km(lat, lon, clat, clon);
            if dist > 35.0 {
                // Large municipal polygons (e.g. Los Angeles) and same-state homonyms can
                // legitimately extend >35 km from a single places.tsv point anchor.
                let confirmed_by_polygon = boundary_guard
                    .as_ref()
                    .and_then(|(idx, rules)| {
                        idx.locate(lat, lon)
                            .map(|b| apply_city_rollup(b, rules) == city)
                    })
                    .unwrap_or(false);
                if !confirmed_by_polygon {
                    violations.push(format!(
                        "{} ({slug}) in {city} ({}) is {dist:.1} km away",
                        st["name"].as_str().unwrap_or(""),
                        path.file_name().unwrap().to_string_lossy()
                    ));
                }
            }
        }
    }
    assert!(
        checked_total >= 1000,
        "bounding-radius guard was vacuous: only checked {checked_total} station(s)"
    );
    for hub in ["chzrh", "frpar", "deber", "usnyc"] {
        let hub_id = resolve_locode(hub);
        let count = checked_by_loc.get(&hub_id).copied().unwrap_or(0);
        assert!(
            count > 0,
            "bounding-radius guard checked 0 stations for {hub} ({hub_id})"
        );
    }
    assert!(
        violations.is_empty(),
        "Found {} station(s) >35 km from assigned city anchor:\n{}",
        violations.len(),
        violations.join("\n")
    );
}

#[test]
fn in_city_hub_stops_with_foreign_city_tokens_produce_no_violations() {
    let stations = vec![
        serde_json::json!({
            "name": "Lyon / Daumesnil - Ledru Rollin",
            "slug": "paris-lyon-daumesnil",
            "city": "Paris, France"
        }),
        serde_json::json!({
            "name": "Frankfurter Allee",
            "slug": "berlin-frankfurter-allee",
            "city": "Berlin, Germany"
        }),
    ];
    let mut coords = HashMap::new();
    coords.insert("paris-lyon-daumesnil".to_string(), (48.8469, 2.3712));
    coords.insert("berlin-frankfurter-allee".to_string(), (52.5150, 13.4540));

    let violations = find_misattributed_hub_stations(&stations, &coords);

    assert!(
        violations.is_empty(),
        "unexpected violations: {violations:?}"
    );
}

#[test]
fn out_of_city_lyon_perrache_attributed_to_paris_is_flagged_with_distance() {
    let stations = vec![serde_json::json!({
        "name": "Lyon Perrache",
        "slug": "lyon-perrache",
        "city": "Paris, France"
    })];
    let mut coords = HashMap::new();
    coords.insert("lyon-perrache".to_string(), (45.7485, 4.8257));

    let violations = find_misattributed_hub_stations(&stations, &coords);

    assert_eq!(violations.len(), 1);
    assert!(
        violations[0].contains("Lyon Perrache") && violations[0].contains("km"),
        "expected station name and distance in violation, got: {}",
        violations[0]
    );
}

#[test]
fn out_of_city_basel_aeschenplatz_attributed_to_zurich_is_flagged() {
    let stations = vec![serde_json::json!({
        "name": "Basel, Aeschenplatz",
        "slug": "basel-aeschenplatz",
        "city": "Zurich, Switzerland"
    })];
    let mut coords = HashMap::new();
    coords.insert("basel-aeschenplatz".to_string(), (47.5515, 7.5955));

    let violations = find_misattributed_hub_stations(&stations, &coords);

    assert_eq!(violations.len(), 1);
    assert!(
        violations[0].contains("Basel, Aeschenplatz")
            && violations[0].contains("Zurich, Switzerland"),
        "unexpected violation message: {}",
        violations[0]
    );
}

#[test]
fn out_of_city_station_without_known_token_attributed_to_paris_is_flagged() {
    let stations = vec![serde_json::json!({
        "name": "Marseille Saint-Charles",
        "slug": "marseille-saint-charles",
        "city": "Paris, France"
    })];
    let mut coords = HashMap::new();
    coords.insert("marseille-saint-charles".to_string(), (43.3027, 5.3804));

    let violations = find_misattributed_hub_stations(&stations, &coords);

    assert_eq!(violations.len(), 1);
    assert!(
        violations[0].contains("Marseille Saint-Charles")
            && violations[0].contains("Paris, France"),
        "unexpected violation message: {}",
        violations[0]
    );
}

#[test]
fn coordless_station_with_foreign_city_token_falls_back_to_token_check() {
    let stations = vec![serde_json::json!({
        "name": "Lyon Perrache",
        "slug": "lyon-perrache",
        "city": "Paris, France"
    })];
    let coords = HashMap::new();

    let violations = find_misattributed_hub_stations(&stations, &coords);

    assert_eq!(violations.len(), 1);
    assert!(
        violations[0].contains("Lyon Perrache") && violations[0].contains("lyon"),
        "expected token fallback violation, got: {}",
        violations[0]
    );
}

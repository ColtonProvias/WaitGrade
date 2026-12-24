//! Pre-compiled `/location/<locode>` JSON snapshot emission (`v1/locations/<locode>.json`)
//! and client-station projection shared with regional search shards.

use std::collections::{BTreeMap, HashSet};

use indexmap::IndexMap;
use serde::Serialize;
use waitgrade_core::transfer_policy::SPEC_VERSION;

use crate::assemble::js_locale_cmp;
use crate::config::{slugify_station_name, RegionId, RegionMetaConfig};
use crate::id_buckets::SiteIndexStationOut;

pub const LOCATION_PAGE_MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_LOCATION_SERVICES: usize = 8;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocationPageOut<'a> {
    pub spec_version: &'static str,
    pub generated_at: &'a str,
    pub location_slug: String,
    pub city: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_region_id: Option<RegionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_region_label: Option<String>,
    pub service_list: Vec<String>,
    pub stations: Vec<SiteIndexStationOut>,
}

/// Projects a full `SiteIndexStationOut` into its compact `ClientSiteStation` form
/// (omitting `id`, `feedStops`, and redundant self-aliases).
pub(crate) fn project_client_station(st: &SiteIndexStationOut) -> SiteIndexStationOut {
    let mut client_st = st.clone();
    client_st.id = None;
    client_st.feed_stops = None;
    if let Some(aliases) = client_st.aliases.take() {
        let code_lower = client_st.code.to_ascii_lowercase();
        let name_slug = slugify_station_name(&client_st.name);
        let compact: Vec<String> = aliases
            .into_iter()
            .filter(|al| al != &code_lower && al != &name_slug)
            .collect();
        if !compact.is_empty() {
            client_st.aliases = Some(compact);
        }
    }
    client_st
}

/// Builds deterministic per-location JSON payloads keyed by non-empty `city_slug`.
pub(crate) fn build_location_pages<'a>(
    stations: &[SiteIndexStationOut],
    region_meta: &IndexMap<RegionId, RegionMetaConfig>,
    generated_at: &'a str,
) -> BTreeMap<String, LocationPageOut<'a>> {
    let mut by_city_slug = BTreeMap::<String, Vec<SiteIndexStationOut>>::new();
    for st in stations {
        let slug = st.city_slug.trim();
        if slug.is_empty() {
            continue;
        }
        by_city_slug
            .entry(slug.to_string())
            .or_default()
            .push(project_client_station(st));
    }

    let mut out = BTreeMap::new();
    for (location_slug, mut loc_stations) in by_city_slug {
        loc_stations.sort_by(|a, b| {
            b.weekday_trips
                .cmp(&a.weekday_trips)
                .then_with(|| js_locale_cmp(&a.name, &b.name))
                .then_with(|| js_locale_cmp(&a.slug, &b.slug))
        });

        let first = &loc_stations[0];
        let city = if first.city.is_empty() {
            location_slug.clone()
        } else {
            first.city.clone()
        };
        let primary_region_id = first.region.clone();
        let primary_region_label = primary_region_id.as_ref().map(|reg| {
            region_meta
                .get(reg)
                .map(|m| m.label.clone())
                .unwrap_or_else(|| reg.as_str().to_string())
        });

        let mut seen_services = HashSet::<String>::new();
        let mut service_list = Vec::new();
        'outer: for st in &loc_stations {
            for svc in &st.services {
                if seen_services.insert(svc.clone()) {
                    service_list.push(svc.clone());
                    if service_list.len() >= MAX_LOCATION_SERVICES {
                        break 'outer;
                    }
                }
            }
        }

        out.insert(
            location_slug.clone(),
            LocationPageOut {
                spec_version: SPEC_VERSION,
                generated_at,
                location_slug,
                city,
                primary_region_id,
                primary_region_label,
                service_list,
                stations: loc_stations,
            },
        );
    }

    out
}

/// Serializes and writes `locations/<locode>.json` files using the caller's serializer and writer.
pub(crate) fn write_location_pages<Ser, WriteFn>(
    stations: &[SiteIndexStationOut],
    region_meta: &IndexMap<RegionId, RegionMetaConfig>,
    generated_at: &str,
    serialize_json: Ser,
    write_json: &mut WriteFn,
) -> Result<usize, String>
where
    Ser: Fn(&serde_json::Value) -> Result<Vec<u8>, String>,
    WriteFn: FnMut(&str, &[u8], usize) -> Result<(), String>,
{
    let pages = build_location_pages(stations, region_meta, generated_at);
    for (locode, payload) in &pages {
        let rel = format!("locations/{locode}.json");
        let val = serde_json::to_value(payload).map_err(|e| format!("serialize {rel}: {e}"))?;
        let bytes = serialize_json(&val)?;
        write_json(&rel, &bytes, LOCATION_PAGE_MAX_BYTES)?;
    }
    Ok(pages.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::FeedStopValue;
    use waitgrade_core::types::{ModeCode, SourceKind};

    #[allow(clippy::too_many_arguments)]
    fn make_station(
        slug: &str,
        code: &str,
        name: &str,
        city: &str,
        city_slug: &str,
        region: Option<&str>,
        weekday_trips: usize,
        services: &[&str],
    ) -> SiteIndexStationOut {
        let mut feed_stops = BTreeMap::new();
        feed_stops.insert("caltrain".to_string(), FeedStopValue::One("s1".to_string()));
        SiteIndexStationOut {
            id: Some(slug.to_string()),
            code: code.to_string(),
            slug: slug.to_string(),
            name: name.to_string(),
            city: city.to_string(),
            city_slug: city_slug.to_string(),
            location: city.to_string(),
            region: region.map(|r| RegionId::parse(r).expect("valid region")),
            services: services.iter().map(|s| (*s).to_string()).collect(),
            source_kind: SourceKind::Gtfs,
            modes: vec![ModeCode::Rail],
            destination_count: 5,
            weekday_trips,
            weekend_trips: 40,
            feeds: vec!["caltrain".to_string()],
            feed_stops: Some(feed_stops),
            aliases: Some(vec![code.to_ascii_lowercase(), "hub".to_string()]),
            is_featured: true,
            wd_grade: None,
            we_grade: None,
        }
    }

    #[test]
    fn builds_location_pages_sorted_and_omits_empty_city_slug() {
        let mut region_meta = IndexMap::new();
        region_meta.insert(
            RegionId::parse("bay-area").unwrap(),
            RegionMetaConfig {
                label: "Bay Area".to_string(),
                country: "US".to_string(),
                order: 2,
            },
        );
        region_meta.insert(
            RegionId::parse("london").unwrap(),
            RegionMetaConfig {
                label: "London".to_string(),
                country: "GB".to_string(),
                order: 13,
            },
        );

        let stations = vec![
            make_station(
                "st-b",
                "USSFO-B",
                "Beta Station",
                "San Francisco, CA",
                "ussfo",
                Some("bay-area"),
                100,
                &["S1", "S2", "S3", "S4", "S5"],
            ),
            make_station(
                "st-a",
                "USSFO-A",
                "Alpha Station",
                "San Francisco, CA",
                "ussfo",
                Some("bay-area"),
                200,
                &["BART", "Caltrain", "Muni", "S1", "S6"],
            ),
            make_station(
                "st-c",
                "USSFO-C",
                "Gamma Station",
                "San Francisco, CA",
                "ussfo",
                Some("bay-area"),
                100,
                &["S7", "S8", "S9"],
            ),
            make_station(
                "st-unmapped",
                "USAMR-1",
                "Unmapped Amtrak Stop",
                "United States",
                "",
                Some("national"),
                10,
                &["Amtrak"],
            ),
            make_station(
                "st-lon",
                "GBLON-KGX",
                "King's Cross",
                "London, UK",
                "gblon",
                Some("london"),
                500,
                &["Tube", "Thameslink"],
            ),
        ];

        let pages = build_location_pages(&stations, &region_meta, "2026-12-09T00:00:00.000Z");
        assert_eq!(pages.len(), 2);
        assert!(pages.contains_key("ussfo"));
        assert!(pages.contains_key("gblon"));
        assert!(!pages.contains_key(""));
        assert!(!pages.contains_key("usamr"));
        assert!(!pages.contains_key("united-states"));

        let sf = &pages["ussfo"];
        assert_eq!(sf.location_slug, "ussfo");
        assert_eq!(sf.city, "San Francisco, CA");
        assert_eq!(
            sf.primary_region_id.as_ref().map(RegionId::as_str),
            Some("bay-area")
        );
        assert_eq!(sf.primary_region_label.as_deref(), Some("Bay Area"));
        assert_eq!(
            sf.stations
                .iter()
                .map(|s| s.slug.as_str())
                .collect::<Vec<_>>(),
            vec!["st-a", "st-b", "st-c"]
        );
        assert_eq!(
            sf.service_list,
            vec!["BART", "Caltrain", "Muni", "S1", "S6", "S2", "S3", "S4"]
        );
        // Verify ClientSiteStation projection stripped id and feedStops
        let sf_json = serde_json::to_value(sf).expect("serialize sf page");
        assert!(sf_json["stations"][0].get("id").is_none());
        assert!(sf_json["stations"][0].get("feedStops").is_none());
        assert_eq!(
            sf_json["stations"][0]["aliases"],
            serde_json::json!(["hub"])
        );

        let lon = &pages["gblon"];
        assert_eq!(lon.primary_region_label.as_deref(), Some("London"));
        assert_eq!(lon.service_list, vec!["Tube", "Thameslink"]);
    }
}

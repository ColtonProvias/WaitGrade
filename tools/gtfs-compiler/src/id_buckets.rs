//! Deterministic power-of-two ID bucket partitioning (`v1/ids/<hex>.json`) and compact
//! site metadata (`v1/meta.json`) emission for atomic R2 publishes.

use std::collections::BTreeMap;

use serde::Serialize;
use waitgrade_core::shard_io::SHARD_SCHEMA_VERSION;
use waitgrade_core::transfer_graph_io::TRANSFER_GRAPH_SCHEMA_VERSION;
use waitgrade_core::transfer_policy::SPEC_VERSION;
use waitgrade_core::types::{
    DefaultServiceClass, DisplayGrade, DistanceTier, ModeCode, ServiceDates, SourceKind,
    TransferClass,
};

use crate::config::{FeedLicense, FeedStopValue, RegionId};

#[path = "id_buckets_partition.rs"]
mod partition;
pub use partition::*;

pub const META_SCHEMA_VERSION: u8 = 1;
pub const ID_BUCKET_SCHEMA_VERSION: u8 = 1;
pub const STATION_IMPORTANCE_SCHEMA_VERSION: u8 = 1;
pub const FEATURED_TRIPS_SCHEMA_VERSION: u8 = 1;
pub const META_MAX_BYTES: usize = 51_200;
pub const ID_BUCKET_MAX_BYTES: usize = 512 * 1024;
pub const STATION_IMPORTANCE_MAX_BYTES: usize = 256 * 1024;
pub const FEATURED_TRIPS_MAX_BYTES: usize = 256 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SiteIndexStationOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub code: String,
    pub slug: String,
    pub name: String,
    pub city: String,
    pub city_slug: String,
    pub location: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    pub services: Vec<String>,
    pub source_kind: SourceKind,
    pub modes: Vec<ModeCode>,
    pub destination_count: usize,
    pub weekday_trips: usize,
    pub weekend_trips: usize,
    pub feeds: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_stops: Option<BTreeMap<String, FeedStopValue>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aliases: Option<Vec<String>>,
    pub is_featured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wd_grade: Option<DisplayGrade>,
    #[serde(default, rename = "wd247", skip_serializing_if = "is_false")]
    pub wd_247: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub we_grade: Option<DisplayGrade>,
    #[serde(default, rename = "we247", skip_serializing_if = "is_false")]
    pub we_247: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SiteIndexTripOut {
    pub trip_slug: String,
    pub origin_code: String,
    pub origin_slug: String,
    pub origin_name: String,
    pub dest_code: String,
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fastest_dur_min: Option<f64>,
    pub tier: DistanceTier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    pub wd_grade: DisplayGrade,
    #[serde(default, rename = "wd247", skip_serializing_if = "is_false")]
    pub wd_247: bool,
    pub we_grade: DisplayGrade,
    #[serde(default, rename = "we247", skip_serializing_if = "is_false")]
    pub we_247: bool,
    pub operators: Vec<String>,
    pub has_tiers: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexAgencyEntryOut {
    pub feed_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feed_ids: Vec<String>,
    pub aliases: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexLineEntryOut {
    pub feed_id: String,
    pub line_slug: String,
    pub agency_id: String,
    pub aliases: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexLocationEntryOut {
    pub city: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    pub aliases: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntityIndexOut {
    pub schema_version: u8,
    pub agencies: BTreeMap<String, EntityIndexAgencyEntryOut>,
    pub agency_aliases: BTreeMap<String, String>,
    pub lines: BTreeMap<String, EntityIndexLineEntryOut>,
    pub line_aliases: BTreeMap<String, String>,
    pub locations: BTreeMap<String, EntityIndexLocationEntryOut>,
    pub location_aliases: BTreeMap<String, String>,
}

#[inline]
fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationImportanceEntryOut {
    #[serde(skip_serializing_if = "is_false")]
    pub is_featured: bool,
    pub service_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FeedMetaEntry {
    pub name: String,
    pub dates: ServiceDates,
    pub stop_count: usize,
    pub trip_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<RegionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub regions: Option<Vec<RegionId>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<ModeCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terms_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribution_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<FeedLicense>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_disclaimer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_service_class: Option<DefaultServiceClass>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transfer_class: Option<TransferClass>,
}

/// Compact runtime-only projection of [`FeedMetaEntry`] written into `v1/meta.json`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlimFeedMetaEntryOut<'a> {
    pub name: &'a str,
    pub dates: &'a ServiceDates,
    pub stop_count: usize,
    pub trip_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<&'a RegionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<ModeCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feed_kind: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agency_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_service_class: Option<DefaultServiceClass>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transfer_class: Option<TransferClass>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationImportanceFileOut {
    pub schema_version: u8,
    pub stations: BTreeMap<String, StationImportanceEntryOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeaturedTripsFileOut {
    pub schema_version: u8,
    pub keys: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteMetaOut<'a, C> {
    pub meta_schema_version: u8,
    pub schema_version: u16,
    pub transfer_graph_schema_version: u16,
    pub spec_version: &'static str,
    pub generated_at: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_sha256: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zip_sha256: Option<&'a str>,
    pub id_bucket_count: usize,
    pub id_bucket_prefix_bits: u8,
    pub station_count: usize,
    pub transfer_regions: &'a [String],
    pub feed_meta: BTreeMap<&'a str, SlimFeedMetaEntryOut<'a>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub curated_meta: &'a Vec<C>,
    pub feed_graph: &'a BTreeMap<String, Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IdBucketOut<'a> {
    pub schema_version: u8,
    pub bucket: String,
    pub stations: BTreeMap<&'a str, &'a SiteIndexStationOut>,
    pub station_aliases: BTreeMap<String, String>,
    pub agencies: BTreeMap<&'a str, &'a EntityIndexAgencyEntryOut>,
    pub agency_aliases: BTreeMap<String, String>,
    pub lines: BTreeMap<&'a str, &'a EntityIndexLineEntryOut>,
    pub line_aliases: BTreeMap<String, String>,
    pub locations: BTreeMap<&'a str, &'a EntityIndexLocationEntryOut>,
    pub location_aliases: BTreeMap<String, String>,
}

pub(crate) struct IdBucketBuildInput<'a, C> {
    pub generated_at: &'a str,
    pub content_sha256: Option<&'a str>,
    pub zip_sha256: Option<&'a str>,
    pub transfer_regions: &'a [String],
    pub feed_meta: &'a BTreeMap<String, FeedMetaEntry>,
    pub curated_meta: &'a Vec<C>,
    pub feed_graph: &'a BTreeMap<String, Vec<String>>,
    pub stations: &'a [SiteIndexStationOut],
    pub featured_trips: &'a [SiteIndexTripOut],
    pub entity_index: &'a EntityIndexOut,
}

fn build_station_importance<C>(input: &IdBucketBuildInput<'_, C>) -> StationImportanceFileOut {
    let mut stations = BTreeMap::new();
    for st in input.stations {
        let service_count = st.services.len();
        // Exclude auto-merged 2-feed rural/border stops (8-char Crockford codes with no `-`)
        // from the sidecar while keeping featured, 3+-service, and explicit crosswalk hubs.
        if st.is_featured || service_count >= 3 || (service_count >= 2 && st.code.contains('-')) {
            stations.insert(
                st.slug.clone(),
                StationImportanceEntryOut {
                    is_featured: st.is_featured,
                    service_count,
                },
            );
        }
    }
    StationImportanceFileOut {
        schema_version: STATION_IMPORTANCE_SCHEMA_VERSION,
        stations,
    }
}

fn build_featured_trips<C>(input: &IdBucketBuildInput<'_, C>) -> FeaturedTripsFileOut {
    FeaturedTripsFileOut {
        schema_version: FEATURED_TRIPS_SCHEMA_VERSION,
        keys: input
            .featured_trips
            .iter()
            .map(|tr| format!("{}__{}", tr.origin_slug, tr.dest_slug))
            .collect(),
    }
}

fn build_meta<'a, C>(
    input: &IdBucketBuildInput<'a, C>,
    bucket_count: usize,
) -> Result<SiteMetaOut<'a, C>, String> {
    let prefix_bits = id_bucket_prefix_bits(bucket_count)?;
    let feed_meta = input
        .feed_meta
        .iter()
        .map(|(id, f)| {
            (
                id.as_str(),
                SlimFeedMetaEntryOut {
                    name: &f.name,
                    dates: &f.dates,
                    stop_count: f.stop_count,
                    trip_count: f.trip_count,
                    region: f.region.as_ref(),
                    mode: f.mode,
                    feed_kind: f.feed_kind.as_deref(),
                    agency_name: f.agency_name.as_deref(),
                    default_service_class: f.default_service_class,
                    transfer_class: f.transfer_class,
                },
            )
        })
        .collect();

    Ok(SiteMetaOut {
        meta_schema_version: META_SCHEMA_VERSION,
        schema_version: SHARD_SCHEMA_VERSION,
        transfer_graph_schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        spec_version: SPEC_VERSION,
        generated_at: input.generated_at,
        content_sha256: input.content_sha256,
        zip_sha256: input.zip_sha256,
        id_bucket_count: bucket_count,
        id_bucket_prefix_bits: prefix_bits,
        station_count: input.stations.len(),
        transfer_regions: input.transfer_regions,
        feed_meta,
        curated_meta: input.curated_meta,
        feed_graph: input.feed_graph,
    })
}

fn build_buckets<'a, C>(
    input: &IdBucketBuildInput<'a, C>,
    bucket_count: usize,
) -> Result<Vec<IdBucketOut<'a>>, String> {
    let width = id_bucket_hex_width(bucket_count)?;
    let mut buckets: Vec<IdBucketOut<'a>> = (0..bucket_count)
        .map(|i| IdBucketOut {
            schema_version: ID_BUCKET_SCHEMA_VERSION,
            bucket: format!("{i:0width$x}"),
            stations: BTreeMap::new(),
            station_aliases: BTreeMap::new(),
            agencies: BTreeMap::new(),
            agency_aliases: BTreeMap::new(),
            lines: BTreeMap::new(),
            line_aliases: BTreeMap::new(),
            locations: BTreeMap::new(),
            location_aliases: BTreeMap::new(),
        })
        .collect();

    let insert_alias =
        |buckets: &mut [IdBucketOut<'a>],
         raw: &str,
         skip: Option<&str>,
         target: &str,
         field: for<'b> fn(&'b mut IdBucketOut<'a>) -> &'b mut BTreeMap<String, String>|
         -> Result<(), String> {
            let alias = raw.trim().to_ascii_lowercase();
            if alias.is_empty() || skip.is_some_and(|s| s == alias) {
                return Ok(());
            }
            let idx = id_bucket_index_for_count(&alias, bucket_count)?;
            field(&mut buckets[idx])
                .entry(alias)
                .or_insert_with(|| target.to_string());
            Ok(())
        };

    for st in input.stations {
        let slug = st.slug.as_str();
        let st_idx = id_bucket_index_for_count(slug, bucket_count)?;
        buckets[st_idx].stations.insert(slug, st);
        if let Some(aliases) = st.aliases.as_deref() {
            for raw_alias in aliases {
                insert_alias(&mut buckets, raw_alias, Some(slug), slug, |b| {
                    &mut b.station_aliases
                })?;
            }
        }
        if let Some(raw_id) = st.id.as_deref() {
            insert_alias(&mut buckets, raw_id, Some(slug), slug, |b| {
                &mut b.station_aliases
            })?;
        }
    }

    for (raw_alias, entity_id) in &input.entity_index.agency_aliases {
        insert_alias(&mut buckets, raw_alias, None, entity_id, |b| {
            &mut b.agency_aliases
        })?;
    }
    for (entity_id, agency) in &input.entity_index.agencies {
        let e_idx = id_bucket_index_for_count(entity_id, bucket_count)?;
        buckets[e_idx].agencies.insert(entity_id.as_str(), agency);
        insert_alias(&mut buckets, &agency.feed_id, None, entity_id, |b| {
            &mut b.agency_aliases
        })?;
        for fid in &agency.feed_ids {
            insert_alias(&mut buckets, fid, None, entity_id, |b| {
                &mut b.agency_aliases
            })?;
        }
    }

    for (raw_alias, entity_id) in &input.entity_index.line_aliases {
        insert_alias(&mut buckets, raw_alias, None, entity_id, |b| {
            &mut b.line_aliases
        })?;
    }
    for (entity_id, line) in &input.entity_index.lines {
        let e_idx = id_bucket_index_for_count(entity_id, bucket_count)?;
        buckets[e_idx].lines.insert(entity_id.as_str(), line);
        let line_alias = format!("{}/{}", line.feed_id, line.line_slug);
        insert_alias(&mut buckets, &line_alias, None, entity_id, |b| {
            &mut b.line_aliases
        })?;
    }

    for (raw_alias, entity_id) in &input.entity_index.location_aliases {
        insert_alias(&mut buckets, raw_alias, None, entity_id, |b| {
            &mut b.location_aliases
        })?;
    }
    for (entity_id, loc) in &input.entity_index.locations {
        let e_idx = id_bucket_index_for_count(entity_id, bucket_count)?;
        buckets[e_idx].locations.insert(entity_id.as_str(), loc);
        for raw_alias in &loc.aliases {
            insert_alias(&mut buckets, raw_alias, None, entity_id, |b| {
                &mut b.location_aliases
            })?;
        }
    }

    Ok(buckets)
}

/// Serializes and writes `meta.json` and sidecars, then writes all `bucket_count`
/// `ids/<hex>.json` files in parallel, returning the written file sizes.
pub(crate) fn write_meta_and_id_buckets_with_count<C>(
    input: &IdBucketBuildInput<'_, C>,
    out_root: &std::path::Path,
    bucket_count: usize,
) -> Result<Vec<usize>, String>
where
    C: Serialize + Sync,
{
    use rayon::prelude::*;

    let meta = build_meta(input, bucket_count)?;
    let mut meta_val =
        serde_json::to_value(&meta).map_err(|e| format!("serialize meta.json: {e}"))?;
    let meta_bytes = crate::assemble::serialize_js_json_value(&mut meta_val)?;
    if meta_bytes.len() > META_MAX_BYTES {
        let mut parts = Vec::new();
        if let Some(obj) = meta_val.as_object() {
            for (k, v) in obj {
                let sz = serde_json::to_vec(v).map(|b| b.len()).unwrap_or(0);
                parts.push(format!("{k}={sz}"));
            }
        }
        return Err(format!(
            "Shard meta.json exceeds {} KB cap ({} bytes): {}",
            META_MAX_BYTES / 1024,
            meta_bytes.len(),
            parts.join(", ")
        ));
    }
    let meta_size =
        crate::assemble::write_json_checked(out_root, "meta.json", &meta_bytes, META_MAX_BYTES)?;

    let importance = build_station_importance(input);
    let importance_bytes = crate::assemble::to_js_json_bytes(&importance)?;
    let importance_size = crate::assemble::write_json_checked(
        out_root,
        "station-importance.json",
        &importance_bytes,
        STATION_IMPORTANCE_MAX_BYTES,
    )?;

    let featured = build_featured_trips(input);
    let featured_bytes = crate::assemble::to_js_json_bytes(&featured)?;
    let featured_size = crate::assemble::write_json_checked(
        out_root,
        "featured-trips.json",
        &featured_bytes,
        FEATURED_TRIPS_MAX_BYTES,
    )?;

    let buckets = build_buckets(input, bucket_count)?;
    let mut sizes: Vec<usize> = buckets
        .par_iter()
        .map(|bucket| {
            let rel = format!("ids/{}.json", bucket.bucket);
            let bytes = crate::assemble::to_js_json_bytes(bucket)?;
            crate::assemble::write_json_checked(out_root, &rel, &bytes, ID_BUCKET_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    sizes.extend([meta_size, importance_size, featured_size]);
    Ok(sizes)
}

/// Serializes and writes `meta.json` and sidecars using [`select_id_bucket_count`].
pub(crate) fn write_meta_and_id_buckets<C>(
    input: &IdBucketBuildInput<'_, C>,
    out_root: &std::path::Path,
) -> Result<Vec<usize>, String>
where
    C: Serialize + Sync,
{
    write_meta_and_id_buckets_with_count(
        input,
        out_root,
        select_id_bucket_count(input.stations.len()),
    )
}

#[cfg(test)]
#[path = "id_buckets_tests.rs"]
mod id_buckets_tests;

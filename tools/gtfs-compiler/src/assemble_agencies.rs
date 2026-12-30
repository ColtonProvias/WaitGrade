//! Agency report evaluation, multi-feed operator merging, entity-index assembly,
//! and `agencies.json` directory generation extracted from `assemble.rs`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;

#[path = "assemble_agencies_directory.rs"]
mod directory;

pub(crate) use self::directory::FeedRouteSummaryOut;
use self::directory::{
    build_region_entries, mode_order_rank, AgenciesDirectoryOut, AgenciesTotalsOut,
    AgencyDirectoryEntryOut, PROJECT_DISCLAIMER_TEXT,
};

use rayon::prelude::*;
use serde::Deserialize;
use waitgrade_core::line_eval::{
    evaluate_agency_reports_from_shard, AgencyLineSummary, AgencyReportBundle, AgencyReportHealth,
    AgencyReportInput, AgencyReportSnapshot, GradeDistribution,
};
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::{FeedScheduleShard, ModeCode, ServiceDates};

use crate::assemble::{js_locale_cmp, RegistryEntry};
use crate::config::{AgencyDataConfig, FeedDataConfig, LoadedDataConfig, RegionId};
use crate::id_buckets::{EntityIndexAgencyEntryOut, EntityIndexLineEntryOut};
use crate::registry::{AliasNamespace, EntityKind, EntityRegistry};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeedStateInputFile {
    #[serde(default)]
    feeds: HashMap<String, AgencyReportHealth>,
}

pub(crate) fn load_feed_state_map(
    explicit_path: Option<&Path>,
) -> HashMap<String, AgencyReportHealth> {
    let Some(path) = explicit_path else {
        return HashMap::new();
    };
    if !path.is_file() {
        return HashMap::new();
    }
    let Ok(raw) = fs::read(path) else {
        return HashMap::new();
    };
    serde_json::from_slice::<FeedStateInputFile>(&raw)
        .map(|parsed| parsed.feeds)
        .unwrap_or_default()
}

pub(crate) struct AgencyAssemblyOutput {
    pub agencies_dir: AgenciesDirectoryOut,
    pub feed_routes_map: BTreeMap<String, Vec<FeedRouteSummaryOut>>,
    pub report_bundles: Vec<AgencyReportBundle>,
    pub entity_index_agencies: BTreeMap<String, EntityIndexAgencyEntryOut>,
    pub entity_index_agency_aliases: BTreeMap<String, String>,
    pub entity_index_lines: BTreeMap<String, EntityIndexLineEntryOut>,
    pub entity_index_line_aliases: BTreeMap<String, String>,
}

struct FeedPrep<'a> {
    cfg: &'a FeedDataConfig,
    agency_cfg: Option<&'a AgencyDataConfig>,
    modes: Vec<ModeCode>,
    route_count: usize,
    health: Option<AgencyReportHealth>,
}

fn resolve_operator_entity_id(
    entity_registry: &mut EntityRegistry,
    operator_slug: &str,
    operator_name: &str,
    operator_region: RegionId,
    feed_ids: &[String],
) -> String {
    let mut existing = if !operator_slug.is_empty() {
        entity_registry
            .lookup(
                EntityKind::Agency,
                AliasNamespace::LegacySlug,
                operator_slug,
            )
            .map(|id| entity_registry.resolve_merge_survivor(&id))
    } else {
        None
    };

    if existing.is_none() {
        for fid in feed_ids {
            if let Some(found) = entity_registry
                .lookup(EntityKind::Agency, AliasNamespace::GtfsFeed, fid)
                .or_else(|| {
                    entity_registry.lookup(EntityKind::Agency, AliasNamespace::LegacySlug, fid)
                })
            {
                existing = Some(entity_registry.resolve_merge_survivor(&found));
                break;
            }
        }
    }

    let id = existing.unwrap_or_else(|| {
        entity_registry.create_record(
            EntityKind::Agency,
            operator_name,
            Some(operator_region),
            None,
        )
    });
    if !operator_slug.is_empty() {
        entity_registry.add_alias_if_available(&id, AliasNamespace::LegacySlug, operator_slug);
    }
    for fid in feed_ids {
        entity_registry.add_alias_if_available(&id, AliasNamespace::GtfsFeed, fid);
        entity_registry.add_alias_if_available(&id, AliasNamespace::LegacySlug, fid);
    }
    id
}

fn merge_opt_max_str(dst: &mut Option<String>, src: &Option<String>) {
    if let Some(s) = src.as_deref().filter(|v| !v.is_empty()) {
        if dst.as_deref().is_none_or(|cur| s > cur) {
            *dst = Some(s.to_string());
        }
    }
}

fn merge_health(items: &[Option<&AgencyReportHealth>]) -> Option<AgencyReportHealth> {
    let mut out: Option<AgencyReportHealth> = None;
    for h in items.iter().flatten() {
        let target = out.get_or_insert_with(AgencyReportHealth::default);
        merge_opt_max_str(&mut target.checked_at, &h.checked_at);
        merge_opt_max_str(&mut target.updated_at, &h.updated_at);
        merge_opt_max_str(&mut target.compiled_at, &h.compiled_at);
        merge_opt_max_str(&mut target.last_modified, &h.last_modified);
        if let Some(cf) = h.consecutive_failures {
            target.consecutive_failures = Some(target.consecutive_failures.unwrap_or(0).max(cf));
        }
        if let Some(st) = h.status.as_deref().filter(|v| !v.is_empty()) {
            let replace = match target.status.as_deref() {
                None | Some("ok") => true,
                Some("stale") => st == "error",
                _ => false,
            };
            if replace {
                target.status = Some(st.to_string());
            }
        }
    }
    out
}

fn merge_service_dates(items: &[&ServiceDates]) -> ServiceDates {
    let mut out = ServiceDates {
        weekday: String::new(),
        saturday: String::new(),
        sunday: String::new(),
    };
    for d in items {
        if d.weekday > out.weekday {
            out.weekday = d.weekday.clone();
        }
        if d.saturday > out.saturday {
            out.saturday = d.saturday.clone();
        }
        if d.sunday > out.sunday {
            out.sunday = d.sunday.clone();
        }
    }
    out
}

fn merge_agency_snapshots(
    agency_entity_id: &str,
    agency_cfg: Option<&AgencyDataConfig>,
    feed_ids: Vec<String>,
    snapshots: &[&AgencyReportSnapshot],
) -> AgencyReportSnapshot {
    let first = snapshots[0];
    if snapshots.len() == 1 {
        let mut out = first.clone();
        out.entity_id = agency_entity_id.to_string();
        out.feed_ids = feed_ids;
        return out;
    }

    let mut mode_set = BTreeSet::new();
    let mut dist = GradeDistribution::default();
    let mut station_count = 0usize;
    let mut weekend_cliff_count = 0usize;
    let mut equity_spread_count = 0usize;
    let mut lines: Vec<AgencyLineSummary> = Vec::new();
    let mut calendar_end_date: Option<String> = None;

    for snap in snapshots {
        mode_set.extend(snap.modes.iter().copied());
        dist.a += snap.station_distribution.a;
        dist.b += snap.station_distribution.b;
        dist.c += snap.station_distribution.c;
        dist.d += snap.station_distribution.d;
        dist.f += snap.station_distribution.f;
        dist.dash += snap.station_distribution.dash;
        station_count += snap.station_count;
        weekend_cliff_count += snap.weekend_cliff_count;
        equity_spread_count += snap.equity_spread_count;
        lines.extend(snap.lines.iter().cloned());
        merge_opt_max_str(&mut calendar_end_date, &snap.calendar_end_date);
    }

    let mut modes: Vec<ModeCode> = mode_set.into_iter().collect();
    modes.sort_by_key(|&m| mode_order_rank(m));
    let primary_mode = modes.first().copied().unwrap_or(first.mode);
    lines.sort_by(|a, b| {
        a.sort_rank
            .cmp(&b.sort_rank)
            .then_with(|| js_locale_cmp(&a.line_slug, &b.line_slug))
            .then_with(|| js_locale_cmp(&a.feed_id, &b.feed_id))
    });

    let dates = merge_service_dates(&snapshots.iter().map(|s| &s.dates).collect::<Vec<_>>());
    let health = merge_health(
        &snapshots
            .iter()
            .map(|s| s.health.as_ref())
            .collect::<Vec<_>>(),
    );
    let name = agency_cfg
        .map(|a| a.name.clone())
        .unwrap_or_else(|| first.agency_name.clone());
    let region = agency_cfg
        .map(|a| a.region.as_str().to_string())
        .unwrap_or_else(|| first.region.clone());

    AgencyReportSnapshot {
        entity_id: agency_entity_id.to_string(),
        feed_id: feed_ids[0].clone(),
        feed_ids,
        name: name.clone(),
        agency_name: name,
        region,
        mode: primary_mode,
        modes,
        feed_kind: first.feed_kind.clone(),
        dates,
        calendar_end_date,
        station_count,
        line_count: lines.len(),
        weekend_cliff_count,
        equity_spread_count,
        median_hubs_wd_grade: first.median_hubs_wd_grade,
        median_hubs_wd_247: first.median_hubs_wd_247,
        median_hubs_wd_h_eff: first.median_hubs_wd_h_eff,
        median_hubs_we_grade: first.median_hubs_we_grade,
        median_hubs_we_247: first.median_hubs_we_247,
        median_hubs_we_h_eff: first.median_hubs_we_h_eff,
        median_floor_wd_grade: first.median_floor_wd_grade,
        median_floor_wd_247: first.median_floor_wd_247,
        median_floor_wd_h_eff: first.median_floor_wd_h_eff,
        median_floor_we_grade: first.median_floor_we_grade,
        median_floor_we_247: first.median_floor_we_247,
        median_floor_we_h_eff: first.median_floor_we_h_eff,
        station_distribution: dist,
        lines,
        health,
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_agency_outputs(
    config: &LoadedDataConfig,
    sorted_feeds: &[&FeedDataConfig],
    feed_shards: &HashMap<String, FeedScheduleShard>,
    loaded_shards: &HashMap<String, LoadedShard>,
    registry: &[RegistryEntry],
    featured_corridors_by_feed: &HashMap<&str, usize>,
    feed_state_map: &HashMap<String, AgencyReportHealth>,
    stations_by_region: &HashMap<RegionId, usize>,
    entity_registry: &mut EntityRegistry,
    generated_at: String,
) -> Result<AgencyAssemblyOutput, String> {
    let mut feed_routes_map = BTreeMap::<String, Vec<FeedRouteSummaryOut>>::new();
    let mut feed_preps: Vec<FeedPrep<'_>> = Vec::with_capacity(sorted_feeds.len());
    for f_cfg in sorted_feeds {
        let sh = &feed_shards[&f_cfg.id];
        let mut wd_counts = vec![0usize; sh.routes.len()];
        for tr in &sh.weekday {
            if let Some(c) = wd_counts.get_mut(tr.route_idx as usize) {
                *c += 1;
            }
        }
        let used_route_indices: HashSet<u32> = sh
            .weekday
            .iter()
            .chain(sh.saturday.iter())
            .chain(sh.sunday.iter())
            .map(|t| t.route_idx)
            .collect();
        let mut route_summaries = Vec::new();
        let mut mode_set = HashSet::<ModeCode>::new();
        for (idx, route) in sh.routes.iter().enumerate() {
            if used_route_indices.contains(&(idx as u32)) {
                mode_set.insert(route.mode);
            }
            if used_route_indices.is_empty() || used_route_indices.contains(&(idx as u32)) {
                let short_name = route
                    .display_short_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or_else(|| Some(route.short_name.trim()).filter(|s| !s.is_empty()))
                    .or_else(|| Some(route.long_name.trim()).filter(|s| !s.is_empty()))
                    .unwrap_or(route.id.as_str())
                    .to_string();
                route_summaries.push(FeedRouteSummaryOut {
                    id: route.id.clone(),
                    short_name,
                    mode: route.mode,
                    wd_trips: wd_counts[idx],
                });
            }
        }
        route_summaries.sort_by(|a, b| {
            js_locale_cmp(&a.id, &b.id).then_with(|| js_locale_cmp(&a.short_name, &b.short_name))
        });
        feed_routes_map.insert(f_cfg.id.clone(), route_summaries);
        let mut modes: Vec<ModeCode> = if mode_set.len() <= 1 {
            vec![f_cfg.mode]
        } else {
            let mut list: Vec<ModeCode> = mode_set.into_iter().collect();
            list.sort_by_key(|&m| mode_order_rank(m));
            list
        };
        if modes.is_empty() {
            modes.push(f_cfg.mode);
        }
        let route_count = if used_route_indices.is_empty() {
            sh.routes.len()
        } else {
            used_route_indices.len()
        };
        feed_preps.push(FeedPrep {
            cfg: f_cfg,
            agency_cfg: config.agency_for_feed(f_cfg),
            modes,
            route_count,
            health: feed_state_map.get(&f_cfg.id).cloned(),
        });
    }

    let mut per_feed_bundles: Vec<AgencyReportBundle> = feed_preps
        .par_iter()
        .map(|prep| {
            let loaded = &loaded_shards[&prep.cfg.id];
            let agency_name = prep
                .agency_cfg
                .map(|a| a.name.as_str())
                .unwrap_or(prep.cfg.name.as_str());
            let health = prep.health.as_ref().map(|h| AgencyReportHealth {
                checked_at: h.checked_at.clone(),
                updated_at: h.updated_at.clone(),
                compiled_at: h.compiled_at.clone(),
                last_modified: h.last_modified.clone(),
                status: h.status.clone(),
                consecutive_failures: h.consecutive_failures,
            });
            evaluate_agency_reports_from_shard(
                loaded,
                AgencyReportInput {
                    agency_name,
                    region: prep.cfg.region.as_str(),
                    modes: prep.modes.clone(),
                    feed_kind: &prep.cfg.feed_kind,
                    station_count: None,
                    station_distribution: None,
                    health,
                },
            )
        })
        .collect();

    // Group feed indices by operator key (agency FK when set, otherwise feed id).
    let mut feed_indices_by_group = BTreeMap::<String, Vec<usize>>::new();
    for (idx, prep) in feed_preps.iter().enumerate() {
        let key = if prep.cfg.agency.is_empty() {
            prep.cfg.id.clone()
        } else {
            prep.cfg.agency.clone()
        };
        feed_indices_by_group.entry(key).or_default().push(idx);
    }

    let mut entity_index_agencies = BTreeMap::<String, EntityIndexAgencyEntryOut>::new();
    let mut entity_index_agency_aliases = BTreeMap::<String, String>::new();
    let mut entity_index_lines = BTreeMap::<String, EntityIndexLineEntryOut>::new();
    let mut entity_index_line_aliases = BTreeMap::<String, String>::new();
    let mut agencies_feeds: Vec<AgencyDirectoryEntryOut> = Vec::with_capacity(feed_preps.len());
    let mut feed_agency_ids = vec![String::new(); feed_preps.len()];
    let mut merged_bundles: Vec<AgencyReportBundle> =
        Vec::with_capacity(feed_indices_by_group.len());

    for (group_key, indices) in feed_indices_by_group {
        let mut feed_ids: Vec<String> = indices
            .iter()
            .map(|&i| feed_preps[i].cfg.id.clone())
            .collect();
        feed_ids.sort_by(|a, b| js_locale_cmp(a, b));
        let first_prep = &feed_preps[indices[0]];
        let agency_cfg = first_prep.agency_cfg;
        let operator_name = agency_cfg
            .map(|a| a.name.as_str())
            .unwrap_or(first_prep.cfg.name.as_str());
        let operator_region = agency_cfg
            .map(|a| a.region.clone())
            .unwrap_or_else(|| first_prep.cfg.region.clone());

        let agency_entity_id = resolve_operator_entity_id(
            entity_registry,
            &group_key,
            operator_name,
            operator_region,
            &feed_ids,
        );

        let mut agency_aliases = BTreeSet::<String>::new();
        if !group_key.is_empty() {
            agency_aliases.insert(group_key.to_ascii_lowercase());
        }
        for fid in &feed_ids {
            agency_aliases.insert(fid.to_ascii_lowercase());
        }
        if let Some(rec) = entity_registry.record(&agency_entity_id) {
            for al in &rec.aliases {
                if matches!(
                    al.namespace,
                    AliasNamespace::GtfsFeed | AliasNamespace::LegacySlug
                ) {
                    agency_aliases.insert(al.value.trim().to_ascii_lowercase());
                }
            }
        }
        for retired_id in entity_registry.retired_ids_merged_into(&agency_entity_id) {
            agency_aliases.insert(retired_id.to_ascii_lowercase());
        }
        let agency_alias_list: Vec<String> = agency_aliases.into_iter().collect();
        for al in &agency_alias_list {
            entity_index_agency_aliases
                .entry(al.clone())
                .or_insert_with(|| agency_entity_id.clone());
        }
        entity_index_agencies.insert(
            agency_entity_id.clone(),
            EntityIndexAgencyEntryOut {
                feed_id: feed_ids[0].clone(),
                feed_ids: feed_ids.clone(),
                aliases: agency_alias_list,
            },
        );

        let mut group_lines = Vec::new();
        for &i in &indices {
            feed_agency_ids[i] = agency_entity_id.clone();
            let f_cfg = feed_preps[i].cfg;
            let bundle = &mut per_feed_bundles[i];
            let dist = &bundle.agency.station_distribution;
            let dist_sum = dist.a + dist.b + dist.c + dist.d + dist.f + dist.dash;
            if dist_sum != bundle.agency.station_count {
                return Err(format!(
                    "Agency {} distribution sum {} != stationCount {}",
                    f_cfg.id, dist_sum, bundle.agency.station_count
                ));
            }
            bundle.agency.entity_id = agency_entity_id.clone();

            let mut line_indices: Vec<usize> = (0..bundle.lines.len()).collect();
            line_indices.sort_by(|&a, &b| {
                js_locale_cmp(&bundle.lines[a].line_slug, &bundle.lines[b].line_slug)
            });
            let mut line_uuid_by_slug =
                HashMap::<String, String>::with_capacity(bundle.lines.len());
            for l_idx in line_indices {
                let line = &mut bundle.lines[l_idx];
                let display_name = line
                    .long_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&line.short_name);
                let line_entity_id = entity_registry.resolve_or_mint_line(
                    &f_cfg.id,
                    &line.line_slug,
                    display_name,
                    f_cfg.region.clone(),
                );
                line.entity_id = line_entity_id.clone();
                line.agency_entity_id = agency_entity_id.clone();
                line_uuid_by_slug.insert(line.line_slug.clone(), line_entity_id.clone());

                let mut line_aliases = BTreeSet::<String>::new();
                line_aliases
                    .insert(format!("{}/{}", f_cfg.id, line.line_slug).to_ascii_lowercase());
                if let Some(rec) = entity_registry.record(&line_entity_id) {
                    for al in &rec.aliases {
                        if matches!(
                            al.namespace,
                            AliasNamespace::GtfsLine | AliasNamespace::LegacySlug
                        ) {
                            line_aliases.insert(al.value.trim().to_ascii_lowercase());
                        }
                    }
                }
                let line_alias_list: Vec<String> = line_aliases.into_iter().collect();
                for al in &line_alias_list {
                    entity_index_line_aliases
                        .entry(al.clone())
                        .or_insert_with(|| line_entity_id.clone());
                }
                entity_index_lines.insert(
                    line_entity_id,
                    EntityIndexLineEntryOut {
                        feed_id: f_cfg.id.clone(),
                        line_slug: line.line_slug.clone(),
                        agency_id: agency_entity_id.clone(),
                        aliases: line_alias_list,
                    },
                );
            }
            for summary in &mut bundle.agency.lines {
                summary.feed_id = f_cfg.id.clone();
                if let Some(lid) = line_uuid_by_slug.get(&summary.line_slug) {
                    summary.entity_id = lid.clone();
                }
            }
            group_lines.extend(bundle.lines.iter().cloned());
        }

        let snap_refs: Vec<&AgencyReportSnapshot> = indices
            .iter()
            .map(|&i| &per_feed_bundles[i].agency)
            .collect();
        let merged_agency =
            merge_agency_snapshots(&agency_entity_id, agency_cfg, feed_ids, &snap_refs);
        merged_bundles.push(AgencyReportBundle {
            agency: merged_agency,
            lines: group_lines,
        });
    }

    for (idx, prep) in feed_preps.iter().enumerate() {
        let f_cfg = prep.cfg;
        let agency_cfg = prep.agency_cfg;
        let sh = &feed_shards[&f_cfg.id];
        let bundle = &per_feed_bundles[idx];
        agencies_feeds.push(AgencyDirectoryEntryOut {
            id: f_cfg.id.clone(),
            entity_id: feed_agency_ids[idx].clone(),
            name: f_cfg.name.clone(),
            agency_name: agency_cfg
                .map(|a| a.name.clone())
                .unwrap_or_else(|| f_cfg.name.clone()),
            operator_group: agency_cfg.map(|a| a.id.clone()),
            region: f_cfg.region.clone(),
            website_url: f_cfg
                .website_url
                .clone()
                .or_else(|| agency_cfg.map(|a| a.website_url.clone())),
            agency_url: agency_cfg.map(|a| a.agency_url.clone()).unwrap_or_default(),
            terms_url: f_cfg.license.url.clone(),
            license_name: f_cfg.license.name.clone(),
            attribution_text: f_cfg.attribution_text.clone(),
            license: Some(f_cfg.license.clone()),
            attribution: Some(f_cfg.attribution_text.clone()),
            required_disclaimer: f_cfg.required_disclaimer.clone(),
            source_url: f_cfg.url.clone(),
            host_provider: f_cfg.host_provider.clone(),
            public_comment_url: agency_cfg.and_then(|a| a.public_comment_url.clone()),
            public_comment_label: agency_cfg.and_then(|a| a.public_comment_label.clone()),
            rider_advocacy_url: agency_cfg.and_then(|a| a.rider_advocacy_url.clone()),
            rider_advocacy_label: agency_cfg.and_then(|a| a.rider_advocacy_label.clone()),
            feed_kind: f_cfg.feed_kind.clone(),
            coverage: f_cfg.coverage.clone(),
            modes: prep.modes.clone(),
            station_count: bundle.agency.station_count,
            stop_count: sh.stops.len(),
            route_count: prep.route_count,
            weekday_trip_count: sh.weekday.len(),
            trip_count: sh.weekday.len() + sh.saturday.len() + sh.sunday.len(),
            featured_corridor_count: featured_corridors_by_feed
                .get(f_cfg.id.as_str())
                .copied()
                .unwrap_or(0),
            grade_distribution: bundle.agency.station_distribution.clone(),
            rep_dates: sh.dates.clone(),
            calendar_end_date: sh.calendar_end_date.clone(),
            health: prep.health.clone(),
        });
    }

    let agencies_curated = Vec::new();
    let agencies_regions = build_region_entries(
        &config.region_meta,
        sorted_feeds,
        stations_by_region,
        entity_registry,
    );
    let metro_count = agencies_regions
        .iter()
        .filter(|r| r.feed_count > 0 && !r.id.is_national())
        .count();

    let agencies_dir = AgenciesDirectoryOut {
        generated_at,
        spec_version: waitgrade_core::transfer_policy::SPEC_VERSION,
        disclaimer: PROJECT_DISCLAIMER_TEXT,
        totals: AgenciesTotalsOut {
            metro_count,
            feed_count: agencies_feeds.len(),
            curated_count: 0,
            station_count: registry.len(),
        },
        regions: agencies_regions,
        feeds: agencies_feeds,
        curated: agencies_curated,
    };

    Ok(AgencyAssemblyOutput {
        agencies_dir,
        feed_routes_map,
        report_bundles: merged_bundles,
        entity_index_agencies,
        entity_index_agency_aliases,
        entity_index_lines,
        entity_index_line_aliases,
    })
}

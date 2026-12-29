//! Append-only monotonicity verification, structured diffs, script-preserving
//! station name normalization, and atomic binary persistence for [`EntityRegistry`].

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use crate::registry::{AliasNamespace, EntityAlias, EntityKind, EntityRegistry, RegistryRecord};

#[derive(Clone, Debug, Default)]
pub struct RegistryDiff {
    pub new_entities: Vec<RegistryRecord>,
    pub appended_aliases: Vec<(RegistryRecord, Vec<EntityAlias>)>,
}

#[inline]
pub fn is_unique_namespace(ns: AliasNamespace) -> bool {
    matches!(
        ns,
        AliasNamespace::GtfsStop
            | AliasNamespace::GtfsFeed
            | AliasNamespace::GtfsLine
            | AliasNamespace::UnlocodeStation
            | AliasNamespace::Unlocode
            | AliasNamespace::LegacySlug
            | AliasNamespace::WofId
    )
}

pub(crate) fn normalize_alias_key(ns: AliasNamespace, value: &str) -> String {
    match ns {
        AliasNamespace::GtfsStop | AliasNamespace::DisplayName => value.trim().to_string(),
        _ => value.trim().to_ascii_lowercase(),
    }
}

/// Normalizes a station name for spatial reconciliation while preserving CJK and other scripts.
///
/// Folds Latin diacritics and full-width ASCII, lowercases Unicode letters, and collapses
/// punctuation/whitespace runs into single spaces without stripping non-ASCII scripts.
pub fn normalize_station_name_for_match(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut prev_space = true;
    for raw_ch in name.chars() {
        let ch = match raw_ch {
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(raw_ch as u32 - 0xFEE0).unwrap_or(raw_ch),
            '\u{3000}' => ' ',
            other => other,
        };
        if let Some(folded) = waitgrade_core::tiers::fold_latin_diacritic(ch) {
            out.push_str(folded);
            prev_space = false;
            continue;
        }
        for lc in ch.to_lowercase() {
            if let Some(folded) = waitgrade_core::tiers::fold_latin_diacritic(lc) {
                out.push_str(folded);
                prev_space = false;
            } else if lc.is_alphanumeric() {
                out.push(lc);
                prev_space = false;
            } else if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn resolve_merge_chain<'a>(
    registry: &'a EntityRegistry,
    start_id: &'a str,
    start_kind: EntityKind,
) -> Result<Vec<&'a str>, String> {
    let mut chain = vec![start_id];
    let mut visited = HashSet::new();
    visited.insert(start_id);
    let mut current_id = start_id;
    while let Some(target_id) = registry
        .record(current_id)
        .and_then(|r| r.merged_into.as_deref())
    {
        if !visited.insert(target_id) {
            return Err(format!(
                "monotonicity violation: merge cycle detected involving entity {target_id}"
            ));
        }
        let Some(target_rec) = registry.record(target_id) else {
            return Err(format!(
                "monotonicity violation: entity {current_id} mergedInto missing target {target_id}"
            ));
        };
        if target_rec.kind != start_kind {
            return Err(format!(
                "monotonicity violation: cross-kind merge from {:?} entity {current_id} to {:?} entity {target_id}",
                start_kind, target_rec.kind
            ));
        }
        chain.push(target_id);
        current_id = target_id;
    }
    Ok(chain)
}

/// Enforces strict append-only monotonicity between `baseline` and `updated`:
/// 1. Every `(id, kind)` present in `baseline` must exist with the same `kind` in `updated`.
/// 2. `merged_into` is append-only: active -> merged is allowed, but retargeting or clearing is rejected.
/// 3. Merge pointers must stay within the same `EntityKind`, target an existing record, and be acyclic.
/// 4. Every `(namespace, value)` alias attached to `id` in `baseline` must remain on `id` or (when
///    `id` is merged) migrate onto a record along its `merged_into` survivor chain.
/// 5. Zero `(namespace, value)` collisions across distinct entities of the same kind in `updated`
///    for unique namespaces (`gtfs_stop`, `gtfs_feed`, `gtfs_line`, `unlocode_station`,
///    `unlocode`, `legacy_slug`, `wof_id`).
pub fn verify_monotonic_extension(
    baseline: &EntityRegistry,
    updated: &EntityRegistry,
) -> Result<(), String> {
    for rec in updated.records() {
        resolve_merge_chain(updated, &rec.id, rec.kind)?;
    }

    for base_rec in baseline.records() {
        let id = base_rec.id.as_str();
        let Some(next_rec) = updated.record(id) else {
            return Err(format!(
                "monotonicity violation: {:?} entity {} ({:?}) was dropped",
                base_rec.kind, id, base_rec.name
            ));
        };
        if next_rec.kind != base_rec.kind {
            return Err(format!(
                "monotonicity violation: entity {} changed kind from {:?} to {:?}",
                id, base_rec.kind, next_rec.kind
            ));
        }
        match (
            base_rec.merged_into.as_deref(),
            next_rec.merged_into.as_deref(),
        ) {
            (Some(prev_target), None) => {
                return Err(format!(
                    "monotonicity violation: entity {id} cleared mergedInto (was {prev_target})"
                ));
            }
            (Some(prev_target), Some(next_target)) if prev_target != next_target => {
                return Err(format!(
                    "monotonicity violation: entity {id} retargeted mergedInto from {prev_target} to {next_target}"
                ));
            }
            _ => {}
        }

        let chain = resolve_merge_chain(updated, id, next_rec.kind)?;
        let allowed_aliases: HashSet<(AliasNamespace, &str)> = chain
            .iter()
            .filter_map(|cid| updated.record(cid))
            .flat_map(|r| r.aliases.iter().map(|a| (a.namespace, a.value.as_str())))
            .collect();
        for al in &base_rec.aliases {
            if !allowed_aliases.contains(&(al.namespace, al.value.as_str())) {
                return Err(format!(
                    "monotonicity violation: alias ({:?}, {:?}) dropped or reassigned from {:?} entity {}",
                    al.namespace, al.value, base_rec.kind, id
                ));
            }
        }
    }

    let mut seen_unique = HashMap::<(EntityKind, AliasNamespace, String), &str>::new();
    for rec in updated.records() {
        let id = rec.id.as_str();
        for al in &rec.aliases {
            if !is_unique_namespace(al.namespace) {
                continue;
            }
            let key = (
                rec.kind,
                al.namespace,
                normalize_alias_key(al.namespace, &al.value),
            );
            if let Some(prev_id) = seen_unique.insert(key, id) {
                if prev_id != id {
                    return Err(format!(
                        "monotonicity violation: alias collision for {:?} ({:?}, {:?}) between {} and {}",
                        rec.kind, al.namespace, al.value, prev_id, id
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Validates monotonicity and computes newly minted entities and newly appended aliases.
pub fn diff_registries(
    baseline: &EntityRegistry,
    next: &EntityRegistry,
) -> Result<RegistryDiff, String> {
    verify_monotonic_extension(baseline, next)?;
    let mut new_entities = Vec::new();
    let mut appended_aliases = Vec::new();

    for next_rec in next.records() {
        match baseline.record(&next_rec.id) {
            None => new_entities.push(next_rec.clone()),
            Some(base_rec) => {
                let base_set: HashSet<(AliasNamespace, &str)> = base_rec
                    .aliases
                    .iter()
                    .map(|a| (a.namespace, a.value.as_str()))
                    .collect();
                let mut added: Vec<EntityAlias> = next_rec
                    .aliases
                    .iter()
                    .filter(|a| !base_set.contains(&(a.namespace, a.value.as_str())))
                    .cloned()
                    .collect();
                added.sort();
                added.dedup();
                if !added.is_empty() {
                    appended_aliases.push((next_rec.clone(), added));
                }
            }
        }
    }
    new_entities.sort_by(|a, b| (a.kind, &a.id).cmp(&(b.kind, &b.id)));
    appended_aliases.sort_by(|(a, _), (b, _)| (a.kind, &a.id).cmp(&(b.kind, &b.id)));
    Ok(RegistryDiff {
        new_entities,
        appended_aliases,
    })
}

/// Atomically writes `bytes` to `path` via a sibling temp file + rename.
pub fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
        }
    }
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("registry.capnp.bin");
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}", std::process::id()));
    fs::write(&tmp_path, bytes).map_err(|e| format!("write temp {}: {e}", tmp_path.display()))?;
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("rename {} -> {}: {e}", tmp_path.display(), path.display())
    })
}

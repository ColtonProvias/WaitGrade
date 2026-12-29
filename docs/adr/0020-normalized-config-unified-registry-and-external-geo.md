# 0020. Normalized config, unified R2 registry, and external geo

Status: Accepted · Date: 2026-12-29

Supersedes [ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md).

## TL;DR

- Move metro and agency canonical UUID ownership into append-only R2
  `v1/registry.capnp.bin` with additive `mergedInto` tombstones, eliminating
  `config/registry/` and keeping zero minted UUIDs in Git.
- Consolidate the 5 multi-feed `operatorGroup` clusters (12 feeds) into shared
  `EntityKind::Agency` records (53 feeds to 46 agencies) with explicit
  `feed.agency` foreign keys and permanent `301` redirects for retired UUIDs.
- Externalize bulk geo data (`config/geo/places.tsv`, `cityLocodeMap`) into
  build-time Who's On First (CC0/CC-BY) boundaries and gazetteer artifacts
  cached outside Git, shrinking `config/` to ~7,000 lines of pure editorial CUE.

## Context

- `config/` holds 84 files (878 KB, 20,734 lines) mixing four lifecycles:
  - Bulk external geo: `config/geo/places.tsv` (581 KB, 9,215 rows, CC-BY-4.0
    GeoNames + Census ZCTA) is the only third-party bulk dataset left in Git.
    - `scripts/build-geo-gazetteer.ts` hides ~77 curated places in TypeScript
      and would silently overwrite the 66 hand-stubbed EU/JP rows.
  - Hand-maintained UN/LOCODE table: `cityLocodeMap` in `config/config.cue:23`
    to `:328` holds 304 entries (91% of a 500-line-capped file) with 21
    mismatches against `places.tsv`, though `location_registry.rs:121-218`
    already mints Location UUIDv4s and retains `unlocode` aliases.
  - Duplicated registry wrappers: `config/registry/metros.cue` (184 lines) and
    `config/registry/agencies.cue` (852 lines) duplicate `regionMeta` and
    `feeds/*.cue` except for 68 canonical `id`s (already drifting on
    `de-fernverkehr` and `fr-sncf`).
  - Overloaded regions and feeds: `config/regions/` (4,918 lines) carries
    130/288 single-feed crosswalks and 244 `stopCities` overlaps;
    `config/feeds/` carries 903 `stopCities` entries (999 lines) and 271 lines
    of derivable or duplicated fields (`id`, `file`, `defaultLocode`,
    `termsUrl`, `licenseName`, `attribution`).
  - Dead schema and coarse CI: `config/curated/curated.cue` has 0 entries yet
    retains ~190 lines of schema/validation;
    `scripts/check-prod-code-changes.ts` (`:25`, `:47`) forces a Worker deploy
    on any `config/` edit even though Astro and the Worker never read `config/`.
- Five `operatorGroup` clusters span 12 feeds (`la-metro`, `mdot-mta`, `mta`,
  `metrolinx`, `septa`), duplicating operator identity as separate agencies
  under `config/validate.cue:383-396`.
- `src/core/region-meta.json` hand-mirrors `config/config.cue:5-21`.

## Options considered

- Registry ownership:
  - Unified R2 `v1/registry.capnp.bin` (chosen): zero minted UUIDs in Git,
    uniform lifecycle for all five entity kinds, scales to 1,000+ agencies,
    matches
    [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md) and
    [ADR 0017](0017-build-time-wasm-binary-and-source-only-git.md).
  - Inline `entityId` field in CUE: keeps IDs in Git diffs and avoids R2
    bootstrap, but leaves minted UUIDs in source control and complicates
    multi-feed operator consolidation.
- Global spatial city assignment:
  - Who's On First (CC0/CC-BY) polygons with existing `rstar` + ray-casting
    (chosen): global coverage, permissive licensing, exact municipal
    containment, zero new Rust crates
    ([ADR 0015](0015-anti-nih-and-drift-guardrails.md)).
  - GeoNames/Census centroids only: inaccurate near municipal borders and
    requires heavy `stopCities` overrides as bus feeds scale.
  - Overture Maps divisions: ODbL share-alike risk for derived datasets.

## Decision

- Unify all five entity kinds in R2 `v1/registry.capnp.bin`:
  - Remove the kind filter in `tools/gtfs-compiler/src/registry.rs:135-146` and
    `:286-291` so `metro`, `agency`, `line`, `station`, and `location` live in
    `v1/registry.capnp.bin`.
  - Extend `schemas/registry.capnp` additively with `mergedInto @8 :Data;`
    (16-byte survivor UUIDv4 when tombstoned) and `AliasNamespace.wofId @9;`.
  - Update `tools/gtfs-compiler/src/registry_guard.rs:78-134` so `mergedInto`
    is append-only (no cycles, same `EntityKind`), baseline records are never
    dropped, and baseline aliases of a merged record may migrate onto its
    survivor while global unique-namespace checks remain enforced.
  - Seed the 15 metros, 46 consolidated agencies, and 7 retired per-feed agency
    UUIDs (pointing via `mergedInto` to their survivors) into live R2 before
    deleting `config/registry/` and `config/schema/registry.cue`, with
    `scripts/publish-r2.ts` archiving the pre-cutover file under
    `v1/registry-history/`.
  - Offline PR CI continues to mint deterministic synthetic UUIDs via
    `scripts/build-synthetic-fixtures.ts`
    ([ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)).
- Normalize CUE configuration into focused editorial tables:
  - `config/config.cue`: retain `targetDate`, `regionMeta`,
    `countryFallbackCities`, and country rollup rules; retire `cityLocodeMap`.
  - `config/agencies/<region>.cue`: declare the 46 consolidated agencies with
    shared display name, URLs, and civic links
    ([ADR 0001](0001-advocacy-links.md)); each `#FeedConfig` sets an explicit
    `feed.agency` foreign key, removing `operatorGroup` and agency/civic
    duplication.
  - `config/feeds/<feedId>.cue`: keep ingestion/shaping fields only; remove
    derivable or duplicated `id`, `file`, `defaultLocode`, `termsUrl`,
    `licenseName`, `attribution`, and unused `stopLocodes`.
  - `config/regions/<region>.cue`: restrict `crosswalks` to true multi-feed
    station merges, move `japan.cue`'s 3 intra-feed merges into
    `toei-rail.cue:stopMerges`, add compact `stationOverrides` and
    `{feed, stop}` references for `featuredTrips`, make `crosswalk.city` an
    optional override, and drop the repeated inner `region` field.
  - Keep `config/transfers/transfers.cue` including active `blocked`,
    `transferType`, and `guaranteed` fields
    (`tools/gtfs-compiler/src/assemble_transfers.rs:129-208`).
  - Delete empty `config/curated/` and its ~190 lines of dead schema/validation.
- Externalize bulk geo and switch to polygon-backed spatial assignment:
  - Untrack `config/geo/places.tsv` and remove it from
    `scripts/check-tracked-data.ts:60-67`.
  - Move the ~77 curated places from `scripts/build-geo-gazetteer.ts` and the
    66 EU/JP entries into first-party `config/geo/curated-places.cue`.
  - Build `.cache/geo/{places.tsv,admin-boundaries.json}` at refresh/compile
    time from per-country Who's On First (CC0/CC-BY) locality/borough polygons
    and postal/Census inputs for configured `regionMeta[*].country` values,
    cached in R2 `geo-cache/` and `actions/cache`.
  - Perform point-in-polygon assignment in
    `tools/gtfs-compiler/src/city_assignment.rs` using existing `rstar` plus a
    small ray-casting helper (no new Rust crates per
    [ADR 0015](0015-anti-nih-and-drift-guardrails.md)), sharing the primitive
    with [ADR 0018](0018-metro-geography-and-region-split.md) GHS-FUA polygons.
  - Reconcile Location UUIDs in `location_registry.rs` by `WofId`, then
    `LegacySlug`, then `DisplayName`; preserve all 304 existing `unlocode`
    aliases inside `v1/registry.capnp.bin`.
  - Shrink `stopCities` across feeds to genuine override exceptions and record
    Who's On First attribution in `THIRD_PARTY_NOTICES.md`.
- Harmonize with proposed ADRs 0018 and 0019 (`#419`–`#425`):
  - Keep `scope` and `fua` on `#RegionMeta`, `mdbSourceIds` on `#FeedConfig`,
    and place `onestopOperatorIds` on `#AgencyConfig`.
  - Mint new metro UUIDs (`tokyo`, `paris`, `berlin`) directly in
    `v1/registry.capnp.bin` instead of `config/registry/metros.cue`.
  - Point `#425` uncovered-place reporting at the externalized gazetteer
    artifact rather than a Git-tracked TSV.
  - Generate or verify `src/core/region-meta.json` directly from CUE.
- Decouple CI and deploy triggers:
  - Split `scripts/check-prod-code-changes.ts` so data-only `config/` edits set
    `reassemble_required` without forcing `code_changed` Worker deploys.
  - Decouple `tools/gtfs-compiler/tests/geo_postal_index.rs` and
    `registry_reconciliation.rs` to synthetic fixtures in PR CI.

## Consequences

- Good: removes ~13,000–13,600 lines (~63–66% of lines, ~72%+ of bytes) from
  `config/` and eliminates all third-party bulk geo data and minted UUIDs from
  Git.
- Good: aligns WaitGrade's `/agency/<uuid>` model with real-world operators
  and [ADR 0019](0019-external-catalog-coverage-denominator.md)'s denominator.
- Good: polygon-backed spatial city assignment scales globally to dense bus
  feeds without growing `config/config.cue` or `stopCities`.
- Good: `mergedInto` tombstones generalize permanent `301` redirects across
  agencies, stations, lines, locations, and metros
  ([ADR 0010](0010-two-layer-transit-id-architecture.md)).
- Bad: metro and agency IDs move out of plain-text Git diffs into binary R2
  state, requiring `gtfs-compiler inspect-registry` / `diff-registry` for
  inspection and a careful one-time pre-cutover R2 seed.
- Bad: live refresh builds depend on cached/fetched Who's On First archives
  (mitigated by R2 `geo-cache/` and `actions/cache`).

## Links

- [ADR 0001](0001-advocacy-links.md)
- [ADR 0004](0004-search-indexing-curated-trips.md)
- [ADR 0005](0005-nearby-lookup-straight-line-to-osm.md)
- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [ADR 0009](0009-station-index-partitioned-r2-json.md)
- [ADR 0010](0010-two-layer-transit-id-architecture.md)
- [ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md)
- [ADR 0013](0013-transfer-realism-direct-dominance-and-reserved-rail.md)
- [ADR 0015](0015-anti-nih-and-drift-guardrails.md)
- [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)
- [ADR 0017](0017-build-time-wasm-binary-and-source-only-git.md)
- [ADR 0018](0018-metro-geography-and-region-split.md)
- [ADR 0019](0019-external-catalog-coverage-denominator.md)
- [Config normalization design doc](../design/config-normalization.md)

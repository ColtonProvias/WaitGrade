# Config Normalization, Unified Registry, and External Geo

## TL;DR

- Normalize `config/` into focused editorial CUE tables (~7,000 lines, zero
  bulk geo files, zero minted UUIDs), shrinking `config/` by ~63–66% in lines.
- Unify all five entity kinds (`metro`, `agency`, `line`, `station`, `location`)
  in R2 `v1/registry.capnp.bin` with additive `mergedInto` tombstones, grouping
  5 multi-feed operators (53 feeds to 46 agencies) without breaking old URLs.
- Externalize `config/geo/places.tsv` and `cityLocodeMap` in favor of build-time
  Who's On First (CC0/CC-BY) boundaries and gazetteer artifacts cached in R2.

## Architecture

- Normalized CUE source layout (strict separation by entity ownership):
  - `config/config.cue`: `targetDate`, `regionMeta`, `countryFallbackCities`,
    and country rollup rules; `cityLocodeMap` is removed.
  - `config/agencies/<region>.cue`: 46 consolidated operator records holding
    shared name, canonical URLs, civic links, and optional `onestopOperatorIds`.
  - `config/feeds/<feedId>.cue`: ingestion, schedule-shaping, `mdbSourceIds`,
    and an explicit `agency` foreign key; removes `operatorGroup`, `id`, `file`,
    `defaultLocode`, `termsUrl`, `licenseName`, `attribution`, `stopLocodes`.
  - `config/regions/<region>.cue`: true multi-feed intermodal `crosswalks`,
    compact `stationOverrides` (`isFeatured`, `shortName`, `subtitle`), and
    `featuredTrips` referencing `{feed, stop}` or crosswalk codes.
  - `config/transfers/transfers.cue`: retains all 25 manual overrides including
    active `blocked`, `transferType`, and `guaranteed` fields.
  - `config/geo/curated-places.cue`: ~143 first-party curated neighborhoods,
    airports, and international places extracted from `build-geo-gazetteer.ts`
    and the EU/JP rows of `places.tsv`.
  - Deleted surfaces: `config/registry/`, `config/schema/registry.cue`,
    `config/geo/places.tsv`, and empty `config/curated/`.
- Unified R2 entity registry (`v1/registry.capnp.bin`):
  - Owns `metro`, `agency`, `line`, `station`, and `location` records using
    existing Cap'n Proto tooling and `v1/registry-history/` backups.
  - Additive `mergedInto @8 :Data` marks tombstoned records pointing to a
    surviving entity of the same `EntityKind` so retired UUIDs stay immutable
    and emit HTTP `301` redirects via `entity-index.json` and `ids/*.json`.
  - Additive `AliasNamespace.wofId @9` keys Location entities globally without
    depending on hand-maintained UN/LOCODE tables.
- Global build-time geo pipeline:
  - Per-country Who's On First (CC0/CC-BY) locality/borough polygons plus
    Census/postal datasets are fetched for `regionMeta[*].country` into
    `.cache/geo/` and backed by R2 `geo-cache/` and `actions/cache`.
  - `tools/gtfs-compiler/src/city_assignment.rs` resolves stop cities with
    existing `rstar` AABB prefiltering plus a ~35-line ray-casting helper
    (reused with ADR 0018 GHS-FUA polygons; zero new Rust crates).
- CI and deploy separation:
  - `scripts/check-prod-code-changes.ts` distinguishes data-only `config/`
    edits (`reassemble_required`) from runtime code changes (`code_changed`).

## Data Flow

- Offline PR CI (zero network, zero R2):
  - `scripts/build-synthetic-fixtures.ts` generates synthetic `exported-config`,
    `places.tsv`, and `admin-boundaries.json` under `.cache/synthetic-gtfs/`.
  - `gtfs-compiler compile` and `assemble` mint deterministic synthetic UUIDs
    for all five entity kinds and emit synthetic `public/data/v1/` artifacts.
  - `geo_postal_index.rs` and `registry_reconciliation.rs` read synthetic
    fixtures instead of repo `config/geo/places.tsv` or `config/registry/`.
- Live GTFS refresh and publish (`refresh-gtfs.yml`):
  - `scripts/pull-baseline-snapshots.ts` pulls baseline `v1/registry.capnp.bin`
    from R2 (fail-loud if missing).
  - Geo step restores or rebuilds
    `.cache/geo/{places.tsv,admin-boundaries.json}`
    from R2 `geo-cache/` / `actions/cache` plus `config/geo/curated-places.cue`.
  - `gtfs-compiler compile-feed` compiles changed feed shards using normalized
    `exportedConfig` (`config/export.cue`).
  - `gtfs-compiler assemble` runs `rstar` point-in-polygon city assignment,
    reconciles metros/agencies/lines/stations/locations monotonically against
    baseline `v1/registry.capnp.bin`, aggregates agency reports across
    constituent feeds, and emits `public/data/v1/`.
  - `scripts/publish-r2.ts` archives the prior registry under
    `v1/registry-history/` and swaps pointers atomically.
- Edge Worker runtime (zero `config/` reads):
  - Resolves `/agency/<old-uuid>` and `/agency/<feed-slug>` via
    `entity-index.json` and `ids/*.json` `agencyAliases` to `301` redirects
    pointing to `/agency/<survivor-uuid>`.
  - Serves unified multi-feed `/agency/<uuid>`, `/api/v1/agency/<id>`, and
    2-arg `/line/<agencyUuid>/<lineSlug>` by probing constituent `feedIds`.
  - Continues serving `/location/<unlocode>` and `/station/<legacy-code>` `301`
    redirects from preserved aliases in `v1/registry.capnp.bin`.

## File/Interface Contracts

- `schemas/registry.capnp`:
  - `RegistryEntry.mergedInto @8 :Data;` (0 bytes = active; 16 bytes = merged)
  - `AliasNamespace.wofId @9;`
- `crates/waitgrade-core/src/registry_io.rs`:
  - Reads and writes `mergedInto` and `wofId` while preserving backward reads
    of existing v1 registry binaries.
- `tools/gtfs-compiler/src/registry.rs`:
  - Remove the `Metro`/`Agency` rejection filter in `load_from_config_and_bin`
    (`:135-146`) and write filter in `to_capnp_bytes` (`:286-291`).
- `tools/gtfs-compiler/src/registry_guard.rs`:
  - `verify_monotonic_extension`: disallow dropping baseline IDs, disallow
    retargeting/clearing `mergedInto`, forbid cycles/cross-kind merges, allow
    aliases of a newly merged record to migrate onto its `mergedInto` survivor,
    and keep global unique-namespace checks active.
- `crates/waitgrade-core/src/line_eval_types.rs` and
  `src/core/{types.ts,snapshot-schemas.ts}`:
  - `AgencyReportSnapshot`: `feedIds: string[]`, per-line `feedId: string`, and
    merged `health`/`dates` summaries (regenerated via `npm run ts:gen`).
- `tools/gtfs-compiler/src/`:
  `config.rs`, `assemble.rs`, `assemble_output.rs`, `id_buckets.rs`
  - `FeedDataConfig.agency: String` replaces `operatorGroup`;
    `LoadedDataConfig.agencies: Vec<AgencyDataConfig>` replaces
    `registry_metros`/`registry_agencies`.
  - `assemble.rs:3221-3359` groups feeds by resolved `agency_entity_id` before
    evaluating and writing `agencies/{entity_id}.json` (prevents parallel
    overwrite collisions).
  - `EntityIndexAgencyEntryOut.feed_ids: Vec<String>`; `id_buckets.rs` indexes
    every constituent feed slug and retired agency UUID into `agencyAliases`.
- `src/data/`:
  `edge-aliases.ts`, `edge-id-storage.ts`, `edge-lookup-context.ts`, `edge.ts`
  - `ResolvedAgencyEntity.feedIds: string[]` replaces single `feedId`.
  - `resolveEdgeLine` probes all `resolvedAgency.feedIds` for 2-arg
    `/line/<agencyUuid>/<lineSlug>`.
  - `resolveOrEvaluateRawOdEdge` resolves across constituent `feedIds`.
- `src/pages/`:
  `agency/[feedId].astro`, `api/v1/agency/[feedId].ts`, `api/v1/stations.ts`,
  `sitemap.xml.ts`
  - Match stations by any constituent `feedId`, aggregate civic links and
    health across feeds, accept grouped agency IDs in `?agency=`, and
    deduplicate `sitemap.xml` agency reads.
- `src/islands/{AgencyReportView.tsx,AgenciesDirectory.tsx}` and
  `src/core/{entity-links.ts,export.ts}`:
  - Group directory rows by canonical agency entity, handle multi-feed
    CSV/Explore links, and prefer `entry.feedId === opNorm` before `agencyId`
    fallback on `lineSlug` collisions in `resolveStationLineEntityId`.
- `config/schema/schema.cue`, `config/export.cue`, `config/validate.cue`,
  `config/validate_feeds.cue`:
  - Add `#AgencyConfig` and `#StationOverride`; allow `{feed, stop}` refs in
    `featuredTrips`; remove `#Curated*`, `cityLocodeMap`, and `registry`
    bijection rules; validate `feed.agency` foreign key and unique FUA IDs.
- `src/core/region-meta.json`:
  - Projected/verified directly from `cue export ./config -e exportedConfig`.
- `scripts/build-geo-gazetteer.ts` (split under 500 lines):
  - Consumes `config/geo/curated-places.cue` and per-country WOF + postal
    archives to emit `.cache/geo/{places.tsv,admin-boundaries.json}`.
- `tools/gtfs-compiler/src/`:
  `city_assignment.rs`, `location_registry.rs`, `crosswalk_match.rs`
  - `city_assignment.rs`: `rstar` + ray-casting PiP lookup against
    `admin-boundaries.json`, falling back to `places.tsv` and `stopCities`.
  - `location_registry.rs`: reconcile by `WofId`, then `LegacySlug`, then
    `DisplayName`; keep `cityLocodeMap` optional/empty once retired.
- `scripts/`:
  `load-config.ts`, `compile-gtfs.ts`, `refresh-feeds.ts`,
  `check-tracked-data.ts`, `check-prod-code-changes.ts`, `verify-build-data.ts`
  - Point `--places` and `--boundaries` at `.cache/geo/`; drop
    `config/geo/places.tsv` from `TRACKED_DATA_PROVENANCE`; assert
    `ag.feedIds.includes(fid)` in `verify-build-data.ts`; classify data-only
    config edits as `reassemble_required` without `code_changed`.

## Trade-offs

- Unified R2 registry vs inline CUE IDs:
  - Trades plain-text Git diffs of metro/agency UUIDs for zero minted UUIDs in
    Git, uniform five-kind lifecycle, and clean operator merges via
    `mergedInto`. Mitigated by `inspect-registry`, `diff-registry`, and
    immutable `v1/registry-history/` backups.
- Who's On First (CC0/CC-BY) polygons vs GeoNames centroids vs Overture ODbL:
  - Avoids GeoNames border drift and Overture ODbL share-alike risk, while
    requiring build-time archive fetching cached in R2 `geo-cache/`.
- `rstar` + ray-casting helper vs `geo` crate:
  - Keeps Rust compile footprint minimal and honors ADR 0015 while reusing the
    exact same containment helper for ADR 0018 GHS-FUA polygons.
- Keeping `transfer.{blocked,transferType,guaranteed}` vs deleting `curated/`:
  - `transfer.*` fields are actively enforced in `assemble_transfers.rs:129-208`
    and stay intact; `config/curated/` has 0 entries and is safely deleted.
- One-time R2 seed sequencing risk:
  - Live `v1/registry.capnp.bin` currently holds zero metros/agencies; seeding
    must succeed and archive to `v1/registry-history/` before deleting
    `config/registry/`. Rollback restores the archived binary.

## Verification

- Automated checks:
  - `npm run config:vet` and `npm run lint:data` (confirming `places.tsv` is
    untracked and removed from `TRACKED_DATA_PROVENANCE`).
  - `npm run ts:gen` (zero drift on `src/core/generated/`),
    `npm run build:wasm`, `npm run lint:rs`, and `cargo test --workspace`.
  - `npm run verify:fast -- -k --skip unit` and `npm test -- --maxWorkers=2`.
  - `npm run lint:md`, `npm run lint:sizes`, `npm run lint:knip`, and
    `npm run verify:build`.
- Functional verification:
  - Pre-cutover vs post-cutover `diff-registry`: zero dropped UUIDs, zero
    dropped aliases, exactly 15 metros, 46 active agencies, and 7 `mergedInto`
    agency tombstones pointing to their surviving operator UUIDs.
  - Live `city_assignment` diff report across all 53 feeds before deleting
    `cityLocodeMap` and trimming `stopCities`: review every changed stop city
    and preserve any legitimate exception in `stopCities`.
  - `npm run verify:e2e` including `tests/e2e/verify_entity_routes.py` checking
    HTTP `301` redirects for all 7 retired agency UUIDs, constituent feed slugs
    (e.g., `/agency/lirr` to MTA), legacy station codes, and UN/LOCODE URLs.

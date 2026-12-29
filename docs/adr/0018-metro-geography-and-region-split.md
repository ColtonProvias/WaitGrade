# 0018. Metro geography and region split

Status: Proposed · Date: 2026-12-28

## TL;DR

- A metro is a union of one or more GHSL-OECD Functional Urban Areas (GHS-FUA
  R2019A), keyed by FUA ID.
- Each region declares `scope: "metro" | "national"`. Metro-scoped feeds leave
  the national regions for new metros.
- `metroCount` counts only metro-scoped regions with feeds, which fixes the
  "metros" total reported in #222.

## Context

- A region id is the only notion of "metro" today:
  - labels live in `regionMeta` (`config/config.cue:5-21`)
  - entity IDs are minted in `v1/registry.capnp.bin` (ADR 0020)
  - no region has any geography (`config/schema/schema.cue:75-79`, `:198-202`)
- Five of the 15 regions are not metros: `national`, `japan`, `switzerland`,
  `france`, `germany`.
  - They mix intercity feeds (`fr-sncf`, `de-fernverkehr`, `ch-sbb`) with metro
    feeds (`fr-idfm`, `de-vbb`, `toei-rail`).
- `metroCount` excludes only `national`
  (`tools/gtfs-compiler/src/assemble.rs:3618-3621`, `config.rs:23`).
  - So `/about` counts Japan, CH, FR, and DE as metros (#222).
- Region special cases are hardcoded by slug, tracked in #390:
  - `src/data/near.ts:238`
  - `src/core/feed-routing.ts:32`
  - `src/islands/AgencyReportView.tsx:260`
  - `src/islands/client-index.ts:423`
  - `src/pages/api/v1/stations.ts:94`
- Per-metro coverage needs a metro polygon so catalog feeds can be assigned to a
  metro.
  - The denominator is decided in [ADR
    0019](0019-external-catalog-coverage-denominator.md).
- The polygon source must be global, keyed, openly reusable, and uniform across
  countries.
  - The user chose global coverage from day one.
- Candidates considered:
  - GHS-UCDB R2024A urban centres: global, 2025 boundaries, but dense cores
    only.
    - Commuter rail suburbs fall outside.
  - Census CBSA/UACE and StatCan CMA: authoritative, but national only, with
    incompatible definitions.
  - OECD FUAs: commuting-based, but cover OECD members only.
  - GHS-FUA R2019A: global commuting zones around urban centres of 50k+ people,
    from the same OECD/EU method.
    - Reuse is allowed with acknowledgment under the EC reuse notice.

## Decision

- Metro geography comes from GHS-FUA R2019A:
  - Each metro lists one or more FUA IDs.
  - The union of those FUAs is the metro polygon. For example, `bay-area` spans
    the SF and San Jose FUAs, and `dc-baltimore` spans two FUAs.
  - Polygons are fetched at build time and cached privately, never committed
    (AGENTS.md "Data & licensing", [ADR
    0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)).
  - Git stores only FUA IDs. The acknowledgment goes in `THIRD_PARTY_NOTICES.md`
    and on public coverage surfaces.
  - National codes (CBSA, UACE, CMA) are optional crosswalk keys, used only for
    [ADR 0019](0019-external-catalog-coverage-denominator.md) cross-checks.
- Regions declare a scope:
  - Add `scope: "metro" | "national"` to `#RegionMeta`
    (`config/schema/schema.cue:75-79`).
  - Add `fua: [...string]` to `#RegionMeta`. It is required and non-empty when
    `scope` is `metro`, and forbidden when `scope` is `national`.
  - `config/validate.cue` checks that each FUA ID belongs to at most one metro.
  - Registry entries keep `kind: "metro"` in `v1/registry.capnp.bin`.
    No new entity kind is added, and existing IDs stay stable ([ADR
    0010](0010-two-layer-transit-id-architecture.md)).
- How a WaitGrade feed gets its single home region and scope:
  - This is separate from catalog-agency membership in a metro denominator,
    which is owned by [ADR 0019](0019-external-catalog-coverage-denominator.md).
  - A feed is metro-scoped if a majority of its stops fall inside one metro
    polygon.
  - Otherwise it is national-scoped: intercity/long-distance service class,
    `reserved-intercity` transfer class, or stops spread across several metros.
  - Mirrors `isIntercityBackboneFeed` `transferClass`/`defaultServiceClass`
    criteria (`src/core/feed-routing.ts:33-35`); its `region` check (`:32`)
    moves to `scope`.
  - The compiler reports each feed whose CUE `region` disagrees with its
    assigned scope. It does not reassign feeds silently.
- Splitting the current national regions:
  - `toei-rail` moves from `japan` to a new `tokyo` metro.
  - `fr-idfm` moves from `france` to a new `paris` metro.
  - `de-vbb` moves from `germany` to a new `berlin` metro.
  - `amtrak`, `fr-sncf`, `de-fernverkehr`, and `ch-sbb` stay in `national`,
    `france`, `germany`, and `switzerland` with `scope: "national"`.
  - The new metros get minted UUIDs in `v1/registry.capnp.bin` ([ADR
    0020](0020-normalized-config-unified-registry-and-external-geo.md)). Old
    region IDs and `legacy_slug` aliases are kept, never reused or swapped.
  - Metro stations in `config/regions/{japan,france,germany}.cue` move to the
    new metro region files. Station entity IDs and URLs are unchanged ([ADR
    0012](0012-split-cue-and-r2-capnp-entity-registry.md)).
  - A national region with zero feeds stays in the registry and is hidden from
    directory totals.
- Counting:
  - `metroCount` counts regions with `scope: "metro"` and at least one feed.
  - A separate `nationalNetworkCount` counts national-scoped regions with at
    least one feed.
  - Both are emitted in `agencies.json` totals (`assemble.rs:1137-1142`).
    `/about` labels them separately (`src/pages/about.astro:39-54`).
- Hardcoded checks: each slug check listed in Context reads `scope` from region
  metadata instead, which closes the geography part of #390.
- Catalog join keys (needed by [ADR
  0019](0019-external-catalog-coverage-denominator.md)):
  - Add optional `mdbSourceIds: [...string]` to `#FeedConfig`
    (`config/schema/schema.cue:116`) and optional `onestopOperatorIds:
    [...string]` to `#AgencyConfig` (`config/schema/schema.cue:104`).
  - Today MDB IDs appear only inside mirror URLs, for example
    `config/feeds/ttc.cue:6`.
  - `config/validate.cue` checks key formats and that each (key, `mode`) pair
    belongs to at most one feed, so per-mode slices of one upstream feed can
    share a key.
- ADR 0006 guard: metro polygons come only from FUA IDs, never from WaitGrade's
  stops.
  - So dropping or quarantining a feed never shrinks a metro or its denominator
    ([ADR 0006](0006-anti-weaponization-constructive-framing.md)).

## Consequences

- Good: every metro has a reproducible, global boundary for assigning catalog
  feeds, as required by [ADR
  0019](0019-external-catalog-coverage-denominator.md).
- Good: `/about` totals become accurate (#222), and region logic stops depending
  on slugs (#390).
- Good: national rail stays visible without inflating the metro count or the
  per-metro coverage percentages.
- Bad: the GHS-FUA delineation dates from 2015, so fast-growing suburbs may fall
  outside a metro.
  - Upgrading to a newer GHSL FUA release needs a superseding ADR.
- Bad: three new metros mean region-file moves and registry additions. Changelog
  and redirect tests must confirm that no URL breaks.
- Bad: the build needs a cached external download. Offline PR CI uses a
  synthetic FUA fixture instead ([ADR
  0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)).

## Links

- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [ADR 0010](0010-two-layer-transit-id-architecture.md)
- [ADR 0012](0012-split-cue-and-r2-capnp-entity-registry.md)
- [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)
- [ADR 0019](0019-external-catalog-coverage-denominator.md)
- [ADR 0020](0020-normalized-config-unified-registry-and-external-geo.md)
- [GHS-FUA R2019A](https://human-settlement.emergency.copernicus.eu/ghs_fua.php)

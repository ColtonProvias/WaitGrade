# 0019. External catalog as the per-metro coverage denominator

Status: Proposed · Date: 2026-12-28

## TL;DR

- Per-metro coverage = graded agencies ÷ official, active, fixed-route
  agencies that the Mobility Database lists in that metro.
- Transitland Atlas crosswalks dedupe agencies; NTD GTFS weblinks are a US
  cross-check only, never the denominator.
- Catalogs are fetched at build time and never committed; license gating
  limits which feeds get added, never which agencies are counted.

## Context

- No denominator exists: `config/agencies/` lists only onboarded agencies,
  so "coverage" is either a raw count or 100%.
- `agencies.json` totals (`tools/gtfs-compiler/src/assemble.rs:1137-1155`)
  count WaitGrade's own feeds and stations, not what each metro runs.
- The chosen metric is a count (services or agencies, not ridership), global
  from day one, and shown publicly.
- Metro geography (polygon and key) comes from
  [ADR 0018](0018-metro-geography-and-region-split.md); this ADR decides what
  is counted inside it.
- WaitGrade feeds are per-mode or partial slices (`railOnly`, `frequentBuses`
  in `config/schema/schema.cue:104-157`), so one WaitGrade feed is not one
  catalog feed.
- Rollups must never reward removing service
  ([ADR 0006](0006-anti-weaponization-constructive-framing.md)).
- External data stays out of Git unless licensed for redistribution
  (`AGENTS.md` "Data & licensing";
  [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)).
- Prefer maintained external sources over in-house lists
  ([ADR 0015](0015-anti-nih-and-drift-guardrails.md)).

## Options considered

- [Mobility Database catalogs][mdb] (MDB): global, metadata CC0.
  - `feeds_v2.csv` bulk export with bbox, `status`, `is_official` per feed.
- [Transitland REST API][tl-plans]: rich, but the free tier is
  non-commercial only and needs a key.
- [Transitland Atlas][tl-xwalk]: CC-BY-4.0 DMFR files.
  - Operator records and ID crosswalks, including `us-ntd.csv`.
- [NTD GTFS Weblinks][ntd]: public domain, US only.
  - Has `ntd_id`, `mode`, `uace_code` per agency feed.
- Hand-curated `expectedAgencies` per metro in CUE: full control, but drifts
  and lets the denominator follow what WaitGrade ingests.

## Decision

- Denominator source: MDB catalog only.
  - Input: `feeds_v2.csv` GTFS Schedule rows; GTFS-RT and GBFS are ignored.
  - Feeds with `redirect` resolve to their target feed before counting.
- Agency dedupe: Transitland Atlas operator Onestop IDs.
  - MDB feed → Atlas feed via the MDB↔Transitland ID map.
  - Atlas feed → operator via Atlas `associated_feeds`.
  - Aggregate feeds expand to member operators; each operator counts once.
  - No Atlas match: one agency per GTFS `agency_id`, flagged `unmatched` in
    the build report.
- Counting unit: agency (deduplicated operator), not feed.
  - Feeds are packaging (aggregates, per-mode splits), so feed counts do not
    compare across metros.
  - Catalog feed count is shown beside the headline, never as the headline.
- Metro membership: a catalog agency is in a metro if ≥25% of its stops lie
  inside the ADR 0018 polygon.
  - Feed bbox is only a prefilter; stops come from the MDB-hosted latest
    dataset.
  - An agency counts in several metros only if each passes the threshold.
  - This differs from ADR 0018's majority-of-stops rule on purpose: 0018
    places each WaitGrade feed in one region; this rule finds every metro a
    catalog agency serves.
- Entry rules (checked when an agency first enters a metro's denominator):
  - `is_official` false, or `status` deprecated, inactive, or development.
  - No fixed-route service (demand-response or flex-only feeds).
  - Intercity or coach operators: below the 25% stop share in ≥3 metros.
  - Private employer or campus shuttles not open to the public.
  - Corrections only via a reviewed CUE list with a written reason, never
    keyed on ingest status.
- Service Loss retention (ADR 0006): the denominator never shrinks because
  service ended.
  - An agency already in the denominator that leaves the catalog, turns
    inactive or deprecated, or loses fixed-route service stays in it as a
    Service Loss entry.
  - Service Loss entries count as uncovered, are listed separately, and are
    emitted as Service Loss events
    (`docs/design/architecture-and-guardrails.md:250-254`).
  - Entries persist in R2 at `coverage-state/service-loss.json`, outside
    `v1/` and never pruned, like the `archive/` rule
    (`docs/design/architecture-and-guardrails.md:126-131`).
  - If that state is missing on a live build, coverage shows as unavailable;
    it never restarts from an empty list.
  - An entry retires only when the catalog names a successor agency that is
    itself in the denominator (`redirect.id` or Atlas operator merge).
  - The reviewed correction list may remove an entry only for a data error
    (wrong metro, duplicate, not public), never for a shutdown.
- Feed matching uses the catalog join keys from ADR 0018 ("Catalog join
  keys"); matching never uses names.
- Numerator: denominator agencies matched to ≥1 non-quarantined WaitGrade
  feed via `onestopOperatorIds` on `#AgencyConfig`, or via `mdbSourceIds` on
  `#FeedConfig` plus Atlas `associated_feeds`.
  - Two tiers, both shown: `full` (all the agency's fixed-route modes
    graded) and `partial` (some modes).
  - Quarantined feeds (`tools/gtfs-compiler/src/gtfs_quarantine.rs`) and
    failed fetches (`scripts/feed-state.ts:5-18`) do not count.
- ADR 0006 invariant: the denominator never reads WaitGrade's own config.
  - Removing or quarantining a feed can only lower or hold coverage.
  - An agency's shutdown or catalog removal can only lower or hold coverage.
  - Verification asserts both cases against the synthetic catalog fixture.
- This ADR's framing rule (not in ADR 0006): coverage measures WaitGrade's
  data completeness, not metro transit quality; metros are never ranked by
  it.
- NTD cross-check, US only:
  - Agencies with fixed-route weblinks in a metro's UACE but missing from MDB
    go to a "catalog gap" report.
  - Gaps are fixed upstream (MDB contribution form or PR), not by adding to
    the denominator locally.
- License gating applies to the "next feeds to add" backlog only.
  - Eligible: license URL known and Transitland `create_derived_product` is
    not `no`.
  - `unknown` goes to manual review; `no` stays listed as an ungradable gap
    and still counts in the denominator.
  - Onboarded feeds keep the `license` and `redistributionPolicy` contract
    (`config/schema/schema.cue:96-108`, `config/schema/schema.cue:142-146`).
- Build-time fetch, never commit:
  - Fetch MDB `feeds_v2.csv`, Atlas crosswalks, and NTD weblinks into
    `.cache/` during the refresh build.
  - Publish only derived per-metro counts and agency names, with each
    source's fetch date.
  - No catalog snapshot in Git; tests use a synthetic catalog fixture
    registered in `scripts/check-tracked-data.ts`.
  - Uncovered-place reporting (`#425`) reads the externalized `.cache/geo/`
    gazetteer instead of a Git-tracked `config/geo/places.tsv` ([ADR
    0021](0021-normalized-config-unified-registry-and-external-geo.md)).
  - Credit MDB and Transitland Atlas (CC-BY-4.0) in `THIRD_PARTY_NOTICES.md`
    and on the coverage page.
- Staleness: on fetch failure, reuse the last cached snapshot up to 30 days
  old; after that, show coverage as unavailable.

## Consequences

- Good: one global, maintained, CC0 denominator; no hand-kept agency lists.
- Good: agency counting survives per-mode feed splits and aggregate feeds.
- Good: denominator independence makes the ADR 0006 invariant testable.
- Good: unlicensable agencies stay visible as gaps instead of vanishing.
- Bad: coverage inherits MDB gaps; the NTD cross-check only helps the US.
- Bad: stop-share membership needs each candidate feed's latest dataset at
  build time.
- Bad: Atlas crosswalks are incomplete; `unmatched` agencies may double-count
  until crosswalks are contributed upstream.
- Bad: CC-BY attribution adds a notice duty on the public coverage surface.
- Bad: Service Loss retention needs durable R2 state; a lost file blocks
  coverage until restored.

## Links

- [ADR 0006](0006-anti-weaponization-constructive-framing.md)
- [ADR 0015](0015-anti-nih-and-drift-guardrails.md)
- [ADR 0016](0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md)
- [ADR 0018](0018-metro-geography-and-region-split.md)
- [ADR 0021](0021-normalized-config-unified-registry-and-external-geo.md)
- [Per-metro coverage proposal](../proposals/per-metro-coverage.md)

[mdb]: https://github.com/MobilityData/mobility-database-catalogs
[tl-plans]: https://www.transit.land/plans-pricing
[tl-xwalk]: https://www.transit.land/documentation/atlas/id-crosswalks
[ntd]:
  https://data.transportation.gov/Public-Transit/General-Transit-Feed-Specification-Weblinks/2u7n-ub22

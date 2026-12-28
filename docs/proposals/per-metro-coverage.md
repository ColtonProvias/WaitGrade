# Proposal: Per-Metro Coverage

## TL;DR

- Per metro, coverage = graded agencies ÷ all official, active, fixed-route
  agencies in the metro, shown as "N full + P partial of M".
- Metro polygons come from [ADR
  0018](../adr/0018-metro-geography-and-region-split.md); the catalog
  denominator from [ADR
  0019](../adr/0019-external-catalog-coverage-denominator.md).
- The compiler emits `v1/coverage.json`, shown publicly; each metro's gap list
  feeds a license-gated backlog of feeds to add.

## Metric Definition

- Headline: **agency coverage** = graded agencies ÷ catalog agencies in the
  metro.
  - Counting unit, dedupe, membership threshold, and exclusions: see [ADR
    0019](../adr/0019-external-catalog-coverage-denominator.md).
  - Metro boundary and national-region split: see [ADR
    0018](../adr/0018-metro-geography-and-region-split.md).
  - The numerator has two tiers, both shown: `full` and `partial` (ADR 0019).
    - Example display: "4 full + 2 partial of 9 agencies".
- An agency mode counts as graded when its feed is ingested, compiled, and not
  quarantined in the current build.
  - Quarantine rules: `tools/gtfs-compiler/src/gtfs_quarantine.rs:1-30`.
  - Quarantine status: `scripts/feed-state.ts:5-18`.
- Supporting count: catalog feeds in the metro vs. WaitGrade feeds.
  - Shown next to the headline as a count only (ADR 0019).
- Secondary: **mode completeness** per metro, with each mode marked graded,
  partial, or absent.
  - Rail scope comes from `railOnly` (`config/schema/schema.cue:116`).
  - Bus scope comes from `frequentBuses` (`config/schema/schema.cue:117`).
  - Qualitative scope text stays in `#CoverageSummary`
    (`config/schema/schema.cue:81-85`).
- Secondary: **freshness**, shown as a separate badge and never blended into
  coverage.
  - Source: `AgencyReportHealth`
    (`crates/waitgrade-core/src/line_eval_types.rs:197-210`).
- Removal rules (from [ADR
  0006](../adr/0006-anti-weaponization-constructive-framing.md): removing
  service never raises a rollup):
  - Dropping or quarantining a feed only moves an agency from full to partial or
    partial to uncovered.
  - Agencies that leave the catalog stay in M as Service Loss entries: see
    [ADR 0019](../adr/0019-external-catalog-coverage-denominator.md) Decision.
    - Surfaces list them separately as uncovered, beside the share of —.
- This proposal's framing rules (not stated in ADR 0006, but consistent with
  it):
  - Coverage describes how complete WaitGrade's data is, not how good a metro's
    transit is.
  - Never rank or compare metros by coverage.

## Data Sources and Licensing

- Denominator sources, license gating, and the build-time-fetch, never-commit
  rule: see [ADR 0019](../adr/0019-external-catalog-coverage-denominator.md).
- Metro polygon source and its license: see [ADR
  0018](../adr/0018-metro-geography-and-region-split.md).
- Catalog dumps and polygons are fetched at build time and not tracked in git.
  - Rules: AGENTS.md "Data & licensing", [ADR
    0016](../adr/0016-synthetic-pr-fixtures-and-zero-schedule-git-policy.md).
- Attribution for any CC-BY input goes in `THIRD_PARTY_NOTICES.md`.
- Any small derived fixture is registered in `scripts/check-tracked-data.ts`.

## Pipeline: Computation and Surfacing

- Config keys:
  - Catalog join keys on `#FeedConfig`: see [ADR
    0018](../adr/0018-metro-geography-and-region-split.md) "Catalog join keys".
    - Today the MDB ID exists only inside 5 feed URLs (e.g.
      `config/feeds/ttc.cue:6`).
  - Region `scope` and `fua` on `#RegionMeta` (`config/schema/schema.cue:75-79`),
    per ADR 0018.
  - Validate both in `config/validate.cue` alongside `_registryCoverageChecks`
    (`config/validate.cue:372`).
- Compute:
  - New module `tools/gtfs-compiler/src/coverage_report.rs`; `assemble.rs` is
    pinned at its current length (`file-size-caps.json:49`, no growth).
  - Inputs: compiled feeds, quarantine state, the fetched catalog, and metro
    polygons.
  - Output: `public/data/v1/coverage.json` with per-metro counts, mode
    completeness, and gap entries.
  - Add a size cap next to `AGENCIES_DIR_MAX_BYTES`
    (`tools/gtfs-compiler/src/snapshot_caps.rs:33`).
  - Exported DTOs regenerate via `npm run ts:gen` (`src/core/generated/`).
- Fix `metroCount`:
  - Today it counts every non-national region, including japan, switzerland,
    france and germany (`tools/gtfs-compiler/src/assemble.rs:3618-3621`).
  - After ADR 0018 it counts true metros only.
  - Fixes the label on `src/pages/about.astro:39-43` (#222).
- Surface publicly:
  - `src/pages/agencies.astro`: per-region sections get "N full + P partial of M
    agencies" plus mode chips.
  - `src/pages/location/[locationSlug].astro`: metro coverage line with ADR 0006
    framing copy.
  - `src/pages/about.astro:39-54`: totals read from `coverage.json` (#222,
    #277).
  - `src/pages/api/v1/agencies.ts`: expose per-metro counts.

## Feedback Loop: Gap List to Next Feeds

- Gap list per metro = catalog agencies in the polygon minus fully graded
  agencies, written to `coverage.json`.
- Rank gaps by the coverage gain each would add.
  - Prefer gaps that complete a mode marked partial or absent.
- License gate per [ADR
  0019](../adr/0019-external-catalog-coverage-denominator.md):
  - `unknown` goes to manual review.
  - `no` is listed but never queued.
- A CI step in `.github/workflows/refresh-gtfs.yml` (daily, `:5`) prints the
  ranked gaps.
  - Maintainers file the top candidates as GitHub Issues, per AGENTS.md.
- Onboarding a feed recomputes its metro.
  - Its crosswalk IDs surface sibling agencies in the same polygon as the next
    candidates.
- New-metro demand: reuse the existing `api_near` edge event
  (`src/pages/api/v1/near.ts:36-42`).
  - It already logs `covered` (logic: `src/data/near.ts:319-327`) with lat/lon
    rounded to 3 decimals.
  - Aggregate `covered: false` hits to a coarse place (gazetteer
    `config/geo/places.tsv`) before ranking or publishing.
- Changelog: add an `agency-added` kind beside the existing removal kinds
  (`scripts/changelog-diff.ts:519-522`).

## Verification

- Synthetic fixture: a metro with a known catalog of M agencies (N full, P
  partial) asserts exact counts.
  - Registered in `scripts/check-tracked-data.ts`, per ADR 0016.
- Monotonicity tests (ADR 0006): neither change may raise any metro's coverage:
  - Removing or quarantining any fixture feed.
  - Dropping an ungraded agency from the fixture catalog; it must reappear as
    Service Loss.
- Build data check: a new `verifyCoverageData` stage in
  `scripts/verify-build-data-checks.ts`, modeled on `verifyGeoData` (`:92`).
- Site check: `tests/e2e/verify_site.py` asserts that `coverage.json` exists and
  that its totals match `agencies.json`.
- Gates: `cue vet` registry checks, the `coverage.json` size cap, zero `ts:gen`
  drift, `npm run verify`.
- UX: a fresh-context persona review of the `/location` coverage copy, per
  AGENTS.md.

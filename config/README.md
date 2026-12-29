# WaitGrade CUE Configuration (`config/`)

All transit agencies, GTFS feeds, regional intermodal station crosswalks,
single-feed station overrides, walkable transfers, featured corridors, and
curated geographic place anchors are defined and validated with
[CUE](https://cuelang.org/) under `config/`:

- `cue.mod/module.cue` — CUE module definition (`waitgrade.org/waitgrade@v0`).
- `config/schema/schema.cue` — Closed schemas (`#AgencyConfig`, `#FeedConfig`,
  `#FeedLicense`, `#RegionConfig`, `#StationOverride`, `#TripEndpoint`,
  `#TransferOverride`, `#FeedBrandingConfig`, `#ModeCode`, `#RegionId`,
  `#StationCode`) plus defaults (`railOnly: *true`, `autoIndexRail: *true`).
- `config/validate.cue` — Cross-file uniqueness and foreign-key invariants
  (unique agency/feed IDs, multi-feed crosswalk enforcement, unique canonical
  station codes and alias ownership, valid `feedStops` and `stationOverrides`
  keys, transfer and `{feed, stop}` IDs not merged away by `stopMerges`, and
  `origin != dest` on featured trips).
- `config/validate_feeds.cue` — Canonical `license: { name, url, spdx? }` checks
  and `countryFallbackCities` exclusion invariants.
- `config/config.cue` — Default representative ISO date (`targetDate`),
  `regionMeta`, `cityRollupRules`, and `countryFallbackCities`.
- `config/agencies/<agency>.cue` — Canonical operator/agency metadata and civic
  links referenced by `feed.agency`.
- `config/feeds/<feed>.cue` — Per-feed GTFS metadata keyed by feed ID (`id` and
  `file: "<id>.zip"` are synthesized by `config/export.cue`), stop merges,
  branding rules, canonical `license`, `attributionText`, and `stopCities`.
- `config/regions/<region>.cue` — Multi-feed intermodal `crosswalks`,
  single-feed `stationOverrides`, and `featuredTrips` / `comparisons`.
- `config/transfers/transfers.cue` — Explicit walkable and complex cross-feed
  transfer overrides.
- `config/geo/curated-places.cue` — Curated place anchors merged with external
  GeoNames/Census gazetteer data fetched into `.cache/geo/` at build time.
- `config/export.cue` — Deterministic canonical JSON export (`exportedConfig`).

## Validating & Exporting

```bash
npm run config:vet     # Runs ./config/vet_test.sh (`cue vet -c ./config/...`)
npm run config:export  # Exports validated JSON config from config/export.cue
```

# WaitGrade CUE Configuration (`config/`)

All transit agency feeds, regional intermodal station crosswalks, walkable
transfers, featured corridors, and curated benchmarks are defined and
validated with [CUE](https://cuelang.org/) under `config/`:

- `cue.mod/module.cue` — CUE module definition (`waitgrade.org/config@v0`).
- `config/schema/schema.cue` — Closed schemas (`#FeedConfig`, `#RegionConfig`,
  `#CuratedConfig`, `#TransferOverride`, `#FeedBrandingConfig`, `#ModeCode`,
  `#RegionId`, `#StationCode`) plus default booleans (`railOnly: *true`,
  `autoIndexRail: *true`).
- `config/validate.cue` — Cross-file uniqueness and foreign-key invariants
  (unique feed IDs, unique canonical station codes and alias ownership without
  colliding with canonical codes, `defaultLocode == cityLocodeMap[defaultCity]`,
  valid `feedStops` keys, transfer stop IDs not merged away by `stopMerges`,
  curated `operatorSlug` matching `services[].slug`, and `origin != dest` on
  featured trips).
- `config/config.cue` — Default representative ISO date (`targetDate`) and
  `cityLocodeMap`.
- `config/feeds/<agency>.cue` — Per-agency GTFS feed metadata, stop merges, fare
  tiers, `isMultiTimezone`, `defaultServiceClass`, `directionalSlashTokens`,
  `stripNameSuffixes`, declarative `branding` rules, and city overrides.
- `config/regions/<region>.cue` — Regional intermodal crosswalks (including
  legacy operator shorthand `aliases`) and featured corridors.
- `config/transfers/transfers.cue` — Explicit walkable and complex cross-feed
  transfer edges.
- `config/curated/<corridor>.cue` — Declarative non-GTFS benchmark corridors
  (e.g., Tokaido Shinkansen).
- `config/export.cue` — Deterministic canonical JSON export (`exportedConfig`).

## Validating & Exporting

```bash
npm run config:vet     # Runs ./config/vet_test.sh (`cue vet -c ./config/...`)
npm run config:export  # Exports validated JSON config from config/export.cue
```

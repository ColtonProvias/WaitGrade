# WaitGrade CUE Configuration (`config/`)

All transit agency feeds, regional intermodal station crosswalks, featured corridors, and curated benchmarks are defined and validated with [CUE](https://cuelang.org/) under `config/`:

- `config/cue.mod/module.cue` — CUE module definition (`waitgrade.org/config@v0`).
- `config/schema.cue` — Closed schemas (`#ModeCode`, `#RegionId`, `#StationCode`) plus cross-file uniqueness and foreign-key rules (unique feed IDs, unique station codes/aliases, valid `feedStops` feed keys, valid station references, and duplicate-free `(origin, dest)` featured trips).
- `config/config.cue` — Default representative ISO date (`targetDate`) and `cityLocodeMap`.
- `config/feeds/<agency>.cue` — Per-agency GTFS feed metadata, stop merges, fare tiers, and city overrides.
- `config/regions/<region>.cue` — Regional intermodal crosswalks and featured corridors.
- `config/curated/<corridor>.cue` — Declarative non-GTFS or supplemental corridors (Tokaido Shinkansen and ACE Rail).
- `config/export.cue` — Deterministic canonical JSON export (`exportedConfig`).

## Validating & Exporting

```bash
npm run config:vet
npm run config:export
```

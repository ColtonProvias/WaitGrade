# WaitGrade Modular Data Directory

All transit feeds, intermodal station hubs, and curated corridors live in small,
single-purpose JSON files under `data/`:

- `data/config.json` — Default representative target ISO date (`targetDate`).
- `data/feeds/<agency>.json` — One file per GTFS agency feed (URL, mode,
  region, default city/UN-LOCODE prefix, stop merges, fare tiers, city overrides).
- `data/regions/<region>.json` — Regional intermodal crosswalks, featured station
  codes/aliases, and featured trip pairs.
- `data/curated/<corridor>.json` — Declarative non-GTFS or supplemental corridors
  (e.g., Tokaido Shinkansen and ACE Rail).

## Station Code Convention

Every station has a globally unique UN/LOCODE-inspired code (`<CCLOC>-<STN>`),
for example:

- `USSFO-EMBR` — SF Embarcadero
- `USNYC-TSQ` — Times Sq–42 St
- `USCHI-CLK` — Clark/Lake
- `JPKYO-KYO` — Kyoto Station
- `JPTYO-TYO` — Tokyo Station

Canonical station URLs use lowercase station codes (`/station/ussfo-embr`,
`/trip/jpkyo-kyo/jptyo-tyo`), while legacy human slugs redirect automatically.

## Adding a New Agency or Line

1. Add a new JSON file in `data/feeds/<agency>.json` with `id`, `file`, `url`,
   `name`, `mode`, `region`, `defaultCity`, `defaultLocode`, and `codePrefix`.
2. (Optional) Add multi-agency station crosswalks or featured trips in
   `data/regions/<region>.json`.
3. Compile snapshots:

```bash
npm run compile:gtfs
```

Or rebuild index/snapshots quickly from existing schedule shards:

```bash
npm run compile:shards
```

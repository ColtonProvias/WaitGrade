# WaitGrade

An honest `A–F` (plus hatched `—` no service) grade for how convenient transit
really is across weekdays, weekends, and all-day schedules.

**Live site:** [waitgrade.org](https://waitgrade.org)

## Architecture & Asset-First Routing

WaitGrade runs on **Cloudflare Workers + Static Assets + R2** with an asset-first
routing architecture:

- **Static-first pages:** `/`, `/about`, `/spec`,
  `/design`, `/explore`, featured `/data/v1/*.json` snapshots, fonts, and
  versioned Cap'n Proto v2 binary shards
  (`/data/v1/feeds/*.schedule.capnp.bin`, `/data/v1/transfers.capnp.bin`) are
  served via Cloudflare Workers Static Assets and R2 with aggressive edge
  caching.
- **Full-network edge-cached SSR & API:** `/station/[stationSlug]`,
  `/location/[locationSlug]`, `/trip/[originSlug]/[destSlug]`, `/badge/*.svg`,
  `/og/*.png`, and `/api/v1/*` resolve precompiled featured hub snapshots or
  evaluate ANY reachable corridor or station hub across the top 10 North
  American metro areas (NYC, the Bay Area, Chicago, Boston, DC–Baltimore,
  Philadelphia, Los Angeles, Toronto, Seattle, and Montreal), Amtrak (47 GTFS
  feeds), and curated Japan benchmarks on demand in **Rust/WASM**
  (`waitgrade-wasm`, `< 15 ms` CPU) stored in R2 (`DATA_BUCKET`) and cached
  at the edge (`s-maxage=86400`, `ETag` `304`), with permanent `301` redirects
  from legacy station and CUE crosswalk aliases to canonical UN/LOCODE-style
  station slugs.
- **Validated CUE configuration (`config/`):** Feeds (`config/feeds/*.cue`),
  regions (`config/regions/*.cue`), walkable transfers
  (`config/transfers/*.cue`), and curated corridors (`config/curated/*.cue`)
  are validated with `cue vet` (`./config/vet_test.sh`) and compiled with the
  Rust compiler (`gtfs-compiler`) via `npm run compile:shards` or
  `npm run refresh:gtfs`.

## Routes

- `/` — Tabbed **Trip** (`From → To`) and **Station** search across all
  indexed stations (with rider alias & synonym ranking) and the grade strip
- `/explore` — Filterable station directory (top 10 busiest by default) with
  region/mode/sort filters, city strip, pagination & CSV export
- `/station/[stationSlug]` — Canonical UN/LOCODE station board with
  GTFS-colored service lines, direction spines, CSV export, and inline
  share/embed drawer
- `/location/[locationSlug]` — City station index (e.g.,
  `/location/oakland-ca`, `/location/new-york-ny`) listing all local hubs
- `/trip/[originSlug]/[destSlug]` — Corridor grades with AM Peak / Midday /
  PM Peak / Evening & Weekend breakdowns, WD/Sat/Sun chart, multi-hop transfer
  legs, WD/WE explanations & embed drawer
- `/agencies`, `/about`, `/spec`, `/design` — Supported agencies, scope
  exclusions & snapshot freshness directory, worked 5-step rider guide, formal
  v0.3 specification & API schema reference, and live station/trip SVG badge
  generator
- `/badge/*.svg`, `/og/*.png`, `/api/v1/*`, `/robots.txt` — Edge-cached SVG
  badges, OpenGraph PNG cards, CORS JSON endpoints (incl. `/api/v1/agencies`
  and `/api/v1/sources`), crawler policy & custom 404 page

## Development environment

The system toolchain is provided by a Nix flake ([`nix/flake.nix`](./nix/flake.nix));
see [ADR 0023](./docs/adr/0023-nix-flake-developer-environment.md) for the
decision record. Three supported paths:

- **Nix + direnv (recommended):** install [Nix](https://nixos.org), then
  `direnv allow` (or run `nix develop path:./nix` manually).
- **Dev Container / Codespaces:** open the repo in a dev container; the Nix
  feature and `postCreateCommand` set everything up with zero local install.
- **Manual fallback:** install the tools listed in
  [`AGENTS.md`](./AGENTS.md) ("Local CI tool prerequisites") yourself; the
  flake is the source of truth for versions.

## Commands

Local checks run inside `nix develop path:./nix` (or with the tools installed
manually): Node.js, Rust with the `wasm32-unknown-unknown` target
(`rust-toolchain.toml`), Cap'n Proto (`capnp`), CUE (`cue`), `ruff`,
`cargo-deny`, and `cargo-machete` all come from the flake. The rendering and
accessibility suites need Playwright's Chromium for the installed
`@playwright/test` (`npx playwright install chromium`, which also installs the
headless shell). `npm run verify:e2e` uses Python Playwright with its own
Chromium from a pip venv (`playwright==1.66.1`, not Nix-provided; run
`playwright install chromium`). CI also checks Rust dependencies for RustSec
advisories, licenses, and sources with `cargo deny check advisories licenses
sources` (configured in `deny.toml`).

```bash
npm install                     # Install dependencies
npm run pull:data               # Pull & SHA-256 verify R2 snapshots -> v1/
npm run config:vet              # Validate CUE config schemas & foreign keys
npm run schema:check            # Validate Cap'n Proto schedule shard schema
npm run build:wasm              # Compile Rust/Cap'n Proto evaluator -> WASM (auto-run by dev/build/preview via scripts/ensure-wasm.ts)
npm run fixture:check           # Test deterministic mini GTFS -> Cap'n Proto v2
cargo test --workspace          # Run Rust core, WASM & gtfs-compiler tests
npm run compile:shards          # Compile config/ + v2 shards -> v1/ (Rust)
npm run compile:gtfs            # Compile local GTFS feeds + config/ -> v1/
npm run refresh:gtfs            # Conditional fetch (ETag/SHA-256), compile, R2
npm run publish:r2 -- --dry-run # Write manifest.json & preview R2 sync/prune
npm run cf-typegen              # Regenerate .cloudflare/types/index.d.ts
npm run lint                    # Run ESLint, Stylelint, Markdownlint, Prettier
npm run lint:py                 # Run Ruff lint and format checks on Python
npm run typecheck               # Run astro check && tsc --noEmit
npm test                        # Run Vitest unit, CUE, WASM & sync suites
npm run build                   # Build static assets + Worker bundle (.cloudflare/output/v1/)
npm run preview                 # Build and preview locally
npm run verify:e2e              # Run Chromium Playwright & Worker E2E suite
npm run deploy                  # Build & deploy to Cloudflare Workers
```

## Deployment (GitHub Actions → Cloudflare Workers)

Pushing to `main` triggers [`.github/workflows/ci.yml`](./.github/workflows/ci.yml),
which runs CUE schema validation, Cap'n Proto verification, Rust WASM &
compiler builds, pulls verified `v1/` snapshots (no generated data checked into
Git), upgrades/compiles Cap'n Proto v2 schedule shards, runs Rust workspace
parity tests, linting, typechecking, Vitest, production build, Playwright E2E,
and Cloudflare asset/domain guardrails before deploying to `waitgrade-web`:

- **Custom domains & redirects:**
  [`cloudflare.config.ts`](./cloudflare.config.ts) binds
  `waitgrade.org` and `www.waitgrade.org` as Workers Custom Domains, and
  `waitgrade.com` / `www.waitgrade.com` permanently redirect (`301`, preserving
  path and query string) to `https://waitgrade.org`.
- **Snapshot storage (`DATA_BUCKET`):** Precompiled JSON snapshots and Cap'n
  Proto v2 binary shards (`feeds/*.schedule.capnp.bin`, `transfers.capnp.bin`)
  sync incrementally (`--remote`) via SHA-256 manifest diffing to the
  `waitgrade-snapshots` R2 bucket with safe stale-object pruning.
- **Required GitHub Actions secrets:** `CLOUDFLARE_ACCOUNT_ID` and a scoped
  `CLOUDFLARE_API_TOKEN` (`Workers Scripts:Edit`, `Workers R2 Storage:Edit`,
  `Account Settings:Read`, and `Workers Routes:Edit` + `Zone:Read` on
  `waitgrade.org`).
- **Daily release & refresh:**
  [`.github/workflows/refresh-gtfs.yml`](./.github/workflows/refresh-gtfs.yml)
  tracks upstream `ETag`, `Last-Modified`, and archive SHA-256 in R2
  `v1/feed-state.json`, runs daily (`cron: 0 9 * * *`), deploys production
  under `waitgrade-production-deploy` when code or GTFS snapshots change, and
  purges the Cloudflare edge cache only on code changes.
  [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) deploys on demand
  via `workflow_dispatch`.

## Documentation & Spec

- [WaitGrade Transit Frequency Spec v0.3](./docs/transit_frequency_spec_v0.1.md)
- [Website Architecture & Design Doc](./docs/architecture_design_v1.md)
- [CUE Configuration Reference](./config/README.md)

## License

- Source code (`src/`, `scripts/`, `tests/`, `crates/`, `tools/`): **MIT
  License**
- Specification, documentation, and visual assets (`docs/`, `public/brand/`):
  **CC BY 4.0**
- Third-party GTFS schedules remain governed by each publishing transit
  agency's terms (see `/agencies#terms`); bundled Atkinson Hyperlegible fonts
  are licensed under **SIL OFL 1.1** (Braille Institute of America, Inc.).

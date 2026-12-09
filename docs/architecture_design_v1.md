# WaitGrade Website — Architecture Design Doc & Project Plan (v1)

> **Target Repository:** `ColtonProvias/WaitGrade` (currently empty `main`
> branch) \
> **Deployment Target:** Cloudflare Workers (Static Assets + Edge SSR) +
> Cloudflare R2 \
> **Primary Framework:** Astro + TypeScript + Preact Islands
> (`@astrojs/cloudflare`) \
> **Operating Cost Target:** **\$0/mo at launch** (Cloudflare Workers Free +
> R2 Free Tier) · **\$5/mo flat** if/when traffic outgrows free dynamic request
> quotas \
> **Status:** Draft for Review — ready to commit into `docs/` and begin Phase 0
> once approved

---

## 1. Goals & Product Scope (v1)

**WaitGrade** (`waitgrade.org` / `waitgrade.com`) will serve two audiences from
one unified, **100% rider-focused** web application:

1. **Transit riders, journalists & housing shoppers** looking up clear `A–F`
   (plus `—` No Service) wait-time grades for stations, corridors, and lines—or
   uploading their local agency's GTFS feed.
2. **Transit agencies, advocates & developers** printing station-ready signage
   (`A4`/`Letter`/`A3`/`Tabloid`/Slim Strips) or embedding WaitGrade SVG badges
   and JSON data into departure displays, transit apps, and websites.

### Locked v1 Feature Pillars

| Pillar | Primary Routes | Core Capabilities |
| :--- | :--- | :--- |
| **1. About, Public Spec & Design System** | `/`, `/about`, `/spec`, `/design` | Linear `/about` worked methodology (inline worked arithmetic tracing BART's `12.7 km` Urban tier through Steps 1–5 + collapsible formal equations), formal `/spec` reference, live surface-contrast & Lockup A/B/C + `DAILY` tester, and downloadable SVG logo kit. |
| **2. Trip, Station & Line Explorer** | `/explore`, `/trip/...`, `/station/...`, `/line/...` | Instant `From → To` trip convenience lookups with plain-English weekday/weekend wait summaries, *"When Trains Run"* 24h bars, calm station destination boards, and line strip maps. |
| **3. Printable Signage & Template Studio** | `/studio` | Exact-dimension print generator for `01A` Per-Service (`A4`/`Letter`), `01B` Per-Track (`A4`/`Letter`), `02` Station-Wide Timelines (`A3`/`Tabloid`), `03` Slim Platform Strips, and `04` Dark LED / Agency Color Interop—with millimeter-accurate CSS `@page` PDF printing and standalone SVG downloads. |
| **4. Embeddable SVG Badges & JSON API** | `/badge/...`, `/api/v1/...` | Fast, edge-cached vector SVG badges (`Lockup A/B/C`, split `WD\|WE`, condensed `DAILY`, hatched `—`) and CORS-enabled JSON endpoints for transit apps, real estate sites, and PIDs. |
| **5. BYO GTFS & Custom Calculator** | `/calculator` | 100% client-side Web Worker evaluator: drop any GTFS `.zip` file (streaming unzip—no upload limits or server CPU cost) or paste custom departures + distance to grade any route, share via URL hash, or open directly in `/studio`. |

### Locked Design & Editorial Invariants

- **Station-Centric, Multi-Service & Multi-Tier Data Model:** Riders browse
  physical stations and station-to-station trips (for example, **Millbrae**
  served by BART and Caltrain, or **Tokyo → Shin-Osaka** served by *Nozomi*,
  *Hikari*, and *Kodama*) without picking an agency first. When distinct fare or
  service tiers serve a pair, pages lead with the **Combined ("Any train")**
  grade and show selectable **independent per-tier results beneath** (using
  the same distance-keyed rubric so fast/surcharge trains never erase cheaper
  slower services), while copy focuses on **trip convenience**.
- **Calm Rider Web UI vs. Compact Physical Signage:** Everyday web routes
  (`/`, `/trip/...`, `/station/...`, `/about`) prioritize **low information
  density**—generous whitespace, clean white navigation, soft `1px` hairline
  cards, immediate `From → To` lookup, and plain-English trip convenience
  summaries—while dense multi-column timetables, SVG badge snippets, and
  `fflate` GTFS uploads stay inside dedicated secondary routes (`/studio`,
  `/design`, `/calculator`).
- **Single Composable Design System:** Every badge, timeline, icon, and footer
  across Astro static/SSR pages, `/badge/*.svg`, and `/studio` renders from one
  shared TypeScript module (`src/design-system/`), eliminating cross-surface
  drift.
- **Typography:** Self-hosted **`Atkinson Hyperlegible Next`** + **`Atkinson
  Hyperlegible Mono`** (SIL OFL 1.1, WOFF2) for zero layout shift, offline print
  reliability, and instant `A/B/C/D/F` legibility—with prose in `Atkinson
  Hyperlegible Next` and tabular time/grade tags in `Mono`.
- **Grade Vocabulary:** Strictly `A` (*Great*), `B` (*Good*), `C` (*Solid*),
  `D` (*Inconvenient*), `F` (*Poor*), and hatched **`—`** (*No service*, `0`
  trains). Explicit **`WD`** / **`WE`** prefixes everywhere, optional condensed
  **`DAILY`** single-box when `WD == WE` (`A–F`), and surface-agnostic `1.5px`
  keylines reserved for the badges and primary CTAs so grades remain the focal
  point.
- **100% Rider-Focused Copy:** Zero agency-facing target-upgrade pitches,
  infrastructure badges, or internal maintenance engineering labels on rider
  views or printable signage; detailed formulas and edge cases expand from
  `/about` or live in `/spec`.

---

## 2. Website Visual Mockups

All three visual mockup plates use the WaitGrade design system (`Atkinson
Hyperlegible Next/Mono`, enamel grade tiles, explicit `WD`/`WE`/`DAILY`
prefixes, hatched `—` zero-service indicators, and convenience-focused rider
copy) backed by real December 2026 BART and Caltrain GTFS schedules alongside
Tokyo–Shin-Osaka benchmarks:

### Plate 1: Station-Centric Trip Lookup (`/`) & Instant Trip Result (`/trip/sf-embarcadero/daly-city`)

- **Home (`/`):** Quiet white navbar (`Stations`, `Print Signage`, `About`),
  centered **From → To** station lookup hero (*How convenient is your transit
  trip?*), gentle example pills (`Embarcadero → Daly City`, `Millbrae → Palo
  Alto`, `Millbrae → SF Embarcadero`, `Shin-Osaka → Tokyo`), an airy horizontal
  `A–F + —` convenience strip, and subtle footer links to secondary tools.
- **Instant Trip Result (`/trip/sf-embarcadero/daly-city`):** Compact
  station-centric lookup bar, route header listing ride duration and serving
  operator context (`Served by BART`), crisp `WD B | WE C` badge, plain-English
  convenience summary (*"Very convenient on weekdays — just show up without
  checking a schedule."*), Weekday vs. Weekend wait tiles, interactive 24-hour
  *"When trains run"* bar (`05:05–01:10`), and lightweight comparison cards
  (`DAILY B`, `WD D | WE F`, and hatched `WD — | WE F`).

![WaitGrade Calm Home Page and Instant Trip Result Mockups](./plates/website_mockup_home_trip.png)

### Plate 2: Multi-Service Station View (`/station/millbrae`), Mobile Flow (`390px`) & Secondary Tools

- **Multi-Service Station View (`/station/millbrae`):** Unites **BART** and
  **Caltrain** under one station hub (`Millbrae, CA · Served by BART & Caltrain`)
  with destination search, optional service filter pills (`All services`,
  `BART`, `Caltrain`), and a single uncluttered destination list (`SF
  Embarcadero`, `San Francisco 4th & King`, `Palo Alto`, condensed `DAILY F` SFO
  Airport, and hatched weekend-only `Broadway*`).
- **Mobile Flow (`390px` Lookup & Result):** Stacked thumb-friendly station
  `From` / `To` lookup (`How convenient is your transit trip?`), compact `A–F +
  —` legend row, plain-English convenience answer, and full 24h schedule bar
  inside `390px` viewports.
- **Secondary Tools (`/studio`, `/calculator`, `/design`):** Print Signage Studio
  (`MILLBRAE · BART + CALTRAIN`), browser-local BYO GTFS `.zip` calculator, and
  station-centric SVG badge embed docs stay cleanly separated for planners and
  agencies.

![WaitGrade Station View, 390px Mobile Flow, and Secondary Tools Mockups](./plates/website_mockup_station_mobile.png)

### Plate 3: About / Worked Methodology (`/about`) & Multi-Tier Trip (`/trip/tokyo/shin-osaka`)

- **About & Worked Methodology (`/about`):** Progressive-disclosure explainer
  opening with a plain-English thesis followed by a **linear 5-step visual
  walkthrough** tracing real BART `Embarcadero → Daly City` worked arithmetic
  inline (*1. Distance `12.7 km` → Urban tier → 2. `251` usable trains &
  Multi-Tier Shinkansen → 3. `1,080m − 18m = 1,062m` active day & `378m`
  forgiven overnight cap vs. `235m` weekday / `415m` Sunday closure → 4. 1-hour
  `30² + 30²` vs. `5² + 55²` intuition, 70-train `(70 × 15²) ÷ 1,050m = 15.0m`
  vs. `44,100 ÷ 1,050m = 42.0m`, and `5,490 ÷ 1,062m = 5.2m` → 5. `WD 5.2m`
  vs. `Sun 9.1m` split & hatched `—` no-service days*), worked real-world
  examples, and collapsed `▸ Show formula` triggers / bottom formal-equation
  drawer.
- **Multi-Tier Trip (`/trip/tokyo/shin-osaka`):** Leads with the **Combined
  ("Any train") `DAILY A`** headline grade while placing selectable independent
  fare/service tier cards directly beneath (`Any train DAILY A`, `Nozomi ·
  fastest DAILY A`, `Hikari · JR Pass DAILY B`, and `Kodama · budget DAILY C`).

![WaitGrade About Methodology and Multi-Tier Trip Mockups](./plates/website_mockup_about_tiers.png)

---

## 3. System Architecture & Low-Cost Plan on Cloudflare Workers

### 3.1 High-Level Topology (Prerender-First SSG + Edge-Cached SSR)

```mermaid
flowchart LR
    subgraph Build["CI / Offline Compiler (GitHub Actions - Free Public Repo)"]
        Feeds["Public GTFS Feeds + hubs.config.json Crosswalk"] --> Compiler["src/core GTFS & Hub Compiler (TypeScript)"]
        Compiler --> Tests["Golden Parity Tests (vs Python Spec)"]
        Tests --> Snapshots["Unified Station Hub & Service Snapshots (< 80 KB)"]
        Snapshots --> AstroSSG["Astro Static Build (All Stations, Lines & Featured Trips)"]
    end

    subgraph CF["Cloudflare Global Network"]
        Assets["Workers Static Assets (Unlimited Free Static Traffic)"]
        Cache["Edge Cache (Cache-Control + Cache Rules)"]
        Worker["Astro SSR Worker (Long-Tail Trips, /badge/*.svg, /api/v1/*)"]
        R2["Cloudflare R2 DATA_BUCKET (10 GB & 10M Reads Free / Mo)"]
    end

    subgraph Client["User Browser (Zero Server Compute)"]
        Pages["HTML Pages + Fonts + /data/v1/stations/*.json"]
        Studio["Print Studio Island (CSS @page PDF + SVG Export)"]
        BYO["BYO GTFS Island (Web Worker + fflate Streaming Unzip)"]
    end

    AstroSSG -->|Deploy static bundle| Assets
    Snapshots -->|Publish station & agency shards| R2
    Client -->|Primary HTML, Fonts, JS Islands & Station JSON| Assets
    Client -->|Long-tail trips, /badge/*.svg, /api/v1/*| Cache
    Cache -->|Cache miss only| Worker
    Worker -->|R2 binding read| R2
    BYO -.->|100% local in-browser compute| BYO
```

### 3.2 Cost Architecture & Free-Tier Guardrails

To keep hosting costs at **\$0/month at launch** and capped at **\$5/month under
substantial traffic**, every expensive path is shifted either to **free static
edge assets** or **the user's browser**:

1. **Prerender-First Static Generation (Workers Static Assets = \$0 Unlimited
   Traffic):**
   - Requests and egress for files served from **Workers Static Assets** are
     **free and unlimited** (up to `20,000` files on Workers Free, `100,000` on
     Workers Paid), **provided asset-first routing is used**.
   - **Rule:** Never set `"run_worker_first": true` globally in
     `wrangler.jsonc`, and leave Workers Caching off on static assets so HTML
     pages, WOFF2 fonts, Client Islands JS, prerendered `/station/*` & `/line/*`
     pages, featured `/trip/*` pages, and
     `/data/v1/stations/{stationSlug}.json` never burn Worker invocation or CPU
     quotas.
2. **Restricted Worker Surface + Aggressive Edge Caching (Workers Free / \$5
   Paid Tier):**
   - **Workers Free Tier (\$0/mo):** `100,000` dynamic Worker requests/day,
     `10 ms` CPU/invocation, `200,000` observability logs/day. Because all
     indexed station pages, line pages, featured trips, and UI assets resolve
     via Static Assets, `90–95%+` of human browsing consumes **zero** Worker
     requests.
   - Only **long-tail `/trip/*` O–D combinations**, **dynamic `/badge/*.svg`
     image requests**, and **`/api/v1/*` JSON calls** invoke the Worker—and
     every response carries strong `ETag` (snapshot SHA-256) plus
     `Cache-Control: public, max-age=3600, s-maxage=86400,
     stale-while-revalidate=604800` so edge cache absorbs repeat hits at **\$0**.
   - **Scale Ceiling:** When organic API/badge traffic exceeds `100,000`
     dynamic hits/day, **Workers Paid (\$5/mo flat)** includes `10M`
     requests/month + `30M` CPU-ms/month (+\$0.30/M additional requests,
     +\$0.02/M additional CPU-ms).
3. **Cloudflare R2 (`DATA_BUCKET`) Stays Inside Permanent Free Tier (\$0/mo):**
   - R2's permanent free tier includes **`10 GB-month` storage**, **`1M` Class A
     writes/month**, **`10M` Class B reads/month**, and **\$0 egress**.
   - Compiled station hub and agency JSON shards
     (`v1/stations/{stationSlug}.json`, `v1/agencies/{slug}.json`,
     `v1/index.json`) average `~20–80 KB` gzipped (`< 5 MB` total = `< 0.05%` of
     the free `10 GB` cap), updated once weekly via GitHub Actions.
4. **100% Client-Side Heavy Compute (\$0 Server CPU, \$0 Memory):**
   - **BYO GTFS (`/calculator`):** Streams and parses 50–150 MB `.zip` feeds
     directly inside a browser Web Worker (`fflate`), avoiding Cloudflare Worker
     CPU/memory caps, upload bandwidth, and storage bills completely.
   - **Print Studio (`/studio`):** Uses exact CSS `@page` + client-side
     pure-SVG export rather than paid headless-browser instances (`Cloudflare
     Browser Rendering`), saving compute charges cleanly in v1.
5. **Zero Always-On Databases & Low-Cost Observability:**
   - **No D1, KV, Queues, or Durable Objects** in v1.
   - `wrangler.jsonc` keeps **Workers Logs** (`100%`) and **Workers Traces**
     (`1%` `head_sampling_rate: 0.01`—full error diagnostics while preserving
     free log/trace headroom), generated binding types via `wrangler types`,
     and current `compatibility_date` + `nodejs_compat`.

```jsonc
// Planned wrangler.jsonc (asset-first routing for $0 static pages + free-tier observability)
{
  "name": "waitgrade-web",
  "compatibility_date": "2026-12-08",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "binding": "ASSETS",
    "directory": "./dist",
    "html_handling": "auto-trailing-slash"
    // IMPORTANT: Keep asset-first routing (do NOT set global "run_worker_first": true)
  },
  "r2_buckets": [
    {
      "binding": "DATA_BUCKET",
      "bucket_name": "waitgrade-snapshots"
    }
  ],
  "observability": {
    "enabled": true,
    "logs": { "enabled": true, "head_sampling_rate": 1 },
    "traces": { "enabled": true, "head_sampling_rate": 0.01 }
  }
}
```

### 3.3 Why This Stack Fits WaitGrade

1. **Zero-JS Content + Tiny Preact Islands (`~4 KB` gzipped):** `/`, `/spec`,
   `/design`, `/station/*`, and `/line/*` ship zero unnecessary framework
   JavaScript while `/studio`, `/explore`, and `/calculator` hydrate cleanly on
   demand.
2. **Single Source of Truth Engine (`src/core/`):** Both CI snapshot compilation
   (`scripts/hubs.config.json` + GTFS feeds) and browser BYO GTFS parsing share
   identical TypeScript tier/headway/Pareto modules.
3. **Weekly Scheduled Freshness at Zero CI Cost:** On a public
   `ColtonProvias/WaitGrade` repo, GitHub Actions runs weekly feed compiles,
   golden parity tests, static rebuilds (`Astro SSG`), and R2 snapshot syncs for
   free.

---

## 4. URL Structure, API & Embed Specification

### Rider & Documentation Routes

| Route | Rendering Strategy | Monthly CF Cost | Description |
| :--- | :---: | :---: | :--- |
| `/` | Prerendered Static Asset | **\$0** | Calm rider home: immediate `From → To` trip convenience lookup across all stations, gentle examples, airy `A–F + —` scale strip, and quiet links to secondary tools. |
| `/trip/[originSlug]/[destSlug]` | Featured Static / Long-Tail SSR | **\$0** (free tier) | Instant trip convenience page leading with the **Combined ("Any train")** grade plus selectable **service/fare tier pills beneath** (e.g., *Nozomi* / *Hikari* / *Kodama* or *Acela* / *Northeast Regional* via `?service=...`), plain-English summary, weekday/weekend tiles, 24h bar, and comparison trips. |
| `/station/[stationSlug]` | Prerendered Static Asset | **\$0** | Multi-service station hub (e.g., `/station/millbrae` unifying BART + Caltrain, `/station/sf-embarcadero`, `/station/shin-osaka`) with destination search filter, optional service pills, and scannable destination wait grades. |
| `/line/[agency]/[lineId]` | Prerendered Static Asset | **\$0** | Operator-scoped full station strip map (e.g., `/line/caltrain/mainline`) showing express hubs and hatched part-week stops (`Broadway*`, `College Park*`). |
| `/explore` | Prerendered Static + Island | **\$0** | Client-searchable directory over `/data/v1/index.json` across all indexed stations, multi-service hubs, and lines. |
| `/about` | Prerendered Static Asset | **\$0** | Linear 5-step methodology with inline worked arithmetic (`12.7 km` Urban tier, `1,062m` active day, `30² + 30²` vs. `5² + 55²`, 70-train cluster vs. clockface), worked examples, and collapsible formal equations. |
| `/spec`, `/design` | Prerendered Static Asset | **\$0** | WaitGrade v0.1 formal spec, live multi-surface (`WD\|WE` / `DAILY` / `—`) playground, and downloadable SVG logo kit. |
| `/studio`, `/calculator` | Prerendered Static + Island | **\$0** | Secondary workflow tools: Printable Signage Studio (`CSS @page` + SVG download) and 100% browser Web Worker BYO GTFS evaluator. |
| `/badge/*.svg`, `/api/v1/*` | Edge-Cached SSR (`R2` read) | **\$0** (free tier) | Dynamic SVG lockup badges and JSON endpoints cached at Cloudflare edge (`ETag` + `s-maxage=86400`). |

### Embeddable SVG Badges & Public JSON API

All API and badge routes include `Access-Control-Allow-Origin: *`, `ETag`, and
`X-WaitGrade-Spec: 0.1`, accepting optional `?service=` filtering (e.g.,
`?service=bart`, `?service=kodama`, or `?service=regional`) for multi-service
hubs:

- **Station-to-Station Trip Badge:** `GET /badge/trip/[originSlug]/[destSlug].svg`
  (plus alias `GET /badge/od/[agency]/[origin]/[dest].svg`)
- **Station Summary Badge:** `GET /badge/station/[stationSlug].svg` (e.g.,
  `/badge/station/millbrae.svg`)
- **Custom / Stateless Badge (for docs, blogs, agencies):**
  `GET /badge/custom.svg?wd=C&we=D&lockup=right&surface=dark&condense=1`
  - Supported query params:
    - `lockup`: `right` (default) | `bottom` | `stack_right` | `none`
    - `size`: `compact` (default) | `standard` | `micro`
    - `surface`: `light` (default, `#0B0D10` keyline) | `dark` (`#FFFFFF`
      keyline)
    - `condense`: `1` (default, renders `DAILY X` when `wd == we` and operating)
      | `0` (always split)
    - `width`: `fixed` (default `123px` for table/LED alignment) | `slim`
      (`93px` standalone)
    - `service`: optional operator/tier filter slug (`bart`, `caltrain`,
      `nozomi`, `kodama`, etc.)
- **JSON API:**
  - `GET /api/v1/stations` — Indexed stations & multi-service hubs, linked
    services, feed snapshot dates, and destination counts.
  - `GET /api/v1/station/[stationSlug]` — Full unified station hub object across
    all serving agencies (departing trips, grades, stop chains, transfer
    metadata, optional `?service=` filter).
  - `GET /api/v1/trip/[originSlug]/[destSlug]` — Atomic O–D evaluation returning
    both `combined` ("Any train") and `tiers[]` (isolated per-service/fare-tier
    `wd`/`we` $H_{\text{eff}}$, grades, `is_24_7`, direct-only comparison,
    departure arrays, active hours, optional `?service=` filter; plus
    `GET /api/v1/od/[agency]/[origin]/[dest]` alias).

---

## 5. Core Engine, Design System & Print Fidelity

### 5.1 Shared TypeScript Core (`src/core/`)

Port our verified Python reference implementation (`gtfs_evaluator.py` +
`build_studio_data.py`) into pure, dependency-free TypeScript modules:

- `tiers.ts` — Distance tiers (`Urban < 20 km`, `Regional 20–100 km`,
  `Inter-City 100–550 km`, `Long-Distance > 550 km`), hard integer-minute
  cutoffs, and `normGrade()` (`n = 0` → `"—"`).
- `headway.ts` — Exact $W = \max(720, 1080 - T_{\text{fast}})$,
  $M = 1440 - W$, optimal $M$-minute quiet-window excision,
  $H_{\text{eff}} = \sum {g'_i}^2 / W$, and `24/7 ★` check.
- `pareto.ts` — Direct trip + timed 1-transfer itinerary builder (`2–15m`
  layover, `max(1.25 * T_base, T_base + 10m)` cap) and Pareto overtake dominance
  filter, running both a pooled `combined` pass and isolated per-`serviceTier`
  evaluations so surcharge expresses never erase budget services.
- `gtfs-parser.ts` — Streaming CSV/ZIP GTFS reader (`fflate`) that works
  identically in Node CLI (`scripts/compile-gtfs.ts`) and browser Web Workers
  (`/calculator`), reading only needed columns of `stop_times.txt` to keep peak
  browser RAM low even on 100 MB+ feeds.

> [!IMPORTANT]
> **Parity Gate:** Before shipping Phase 1, Vitest must assert exact parity
> (`|Δ H_eff| ≤ 0.1 min`, identical grades & `—` states) against our Dec 2026
> live GTFS golden vectors (`BART EMBR→DALY 5.2m/9.1m`, `EMBR→12TH 8.4m/16.0m`,
> `Caltrain Sunnyvale→San Bruno 30.6m/32.3m`, `SF→Broadway —/34.9m`,
> `SF→College Park 504.6m/—`, `Amtrak NYP→PHL 30.5m/46.2m`, and `Shin-Osaka`
> benchmarks).

### 5.2 Composable Design System (`src/design-system/`)

Direct TypeScript equivalent of `wg_design_system.py`:

- `tokens.ts` — `GRADE_META` (`A–F` + `—`), `MODE_COLORS`, `TIMELINE_COLORS`,
  protective keyline & hatch patterns.
- `logo.ts` — Pure-SVG `waitgradeLogoSvg()` and `waitgradeGlyphSvg()`.
- `icons.ts` — 7 standardized vector mode/transfer pictograms (`rail`, `hsr`,
  `metro`, `lrt`, `bus`, `airport`, `ferry`).
- `badge.ts` — Single `renderBadgeSvg()` and `renderBadgeHtml()` powering
  **Base Atom**, **Condensed `DAILY`**, **No-Service `—`**, and **Lockups A,
  B, and C**.
- `timeline.ts` — Horizontal timeline SVG builder (solid adjacent / dashed
  skipped segments, circular white dots with dashed rings for part-week stops,
  condensed `DAILY` / split `WD|WE` tiles, optional transfer stems).
- `schedule-bar.ts` — *"When Trains Run"* 24-hour SVG bar with true
  widest-overnight-gap detection (handles post-midnight runs like BART
  `05:05–01:10` cleanly).

### 5.3 Solving Exact Physical Print Sizing in `/studio`

To fix the scaling issues seen in early HTML studio prototypes, `/studio` will
separate **on-screen viewport scaling** from **physical print geometry**:

1. **True Physical Canvas Dimensions:** Each template renders inside an explicit
   physical-unit container (`A4`: `210mm × 297mm`, `US Letter`: `8.5in × 11in`,
   `A3`: `420mm × 297mm`, `US Tabloid`: `17in × 11in`, `Slim Strip`: `900mm ×
   84mm` or `36in × 3.25in`).
2. **Screen Preview Wrapper:** On screen, a lightweight zoom shell applies
   `transform: scale(fitRatio)` so the entire sheet fits cleanly on desktop or
   mobile without distorting aspect ratios or text wrapping.
3. **Exact `@media print` & Dynamic `@page` Injection:** Clicking **"Print /
   Save PDF"** injects the active paper's exact `@page { size: <paper>
   <orientation>; margin: 0; }`, resets the preview scale to `1`, hides Studio
   chrome, and forces `-webkit-print-color-adjust: exact; print-color-adjust:
   exact;`.
4. **Vector Export:** Every template also supports **Download SVG** (pure vector
   with embedded `@font-face` or system fallbacks) for agencies importing
   directly into Illustrator, InDesign, or signage RIP software.

---

## 6. Proposed Repository Layout (`ColtonProvias/WaitGrade`)

```text
WaitGrade/
├── docs/
│   ├── architecture_design_v1.md      # Approved copy of this design doc
│   ├── transit_frequency_spec_v0.1.md # Formal grading & visual specification
│   └── plates/                        # Reference design plates & website mockups (PNG)
├── public/
│   ├── brand/                         # waitgrade_logo_{mark,light,dark}.svg
│   ├── data/v1/                       # Static index.json, stations/*.json & featured snapshots ($0)
│   └── fonts/                         # Self-hosted Atkinson Hyperlegible Next & Mono (WOFF2)
├── src/
│   ├── core/                          # Pure TS grading engine + streaming GTFS parser
│   │   ├── tiers.ts
│   │   ├── headway.ts
│   │   ├── pareto.ts
│   │   ├── gtfs-parser.ts
│   │   └── types.ts
│   ├── design-system/                 # Single source of truth for badges, icons, timelines
│   │   ├── tokens.ts
│   │   ├── logo.ts
│   │   ├── icons.ts
│   │   ├── badge.ts
│   │   ├── timeline.ts
│   │   ├── schedule-bar.ts
│   │   └── footer.ts
│   ├── data/                          # Static station/agency loader + R2 fallback + edge cache
│   ├── layouts/                       # BaseLayout.astro, PrintLayout.astro
│   ├── components/                    # Static Astro UI components
│   ├── islands/                       # Preact interactive islands (Explorer, Studio, Calculator)
│   │   └── workers/gtfs.worker.ts     # Browser Web Worker for BYO GTFS zips
│   └── pages/
│       ├── index.astro                # Prerendered static
│       ├── about.astro                # Prerendered static (worked methodology + examples)
│       ├── spec.astro                 # Prerendered static
│       ├── design.astro               # Prerendered static
│       ├── explore.astro              # Prerendered static shell + client search island
│       ├── studio.astro               # Prerendered static shell + Print Studio island
│       ├── calculator.astro           # Prerendered static shell + Web Worker BYO island
│       ├── station/[stationSlug].astro                # Prerendered static HTML (multi-service hubs)
│       ├── trip/[originSlug]/[destSlug].astro         # Featured static + long-tail SSR
│       ├── line/[agency]/[lineId].astro               # Prerendered static HTML
│       ├── badge/                     # Edge-cached SVG Worker endpoints
│       │   ├── custom.svg.ts
│       │   ├── station/[stationSlug].svg.ts
│       │   ├── trip/[originSlug]/[destSlug].svg.ts
│       │   └── od/[agency]/[origin]/[dest].svg.ts
│       └── api/v1/                    # Edge-cached JSON Worker endpoints (R2 backed)
│           ├── stations.ts
│           ├── station/[stationSlug].ts
│           ├── trip/[originSlug]/[destSlug].ts
│           └── od/[agency]/[origin]/[dest].ts
├── scripts/
│   ├── compile-gtfs.ts                # CLI compiler: GTFS zips + hubs crosswalk -> Station & Agency JSON
│   ├── publish-r2.ts                  # Uploads validated snapshots to R2 DATA_BUCKET + public/data/
│   ├── hubs.config.json               # Multi-agency station crosswalk (e.g. millbrae -> bart:MLBR + caltrain:millbrae)
│   └── feeds.config.json              # Feed URLs, canonical route configs & curated benchmarks
├── tests/
│   ├── core.parity.test.ts            # Golden parity assertions vs. Python reference data
│   ├── badge.svg.test.ts              # Valid XML + lockup/DAILY/no-service geometry tests
│   └── e2e/studio-print.spec.ts       # Playwright viewport & @page print dimension checks
├── .github/workflows/
│   ├── ci.yml                         # Typecheck, Vitest, Astro build, Playwright smoke test
│   └── refresh-gtfs.yml               # Weekly scheduled GTFS compile + parity gate + R2/SSG deploy
├── astro.config.mjs
├── wrangler.jsonc
├── package.json
└── tsconfig.json
```

---

## 7. Phased Implementation Plan

| Phase | Scope & Deliverables | Exit Criteria / Verification |
| :--- | :--- | :--- |
| **Phase 0: Repo Bootstrap & Foundation** | Commit spec (`transit_frequency_spec_v0.1.md`), design doc, mockup plates, and SVG logos into `ColtonProvias/WaitGrade`. Scaffold Astro + `@astrojs/cloudflare` + Preact + TypeScript + Vitest + self-hosted Atkinson Hyperlegible fonts + asset-first `wrangler.jsonc` (`R2`, `ASSETS`, `logs`, `traces` @ `0.01`). Run `wrangler types`. | `npm run build`, `npm run typecheck`, and local `wrangler dev` serve `/` with Atkinson fonts loaded and zero errors. |
| **Phase 1: TypeScript Core Engine & Station Crosswalk Pipeline** | Implement `src/core/` (`tiers`, `headway`, `pareto`, `gtfs-parser`), `scripts/hubs.config.json` multi-service station crosswalk (`millbrae`, `sf-embarcadero`, `san-jose-diridon`, `shin-osaka`), and `scripts/compile-gtfs.ts`. Compile live feeds (**BART**, **Caltrain**, **Amtrak**, **VTA**) + **Shin-Osaka** into `public/data/v1/stations/*.json` + R2 `DATA_BUCKET`. | `vitest` passes 100% of golden parity vectors (`BART`, `Caltrain`, `Millbrae BART + Caltrain`, `Amtrak`, `Shin-Osaka`, `Broadway —`, `College Park —`, `24/7 ★`, midnight wrap). |
| **Phase 2: Shared Design System, Calm Home, About, Badges & API** | Implement `src/design-system/` (all 3 lockups, `DAILY`, `—`, 7 SVG icons, solid/dashed timelines, 24h bar). Build calm static `/` (`From → To` lookup + convenience grade strip), `/about` (linear 5-step methodology, 70-train cluster visual, worked benchmarks, collapsible math), `/spec`, `/design`, and edge-cached `/badge/*.svg` + `/api/v1/*`. | Valid XML SVG checks across all badge query permutations; visual check of calm UI spacing, `/about` clarity, multi-surface contrast & route-collision proof; cache headers & JSON logs verified locally. |
| **Phase 3: Station Hubs, Trip Convenience & Line Explorer** | Build `/explore`, prerendered `/station/[stationSlug]` (including multi-service `/station/millbrae`) and `/line/[agency]/[lineId]`, plus hybrid `/trip/[originSlug]/[destSlug]` (multi-tier e.g. `/trip/tokyo/shin-osaka` w/ Combined + tiers beneath) backed by static snapshots / R2 fallback with quiet links into `/studio`. | Live local rendering of `Embarcadero → Daly City`, `Tokyo → Shin-Osaka` (multi-tier), multi-service `/station/millbrae`, `Shin-Osaka`, and Caltrain strip map verified on desktop & `390px` mobile with `0` Worker invocations on static pages. |
| **Phase 4: Print Studio & BYO GTFS Calculator** | Build `/studio` (`01A`, `01B`, `02`, `03`, `04` templates with millimeter-accurate `@page` print CSS & SVG download) and `/calculator` (Web Worker streaming `.zip` GTFS parser + manual timetable builder + URL hash sharing + "Send to Studio"). | Playwright tests verify exact print page dimensions (`A4`/`Letter`/`A3`/`Tabloid`) with zero clipping; dropping real `caltrain.zip` & `bart.zip` in `/calculator` computes live grades in-browser cleanly. |
| **Phase 5: CI/CD, Cost Guardrails & Production Deploy** | Add `.github/workflows/ci.yml` and weekly `refresh-gtfs.yml`, deploy to Cloudflare Workers Free (\$0/mo) + `waitgrade.org` / `waitgrade.com` custom domains + Cloudflare Web Analytics, and verify asset-first routing & edge caching. | Live deployment passing smoke tests across static pages, SSR trips, SVG badges, JSON API, and Cloudflare observability verifying `< 1%` Worker invocations per page view. |

---

## 8. Future Evolution (v2 Roadmap — Deferred Cleanly)

Because v1 separates **storage (`DATA_BUCKET` + static `/data/v1/`)**, **core
evaluation (`src/core/`)**, and **presentation (`src/design-system/`)**, future
upgrades require zero URL or UI rewrites:

- **Historical Grade Tracking (v2):** Add **Cloudflare D1** + **Cron Triggers /
  Workflows** to record monthly snapshots per corridor and render *"Did service
  improve after the timetable change?"* trendlines.
- **Observed vs. Scheduled Grades (v2):** Ingest GTFS-RT / AVL feeds (Section
  5.5 of the spec) to pair Scheduled WaitGrades against Observed real-world
  WaitGrades.
- **Server-Side PDF Export (Optional v2):** If agencies need automated batch PDF
  generation via API (e.g., `/print/station/millbrae.pdf`), add **Cloudflare
  Browser Rendering** as an optional endpoint without changing the HTML/CSS print
  templates.

---

## 9. Quick Confirmations Before Phase 0

Before committing this plan and scaffolding `ColtonProvias/WaitGrade`, please
confirm or adjust any of these four defaults (plus feedback on the three visual
mockup plates above):

1. **Islands Library:** **Preact** (`~4 KB` gzipped, recommended for speed & tiny
   static bundle) vs. **React** inside Astro islands?
2. **Initial Agency Roster for v1 Launch:** Start with the **4 live Dec 2026
   GTFS feeds we already tested (`BART`, `Caltrain`, `Amtrak`, `VTA`) + curated
   `Shin-Osaka`**, or add 1–2 additional public GTFS feeds right away (e.g.,
   `SF Muni`, `NYC MTA Subway`, `WMATA`)?
3. **PDF Export Strategy in `/studio`:** **Client-side exact `@page`
   Print-to-PDF + Pure Vector SVG Download** for v1 (\$0 server cost, works
   offline & with BYO GTFS), deferring server-side PDF rendering to v2?
4. **Repository License & Primary Domain:** `MIT` (code) + `CC BY 4.0`
   (spec/docs), with **`waitgrade.org`** as canonical domain and `waitgrade.com`
   redirecting to it?

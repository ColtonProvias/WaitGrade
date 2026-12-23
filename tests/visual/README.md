# Visual Regression (Screen-Diff) Testing

WaitGrade uses `@playwright/test` to verify visual consistency across both isolated UI components and full rendered pages at 4 strategic viewports:

| Project | Viewport | Input | Breakpoints Covered |
|---|---|---|---|
| `mobile-320` | `320×568` | Touch (`hasTouch: true`) | `<=400px` compact nav, narrow card/rail layout |
| `mobile-390` | `390×844` | Touch (`hasTouch: true`) | `<=400px`–`<=768px`, `(pointer: coarse)` 44px touch targets |
| `tablet-768` | `768×1024` | Desktop pointer | `<=768px` / `<=820px` stacking boundaries |
| `desktop-1440` | `1440×900` | Desktop pointer | Full multi-column grids, trip header badge alignment |

## Two-Tier Architecture

1. **Component Gallery (`tests/visual/components.visual.spec.ts`)**
   - Served by a fast Vite dev server (`scripts/visual-harness-server.ts`) mounting `tests/visual/harness/main.tsx`.
   - Imports WaitGrade's real CSS (`global.css`, `pages.css`, `islands.css`) and self-hosted Atkinson Hyperlegible fonts.
   - Renders every interactive Preact island and design-system matrix (SVG/HTML badges, 24h schedule bars, OpenGraph PNG cards) from `tests/visual/fixtures.ts`.
2. **Full Pages (`tests/visual/pages.visual.spec.ts`)**
   - Served by `scripts/visual-site-server.ts`, which writes `tests/visual/fixtures.ts` to `.cache/visual-data/`, builds Astro into an isolated `.cache/visual-output/` Build Output v1 tree with `WAITGRADE_DATA_DIR` and frozen `WAITGRADE_NOW_ISO`, seeds local Miniflare R2 storage, and serves the Worker via Miniflare v5.
   - Verifies full SSR + island hydration across `/`, `/explore`, `/station/*`, `/trip/*`, `/location/*`, `/agencies`, `/changes`, `/design`, `/about`, `/spec`, and `404`.

## Commands

- Run all visual diffs (components + full pages across 4 viewports):
  ```bash
  npm run test:visual
  ```
- Run only the fast isolated component suite (skips Astro build and Wrangler):
  ```bash
  npm run test:visual:components
  ```
- Run only the full-page Astro + Worker suite:
  ```bash
  npm run test:visual:pages
  ```
- Inspect the interactive HTML diff report (side-by-side, slider, diff overlay):
  ```bash
  npm run test:visual:report
  ```

## Updating Golden Baselines

Golden PNGs are committed under `tests/visual/__snapshots__/{projectName}/` and generated on Linux (`ubuntu-latest` / Playwright Chromium) so CI matches deterministically without `{platform}` divergence:

- **On Linux:**
  ```bash
  npm run test:visual:update
  ```
- **On macOS / Windows (via Playwright's Linux Docker image):**
  ```bash
  npm run test:visual:update:docker
  ```
- **Without Docker (via GitHub Actions):**
  Trigger the **Update Visual Baselines** (`workflow_dispatch`) workflow in GitHub Actions, download the `visual-baselines` artifact, and copy its contents into `tests/visual/__snapshots__/`.

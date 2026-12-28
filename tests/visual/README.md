# Visual Regression (Screen-Diff) Testing

WaitGrade uses `@playwright/test` to verify visual consistency across isolated
UI components, shared chrome, and deduplicated core pages. Most specs run on
`mobile-390` and `desktop-1440` by default, with targeted `mobile-320` and
`tablet-768` breakpoint smoke checks.

| Project | Viewport | Input | Coverage |
| --- | --- | --- | --- |
| `mobile-320` | `320×568` | Touch (`hasTouch: true`) | Light `header.calm-nav`, `trip-lookup-hero`, `station-board` smoke |
| `mobile-390` | `390×844` | Touch (`hasTouch: true`) | Default mobile matrix (chrome, components, pages, dark mode) |
| `tablet-768` | `768×1024` | Desktop pointer | Light `header.calm-nav`, `trip-lookup-hero`, `design-system-matrix` smoke |
| `desktop-1440` | `1440×900` | Desktop pointer | Default desktop matrix (chrome, components, pages, dark mode) |

## Architecture

1. **Shared Chrome (`tests/visual/chrome.visual.spec.ts`)**
   - Decouples `header.calm-nav` and `footer.site-footer` on `/` from page
     screenshots so header/footer changes only diff chrome baselines.
   - Light `header.calm-nav` covers all 4 viewports; light
     `footer.site-footer`, dark `header.calm-nav`, and dark
     `footer.site-footer` cover `mobile-390` and `desktop-1440` (10 PNGs
     total).
2. **Component Gallery (`tests/visual/components.visual.spec.ts`)**
   - Served by a fast Vite dev server (`scripts/visual-harness-server.ts`)
     mounting `tests/visual/harness/main.tsx` with real CSS (`global.css`,
     `pages.css`, `islands.css`) and self-hosted Atkinson Hyperlegible fonts.
   - Covers 21 component states on `mobile-390` and `desktop-1440` plus 4
     breakpoint smoke captures (`trip-lookup-hero` and `station-board` at
     `mobile-320`; `trip-lookup-hero` and `design-system-matrix` at
     `tablet-768`) = 46 PNGs total.
3. **Core Pages (`tests/visual/pages.visual.spec.ts`)**
   - Served by `scripts/visual-site-server.ts` from `.cache/visual-data/` and
     `.cache/visual-output/` using frozen `WAITGRADE_NOW_ISO`.
   - Captures only `main#main-content` (excluding header/footer chrome) via
     `expectMainScreenshot` in `tests/visual/snapshot-runtime.ts`. Compact
     routes (`home`, `near-results`, `station-hub-collapsed`) capture the full
     `main#main-content` locator; tall routes (`trip-direct`, `agency-report`,
     `line-strip`, `methodology`, `spec`) clip `main#main-content` to the
     viewport height (16 PNGs total).
4. **Dark Mode (`tests/visual/dark-mode.visual.spec.ts`)**
   - Runs 4 core routes (`home`, `trip-direct`, `station-hub-collapsed`, `spec`)
     on `mobile-390` and `desktop-1440` using the same `expectMainScreenshot`
     helper (8 PNGs total).

## Commands

- Run all visual diffs (80 PNGs across chrome, components, pages, and dark
  mode):

  ```bash
  npm run test:visual
  ```

- Run only the fast isolated component suite (skips Astro build and Wrangler):

  ```bash
  npm run test:visual:components
  ```

- Run only the core-page spec:

  ```bash
  npm run test:visual:pages
  ```

- Inspect the interactive HTML diff report (side-by-side, slider, diff overlay):

  ```bash
  npm run test:visual:report
  ```

## Updating Golden Baselines

Golden PNGs are committed under `tests/visual/__snapshots__/{projectName}/` and
generated on Linux (`ubuntu-latest` / Playwright Chromium) so CI matches
deterministically without `{platform}` divergence:

- **On Linux:**

  ```bash
  npm run test:visual:update:all
  ```

- **On macOS / Windows (via Playwright's Linux Docker image):**

  ```bash
  npm run test:visual:update:docker:all
  ```

- **Without Docker (via GitHub Actions):**
  Trigger the **Update Visual Baselines** (`workflow_dispatch`) workflow in
  GitHub Actions, download the `visual-baselines` artifact, and copy its
  contents into `tests/visual/__snapshots__/`.

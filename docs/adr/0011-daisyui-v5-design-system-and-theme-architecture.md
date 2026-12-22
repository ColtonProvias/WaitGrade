# 0011. DaisyUI v5 design system and theme architecture

Status: Accepted · Date: 2026-12-21

## TL;DR

- Adopt DaisyUI v5 with custom `@plugin "daisyui/theme"` light and dark themes,
  replacing hand-rolled `.wg-btn`/`.wg-chip`/`.wg-table` primitives.
- Use SSR cookie plus inline-script no-flash theme switching and edge-cached
  CSS on Cloudflare Workers.
- Stay web-first (no native mobile app for now; optional PWA later), verified
  in CI with `@axe-core/playwright` across light and dark schemes.

## Context

- The codebase currently carries 97 divergent button, chip, tab, and select
  rules across 9,000+ lines of custom CSS with undefined custom properties on
  `/changes`.
- Expanding the brand system for casual riders requires cohesive light/dark
  theming, accessible controls, and minimal hand-rolled CSS maintenance.

## Decision

- Adopt DaisyUI v5 (Tailwind v4) with custom `@plugin "daisyui/theme"` themes
  defining brand colors, architectural radii, zero shadows, and
  `light --default, dark --prefersdark;`.
- Implement SSR cookie plus inline-script no-flash theme switching.
- Serve compiled CSS with Cloudflare Workers edge caching.
- Update Stylelint configuration to support Tailwind v4 / DaisyUI v5 directives
  cleanly.
- Enforce automated WCAG 2.2 AA accessibility checks (`@axe-core/playwright`)
  across `light` and `dark` themes after UI migration settles, plus manual
  contrast spot-checks on generated SVG/PNG badges and share cards.
- Product stance: stay web-first with no native mobile app; revisit an optional
  PWA later.

## Consequences

- Good: replaces bespoke component CSS with a maintained, accessible primitive
  set and first-class dark mode.
- Good: zero flash of wrong theme on initial SSR page load.
- Bad: adds Tailwind v4 + DaisyUI v5 build tooling and requires updating
  Stylelint rules and visual snapshot baselines.
- Bad: Playwright visual baselines should focus on light mode plus targeted
  dark-mode checks to avoid doubling CI snapshot runtime.

## Links

- [UX and Visual Design Spec](../design/ux-and-visual-design-spec.md)

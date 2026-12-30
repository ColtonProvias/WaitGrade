import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import {expect, test, type Page} from '@playwright/test';

const CANONICAL_REGION_IDS = Object.keys(
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../src/core/region-meta.json'),
      'utf-8',
    ),
  ) as Record<string, unknown>,
);

const WCAG_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
] as const;

const COLOR_SCHEMES = ['light', 'dark'] as const;
type ColorScheme = (typeof COLOR_SCHEMES)[number];

interface A11yRoute {
  readonly name: string;
  readonly path: string;
  readonly allowHttp404?: boolean;
  readonly waitForSelector?: string;
}

const ROUTES: readonly A11yRoute[] = [
  {name: 'home', path: '/'},
  {name: 'explore', path: '/explore', waitForSelector: '.exp-results'},
  {name: 'agencies', path: '/agencies', waitForSelector: '.agd-toolbar'},
  {name: 'changes', path: '/changes', waitForSelector: '.chg-results'},
  {name: 'about', path: '/about'},
  {name: 'methodology', path: '/methodology'},
  {name: 'terms', path: '/terms'},
  {name: 'spec', path: '/spec'},
  {name: 'design', path: '/design', waitForSelector: '.bp-preview svg'},
  {
    name: 'near',
    path: '/near?lat=37.785&lon=-122.396&label=94105%20(Embarcadero)&region=bay-area&q=94105',
    waitForSelector: '.near-stop-card',
  },
  {name: 'station-hub', path: '/station/ussfo-mlbr'},
  {
    name: 'station-single-line',
    path: '/station/ussjc-snv',
    waitForSelector: '.sb-current-row',
  },
  {name: 'trip-direct', path: '/trip/ussfo-embr/ussfo-daly'},
  {
    name: 'agency-caltrain',
    path: '/agency/caltrain',
    waitForSelector: '.ag-tab-bar, .ag-kpi-disclosure',
  },
  {
    name: 'line-caltrain-mainline',
    path: '/line/caltrain/mainline',
    waitForSelector: '.line-spine-card',
  },
  {
    name: 'location-usoak',
    path: '/location/usoak',
    waitForSelector: 'a[href^="/station/usoak-"]',
  },
  {
    name: 'not-found',
    path: '/does-not-exist-404',
    allowHttp404: true,
  },
];

async function openAndSettle(
  page: Page,
  path: string,
  colorScheme: ColorScheme,
  opts?: {allowHttp404?: boolean; waitForSelector?: string},
): Promise<void> {
  await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
  const response = await page.goto(path, {waitUntil: 'domcontentloaded'});
  if (response) {
    const status = response.status();
    if (opts?.allowHttp404) {
      expect(status, `Expected 404 for ${path}`).toBe(404);
    } else {
      expect(status, `Unexpected HTTP ${status} for ${path}`).toBeLessThan(400);
    }
  }
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  if (opts?.waitForSelector) {
    await expect(page.locator(opts.waitForSelector).first()).toBeVisible();
  }
  await page.waitForTimeout(150);
}

function formatViolations(
  violations: ReadonlyArray<{
    id: string;
    impact?: string | null;
    description: string;
    nodes: ReadonlyArray<{target: unknown; failureSummary?: string}>;
  }>,
): string {
  return violations
    .map((v) => {
      const sampleTargets = v.nodes
        .slice(0, 5)
        .map(
          (n) => `  - ${JSON.stringify(n.target)}: ${n.failureSummary ?? ''}`,
        )
        .join('\n');
      return `[${v.impact ?? 'unknown'}] ${v.id}: ${v.description} (${v.nodes.length} node(s))\n${sampleTargets}`;
    })
    .join('\n\n');
}

async function assertNoAxeViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({page})
    .withTags([...WCAG_TAGS])
    .analyze();
  expect(
    results.violations,
    `WCAG 2.2 AA violations on ${label}:\n\n${formatViolations(results.violations)}`,
  ).toEqual([]);
}

for (const scheme of COLOR_SCHEMES) {
  test.describe(`WCAG 2.2 AA (${scheme})`, () => {
    for (const route of ROUTES) {
      test(`${route.name} (${scheme})`, async ({page}) => {
        await openAndSettle(page, route.path, scheme, {
          allowHttp404: route.allowHttp404,
          waitForSelector: route.waitForSelector,
        });
        await assertNoAxeViolations(page, `${route.name} [${scheme}]`);
      });
    }

    test(`interactive: station accordion expanded (${scheme})`, async ({
      page,
    }) => {
      await openAndSettle(page, '/station/ussfo-mlbr', scheme);
      await page.locator('button.sb-line-head-btn').first().click();
      await expect(page.locator('.sb-current-row').first()).toBeVisible();
      await page.waitForTimeout(150);
      await assertNoAxeViolations(
        page,
        `station accordion expanded [${scheme}]`,
      );
    });

    test(`interactive: agency stations tab and KPI disclosure expanded (${scheme})`, async ({
      page,
    }) => {
      await openAndSettle(page, '/agency/caltrain', scheme, {
        waitForSelector: '.ag-kpi-disclosure',
      });
      await page.getByRole('tab', {name: /Stations/i}).click();
      await page.locator('.ag-kpi-summary').click();
      await expect(page.locator('.ag-kpi-grid')).toBeVisible();
      await page.waitForTimeout(150);
      await assertNoAxeViolations(
        page,
        `agency stations tab + KPI disclosure [${scheme}]`,
      );
    });

    test(`interactive: trip math dialog open (${scheme})`, async ({page}) => {
      await openAndSettle(page, '/trip/ussfo-embr/ussfo-daly', scheme);
      await page.locator('button[aria-haspopup="dialog"]').first().click();
      await expect(page.locator('dialog.trip-math-dialog')).toBeVisible();
      await page.waitForTimeout(150);
      await assertNoAxeViolations(page, `trip math dialog [${scheme}]`);
    });

    test(`interactive: explore sort header and filter dropdown (${scheme})`, async ({
      page,
    }, testInfo) => {
      await page.route('**/data/v1/client-index.json', async (route) => {
        const response = await route.fetch();
        const payload = (await response.json()) as {
          regions?: Record<string, unknown>;
        };
        const injectedRegions: Record<string, unknown> = {
          ...(payload.regions ?? {}),
        };
        for (const regionId of CANONICAL_REGION_IDS) {
          injectedRegions[regionId] ??= {
            stationCount: 1,
            searchFile: `regions/${regionId}.search.json`,
          };
        }
        await route.fulfill({
          response,
          json: {...payload, regions: injectedRegions},
        });
      });
      await openAndSettle(page, '/explore', scheme, {
        waitForSelector: '.exp-results',
      });
      const regionBtn = page.getByRole('button', {name: /^Region\b/});
      if (testInfo.project.name === 'mobile-390') {
        const firstCardBox = await page
          .locator('.exp-mobile-only .wg-mcard')
          .first()
          .boundingBox();
        expect(
          firstCardBox,
          'Expected first mobile card on /explore',
        ).not.toBeNull();
        expect(firstCardBox?.y ?? Infinity).toBeLessThan(800);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        );
        expect(overflow, 'Expected zero horizontal overflow on /explore').toBe(
          true,
        );
        for (const [label, loc] of [
          ['Region', regionBtn],
          ['Filters & sort', page.locator('.exp-mobile-toggle')],
        ] as const) {
          const box = await loc.boundingBox();
          expect(box, `Expected ${label} button bounding box`).not.toBeNull();
          expect(box?.width ?? 0, `${label} width`).toBeGreaterThanOrEqual(
            43.5,
          );
          expect(box?.height ?? 0, `${label} height`).toBeGreaterThanOrEqual(
            43.5,
          );
        }
      }
      await regionBtn.click();
      const regionGroup = page.getByRole('group', {name: 'Region options'});
      await expect(regionGroup).toBeVisible();
      await expect(regionGroup.getByRole('checkbox')).toHaveCount(
        CANONICAL_REGION_IDS.length,
      );
      await page.waitForTimeout(150);
      await assertNoAxeViolations(page, `explore region dropdown [${scheme}]`);
      await page.keyboard.press('Escape');
      if (testInfo.project.name === 'desktop-1440') {
        await page.locator('.exp-desktop-only th button').first().click();
      } else {
        await page.locator('.exp-mobile-toggle').click();
        await expect(page.locator('#explore-secondary-filters')).toBeVisible();
      }
      await page
        .getByRole('button', {name: /Agency/i})
        .first()
        .click();
      await page.waitForTimeout(150);
      await assertNoAxeViolations(
        page,
        `explore sort + filter dropdown [${scheme}]`,
      );
    });

    test(`layout: spec responsive table, overflow, code wrapping, and zero-JS (${scheme})`, async ({
      page,
    }, testInfo) => {
      await openAndSettle(page, '/spec', scheme);
      expect(await page.locator('script').count()).toBe(0);

      if (testInfo.project.name === 'desktop-1440') {
        const tableMetrics = await page.evaluate(() => {
          const wrap = document.querySelector('.spec-table-wrap');
          if (!wrap) {
            return null;
          }
          return {
            scrollWidth: wrap.scrollWidth,
            clientWidth: wrap.clientWidth,
          };
        });
        expect(
          tableMetrics,
          'Expected .spec-table-wrap on /spec',
        ).not.toBeNull();
        if (!tableMetrics) {
          return;
        }
        expect(tableMetrics.scrollWidth).toBeLessThanOrEqual(
          tableMetrics.clientWidth,
        );
        return;
      }

      for (const viewport of [
        {width: 390, height: 844},
        {width: 320, height: 568},
      ]) {
        await page.setViewportSize(viewport);
        const layout = await page.evaluate(() => {
          const doc = document.documentElement;
          // Allow 0.5px tolerance for fractional subpixel rounding.
          const codeOverflows = Array.from(
            document.querySelectorAll('.spec-section code'),
          )
            .map((code) => {
              const section = code.closest('.spec-section');
              if (!section) {
                return 0;
              }
              return (
                code.getBoundingClientRect().right -
                section.getBoundingClientRect().right
              );
            })
            .filter((overflow) => overflow > 0.5);
          const mathOverflows = Array.from(
            document.querySelectorAll('.spec-math-block'),
          )
            .map((block) => {
              const section = block.closest('.spec-section');
              if (!section) {
                return 0;
              }
              return (
                block.getBoundingClientRect().right -
                section.getBoundingClientRect().right
              );
            })
            .filter((overflow) => overflow > 0.5);
          return {
            docScrollWidth: doc.scrollWidth,
            docClientWidth: doc.clientWidth,
            codeOverflows,
            mathOverflows,
            scriptCount: document.querySelectorAll('script').length,
          };
        });
        expect(
          layout.docScrollWidth,
          `Horizontal overflow on /spec (${scheme}, ${viewport.width}px)`,
        ).toBeLessThanOrEqual(layout.docClientWidth);
        expect(
          layout.codeOverflows,
          `Inline <code> overflow on /spec (${scheme}, ${viewport.width}px)`,
        ).toEqual([]);
        expect(
          layout.mathOverflows,
          `.spec-math-block overflow on /spec (${scheme}, ${viewport.width}px)`,
        ).toEqual([]);
        expect(layout.scriptCount).toBe(0);
      }
    });
  });
}

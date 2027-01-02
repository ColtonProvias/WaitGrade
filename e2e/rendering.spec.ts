import {expect, test, type Page} from '@playwright/test';
import {VISUAL_FIXED_NOW_ISO} from '../tests/visual/clock.js';

const COLOR_SCHEMES = ['light', 'dark'] as const;
type ColorScheme = (typeof COLOR_SCHEMES)[number];

interface RenderingRoute {
  readonly name: string;
  readonly path: string;
  readonly waitForSelector?: string;
}

const ROUTES: readonly RenderingRoute[] = [
  {name: 'home', path: '/'},
  {
    name: 'near-results',
    path: '/near?lat=37.785&lon=-122.396&label=94105%20(Embarcadero)&region=bay-area&q=94105',
    waitForSelector: '.near-stop-card',
  },
  {name: 'station-hub', path: '/station/ussfo-mlbr'},
  {name: 'trip-direct', path: '/trip/ussfo-embr/ussfo-daly'},
  {
    name: 'agency-report',
    path: '/agency/caltrain',
    waitForSelector: '.ag-kpi-disclosure',
  },
  {
    name: 'line-strip',
    path: '/line/caltrain/mainline',
    waitForSelector: '.line-spine-card',
  },
  {name: 'methodology', path: '/methodology'},
  {name: 'spec', path: '/spec'},
];

const HOME_ROUTE: RenderingRoute = {name: 'home', path: '/'};

async function openAndSettle(
  page: Page,
  route: RenderingRoute,
  colorScheme: ColorScheme,
): Promise<{assertNoErrors: () => void}> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });

  await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
  await page.clock.setFixedTime(VISUAL_FIXED_NOW_ISO);
  const response = await page.goto(route.path, {
    waitUntil: 'domcontentloaded',
  });
  expect(
    response?.status() ?? 0,
    `Unexpected HTTP status for ${route.path}`,
  ).toBeLessThan(400);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  if (route.waitForSelector) {
    await expect(page.locator(route.waitForSelector).first()).toBeVisible();
  }
  return {
    assertNoErrors: () => {
      expect(errors, `Browser errors on ${route.path}`).toEqual([]);
    },
  };
}

async function assertNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const widths = await page.evaluate(() => {
    const doc = document.documentElement;
    return {scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth};
  });
  expect(
    widths.scrollWidth,
    `Horizontal overflow on ${label}`,
  ).toBeLessThanOrEqual(widths.clientWidth);
}

for (const scheme of COLOR_SCHEMES) {
  test.describe(`rendering (${scheme})`, () => {
    for (const route of ROUTES) {
      test(`${route.name}: chrome, key content, and no overflow`, async ({
        page,
      }) => {
        const {assertNoErrors} = await openAndSettle(page, route, scheme);
        await expect(page.locator('header.calm-nav')).toBeVisible();
        await expect(page.locator('main#main-content')).toBeVisible();
        await expect(page.locator('footer.site-footer')).toBeVisible();
        await assertNoHorizontalOverflow(page, `${route.name} (${scheme})`);
        assertNoErrors();
      });
    }
  });
}

test.describe('narrow-viewport overflow (320px)', () => {
  for (const route of ROUTES) {
    test(`${route.name}: no horizontal overflow at 320px`, async ({page}) => {
      await openAndSettle(page, route, 'light');
      await page.setViewportSize({width: 320, height: 568});
      await assertNoHorizontalOverflow(page, `${route.name} (320px)`);
    });
  }
});

test.describe('theme and grade tokens', () => {
  test('dark scheme applies a distinct page background', async ({page}) => {
    await openAndSettle(page, HOME_ROUTE, 'light');
    const lightBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    await openAndSettle(page, HOME_ROUTE, 'dark');
    const darkBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(lightBg, 'Expected a light-mode page background').not.toBe('');
    expect(darkBg, 'Expected a dark-mode page background').not.toBe('');
    expect(
      darkBg,
      'Expected the dark scheme to change the page background',
    ).not.toBe(lightBg);
  });

  test('scale strip renders distinct grade colors', async ({page}) => {
    await openAndSettle(page, HOME_ROUTE, 'light');
    const colors = await page.evaluate(() => {
      const tiles = document.querySelectorAll<HTMLElement>(
        '.scale-tile[data-grade]',
      );
      const byGrade = new Map<string, string>();
      for (const tile of tiles) {
        const grade = tile.dataset.grade;
        if (!grade || grade === 'none') {
          continue;
        }
        byGrade.set(grade, getComputedStyle(tile).backgroundColor);
      }
      return Object.fromEntries(byGrade);
    });
    const distinctColors = Object.values(colors);
    expect(
      distinctColors.length,
      'Expected A–F scale tiles on /',
    ).toBeGreaterThanOrEqual(2);
    expect(
      new Set(distinctColors).size,
      'Expected each grade tile to render a distinct background',
    ).toBe(distinctColors.length);
  });
});

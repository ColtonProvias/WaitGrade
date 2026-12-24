import {expect, test} from '@playwright/test';
import {
  SITE_BASE_URL,
  VISUAL_WATCHLIST_ITEMS,
  VISUAL_WATCHLIST_STORAGE_KEY,
  openVisualUrl,
  settleVisualPage,
} from './snapshot-runtime.js';

interface PageVisualCase {
  readonly name: string;
  readonly path: string;
  readonly allowHttp404?: boolean;
  readonly waitForSelector?: string;
}

const PAGE_CASES: readonly PageVisualCase[] = [
  {name: 'home', path: '/'},
  {
    name: 'near-results',
    path: '/near?lat=37.785&lon=-122.396&label=94105%20(Embarcadero)&region=bay-area&q=94105',
    waitForSelector: '.near-stop-card',
  },
  {
    name: 'explore',
    path: '/explore',
    waitForSelector: 'a.wg-station-card',
  },
  {name: 'station-hub-collapsed', path: '/station/ussfo-mlbr'},
  {
    name: 'station-single-line',
    path: '/station/ussjc-snv',
    waitForSelector: '.sb-current-row',
  },
  {name: 'trip-direct', path: '/trip/ussfo-embr/ussfo-daly'},
  {name: 'trip-multitier', path: '/trip/jptyo-tyo/jposa-sos'},
  {name: 'trip-multihop', path: '/trip/ussjc-snv/usamr-gnb'},
  {
    name: 'location-city',
    path: '/location/usoak',
    waitForSelector: 'a[href^="/station/usoak-"]',
  },
  {name: 'agencies', path: '/agencies', waitForSelector: 'article.agency-card'},
  {
    name: 'agency-report',
    path: '/agency/caltrain',
    waitForSelector: '.ag-dist-head',
  },
  {
    name: 'line-strip',
    path: '/line/caltrain/mainline',
    waitForSelector: '.line-spine-card',
  },
  {
    name: 'changes',
    path: '/changes',
    waitForSelector: 'article.wg-panel',
  },
  {name: 'design', path: '/design', waitForSelector: '.bp-preview svg'},
  {name: 'about', path: '/about'},
  {name: 'methodology', path: '/methodology'},
  {name: 'terms', path: '/terms'},
  {name: 'spec', path: '/spec'},
  {name: 'not-found', path: '/does-not-exist-404', allowHttp404: true},
];

for (const pageCase of PAGE_CASES) {
  test(`page: ${pageCase.name}`, async ({page}) => {
    const {assertNoErrors} = await openVisualUrl(
      page,
      `${SITE_BASE_URL}${pageCase.path}`,
      {allowHttp404: pageCase.allowHttp404},
    );

    if (pageCase.waitForSelector) {
      await expect(
        page.locator(pageCase.waitForSelector).first(),
      ).toBeVisible();
      await settleVisualPage(page);
    }

    await expect(page).toHaveScreenshot(`page-${pageCase.name}.png`, {
      fullPage: true,
    });
    assertNoErrors();
  });
}

test('page: station-hub-expanded', async ({page}) => {
  const {assertNoErrors} = await openVisualUrl(
    page,
    `${SITE_BASE_URL}/station/ussfo-mlbr`,
  );

  await page.locator('button.sb-line-head-btn').first().click();
  await expect(page.locator('.sb-current-row').first()).toBeVisible();
  await settleVisualPage(page);

  await expect(page).toHaveScreenshot('page-station-hub-expanded.png', {
    fullPage: true,
  });
  assertNoErrors();
});

test('page: home-watchlist', async ({page}) => {
  await page.addInitScript(
    ({key, value}) => {
      window.localStorage.setItem(key, value);
    },
    {
      key: VISUAL_WATCHLIST_STORAGE_KEY,
      value: JSON.stringify(VISUAL_WATCHLIST_ITEMS),
    },
  );

  const {assertNoErrors} = await openVisualUrl(page, `${SITE_BASE_URL}/`);

  await expect(page.locator('.watchlist-item-link').first()).toBeVisible();
  await expect(page.locator('.watchlist-change-pill').first()).toBeVisible();
  await settleVisualPage(page);

  await expect(page).toHaveScreenshot('page-home-watchlist.png', {
    fullPage: true,
  });
  assertNoErrors();
});

import {expect, test} from '@playwright/test';
import {
  SITE_BASE_URL,
  expectMainScreenshot,
  openVisualUrl,
  settleVisualPage,
} from './snapshot-runtime.js';

interface PageVisualCase {
  readonly name: string;
  readonly path: string;
  readonly clipToViewport: boolean;
  readonly waitForSelector?: string;
}

const PAGE_CASES: readonly PageVisualCase[] = [
  {name: 'home', path: '/', clipToViewport: false},
  {
    name: 'near-results',
    path: '/near?lat=37.785&lon=-122.396&label=94105%20(Embarcadero)&region=bay-area&q=94105',
    clipToViewport: false,
    waitForSelector: '.near-stop-card',
  },
  {
    name: 'station-hub-collapsed',
    path: '/station/ussfo-mlbr',
    clipToViewport: false,
  },
  {
    name: 'trip-direct',
    path: '/trip/ussfo-embr/ussfo-daly',
    clipToViewport: true,
  },
  {
    name: 'agency-report',
    path: '/agency/caltrain',
    clipToViewport: true,
    waitForSelector: '.ag-kpi-disclosure',
  },
  {
    name: 'line-strip',
    path: '/line/caltrain/mainline',
    clipToViewport: true,
    waitForSelector: '.line-spine-card',
  },
  {name: 'methodology', path: '/methodology', clipToViewport: true},
  {name: 'spec', path: '/spec', clipToViewport: true},
];

for (const pageCase of PAGE_CASES) {
  test(`page: ${pageCase.name}`, async ({page}, testInfo) => {
    const project = testInfo.project.name;
    test.skip(
      project !== 'mobile-390' && project !== 'desktop-1440',
      'Page matrix runs on mobile-390 and desktop-1440 only',
    );

    const {assertNoErrors} = await openVisualUrl(
      page,
      `${SITE_BASE_URL}${pageCase.path}`,
    );

    if (pageCase.waitForSelector) {
      await expect(
        page.locator(pageCase.waitForSelector).first(),
      ).toBeVisible();
      await settleVisualPage(page);
    }

    await expectMainScreenshot(
      page,
      `page-${pageCase.name}.png`,
      pageCase.clipToViewport,
    );
    assertNoErrors();
  });
}

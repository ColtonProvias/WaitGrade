import {expect, test} from '@playwright/test';
import {
  SITE_BASE_URL,
  openVisualUrl,
  settleVisualPage,
} from './snapshot-runtime.js';

interface DarkModeCase {
  readonly name: string;
  readonly path: string;
  readonly waitForSelector?: string;
}

const DARK_MODE_CASES: readonly DarkModeCase[] = [
  {name: 'home', path: '/'},
  {name: 'trip-direct', path: '/trip/ussfo-embr/ussfo-daly'},
  {name: 'station-hub-collapsed', path: '/station/ussfo-mlbr'},
  {
    name: 'changes',
    path: '/changes',
    waitForSelector: 'article.wg-panel',
  },
  {name: 'design', path: '/design', waitForSelector: '.bp-preview svg'},
  {name: 'methodology', path: '/methodology'},
  {name: 'spec', path: '/spec'},
];

test.use({colorScheme: 'dark'});

for (const pageCase of DARK_MODE_CASES) {
  test(`dark: ${pageCase.name}`, async ({page}, testInfo) => {
    const project = testInfo.project.name;
    test.skip(
      project !== 'mobile-390' && project !== 'desktop-1440',
      'Dark-mode smoke matrix runs on mobile-390 and desktop-1440 only',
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

    await expect(page).toHaveScreenshot(`dark-${pageCase.name}.png`, {
      fullPage: true,
    });
    assertNoErrors();
  });
}

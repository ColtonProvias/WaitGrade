import {test} from '@playwright/test';
import {
  SITE_BASE_URL,
  expectMainScreenshot,
  openVisualUrl,
} from './snapshot-runtime.js';

interface DarkModeCase {
  readonly name: string;
  readonly path: string;
  readonly clipToViewport: boolean;
}

const DARK_MODE_CASES: readonly DarkModeCase[] = [
  {name: 'home', path: '/', clipToViewport: false},
  {
    name: 'trip-direct',
    path: '/trip/ussfo-embr/ussfo-daly',
    clipToViewport: true,
  },
  {
    name: 'station-hub-collapsed',
    path: '/station/ussfo-mlbr',
    clipToViewport: false,
  },
  {name: 'spec', path: '/spec', clipToViewport: true},
];

test.use({colorScheme: 'dark'});

for (const pageCase of DARK_MODE_CASES) {
  test(`dark: ${pageCase.name}`, async ({page}, testInfo) => {
    const project = testInfo.project.name;
    test.skip(
      project !== 'mobile-390' && project !== 'desktop-1440',
      'Dark-mode matrix runs on mobile-390 and desktop-1440 only',
    );

    const {assertNoErrors} = await openVisualUrl(
      page,
      `${SITE_BASE_URL}${pageCase.path}`,
    );

    await expectMainScreenshot(
      page,
      `dark-${pageCase.name}.png`,
      pageCase.clipToViewport,
    );
    assertNoErrors();
  });
}

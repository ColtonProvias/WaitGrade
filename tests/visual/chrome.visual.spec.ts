import {expect, test} from '@playwright/test';
import {SITE_BASE_URL, openVisualUrl} from './snapshot-runtime.js';

function isDefaultViewport(project: string): boolean {
  return project === 'mobile-390' || project === 'desktop-1440';
}

test('chrome: header light', async ({page}) => {
  const {assertNoErrors} = await openVisualUrl(page, `${SITE_BASE_URL}/`);
  const header = page.locator('header.calm-nav');
  await expect(header).toBeVisible();
  await expect(header).toHaveScreenshot('chrome-header-light.png');
  assertNoErrors();
});

test('chrome: footer light', async ({page}, testInfo) => {
  test.skip(
    !isDefaultViewport(testInfo.project.name),
    'Footer chrome runs on mobile-390 and desktop-1440 only',
  );
  const {assertNoErrors} = await openVisualUrl(page, `${SITE_BASE_URL}/`);
  const footer = page.locator('footer.site-footer');
  await expect(footer).toBeVisible();
  await expect(footer).toHaveScreenshot('chrome-footer-light.png');
  assertNoErrors();
});

test.describe('chrome dark', () => {
  test.use({colorScheme: 'dark'});

  test('chrome: header dark', async ({page}, testInfo) => {
    test.skip(
      !isDefaultViewport(testInfo.project.name),
      'Dark header chrome runs on mobile-390 and desktop-1440 only',
    );
    const {assertNoErrors} = await openVisualUrl(page, `${SITE_BASE_URL}/`);
    const header = page.locator('header.calm-nav');
    await expect(header).toBeVisible();
    await expect(header).toHaveScreenshot('chrome-header-dark.png');
    assertNoErrors();
  });

  test('chrome: footer dark', async ({page}, testInfo) => {
    test.skip(
      !isDefaultViewport(testInfo.project.name),
      'Dark footer chrome runs on mobile-390 and desktop-1440 only',
    );
    const {assertNoErrors} = await openVisualUrl(page, `${SITE_BASE_URL}/`);
    const footer = page.locator('footer.site-footer');
    await expect(footer).toBeVisible();
    await expect(footer).toHaveScreenshot('chrome-footer-dark.png');
    assertNoErrors();
  });
});

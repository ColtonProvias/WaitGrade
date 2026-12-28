import {expect, test} from '@playwright/test';
import {
  HARNESS_BASE_URL,
  VISUAL_WATCHLIST_ITEMS,
  VISUAL_WATCHLIST_STORAGE_KEY,
  openVisualUrl,
  settleVisualPage,
} from './snapshot-runtime.js';

const COMPONENT_CASES: readonly string[] = [
  'station-line-card-expanded',
  'station-line-card-static',
  'station-line-card-collapsed',
  'station-board',
  'trip-lookup-hero',
  'trip-lookup-compact',
  'trip-tier-direct',
  'trip-lifestyle-cliff',
  'quick-actions-bar',
  'watchlist-strip',
  'journey-breakdown',
  'grade-explainer',
  'share-embed-drawer',
  'badge-playground',
  'changes-feed',
  'agencies-directory',
  'explore-directory',
  'location-station-list',
  'design-system-matrix',
];

const MOBILE_320_SMOKE = new Set(['trip-lookup-hero', 'station-board']);
const TABLET_768_SMOKE = new Set(['trip-lookup-hero', 'design-system-matrix']);

function shouldRunComponentCase(project: string, caseId: string): boolean {
  if (project === 'mobile-390' || project === 'desktop-1440') {
    return true;
  }
  if (project === 'mobile-320') {
    return MOBILE_320_SMOKE.has(caseId);
  }
  if (project === 'tablet-768') {
    return TABLET_768_SMOKE.has(caseId);
  }
  return false;
}

for (const caseId of COMPONENT_CASES) {
  test(`component: ${caseId}`, async ({page}, testInfo) => {
    test.skip(
      !shouldRunComponentCase(testInfo.project.name, caseId),
      `Component ${caseId} runs on default viewports and assigned breakpoint smoke only`,
    );

    if (caseId === 'watchlist-strip') {
      await page.addInitScript(
        ({key, value}) => {
          window.localStorage.setItem(key, value);
        },
        {
          key: VISUAL_WATCHLIST_STORAGE_KEY,
          value: JSON.stringify(VISUAL_WATCHLIST_ITEMS),
        },
      );
    }

    const {assertNoErrors} = await openVisualUrl(
      page,
      `${HARNESS_BASE_URL}/?case=${encodeURIComponent(caseId)}`,
    );

    if (caseId === 'watchlist-strip') {
      await expect(
        page.locator('.watchlist-change-pill').first(),
      ).toBeVisible();
      await settleVisualPage(page);
    }

    const stage = page.locator(`[data-visual-stage="${caseId}"]`);
    await expect(stage).toBeVisible();
    await expect(stage).toHaveScreenshot(`${caseId}.png`);
    assertNoErrors();
  });
}

test('component: trip-lookup-dropdown', async ({page}, testInfo) => {
  const project = testInfo.project.name;
  test.skip(
    project !== 'mobile-390' && project !== 'desktop-1440',
    'Interactive component case runs on mobile-390 and desktop-1440 only',
  );

  const {assertNoErrors} = await openVisualUrl(
    page,
    `${HARNESS_BASE_URL}/?case=trip-lookup-hero&dropdown=1`,
  );

  const originInput = page.locator('#lookup-origin');
  await originInput.click();
  await originInput.fill('San');
  await expect(
    page.locator('#lookup-origin-list button[role="option"]').first(),
  ).toBeVisible();
  await settleVisualPage(page);

  const stage = page.locator('[data-visual-stage="trip-lookup-hero"]');
  await expect(stage).toHaveScreenshot('trip-lookup-dropdown.png');
  assertNoErrors();
});

test('component: share-embed-drawer-open', async ({page}, testInfo) => {
  const project = testInfo.project.name;
  test.skip(
    project !== 'mobile-390' && project !== 'desktop-1440',
    'Interactive component case runs on mobile-390 and desktop-1440 only',
  );

  const {assertNoErrors} = await openVisualUrl(
    page,
    `${HARNESS_BASE_URL}/?case=share-embed-drawer`,
  );

  await page.locator('summary:has-text("Cite, Share, & Act")').click();
  const embedSummary = page.locator('details.share-embed-subdrawer > summary');
  await expect(embedSummary).toBeVisible();
  await embedSummary.click();
  await expect(page.locator('.share-preview-box svg')).toBeVisible();
  await settleVisualPage(page);

  const stage = page.locator('[data-visual-stage="share-embed-drawer"]');
  await expect(stage).toHaveScreenshot('share-embed-drawer-open.png');
  assertNoErrors();
});

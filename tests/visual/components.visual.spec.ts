import {expect, test} from '@playwright/test';
import {HARNESS_BASE_URL, openVisualUrl, settleVisualPage} from './helpers.js';

const COMPONENT_CASES: readonly string[] = [
  'station-line-card-expanded',
  'station-line-card-static',
  'station-line-card-collapsed',
  'station-board',
  'trip-lookup-hero',
  'trip-lookup-compact',
  'trip-tier-direct',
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

for (const caseId of COMPONENT_CASES) {
  test(`component: ${caseId}`, async ({page}) => {
    const {assertNoErrors} = await openVisualUrl(
      page,
      `${HARNESS_BASE_URL}/?case=${encodeURIComponent(caseId)}`,
    );

    if (caseId === 'changes-feed') {
      await page.locator('details.changes-refreshes-drawer summary').click();
      await expect(page.locator('.changes-refresh-row').first()).toBeVisible();
      await settleVisualPage(page);
    }

    const stage = page.locator(`[data-visual-stage="${caseId}"]`);
    await expect(stage).toBeVisible();
    await expect(stage).toHaveScreenshot(`${caseId}.png`);
    assertNoErrors();
  });
}

test('component: trip-lookup-dropdown', async ({page}) => {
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

test('component: share-embed-drawer-open', async ({page}) => {
  const {assertNoErrors} = await openVisualUrl(
    page,
    `${HARNESS_BASE_URL}/?case=share-embed-drawer`,
  );

  await page
    .locator('summary:has-text("Use This Evidence — Cite, Share & Act")')
    .click();
  const embedSummary = page.locator('details.share-embed-subdrawer > summary');
  await expect(embedSummary).toBeVisible();
  await embedSummary.click();
  await expect(page.locator('.share-preview-box svg')).toBeVisible();
  await settleVisualPage(page);

  const stage = page.locator('[data-visual-stage="share-embed-drawer"]');
  await expect(stage).toHaveScreenshot('share-embed-drawer-open.png');
  assertNoErrors();
});

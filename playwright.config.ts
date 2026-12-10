import {defineConfig} from '@playwright/test';

const scope = process.env.WAITGRADE_VISUAL_SCOPE?.trim();
const includeHarness = scope !== 'pages';
const includeSite = scope !== 'components';

const webServers = [];
if (includeHarness) {
  webServers.push({
    command: 'npx tsx scripts/visual-harness-server.ts --port 4173',
    url: 'http://127.0.0.1:4173/',
    timeout: 30_000,
    reuseExistingServer: !process.env.CI,
  });
}
if (includeSite) {
  webServers.push({
    command: 'npx tsx scripts/visual-site-server.ts --port 8789',
    url: 'http://127.0.0.1:8789/api/v1/health',
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  });
}

export default defineConfig({
  testDir: './tests/visual',
  testMatch: '**/*.visual.spec.ts',
  snapshotPathTemplate: '{testDir}/__snapshots__/{projectName}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 4 : 2,
  reporter: [
    ['list'],
    ['html', {open: 'never', outputFolder: 'playwright-report'}],
  ],
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      maxDiffPixelRatio: 0.002,
      threshold: 0.2,
    },
  },
  use: {
    browserName: 'chromium',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    launchOptions: {
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--font-render-hinting=none',
      ],
    },
  },
  projects: [
    {
      name: 'mobile-320',
      use: {
        viewport: {width: 320, height: 568},
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'mobile-390',
      use: {
        viewport: {width: 390, height: 844},
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'tablet-768',
      use: {
        viewport: {width: 768, height: 1024},
        hasTouch: false,
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'desktop-1440',
      use: {
        viewport: {width: 1440, height: 900},
        hasTouch: false,
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: webServers,
});

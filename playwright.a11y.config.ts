import {defineConfig} from '@playwright/test';

const A11Y_PORT = Number.parseInt(
  process.env.WAITGRADE_A11Y_PORT ?? '8790',
  10,
);
const BASE_URL = `http://127.0.0.1:${A11Y_PORT}`;

export default defineConfig({
  testDir: './tests',
  testMatch: 'a11y.spec.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 2 : 2,
  timeout: 60_000,
  reporter: [
    ['list'],
    ['html', {open: 'never', outputFolder: 'playwright-a11y-report'}],
  ],
  use: {
    baseURL: BASE_URL,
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
      name: 'desktop-1440',
      use: {
        viewport: {width: 1440, height: 900},
        hasTouch: false,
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
  ],
  webServer: [
    {
      command: `npx tsx scripts/visual-site-server.ts --port ${A11Y_PORT}`,
      url: `${BASE_URL}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});

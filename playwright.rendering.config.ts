import {defineConfig} from '@playwright/test';

const RENDERING_PORT = 8789;
const BASE_URL = `http://127.0.0.1:${RENDERING_PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: 'rendering.spec.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 4 : 2,
  reporter: [
    ['list'],
    ['html', {open: 'never', outputFolder: 'playwright-report'}],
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
      name: 'mobile-390',
      use: {
        viewport: {width: 390, height: 844},
        hasTouch: true,
        isMobile: true,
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
  webServer: [
    {
      command: `npx tsx scripts/visual-site-server.ts --port ${RENDERING_PORT}`,
      url: `${BASE_URL}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});

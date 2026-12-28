import {expect, type ConsoleMessage, type Page} from '@playwright/test';
import type {WatchlistItem} from '../../src/core/watchlist.js';
import {VISUAL_FIXED_NOW_ISO} from './clock.js';

export const HARNESS_BASE_URL = 'http://127.0.0.1:4173';
export const SITE_BASE_URL = 'http://127.0.0.1:8789';
export const VISUAL_WATCHLIST_STORAGE_KEY = 'wg_watchlist_v1';

export const VISUAL_WATCHLIST_ITEMS: readonly WatchlistItem[] = [
  {
    id: 'trip:ussfo-embr__ussfo-daly',
    kind: 'trip',
    title: 'SF Embarcadero → Daly City',
    subtitle: 'BART',
    href: '/trip/ussfo-embr/ussfo-daly',
    wdGrade: 'A',
    weGrade: 'D',
    condenseDaily: false,
    changeKey: 'ussfo-embr__ussfo-daly',
    pinnedAt: VISUAL_FIXED_NOW_ISO,
  },
  {
    id: 'station:ussfo-mlbr',
    kind: 'station',
    title: 'Millbrae Transit Center',
    subtitle: 'Millbrae · BART · Caltrain',
    href: '/station/ussfo-mlbr',
    wdGrade: 'B',
    weGrade: 'D',
    condenseDaily: false,
    changeKey: 'ussfo-mlbr',
    pinnedAt: VISUAL_FIXED_NOW_ISO,
  },
  {
    id: 'near:37.785,-122.396:800:ALL',
    kind: 'near',
    title: '94105 (Embarcadero)',
    subtitle: 'Near Me · Best of 2 stops ≤ 0.5 mi',
    href: '/near?lat=37.785&lon=-122.396&label=94105%20(Embarcadero)&region=bay-area&q=94105',
    wdGrade: 'A',
    weGrade: 'B',
    condenseDaily: false,
    pinnedAt: VISUAL_FIXED_NOW_ISO,
  },
];

export interface OpenVisualOptions {
  readonly allowHttp404?: boolean;
}

export async function settleVisualPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = Array.from(document.querySelectorAll('img'));
    await Promise.all(
      imgs.map(async (img) => {
        if (!img.complete) {
          await new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), {once: true});
            img.addEventListener('error', () => resolve(), {once: true});
          });
        }
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => {});
        }
      }),
    );
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });
  });
}

export async function openVisualUrl(
  page: Page,
  url: string,
  opts: OpenVisualOptions = {},
): Promise<{assertNoErrors: () => void}> {
  await page.clock.setFixedTime(VISUAL_FIXED_NOW_ISO);

  const errors: string[] = [];
  function onPageError(err: Error): void {
    errors.push(`pageerror: ${err.message}`);
  }
  function onConsole(msg: ConsoleMessage): void {
    if (msg.type() !== 'error') {
      return;
    }
    const text = msg.text();
    if (opts.allowHttp404 && text.includes('status of 404')) {
      return;
    }
    errors.push(`console.error: ${text}`);
  }

  page.on('pageerror', onPageError);
  page.on('console', onConsole);

  const response = await page.goto(url, {waitUntil: 'networkidle'});
  if (opts.allowHttp404) {
    expect(response?.status()).toBe(404);
  } else {
    expect(response?.status()).toBe(200);
  }

  await settleVisualPage(page);

  return {
    assertNoErrors: () => {
      expect(errors, `Browser errors on ${url}`).toEqual([]);
    },
  };
}

export async function expectMainScreenshot(
  page: Page,
  filename: string,
  clipToViewport: boolean,
): Promise<void> {
  const main = page.locator('main#main-content');
  await expect(main).toBeVisible();
  if (!clipToViewport) {
    await expect(main).toHaveScreenshot(filename);
    return;
  }
  const viewport = page.viewportSize();
  const mainBox = await main.boundingBox();
  if (!viewport || !mainBox) {
    throw new Error(`Unable to compute main clip box for ${filename}`);
  }
  const top = Math.max(0, mainBox.y);
  const height = Math.min(mainBox.height, Math.max(0, viewport.height - top));
  await expect(page).toHaveScreenshot(filename, {
    fullPage: false,
    clip: {
      x: 0,
      y: top,
      width: viewport.width,
      height,
    },
  });
}

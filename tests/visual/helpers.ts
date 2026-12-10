import {expect, type ConsoleMessage, type Page} from '@playwright/test';
import {VISUAL_FIXED_NOW_ISO} from './clock.js';

export const HARNESS_BASE_URL = 'http://127.0.0.1:4173';
export const SITE_BASE_URL = 'http://127.0.0.1:8789';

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

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';

const ROOT = process.cwd();

function readRepoFile(...segments: string[]): string {
  return readFileSync(join(ROOT, ...segments), 'utf8');
}

function extractBlock(css: string, marker: string): string {
  const idx = css.indexOf(marker);
  expect(
    idx,
    `Expected CSS block starting with "${marker}"`,
  ).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', idx);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') {
      depth += 1;
    } else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(open + 1, i);
      }
    }
  }
  throw new Error(`Unclosed CSS block starting with "${marker}"`);
}

describe('responsive mobile outer gutters (#161)', () => {
  it('wraps /near and /location/* content in .page-wrap > .container-wide without undefined page-main', () => {
    const pages = [
      ['src', 'pages', 'near.astro'],
      ['src', 'pages', 'location', '[locationSlug].astro'],
    ];

    for (const segments of pages) {
      const source = readRepoFile(...segments);
      const label = segments.join('/');
      expect(source, label).not.toContain('page-main');
      expect(source, label).toMatch(
        /<div class="page-wrap">\s*<div class="container-wide">/,
      );
    }
  });

  it('uses mutually exclusive screen media queries for /trip/* horizontal gutters and preserves @media print', () => {
    const css = readRepoFile('src', 'islands', 'TripTierView.css');

    const baseLookupBand = extractBlock(css, '.trip-lookup-bar-band {');
    expect(baseLookupBand).not.toMatch(/padding\s*:/);

    const baseContentWrap = extractBlock(css, '.trip-content-wrap {');
    expect(baseContentWrap).toContain('padding-bottom: 48px;');
    expect(baseContentWrap).toContain('padding-top: 4px;');

    const desktopMedia = extractBlock(
      css,
      '@media screen and (min-width: 641px)',
    );
    const desktopLookupBand = extractBlock(
      desktopMedia,
      '.trip-lookup-bar-band {',
    );
    expect(desktopLookupBand).toContain('padding: 14px 24px;');
    const desktopContentWrap = extractBlock(
      desktopMedia,
      '.container-narrow.trip-content-wrap {',
    );
    expect(desktopContentWrap).toContain('max-width: 868px;');
    expect(desktopContentWrap).toContain('padding-left: 24px;');
    expect(desktopContentWrap).toContain('padding-right: 24px;');

    const mobileMedia = extractBlock(
      css,
      '@media screen and (max-width: 640px)',
    );
    const mobileLookupBand = extractBlock(
      mobileMedia,
      '.trip-lookup-bar-band {',
    );
    expect(mobileLookupBand).toContain('padding: 10px 12px;');
    const mobileContentWrap = extractBlock(
      mobileMedia,
      '.container-narrow.trip-content-wrap {',
    );
    expect(mobileContentWrap).toContain('padding-left: 12px;');
    expect(mobileContentWrap).toContain('padding-right: 12px;');

    const printMedia = extractBlock(css, '@media print {');
    expect(printMedia).toContain('.trip-lookup-bar-band');
    expect(printMedia).toContain('display: none;');
    expect(printMedia).toContain('padding: 4px 8px;');
  });
});

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';

const STYLES_DIR = join(process.cwd(), 'src', 'styles');
const GLOBAL_CSS = readFileSync(join(STYLES_DIR, 'global.css'), 'utf8');
const BADGE_STAMP_CSS = readFileSync(
  join(STYLES_DIR, 'badge-stamp.css'),
  'utf8',
);
const GRADE_TILES_CSS = readFileSync(
  join(STYLES_DIR, 'grade-tiles.css'),
  'utf8',
);

function extractBlock(css: string, marker: string): string {
  const idx = css.indexOf(marker);
  expect(
    idx,
    `Expected block starting with "${marker}"`,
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
  throw new Error(`Unclosed block starting with "${marker}"`);
}

describe('CSS theme & accessibility regressions (#194, #195, #197)', () => {
  it('defines unlayered :focus-visible and .btn:focus-visible using --color-accent', () => {
    const baseLayer = extractBlock(GLOBAL_CSS, '@layer base');
    expect(baseLayer).not.toContain(':focus-visible');
    expect(GLOBAL_CSS).toMatch(
      /:focus-visible,\s*\.btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-accent\);[^}]*outline-offset:\s*2px;/s,
    );
  });

  it('replaces filter: invert(1) with semantic stamp logo tokens across dark, light, and print', () => {
    expect(BADGE_STAMP_CSS).not.toContain('filter: invert(1)');
    expect(BADGE_STAMP_CSS).toContain('.wg-stamp--light');
    expect(BADGE_STAMP_CSS).toContain(
      "[data-theme='dark'] .wg-stamp:not(.wg-stamp--light)",
    );
    expect(BADGE_STAMP_CSS).toContain(
      ":root:not([data-theme='light']) .wg-stamp:not(.wg-stamp--light)",
    );
    expect(BADGE_STAMP_CSS).toMatch(
      /\.wg-stamp-logo\s+\.wg-logo-w\s*\{[^}]*stroke:\s*var\(--st-logo-fg\);/s,
    );
    expect(BADGE_STAMP_CSS).toMatch(
      /\.wg-stamp-logo\s+\.wg-logo-datum\s*\{[^}]*fill:\s*var\(--st-logo-datum\);/s,
    );

    const printBlock = extractBlock(BADGE_STAMP_CSS, '@media print');
    expect(printBlock).toContain(
      ":root:not([data-theme='light']) .wg-stamp:not(.wg-stamp--dark)",
    );
    expect(printBlock).toContain(
      "[data-theme='dark'] .wg-stamp:not(.wg-stamp--dark)",
    );
    expect(printBlock).toContain('--st-logo-fg: #fff;');
    expect(printBlock).toContain('--st-logo-datum: #f5b82e;');
  });

  it('adds forced-colors high-contrast borders and underlines without forced-color-adjust: none', () => {
    expect(GRADE_TILES_CSS).not.toContain('forced-color-adjust: none');
    const hcBlock = extractBlock(
      GRADE_TILES_CSS,
      '@media (forced-colors: active)',
    );
    expect(hcBlock).toContain('border: 1px solid CanvasText;');
    expect(hcBlock).toContain('border: 1px dashed CanvasText;');
    expect(hcBlock).toContain('border-bottom: 2.5px solid CanvasText;');
    expect(hcBlock).toContain('.grade-tile--32 .grade-tile-underline');
    expect(hcBlock).toContain('border-bottom-width: 2px;');
    expect(hcBlock).toContain('border-bottom-width: 3px;');
    expect(hcBlock).toContain('border-bottom-width: 4px;');
    expect(hcBlock).toContain('border-bottom-width: 5px;');
  });
});

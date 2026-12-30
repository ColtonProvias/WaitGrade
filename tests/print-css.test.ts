import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';

const ROOT = process.cwd();
const AGENCY_PRINT_CSS = readFileSync(
  join(ROOT, 'src', 'islands', 'AgencyPrint.css'),
  'utf8',
);
const THEME_CSS = readFileSync(
  join(ROOT, 'src', 'styles', 'theme-civic-slate.css'),
  'utf8',
);
const PAGES_CSS = readFileSync(
  join(ROOT, 'src', 'styles', 'pages.css'),
  'utf8',
);
const BASE_LAYOUT = readFileSync(
  join(ROOT, 'src', 'layouts', 'BaseLayout.astro'),
  'utf8',
);
const TRIP_PAGE = readFileSync(
  join(ROOT, 'src', 'pages', 'trip', '[originSlug]', '[destSlug].astro'),
  'utf8',
);

function extractBlock(css: string, marker: string, startIndex = 0): string {
  const idx = css.indexOf(marker, startIndex);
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

describe('print stylesheet invariants (#196)', () => {
  it('expands collapsed agency KPI disclosure content via ::details-content in print', () => {
    const printBlock = extractBlock(AGENCY_PRINT_CSS, '@media print');
    const detailsContent = extractBlock(
      printBlock,
      '.ag-kpi-disclosure::details-content',
    );
    expect(detailsContent).toContain('content-visibility: visible');
    expect(detailsContent).toContain('display: block');
  });

  it('resets dark-mode tokens and color-scheme to light in print after prefers-color-scheme: dark', () => {
    const osDarkIdx = THEME_CSS.indexOf('@media (prefers-color-scheme: dark)');
    const printIdx = THEME_CSS.indexOf('@media print');
    expect(osDarkIdx).toBeGreaterThanOrEqual(0);
    expect(printIdx).toBeGreaterThan(osDarkIdx);

    const printBlock = extractBlock(THEME_CSS, '@media print', osDarkIdx);
    const openBrace = printBlock.indexOf('{');
    const selector = printBlock.slice(0, openBrace);
    expect(selector).toContain(':root');
    expect(selector).toContain(":root:not([data-theme='light'])");
    expect(selector).toContain("[data-theme='dark']");
    const resetBlock = extractBlock(printBlock, ':root');
    expect(resetBlock).toContain('color-scheme: light;');
    expect(resetBlock).toContain('--color-base-100: #fdfdfc;');
    expect(resetBlock).toContain('--color-base-content: #111827;');
    expect(resetBlock).toContain('--ink-body: var(--color-secondary);');
    expect(resetBlock).toContain('--wg-a-bg: #00723a;');
    expect(resetBlock).toContain('--wg-none-fg: #1f2937;');
    expect(resetBlock).toContain('--wg-rule: #374151;');
  });

  it('supports optional bodyClass on BaseLayout and applies page-trip only for valid trips', () => {
    expect(BASE_LAYOUT).toContain('bodyClass?: string;');
    expect(BASE_LAYOUT).toContain('<body class={bodyClass}>');
    expect(TRIP_PAGE).toContain("bodyClass={trip ? 'page-trip' : undefined}");
  });

  it('scopes trip-brief @page and compact print styles to .page-trip and styles .print-brief-footer', () => {
    const printBlock = extractBlock(PAGES_CSS, '@media print');
    expect(printBlock).toContain('@page trip-brief');
    expect(printBlock).not.toMatch(/@page\s*\{/);
    expect(printBlock).not.toContain('body.page-trip');

    const htmlTripRule = extractBlock(printBlock, 'html:has(.page-trip) {');
    expect(htmlTripRule).toContain('font-size: 8.5px;');
    expect(htmlTripRule).toContain('line-height: 1.18;');

    const pageTripRule = extractBlock(printBlock, '.page-trip {');
    expect(pageTripRule).toContain('font-size: 8.5px;');
    expect(pageTripRule).toContain('line-height: 1.18;');
    expect(pageTripRule).toContain('page: trip-brief;');

    const footerRule = extractBlock(printBlock, '.print-brief-footer {');
    expect(footerRule).toContain('border-top: 1px solid #374151;');
    expect(footerRule).toContain('break-inside: avoid;');
    expect(footerRule).toContain('color: #111827;');
    expect(printBlock).toContain('.print-brief-footer-title');
    expect(printBlock).toContain('.print-brief-footer-body');
    expect(printBlock).toContain('.print-brief-footer-key');
    expect(printBlock).toContain('.print-brief-footer-disclaimer');
  });
});

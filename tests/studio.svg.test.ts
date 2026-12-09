import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {StudioBundle} from '../src/core/types.js';
import {
  PAPER_SPECS,
  renderPosterSvg,
  type StudioPaperId,
  type StudioTabId,
} from '../src/design-system/studio-svg.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const bundle = JSON.parse(
  readFileSync(join(REPO_ROOT, 'public', 'data', 'v1', 'studio.json'), 'utf-8'),
) as StudioBundle;

function assertValidSvgDocument(
  svg: string,
  expectedWidthCss: string,
  expectedHeightCss: string,
) {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain(`width="${expectedWidthCss}"`);
  expect(svg).toContain(`height="${expectedHeightCss}"`);
  expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/);

  const opens = (svg.match(/<svg\b/g) ?? []).length;
  const closes = (svg.match(/<\/svg>/g) ?? []).length;
  expect(opens).toBe(closes);

  // Rider-first editorial invariant: never emit internal maintenance / target tags
  expect(svg).not.toContain('NEXT TARGET');
  expect(svg).not.toContain('MAINT');
}

describe('Print Signage Studio standalone SVG poster generator', () => {
  it('renders valid vector SVGs across all 5 tabs and physical paper dimensions', () => {
    const cases: Array<{
      tab: StudioTabId;
      paper: StudioPaperId;
      condense: boolean;
      strip6Up?: boolean;
    }> = [
      {tab: '01A', paper: 'a4', condense: true},
      {tab: '01A', paper: 'letter', condense: false},
      {tab: '01B', paper: 'a4', condense: true},
      {tab: '02', paper: 'a3', condense: true},
      {tab: '02', paper: 'tabloid', condense: false},
      {tab: '03', paper: 'strip-mm', condense: true},
      {tab: '03', paper: 'strip-in', condense: true},
      {tab: '03', paper: 'a4', condense: true, strip6Up: true},
      {tab: '04', paper: 'a4', condense: true},
    ];

    for (const c of cases) {
      const svg = renderPosterSvg({
        tab: c.tab,
        paper: c.paper,
        station: bundle.presets.millbrae,
        lineStrip: bundle.presets.caltrainMainline,
        condense: c.condense,
        strip6Up: c.strip6Up,
      });
      const spec = PAPER_SPECS[c.paper];
      assertValidSvgDocument(svg, spec.cssWidth, spec.cssHeight);
      expect(svg).toContain('Millbrae');
    }
  });

  it('renders Broadway* zero-service hatch pattern cleanly and handles Shin-Osaka multi-tier hub', () => {
    const millbraeSvg = renderPosterSvg({
      tab: '01A',
      paper: 'a4',
      station: bundle.presets.millbrae,
      condense: true,
    });
    expect(millbraeSvg).toContain('Broadway*');
    expect(millbraeSvg).toContain('hatch_');

    const osakaSvg = renderPosterSvg({
      tab: '02',
      paper: 'a3',
      station: bundle.presets.shinOsaka,
      condense: true,
    });
    assertValidSvgDocument(osakaSvg, '420mm', '297mm');
    expect(osakaSvg).toContain('Shin-Osaka');
    expect(osakaSvg).toContain('DAILY');
  });
});

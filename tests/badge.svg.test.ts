import {describe, expect, it, vi} from 'vitest';
import {normGrade} from '../src/core/tiers.js';
import {renderBadgeHtml, renderBadgeSvg} from '../src/design-system/badge.js';
import {riderScheduleBarSvg} from '../src/design-system/schedule-bar.js';
import {xmlEsc} from '../src/design-system/tokens.js';
import {parseBadgeQuery} from '../src/pages/badge/custom.svg.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

function assertValidSvg(svg: string) {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain('<title>');
  expect(svg).not.toContain('NaN');
  expect(svg).not.toContain('undefined');
  expect((svg.match(/<svg\b/g) ?? []).length).toBe(1);
  expect((svg.match(/<\/svg>/g) ?? []).length).toBe(1);
}

describe('WaitGrade SVG badge & schedule bar generator', () => {
  it('renders valid standalone XML across lockups, surfaces, and sizes', () => {
    const lockups = ['right', 'bottom', 'stack_right'] as const;
    const sizes = ['micro', 'compact', 'standard', 'hero'] as const;
    const surfaces = ['light', 'dark'] as const;

    for (const lockup of lockups) {
      for (const size of sizes) {
        for (const surface of surfaces) {
          const svg = renderBadgeSvg({wd: 'B', we: 'C', lockup, size, surface});
          assertValidSvg(svg);
          expect(svg).toContain('role="img"');
          expect(svg).toContain('WD ');
          expect(svg).toContain('WE ');
          const expectedStroke = surface === 'dark' ? '#FFFFFF' : '#0B0D10';
          expect(svg).toContain(`stroke="${expectedStroke}"`);
        }
      }
    }

    const microRight = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      lockup: 'right',
      size: 'micro',
    });
    expect(microRight).toContain('width="90"');
    const microHtml = renderBadgeHtml({
      wd: 'A',
      we: 'B',
      lockup: 'right',
      size: 'micro',
    });
    expect(microHtml).toContain('<svg ');
  });

  it('coerces lockup=none on /badge/custom.svg to right with logo mark', () => {
    const opts = parseBadgeQuery(
      new URL(
        'https://waitgrade.org/badge/custom.svg?wd=A&we=B&lockup=none&size=compact',
      ),
    );
    expect(opts.lockup).toBe('right');
    const svg = renderBadgeSvg({wd: 'A', we: 'B', ...opts});
    assertValidSvg(svg);
    expect(svg).toContain('width="123"');
  });

  it('matches exact 123px fixed vs. 93px slim condensed DAILY dimensions and never condenses —', () => {
    const splitCompact = renderBadgeSvg({
      wd: 'B',
      we: 'C',
      size: 'compact',
      lockup: 'right',
      width: 'fixed',
    });
    expect(splitCompact).toContain('width="123"');
    expect(splitCompact).toContain('height="22"');

    const dailyFixed = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      condense: true,
      width: 'fixed',
    });
    expect(dailyFixed).toContain('width="123"');
    expect(dailyFixed).toContain('DAILY ');
    expect(dailyFixed).not.toContain('WD ');

    const dailySlim = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      condense: true,
      width: 'slim',
    });
    expect(dailySlim).toContain('width="93"');
    expect(dailySlim).toContain('DAILY ');

    const bothEmpty = renderBadgeSvg({
      wd: '—',
      we: '—',
      size: 'compact',
      lockup: 'right',
      condense: true,
    });
    assertValidSvg(bothEmpty);
    expect(bothEmpty).not.toContain('DAILY');
    expect(bothEmpty).toContain('<pattern ');
    expect(bothEmpty).toContain('url(#hatch_');

    const oneEmpty = renderBadgeHtml({wd: 'NONE', we: 'F', condense: true});
    expect(oneEmpty).toContain('WD');
    expect(oneEmpty).toContain('—');
    expect(oneEmpty).toContain('repeating-linear-gradient');
  });

  it('renders 24-hour schedule bars with wait-color ticks when tier is supplied', () => {
    const deps = [10, 22, 34, 70, 305, 360, 720, 1080, 1420];
    const svg = riderScheduleBarSvg(deps, {
      color: '#005EA5',
      tier: 'Urban',
      uid: 'embr_daly',
    });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('id="nightShade_embr_daly"');
    expect(svg).toContain('NO TRAINS');
    // Urban 12m gaps score Grade D (#B54700), 36m/55m+ gaps score Grade F (#C41E22)
    expect(svg).toContain('#B54700');
    expect(svg).toContain('#C41E22');
    expect(svg).toContain('<title>');

    const empty = riderScheduleBarSvg([], {uid: 'bway_wd'});
    expect(empty).toContain('id="nightShade_bway_wd"');
    expect(empty).toContain('NO TRAINS TODAY');

    const single = riderScheduleBarSvg([720], {
      tier: 'Regional',
      uid: 'one_dep',
    });
    expect(single).toContain('NO TRAINS');
    expect(single).toContain(
      '24-hour departure schedule: 1 departure at 12:00',
    );
  });

  it('enforces valid grade allowlist and casing in normGrade', () => {
    expect(normGrade('a★')).toBe('A★');
    expect(normGrade('b')).toBe('B');
    expect(normGrade('none')).toBe('—');
    expect(normGrade('invalid')).toBe('—');
    expect(normGrade(null)).toBe('—');
  });

  it('renders semantic span HTML badges and stack_right sublabels in SVG', () => {
    const html = renderBadgeHtml({wd: 'A', we: 'B'});
    expect(html.startsWith('<span ')).toBe(true);
    expect(html).not.toContain('<div');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="WaitGrade Weekday A, Weekend B"');

    const svgStack = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      lockup: 'stack_right',
      size: 'standard',
      wdSub: 'every ~8m',
      weSub: 'every ~12m',
    });
    assertValidSvg(svgStack);
    expect(svgStack).toContain('every ~8m');
    expect(svgStack).toContain('every ~12m');
  });

  it('caps wd_sub and we_sub at 24 characters and strips illegal XML 1.0 control characters', () => {
    const longSub = 'a'.repeat(40);
    const parsed = parseBadgeQuery(
      new URL(
        `https://waitgrade.org/badge/custom.svg?lockup=stack_right&wd_sub=${longSub}&we_sub=valid%00%08sub`,
      ),
    );
    expect(parsed.wdSub).toBe('a'.repeat(24));
    expect(xmlEsc(parsed.weSub ?? '')).toBe('validsub');

    const rendered = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      lockup: 'stack_right',
      size: 'standard',
      wdSub: 'every\x00\x0B\x1F ~5m',
      weSub: 'every\x08 ~9m',
    });
    assertValidSvg(rendered);
    expect(rendered).toContain('every ~5m');
    expect(rendered).toContain('every ~9m');
    const hasIllegalXmlCtrl = [...rendered].some((ch) => {
      const code = ch.charCodeAt(0);
      return code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d;
    });
    expect(hasIllegalXmlCtrl).toBe(false);
  });

  it('renders spoken 24/7 aria labels and sublabels for ★ grades and bottom hero parity', () => {
    const html247 = renderBadgeHtml({
      wd: 'A★',
      we: 'F★',
      wdSub: 'every ~4m',
      weSub: 'hourly',
    });
    expect(html247).toContain(
      'aria-label="WaitGrade Weekday A 24/7 (every ~4m), Weekend F 24/7 (hourly)"',
    );

    const svg247 = renderBadgeSvg({
      wd: 'A★',
      we: 'F★',
      wdSub: 'every ~4m',
      weSub: 'hourly',
    });
    expect(svg247).toContain(
      '<title>WaitGrade Weekday A 24/7 (every ~4m), Weekend F 24/7 (hourly)</title>',
    );

    const splitBottomHtml = renderBadgeHtml({
      wd: 'A',
      we: 'C',
      lockup: 'bottom',
      size: 'hero',
      wdSub: '~7m wait',
      weSub: '~14m wait',
    });
    const splitBottomSvg = renderBadgeSvg({
      wd: 'A',
      we: 'C',
      lockup: 'bottom',
      size: 'hero',
      wdSub: '~7m wait',
      weSub: '~14m wait',
    });
    expect(splitBottomHtml).toContain('~7m wait');
    expect(splitBottomHtml).toContain('~14m wait');
    expect(splitBottomSvg).toContain('~7m wait');
    expect(splitBottomSvg).toContain('~14m wait');

    const condBottomHtml = renderBadgeHtml({
      wd: 'A',
      we: 'A',
      lockup: 'bottom',
      size: 'hero',
      condense: true,
      wdSub: '~5m',
      weSub: '~6m',
    });
    const condBottomSvg = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      lockup: 'bottom',
      size: 'hero',
      condense: true,
      wdSub: '~5m',
      weSub: '~6m',
    });
    expect(condBottomHtml).toContain('~5m/~6m');
    expect(condBottomSvg).toContain('~5m/~6m');
  });

  it('uses transitFirstLast for owl schedule bar summaries and supports hideAxis', () => {
    const owlDeps = [15, 70, 305, 720, 1420];
    const owlSvg = riderScheduleBarSvg(owlDeps, {
      tier: 'Regional',
      uid: 'owl_span',
      hideAxis: true,
    });
    assertValidSvg(owlSvg);
    expect(owlSvg).toContain('viewBox="0 0 520 46"');
    expect(owlSvg).toContain('5 departures from 05:05 to 01:10');
    expect(owlSvg).not.toContain('>00:00</text>');
    expect(owlSvg).not.toContain('>12:00</text>');
  });
});

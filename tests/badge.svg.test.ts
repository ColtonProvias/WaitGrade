import {describe, expect, it} from 'vitest';
import {renderBadgeHtml, renderBadgeSvg} from '../src/design-system/badge.js';
import {riderScheduleBarSvg} from '../src/design-system/schedule-bar.js';
import {timelineSvg} from '../src/design-system/timeline.js';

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

describe('WaitGrade SVG badge, schedule bar & timeline generator', () => {
  it('renders valid standalone XML across all lockups, surfaces, and sizes', () => {
    const lockups = ['none', 'right', 'bottom', 'stack_right'] as const;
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

  it('renders unique-ID 24-hour schedule bars including overnight post-midnight wrap and empty days', () => {
    // Post-midnight BART-like schedule (last train 01:10 = 70m, first train 05:05 = 305m)
    const deps = [10, 40, 70, 305, 360, 720, 1080, 1420];
    const svg = riderScheduleBarSvg(deps, {color: '#005EA5', uid: 'embr_daly'});
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('id="nightShade_embr_daly"');
    expect(svg).toContain('NO TRAINS');

    const empty = riderScheduleBarSvg([], {uid: 'bway_wd'});
    expect(empty).toContain('id="nightShade_bway_wd"');
    expect(empty).toContain('NO TRAINS TODAY');
  });

  it('renders horizontal strip timeline with solid consecutive, dashed skipped segments, and hatched no-service rings', () => {
    const tl = timelineSvg(
      [
        {
          name: 'San Francisco',
          km: 0,
          durMin: 0,
          wdGrade: 'D',
          weGrade: 'F',
          isMajor: true,
        },
        {
          name: 'Millbrae',
          km: 22,
          durMin: 18,
          wdGrade: 'D',
          weGrade: 'F',
          isMajor: true,
        },
        {
          name: 'Broadway*',
          km: 24,
          durMin: 21,
          wdGrade: '—',
          weGrade: 'F',
          isMajor: false,
        },
        {
          name: 'Palo Alto',
          km: 48,
          durMin: 36,
          wdGrade: 'B',
          weGrade: 'B',
          isMajor: true,
        },
        {
          name: 'Tamien',
          km: 78,
          durMin: 60,
          wdGrade: '—',
          weGrade: 'F',
          isMajor: true,
        },
      ],
      {condenseEqual: true, uid: 'test_caltrain'},
    );
    expect(tl).toContain('id="noSvc_test_caltrain"');
    // Palo Alto & Tamien skipped indices or Millbrae->Palo Alto skip -> dashed line present
    expect(tl).toContain('stroke-dasharray="4.5,4.5"');
    // Broadway is filtered out as non-major, Tamien is final & part-week so dashed circle ring present
    expect(tl).toContain('stroke-dasharray="2.5,2"');
    // Palo Alto is DAILY B
    expect(tl).toContain('DAILY ');
  });
});

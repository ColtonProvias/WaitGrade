import {describe, expect, it, vi} from 'vitest';
import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {renderBadgeHtml, renderBadgeSvg} from './badge.js';
import {classifyScheduleTicks, riderScheduleBarSvg} from './schedule-bar.js';
import {xmlEsc} from './tokens.js';
import {
  GET as getCustomBadge,
  parseBadgeQuery,
} from '../pages/badge/custom.svg.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

function assertValidSvg(svg: string) {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain('<title>');
  expect(svg).not.toContain('NaN');
  expect(svg).not.toContain('undefined');
  expect(svg).not.toContain('\u2605');
  expect((svg.match(/<svg\b/g) ?? []).length).toBe(1);
  expect((svg.match(/<\/svg>/g) ?? []).length).toBe(1);
}

describe('WaitGrade SVG badge & schedule bar generator (ADR 0014)', () => {
  it('renders valid standalone XML across lockups, surfaces, and sizes with 2B labelMode defaults', () => {
    const lockups = ['right', 'bottom', 'stack_right'] as const;
    const sizes = ['micro', 'compact', 'standard', 'hero'] as const;
    const surfaces = ['light', 'dark'] as const;

    for (const lockup of lockups) {
      for (const size of sizes) {
        for (const surface of surfaces) {
          const svg = renderBadgeSvg({wd: 'B', we: 'C', lockup, size, surface});
          assertValidSvg(svg);
          expect(svg).toContain('role="img"');
          if (size === 'micro' || size === 'compact') {
            expect(svg).toMatch(/\bWD\b/);
            expect(svg).toMatch(/\bWE\b/);
          } else {
            expect(svg).toMatch(/\bWeekday\b/);
            expect(svg).toMatch(/\bWeekend\b/);
          }
          expect(svg).toContain('class="wg-logo-w"');
          expect(svg).toContain('class="wg-logo-datum"');
          const expectedStroke = surface === 'dark' ? '#F3F4F6' : '#111827';
          expect(svg).toContain(`stroke="${expectedStroke}"`);
          const expectedDatum = surface === 'dark' ? '#B47800' : '#F5B82E';
          expect(svg).toContain(`fill="${expectedDatum}"`);
        }
      }
    }

    const microRight = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      lockup: 'right',
      size: 'micro',
    });
    expect(microRight).toContain('width="102"');
    expect(microRight).toContain('height="24"');
    const microHtml = renderBadgeHtml({
      wd: 'A',
      we: 'B',
      lockup: 'right',
      size: 'micro',
    });
    expect(microHtml).toContain('<svg ');
    expect(microHtml).toContain('class="wg-logo-w"');
    expect(microHtml).toContain('class="wg-logo-datum"');
    expect(microHtml).toContain('stroke="#FFFFFF"');
    expect(microHtml).toContain('fill="#F5B82E"');
    expect(microHtml).toContain('Weekday');
    expect(microHtml).toContain('Weekend');
  });

  it.each([
    ['right', 'B', 'WaitGrade Weekday A, Weekend B'],
    ['right', 'A', 'WaitGrade Daily A'],
    ['bottom', 'B', 'WaitGrade Weekday A, Weekend B'],
    ['stack_right', 'B', 'WaitGrade Weekday A (frequent), Weekend B (hourly)'],
    ['stack_right', 'A', 'WaitGrade Daily A (frequent/hourly)'],
  ] as const)(
    'announces only visible sublabels in %s badges with weekend %s',
    (lockup, we, label) => {
      const options = {wd: 'A', we, lockup, wdSub: 'frequent', weSub: 'hourly'};

      const html = renderBadgeHtml(options);
      const svg = renderBadgeSvg(options);

      expect(html).toContain(`aria-label="${label}"`);
      expect(svg).toContain(`aria-label="${label}"`);
      expect(svg).toContain(`<title>${label}</title>`);
    },
  );

  it.each([
    ['0', false],
    ['false', false],
    ['NO', false],
    ['TrUe', true],
    [null, true],
  ])('renders equal grades according to condense=%s', async (value, daily) => {
    const url = new URL('https://waitgrade.org/badge/custom.svg?wd=A&we=A');
    if (typeof value === 'string') {
      url.searchParams.set('condense', value);
    }

    const response = await getCustomBadge({
      url,
      request: new Request(url),
    } as Parameters<typeof getCustomBadge>[0]);
    const svg = await response.text();

    expect(response.status).toBe(200);
    const labels = [...svg.matchAll(/>(DAILY|WD|WE)\s*<\/text>/g)].map(
      ([, label]) => label,
    );
    expect(labels).toEqual(daily ? ['DAILY'] : ['WD', 'WE']);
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
    expect(svg).toContain('width="122"');
  });

  it('matches exact 122px fixed vs. 92px slim condensed compact dimensions and handles edge cases', () => {
    const splitCompact = renderBadgeSvg({
      wd: 'B',
      we: 'C',
      size: 'compact',
      lockup: 'right',
      width: 'fixed',
    });
    expect(splitCompact).toContain('width="122"');
    expect(splitCompact).toContain('height="28"');

    const dailyFixed = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      condense: true,
      width: 'fixed',
    });
    expect(dailyFixed).toContain('width="122"');
    expect(dailyFixed).toMatch(/\bDAILY\b/);
    expect(dailyFixed).not.toMatch(/\bWD\b/);

    const dailySlim = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      condense: true,
      width: 'slim',
    });
    expect(dailySlim).toContain('width="92"');
    expect(dailySlim).toMatch(/\bDAILY\b/);

    const bothEmpty = renderBadgeSvg({
      wd: '—',
      we: '—',
      size: 'compact',
      lockup: 'right',
      condense: true,
    });
    assertValidSvg(bothEmpty);
    expect(bothEmpty).not.toContain('DAILY');
    expect(bothEmpty).toContain('<title>WaitGrade No service</title>');
    expect(bothEmpty).toContain('url(#hatch_');

    const weekendsOnly = renderBadgeHtml({wd: 'NONE', we: 'F', condense: true});
    expect(weekendsOnly).toContain(
      'aria-label="WaitGrade Weekends only, Weekend F"',
    );
    expect(weekendsOnly).toContain('is-empty');
    expect(weekendsOnly).toContain('data-grade="none"');
    expect(weekendsOnly).not.toContain('style=');

    const weekdaysOnly = renderBadgeSvg({wd: 'D', we: '—', condense: true});
    expect(weekdaysOnly).toContain(
      '<title>WaitGrade Weekdays only, Weekday D</title>',
    );
  });

  it('renders 24-hour schedule bars with ADR 0014 29/25/20/13/7px tick heights', () => {
    const deps = [10, 22, 34, 70, 305, 360, 720, 1080, 1420];
    const svg = riderScheduleBarSvg(deps, {
      color: '#005EA5',
      tier: 'Urban',
      uid: 'embr_daly',
    });
    assertValidSvg(svg);
    expect(svg).toContain('id="nightShade_embr_daly"');
    expect(svg).toContain('NO TRAINS');
    // Urban 12m gaps score Grade D (#B04500, y1=27), 36m+ gaps score Grade F (#B91C1C, y1=33)
    expect(svg).toContain('#B04500');
    expect(svg).toContain('y1="27"');
    expect(svg).toContain('#B91C1C');
    expect(svg).toContain('y1="33"');

    const empty = riderScheduleBarSvg([], {uid: 'bway_wd'});
    expect(empty).toContain('id="nightShade_bway_wd"');
    expect(empty).toContain('NO TRAINS TODAY');

    const single = riderScheduleBarSvg([720], {
      tier: 'Regional',
      uid: 'one_dep',
    });
    expect(single).toContain(
      '24-hour departure schedule: 1 departure at 12:00',
    );
  });

  it('enforces valid grade allowlist and casing in normGrade', () => {
    expect(normGrade('a')).toBe('A');
    expect(normGrade('b')).toBe('B');
    expect(normGrade('a\u2605')).toBe('—');
    expect(normGrade('A\u2605')).toBe('—');
    expect(normGrade('A*')).toBe('—');
    expect(normGrade('none')).toBe('—');
    expect(normGrade('invalid')).toBe('—');
    expect(normGrade(null)).toBe('—');
  });

  it('renders semantic span HTML badges for non-24/7 grades', () => {
    // Act
    const html = renderBadgeHtml({wd: 'A', we: 'B'});

    // Assert
    expect(html.startsWith('<span ')).toBe(true);
    expect(html).not.toContain('<div');
    expect(html).toContain('aria-label="WaitGrade Weekday A, Weekend B"');
  });

  it('renders HTML badges with 1C-Underline and 24/7 aria-label without star glyphs', () => {
    // Act
    const html247 = renderBadgeHtml({
      lockup: 'stack_right',
      wd: 'A',
      we: 'F',
      wd247: true,
      we247: true,
      wdSub: 'every ~4 min',
      weSub: 'hourly',
    });

    // Assert
    expect(html247).toContain(
      'aria-label="WaitGrade Weekday A 24/7 (every ~4 min), Weekend F 24/7 (hourly)"',
    );
    expect(html247).not.toContain('\u2605');
  });

  it('renders SVG badges with 24/7 title and stack_right sublabels', () => {
    // Act
    const svg247 = renderBadgeSvg({
      wd: 'A',
      we: 'F',
      wd247: true,
      we247: true,
      lockup: 'stack_right',
      size: 'standard',
      wdSub: 'every ~4 min',
      weSub: 'hourly',
    });

    // Assert
    assertValidSvg(svg247);
    expect(svg247).toContain(
      '<title>WaitGrade Weekday A 24/7 (every ~4 min), Weekend F 24/7 (hourly)</title>',
    );
    expect(svg247).toContain('every ~4 min');
    expect(svg247).toContain('hourly');
  });

  it('serves /badge/custom.svg with 24/7 metadata when wd_247=1 is passed', async () => {
    // Arrange
    const url247 = new URL(
      'https://waitgrade.org/badge/custom.svg?wd=A&we=B&wd_247=1',
    );

    // Act
    const res247 = await getCustomBadge({
      request: new Request(url247),
      url: url247,
    } as Parameters<typeof getCustomBadge>[0]);
    const svgQuery247 = await res247.text();

    // Assert
    assertValidSvg(svgQuery247);
    expect(svgQuery247).toContain(
      '<title>WaitGrade Weekday A 24/7, Weekend B</title>',
    );
  });

  it('falls back to No service on /badge/custom.svg when ?wd=A\u2605 is passed', async () => {
    // Arrange
    const urlStar = new URL(
      'https://waitgrade.org/badge/custom.svg?wd=A%E2%98%85&we=B',
    );

    // Act
    const resStar = await getCustomBadge({
      request: new Request(urlStar),
      url: urlStar,
    } as Parameters<typeof getCustomBadge>[0]);
    const svgStar = await resStar.text();

    // Assert
    assertValidSvg(svgStar);
    expect(svgStar).toContain('No service');
  });

  it.each<[string, boolean, boolean]>([
    ['?wd_247=1&we_247=1', true, true],
    ['?wd_247=true&we_247=YES', true, true],
    ['?wd_247=0&we_247=false', false, false],
    ['', false, false],
  ])(
    'parses wd_247/we_247 query params for %s',
    (query, expectedWd247, expectedWe247) => {
      // Arrange
      const url = new URL(`https://waitgrade.org/badge/custom.svg${query}`);

      // Act
      const parsed = parseBadgeQuery(url);

      // Assert
      expect(parsed.wd247).toBe(expectedWd247);
      expect(parsed.we247).toBe(expectedWe247);
    },
  );

  it('does not condense daily badges when wd247 and we247 differ', () => {
    // Act
    const wdOnly = shouldCondenseDaily('A', 'A', true, false);
    const weOnly = shouldCondenseDaily('A', 'A', false, true);

    // Assert
    expect(wdOnly).toBe(false);
    expect(weOnly).toBe(false);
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
      wdSub: 'every\x00\x0B\x1F ~5 min',
      weSub: 'every\x08 ~9 min',
    });
    assertValidSvg(rendered);
    expect(rendered).toContain('every ~5 min');
    expect(rendered).toContain('every ~9 min');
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
  });

  it('sizes micro full-label horizontal SVG cells to 60px with text and tiles strictly in bounds', () => {
    const svg = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      size: 'micro',
      lockup: 'right',
      labelMode: 'full',
    });

    assertValidSvg(svg);
    expect(svg).toContain('width="142"');
    expect(svg).toContain('height="24"');
    expect(svg).toContain('<line x1="60" y1="0" x2="60" y2="24"');
    const labelXs = [
      ...svg.matchAll(/<text x="([0-9.]+)"[^>]*>(Weekday|Weekend) /g),
    ].map((m) => Number(m[1]));
    const tileRects = [
      ...svg.matchAll(
        /<rect x="([0-9.]+)" y="[0-9.]+" width="18" height="18"/g,
      ),
    ].map((m) => ({x: Number(m[1]), right: Number(m[1]) + 18}));
    expect(labelXs.length).toBe(2);
    expect(labelXs[0]).toBeGreaterThan(0);
    expect(labelXs[0]).toBeLessThan(60);
    expect(labelXs[1]).toBeGreaterThan(60);
    expect(labelXs[1]).toBeLessThan(120);
    expect(tileRects.length).toBe(2);
    expect(tileRects[0].x).toBeGreaterThan(0);
    expect(tileRects[0].right).toBeLessThan(60);
    expect(tileRects[1].x).toBeGreaterThan(60);
    expect(tileRects[1].right).toBeLessThan(120);
  });

  it('sizes compact full-label horizontal SVG cells to 70px with text and tiles strictly in bounds', () => {
    const svg = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      size: 'compact',
      lockup: 'right',
      labelMode: 'full',
    });

    assertValidSvg(svg);
    expect(svg).toContain('width="166"');
    expect(svg).toContain('height="28"');
    expect(svg).toContain('<line x1="70" y1="0" x2="70" y2="28"');
    const labelXs = [
      ...svg.matchAll(/<text x="([0-9.]+)"[^>]*>(Weekday|Weekend) /g),
    ].map((m) => Number(m[1]));
    const tileRects = [
      ...svg.matchAll(
        /<rect x="([0-9.]+)" y="[0-9.]+" width="20" height="20"/g,
      ),
    ].map((m) => ({x: Number(m[1]), right: Number(m[1]) + 20}));
    expect(labelXs.length).toBe(2);
    expect(labelXs[0]).toBeGreaterThan(0);
    expect(labelXs[0]).toBeLessThan(70);
    expect(labelXs[1]).toBeGreaterThan(70);
    expect(labelXs[1]).toBeLessThan(140);
    expect(tileRects.length).toBe(2);
    expect(tileRects[0].x).toBeGreaterThan(0);
    expect(tileRects[0].right).toBeLessThan(70);
    expect(tileRects[1].x).toBeGreaterThan(70);
    expect(tileRects[1].right).toBeLessThan(140);
  });

  it('handles full-label lockup=none and condensed fixed vs slim widths', () => {
    const microNone = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      size: 'micro',
      lockup: 'none',
      labelMode: 'full',
    });
    const compactNone = renderBadgeSvg({
      wd: 'A',
      we: 'B',
      size: 'compact',
      lockup: 'none',
      labelMode: 'full',
    });
    const microFixed = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'micro',
      lockup: 'right',
      labelMode: 'full',
      width: 'fixed',
    });
    const compactFixed = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      labelMode: 'full',
      width: 'fixed',
    });
    const microSlim = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'micro',
      lockup: 'right',
      labelMode: 'full',
      width: 'slim',
    });
    const compactSlim = renderBadgeSvg({
      wd: 'A',
      we: 'A',
      size: 'compact',
      lockup: 'right',
      labelMode: 'full',
      width: 'slim',
    });

    assertValidSvg(microNone);
    assertValidSvg(compactNone);
    assertValidSvg(microFixed);
    assertValidSvg(compactFixed);
    assertValidSvg(microSlim);
    assertValidSvg(compactSlim);
    expect(microNone).toContain('width="120"');
    expect(compactNone).toContain('width="140"');
    expect(microFixed).toContain('width="142"');
    expect(compactFixed).toContain('width="166"');
    expect(microSlim).toContain('width="76"');
    expect(compactSlim).toContain('width="92"');
  });

  it('condenses renderBadgeHtml to Daily by default and splits when condense is false', () => {
    const htmlDefault = renderBadgeHtml({wd: 'B', we: 'B'});
    const svgDefault = renderBadgeSvg({wd: 'B', we: 'B', labelMode: 'full'});
    const htmlSplit = renderBadgeHtml({wd: 'B', we: 'B', condense: false});

    expect(htmlDefault).toContain('Daily');
    expect(htmlDefault).not.toContain('Weekday');
    expect(htmlDefault).not.toContain('Weekend');
    expect(svgDefault).toContain('Daily');
    expect(htmlSplit).toContain('Weekday');
    expect(htmlSplit).toContain('Weekend');
    expect(htmlSplit).not.toContain('Daily');
  });
});

describe('classifyScheduleTicks', () => {
  it('returns empty collections for no departures', () => {
    const result = classifyScheduleTicks([]);

    expect(result).toEqual({deps: [], widestGap: null, ticks: []});
  });

  it('scores a single departure with the full 1440-minute gap and no widestGap span', () => {
    const result = classifyScheduleTicks([720]);

    expect(result).toEqual({
      deps: [720],
      widestGap: null,
      ticks: [{minute: 720, effGap: 1440}],
    });
  });

  it('wraps modulo 1440, rounds to 0.01 min, deduplicates, and sorts ascending', () => {
    const input = [1440 + 365, 360, 360.001, 1320, 365, -120];

    const result = classifyScheduleTicks(input);

    expect(result.deps).toEqual([360, 365, 1320]);
    expect(result.widestGap).toEqual({
      len: 955,
      start: 365,
      end: 1320,
      endIdx: 2,
      wraps: false,
    });
  });

  it('scores the first morning departure by nextGap when the overnight gap wraps past midnight', () => {
    const deps = [
      360, 364, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080,
      1140, 1200, 1260, 1320,
    ];

    const result = classifyScheduleTicks(deps);

    expect(result.widestGap).toEqual({
      len: 480,
      start: 1320,
      end: 360,
      endIdx: 0,
      wraps: true,
    });
    expect(result.ticks[0]).toEqual({minute: 360, effGap: 4});
    expect(result.ticks[1]).toEqual({minute: 364, effGap: 4});
    expect(result.ticks[result.ticks.length - 1]).toEqual({
      minute: 1320,
      effGap: 60,
    });
  });

  it('scores the first post-closure departure by nextGap on an owl non-wrapping gap', () => {
    const deps = [
      10, 14, 360, 364, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960, 1020,
      1080, 1140, 1200, 1260, 1320, 1380, 1430,
    ];

    const result = classifyScheduleTicks(deps);

    expect(result.widestGap).toEqual({
      len: 346,
      start: 14,
      end: 360,
      endIdx: 2,
      wraps: false,
    });
    expect(result.ticks[0]).toEqual({minute: 10, effGap: 20});
    expect(result.ticks[2]).toEqual({minute: 360, effGap: 4});
    expect(result.ticks[3]).toEqual({minute: 364, effGap: 4});
  });

  it('uses prevGap for every tick on a 24/7 schedule whose widest gap is under 60 minutes', () => {
    const deps: number[] = [];
    for (let m = 0; m < 1440; m += 30) {
      deps.push(m);
    }

    const result = classifyScheduleTicks(deps);

    expect(result.widestGap).toEqual({
      len: 30,
      start: 1410,
      end: 0,
      endIdx: 0,
      wraps: true,
    });
    expect(result.ticks.every((t) => t.effGap === 30)).toBe(true);
  });

  it('applies the nextGap override at an exact 60-minute gap but not at 59 minutes', () => {
    const interior = [
      80, 130, 180, 230, 280, 330, 380, 430, 480, 530, 580, 630, 680, 730, 780,
      830, 880, 930, 980, 1030, 1080, 1130, 1180, 1230, 1280, 1330, 1380, 1410,
    ];
    const at60 = classifyScheduleTicks([30, 34, ...interior]);
    const at59 = classifyScheduleTicks([29, 33, ...interior]);

    expect(at60.widestGap?.len).toBe(60);
    expect(at60.ticks[0]).toEqual({minute: 30, effGap: 4});
    expect(at59.widestGap?.len).toBe(59);
    expect(at59.ticks[0]).toEqual({minute: 29, effGap: 59});
  });

  it('handles a two-departure non-24h schedule by scoring the post-gap departure with nextGap', () => {
    const result = classifyScheduleTicks([360, 420]);

    expect(result.widestGap).toEqual({
      len: 1380,
      start: 420,
      end: 360,
      endIdx: 0,
      wraps: true,
    });
    expect(result.ticks).toEqual([
      {minute: 360, effGap: 60},
      {minute: 420, effGap: 60},
    ]);
  });
});

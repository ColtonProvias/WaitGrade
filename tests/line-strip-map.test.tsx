// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the LineStripMap island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it} from 'vitest';
import type {LineReportSnapshot, LineStopGradeRow} from '../src/core/types.js';
import {LineStripMap} from '../src/islands/LineStripMap.js';

function makeStop(
  order: number,
  overrides: Partial<LineStopGradeRow> = {},
): LineStopGradeRow {
  const num = String(order + 1).padStart(2, '0');
  return {
    order,
    stopSlug: `stop-${num}`,
    stopName: `Station ${num}`,
    wdGrade: 'B',
    wdHEff: 12,
    weGrade: 'C',
    weHEff: 18,
    satGrade: 'C',
    satHEff: 18,
    sunGrade: 'D',
    sunHEff: 24,
    wdTripsDirA: 40,
    wdTripsDirB: 40,
    weTrips: 25,
    satTrips: 25,
    sunTrips: 20,
    directionRule: order === 0 ? 'primary' : 'worse',
    isTerminus: order === 0,
    isMajorHub: order === 1,
    isFloorStop: order === 2,
    excludedFromFloor: false,
    excludedFromWdFloor: false,
    isPartWeek: false,
    isWeekendCliff: false,
    ...overrides,
  };
}

function makeReport(
  stops: LineStopGradeRow[],
  overrides: Partial<LineReportSnapshot> = {},
): LineReportSnapshot {
  return {
    entityId: 'test-line-1',
    agencyEntityId: 'test-agency',
    feedId: 'test-feed',
    name: 'Metro Transit',
    agencyName: 'Metro Transit',
    region: 'us-ca-bay',
    lineSlug: 'red-line',
    shortName: 'R',
    longName: 'Red Line',
    color: '#2563eb',
    mode: 'METRO',
    feedKind: 'gtfs-static-regular',
    dates: {
      weekday: '2026-10-07',
      saturday: '2026-10-10',
      sunday: '2026-10-11',
    },
    tier: 'Urban',
    routeLengthKm: 18,
    tierDistanceKm: 9,
    stopCount: stops.length,
    regularStopCount: stops.length,
    excludedStopCount: 0,
    wdExcludedStopCount: 0,
    partWeekStopCount: stops.filter((s) => s.isPartWeek).length,
    hubsWdGrade: 'B',
    hubsWdHEff: 12,
    hubsWeGrade: 'C',
    hubsWeHEff: 18,
    floorWdGrade: 'C',
    floorWdHEff: 18,
    floorWeGrade: 'D',
    floorWeHEff: 24,
    floorStopName: stops[0]?.stopName,
    floorStopSlug: stops[0]?.stopSlug,
    equitySpread: 1,
    peakMiddaySkew: 0.1,
    peakWdGrade: 'B',
    middayWdGrade: 'C',
    isWeekendCliff: false,
    stationDistribution: {A: 0, B: 1, C: 1, D: 1, F: 0, dash: 0},
    directions: [],
    stops,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('LineStripMap', () => {
  it('renders separate triad cells with data-grade, kicker, and grade when switching to WD | Sat | Sun', async () => {
    const user = userEvent.setup();
    const report = makeReport([
      makeStop(0, {
        wdGrade: 'C',
        satGrade: 'D',
        sunGrade: '—',
        weGrade: 'D',
        isPartWeek: true,
      }),
    ]);

    const {container} = render(
      <LineStripMap report={report} indexedStopSlugs={['stop-01']} />,
    );

    await user.click(screen.getByRole('button', {name: 'WD | Sat | Sun'}));

    const stamp = container.querySelector('.line-triad-stamp');
    expect(stamp).not.toBeNull();
    const cells = Array.from(stamp?.querySelectorAll('.line-triad-cell') ?? []);
    expect(cells).toHaveLength(3);
    expect(cells.map((c) => c.getAttribute('data-grade'))).toEqual([
      'c',
      'd',
      'none',
    ]);
    expect(
      cells.map((c) => c.querySelector('.line-triad-kicker')?.textContent),
    ).toEqual(['WD', 'SA', 'SU']);
    expect(
      cells.map((c) => c.querySelector('.line-triad-grade')?.textContent),
    ).toEqual(['C', 'D', '—']);
  });

  it('uses theme CSS variables in SVG markup without hardcoded light-mode hex attributes', () => {
    const report = makeReport([
      makeStop(0, {
        skipBefore: 0,
        wdGrade: 'B',
        weGrade: '—',
        isPartWeek: true,
      }),
      makeStop(1, {
        skipBefore: 2,
        wdGrade: 'A',
        weGrade: 'A',
        isTerminus: false,
        isMajorHub: true,
      }),
    ]);

    const {container} = render(
      <LineStripMap report={report} indexedStopSlugs={[]} />,
    );

    const svg = container.querySelector('svg.line-strip-svg');
    expect(svg).not.toBeNull();
    const styledEls = Array.from(
      svg?.querySelectorAll('rect, line, circle, text') ?? [],
    );
    const paintAttrs = styledEls.flatMap((el) => [
      el.getAttribute('fill'),
      el.getAttribute('stroke'),
    ]);
    const concreteAttrs = paintAttrs.filter(
      (v): v is string => v !== null && v !== report.color,
    );
    expect(concreteAttrs.length).toBeGreaterThan(0);
    for (const value of concreteAttrs) {
      expect(value).toMatch(/^(var\(--|url\(#)/);
    }
    const svgHtml = svg?.outerHTML.toUpperCase() ?? '';
    for (const forbidden of [
      '"#0B0D10"',
      '"#475569"',
      '"#FFFFFF"',
      '"#F1F5F9"',
      '"#CBD5E1"',
      '"#0F172A"',
    ]) {
      expect(svgHtml).not.toContain(forbidden);
    }
  });

  it('outputs explicit width and height without svg-fluid on a 26-stop line', () => {
    const stops = Array.from({length: 26}, (_, i) =>
      makeStop(i, {
        isTerminus: i === 0 || i === 25,
        isMajorHub: i === 12,
        isFloorStop: i === 5,
      }),
    );
    const report = makeReport(stops);

    const {container} = render(
      <LineStripMap report={report} indexedStopSlugs={[]} />,
    );

    const scrollWrap = container.querySelector('.line-strip-scroll');
    expect(scrollWrap?.getAttribute('role')).toBe('region');
    expect(scrollWrap?.getAttribute('tabindex')).toBe('0');

    const svg = container.querySelector('svg.line-strip-svg');
    expect(svg).not.toBeNull();
    expect(svg?.classList.contains('svg-fluid')).toBe(false);
    expect(svg?.getAttribute('width')).toBe('3432');
    expect(svg?.getAttribute('height')).toBe('174');
  });

  it('renders empty state when filter matches zero stops and restores all stops on reset', async () => {
    const user = userEvent.setup();
    const stops = [
      makeStop(0, {isPartWeek: false}),
      makeStop(1, {
        isPartWeek: true,
        weGrade: '—',
        satGrade: '—',
        sunGrade: '—',
      }),
    ];
    const report = makeReport(stops, {
      directions: [
        {
          id: 'dir-main',
          label: 'Mainline',
          terminusSlug: 'stop-01',
          terminusName: 'Station 01',
          wdTrips: 40,
          weTrips: 25,
          stopSlugs: ['stop-01'],
        },
        {
          id: 'dir-ext',
          label: 'Extension',
          terminusSlug: 'stop-02',
          terminusName: 'Station 02',
          wdTrips: 40,
          weTrips: 0,
          stopSlugs: ['stop-02'],
        },
      ],
    });

    const {container} = render(
      <LineStripMap report={report} indexedStopSlugs={[]} />,
    );

    await user.click(screen.getByRole('button', {name: /Part-week only/}));
    await user.selectOptions(
      screen.getByLabelText('Route direction or branch'),
      'dir-main',
    );

    expect(container.querySelector('.agencies-empty')).not.toBeNull();
    expect(container.querySelectorAll('.line-table-row')).toHaveLength(0);

    await user.click(screen.getByRole('button', {name: 'Show all stops'}));

    expect(container.querySelector('.agencies-empty')).toBeNull();
    expect(container.querySelectorAll('.line-table-row')).toHaveLength(2);
  });
});

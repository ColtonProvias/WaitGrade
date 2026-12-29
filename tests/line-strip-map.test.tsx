// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the simplified LineStripMap island.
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
  it('renders vertical stop spine with standard grade tiles and no strip SVG or triad toggle', () => {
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

    expect(container.querySelector('.line-strip-card')).toBeNull();
    expect(container.querySelector('svg.line-strip-svg')).toBeNull();
    expect(screen.queryByRole('button', {name: 'WD | Sat | Sun'})).toBeNull();
    expect(container.querySelector('.line-triad-stamp')).toBeNull();
    expect(container.querySelector('.line-spine-card')).not.toBeNull();
    expect(
      container.querySelectorAll('.line-spine-card .grade-tile').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('renders the unified stop legend directly above the stop spine', () => {
    const report = makeReport([makeStop(0), makeStop(1)]);

    const {container} = render(
      <LineStripMap report={report} indexedStopSlugs={[]} />,
    );

    const legend = container.querySelector('.line-stop-legend');
    const spine = container.querySelector('.line-spine-card');
    expect(legend).not.toBeNull();
    expect(spine).not.toBeNull();
    expect(legend?.nextElementSibling).toBe(spine);
    expect(legend?.textContent).toContain('Skipped local stops');
    expect(legend?.textContent).toContain('<5% trips (excl. from floor)');
  });

  it('renders 26+ stops cleanly without a horizontal SVG diagram', () => {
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

    expect(container.querySelector('svg.line-strip-svg')).toBeNull();
    expect(
      container.querySelectorAll('.line-spine-card .line-table-row'),
    ).toHaveLength(26);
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

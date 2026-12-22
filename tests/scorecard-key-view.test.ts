import {describe, expect, it} from 'vitest';
import {selectVisibleLineStops} from '../src/core/scorecard.js';
import type {LineStopGradeRow} from '../src/core/types.js';

function makeStopRow(
  order: number,
  overrides: Partial<LineStopGradeRow> = {},
): LineStopGradeRow {
  return {
    order,
    stopSlug: `stop-${order}`,
    stopName: `Stop ${order}`,
    wdGrade: 'C',
    wdHEff: 18,
    weGrade: 'C',
    weHEff: 20,
    satGrade: 'C',
    satHEff: 20,
    sunGrade: 'C',
    sunHEff: 20,
    wdTripsDirA: 40,
    wdTripsDirB: 40,
    weTrips: 30,
    satTrips: 30,
    sunTrips: 30,
    directionRule: 'worse',
    isTerminus: false,
    isMajorHub: false,
    isFloorStop: false,
    excludedFromFloor: false,
    excludedFromWdFloor: false,
    isPartWeek: false,
    isWeekendCliff: false,
    ...overrides,
  };
}

describe('Scorecard key-view stop selection', () => {
  it('preserves major hubs ahead of part-week/excluded exceptions in key view on a 28-stop Caltrain-like line', () => {
    const majorHubIndices = new Set([4, 9, 13, 16, 18, 21]);
    const exceptionIndices = new Set([5, 7, 11, 20, 23, 24, 25, 26]);
    const stops: LineStopGradeRow[] = Array.from({length: 28}, (_, i) =>
      makeStopRow(i, {
        isTerminus: i === 0 || i === 27,
        isFloorStop: i === 27,
        isMajorHub: majorHubIndices.has(i),
        isPartWeek: exceptionIndices.has(i),
        excludedFromWdFloor: i === 5 || i === 20,
        excludedFromFloor: i === 20,
      }),
    );

    const keyView = selectVisibleLineStops(stops, 'key');
    expect(keyView.length).toBeLessThanOrEqual(10);
    const chosenOrders = keyView.map((item) => item.stop.order);
    expect(chosenOrders).toContain(0);
    expect(chosenOrders).toContain(27);
    for (const hubIdx of majorHubIndices) {
      expect(chosenOrders).toContain(hubIdx);
    }
    const keptExceptions = chosenOrders.filter((idx) =>
      exceptionIndices.has(idx),
    );
    expect(keptExceptions.length).toBe(2);
  });
});

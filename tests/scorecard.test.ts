import {describe, expect, it} from 'vitest';
import {INTERPRETATION_BOUNDARY_SENTENCE} from '../src/core/civic.js';
import {
  type LocationScorecardStation,
  buildLocationScorecard,
  computeEquitySpread,
  computeGradeDistribution,
  computeMedianDisplayGrade,
  filterAgencyLines,
  rankGradeWithDash,
  selectVisibleLineStops,
  sortAgencyLines,
} from '../src/core/scorecard.js';
import type {AgencyLineSummary, LineStopGradeRow} from '../src/core/types.js';

function makeLineSummary(
  overrides: Partial<AgencyLineSummary>,
): AgencyLineSummary {
  return {
    entityId: '0000000001001000000000001g',
    lineSlug: 'line-a',
    shortName: 'Line A',
    color: '#005EA5',
    mode: 'RAIL',
    sortRank: 1,
    tier: 'Regional',
    routeLengthKm: 40,
    tierDistanceKm: 20,
    stopCount: 10,
    regularStopCount: 10,
    excludedStopCount: 0,
    partWeekStopCount: 0,
    hubsWdGrade: 'C',
    hubsWdHEff: 18,
    hubsWeGrade: 'C',
    hubsWeHEff: 19,
    floorWdGrade: 'C',
    floorWdHEff: 19,
    floorWeGrade: 'C',
    floorWeHEff: 20,
    equitySpread: 0,
    peakMiddaySkew: 1.1,
    peakWdGrade: 'B',
    middayWdGrade: 'C',
    isWeekendCliff: false,
    isPartWeek: false,
    ...overrides,
  };
}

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

describe('scorecard rollups, sorting, and visible line stops', () => {
  it('ranks no-service strictly below F and computes distribution and conservative medians', () => {
    expect(rankGradeWithDash('—')).toBe(-1);
    expect(rankGradeWithDash('F')).toBe(0);
    expect(rankGradeWithDash('A★')).toBe(4);
    expect(computeEquitySpread('B', 'C', 'D', '—')).toBe(3);

    expect(
      computeGradeDistribution(['A', 'B★', 'C', 'D', 'F', '—', undefined]),
    ).toEqual({
      A: 1,
      B: 1,
      C: 1,
      D: 1,
      F: 1,
      dash: 2,
    });

    expect(computeMedianDisplayGrade([])).toBe('—');
    expect(computeMedianDisplayGrade(['A', 'B', 'C'])).toBe('B');
    expect(computeMedianDisplayGrade(['B', 'F'])).toBe('F');
    expect(computeMedianDisplayGrade(['F', '—'])).toBe('—');
  });

  it('builds city transit scorecards with total-station anti-gaming shares and spotlight threshold', () => {
    const smallCity: LocationScorecardStation[] = [
      {
        code: 'USBRL-CTB',
        slug: 'usbrl-ctburlingame',
        name: 'Burlingame',
        wdGrade: 'D',
        weGrade: 'F',
        weekdayTrips: 90,
        destinationCount: 25,
        services: ['Caltrain'],
      },
      {
        code: 'USBRL-BWAY',
        slug: 'ussfo-bway',
        name: 'Broadway',
        wdGrade: '—',
        weGrade: 'F',
        weekdayTrips: 0,
        destinationCount: 18,
        services: ['Caltrain'],
      },
    ];

    const smallCard = buildLocationScorecard('Burlingame, CA', smallCity);
    expect(smallCard.totalStations).toBe(2);
    expect(smallCard.wdEvaluatedCount).toBe(1);
    expect(smallCard.weEvaluatedCount).toBe(2);
    expect(smallCard.wdDashSharePct).toBe(50);
    expect(smallCard.medianWdGrade).toBe('—');
    expect(smallCard.medianWeGrade).toBe('F');
    expect(smallCard.wdAcPct).toBe(0);
    expect(smallCard.showSpotlight).toBe(false);
    expect(smallCard.topHubs).toEqual([]);
    expect(smallCard.weekendDrops).toEqual([]);

    const metroCity: LocationScorecardStation[] = [
      {
        code: 'USSFO-EMBR',
        slug: 'ussfo-embr',
        name: 'Embarcadero',
        wdGrade: 'B',
        weGrade: 'C',
        weekdayTrips: 588,
        destinationCount: 40,
        services: ['BART', 'Muni Metro'],
      },
      {
        code: 'USSFO-MONT',
        slug: 'ussfo-mont',
        name: 'Montgomery St',
        wdGrade: 'B',
        weGrade: 'C',
        weekdayTrips: 580,
        destinationCount: 40,
        services: ['BART', 'Muni Metro'],
      },
      {
        code: 'USSFO-POWL',
        slug: 'ussfo-powl',
        name: 'Powell St',
        wdGrade: 'B',
        weGrade: 'C',
        weekdayTrips: 575,
        destinationCount: 40,
        services: ['BART', 'Muni Metro'],
      },
      {
        code: 'USSFO-SFK',
        slug: 'ussfo-sf',
        name: '4th & King Caltrain',
        wdGrade: 'D',
        weGrade: 'F',
        weekdayTrips: 104,
        destinationCount: 30,
        services: ['Caltrain'],
      },
      {
        code: 'USSFO-SFB',
        slug: 'ussfo-ferry',
        name: 'SF Ferry Building',
        wdGrade: 'C',
        weGrade: 'D',
        weekdayTrips: 62,
        destinationCount: 8,
        services: ['SF Bay Ferry'],
      },
      {
        code: 'USSFO-WKND',
        slug: 'ussfo-wknd',
        name: 'Weekend Halt',
        wdGrade: '—',
        weGrade: 'F',
        weekdayTrips: 0,
        destinationCount: 4,
        services: ['Caltrain'],
      },
    ];

    const metroCard = buildLocationScorecard(
      'San Francisco, CA',
      metroCity,
      'ussfo',
    );
    expect(metroCard.showSpotlight).toBe(true);
    expect(metroCard.wdAcPct).toBe(67);
    expect(metroCard.wdAbPct).toBe(50);
    expect(metroCard.weAcPct).toBe(50);
    expect(metroCard.topHubs.map((h) => h.slug)).toEqual([
      'ussfo-embr',
      'ussfo-mont',
      'ussfo-powl',
    ]);
    expect(metroCard.weekendDrops.map((d) => d.slug)).toEqual([
      'ussfo-sf',
      'ussfo-ferry',
      'ussfo-embr',
    ]);
    expect(metroCard.weekendDrops.some((d) => d.slug === 'ussfo-wknd')).toBe(
      false,
    );
    expect(metroCard.summaryText).toContain(INTERPRETATION_BOUNDARY_SENTENCE);
    expect(metroCard.summaryText).toContain(
      'https://waitgrade.org/location/ussfo',
    );
  });

  it('filters and sorts agency lines worst-floor first with — strictly below F', () => {
    const cynwyd = makeLineSummary({
      lineSlug: 'cynwyd',
      shortName: 'Cynwyd Line',
      sortRank: 3,
      hubsWdGrade: 'F',
      hubsWdHEff: 45,
      hubsWeGrade: '—',
      hubsWeHEff: null,
      floorWdGrade: 'F',
      floorWdHEff: 52,
      floorWeGrade: '—',
      floorWeHEff: null,
      equitySpread: 0,
      isWeekendCliff: true,
      isPartWeek: true,
    });
    const southCounty = makeLineSummary({
      lineSlug: 'south-county',
      shortName: 'South County',
      sortRank: 4,
      hubsWdGrade: 'F',
      hubsWdHEff: 120,
      hubsWeGrade: '—',
      hubsWeHEff: null,
      floorWdGrade: 'F',
      floorWdHEff: 182,
      floorWeGrade: '—',
      floorWeHEff: null,
      equitySpread: 0,
      isWeekendCliff: true,
      isPartWeek: true,
    });
    const chw = makeLineSummary({
      lineSlug: 'chestnut-hill-west',
      shortName: 'Chestnut Hill West',
      sortRank: 2,
      hubsWdGrade: 'F',
      hubsWdHEff: 32.5,
      hubsWeGrade: 'F',
      hubsWeHEff: 62.0,
      floorWdGrade: 'F',
      floorWdHEff: 35.4,
      floorWeGrade: 'F',
      floorWeHEff: 62.0,
      equitySpread: 0,
      isWeekendCliff: false,
    });
    const paoli = makeLineSummary({
      lineSlug: 'paoli',
      shortName: 'Paoli / Thorndale',
      sortRank: 1,
      hubsWdGrade: 'B',
      hubsWdHEff: 12.0,
      hubsWeGrade: 'F',
      hubsWeHEff: 35.2,
      floorWdGrade: 'D',
      floorWdHEff: 27.4,
      floorWeGrade: 'F',
      floorWeHEff: 42.0,
      equitySpread: 2,
      isWeekendCliff: true,
    });

    const lines = [paoli, chw, cynwyd, southCounty];
    expect(
      sortAgencyLines(lines, 'worst-floor').map((l) => l.lineSlug),
    ).toEqual(['south-county', 'cynwyd', 'chestnut-hill-west', 'paoli']);
    expect(
      sortAgencyLines(lines, 'equity-spread').map((l) => l.lineSlug),
    ).toEqual(['paoli', 'south-county', 'cynwyd', 'chestnut-hill-west']);
    expect(sortAgencyLines(lines, 'best-hubs').map((l) => l.lineSlug)).toEqual([
      'paoli',
      'chestnut-hill-west',
      'cynwyd',
      'south-county',
    ]);
    expect(sortAgencyLines(lines, 'line-order').map((l) => l.lineSlug)).toEqual(
      ['paoli', 'chestnut-hill-west', 'cynwyd', 'south-county'],
    );

    expect(
      filterAgencyLines(lines, 'weekend-cliffs').map((l) => l.lineSlug),
    ).toEqual(['paoli', 'cynwyd', 'south-county']);
    expect(
      filterAgencyLines(lines, 'equity-spread').map((l) => l.lineSlug),
    ).toEqual(['paoli']);
  });

  it('derives shared visible stop and skipBefore counts across all, key, and part-week views', () => {
    const stops: LineStopGradeRow[] = Array.from({length: 12}, (_, i) =>
      makeStopRow(i, {
        isTerminus: i === 0 || i === 11,
        isMajorHub: i === 5,
        isPartWeek: i === 3 || i === 9 || i === 11,
        excludedFromWdFloor: i === 3,
        excludedFromFloor: i === 9,
        isFloorStop: i === 11,
      }),
    );

    const allView = selectVisibleLineStops(stops, 'all');
    expect(allView).toHaveLength(12);
    expect(allView.every((item) => item.skipCountBefore === 0)).toBe(true);

    const keyView = selectVisibleLineStops(stops, 'key');
    expect(keyView.map((item) => item.stop.order)).toEqual([0, 3, 5, 9, 11]);
    expect(keyView.map((item) => item.skipCountBefore)).toEqual([
      0, 2, 1, 3, 1,
    ]);

    const partWeekView = selectVisibleLineStops(stops, 'part-week');
    expect(partWeekView.map((item) => item.stop.order)).toEqual([3, 9, 11]);
    expect(partWeekView.map((item) => item.skipCountBefore)).toEqual([0, 5, 1]);

    const branchView = selectVisibleLineStops(stops, 'all', [
      'stop-11',
      'stop-5',
      'stop-0',
    ]);
    expect(branchView.map((item) => item.stop.stopSlug)).toEqual([
      'stop-11',
      'stop-5',
      'stop-0',
    ]);
  });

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

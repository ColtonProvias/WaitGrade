import {describe, expect, it, vi} from 'vitest';
import type {
  ServiceTierEvaluation,
  StationDestinationRow,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

import {pickStationSummaryGrades, pickTierFromTrip} from '../src/data/edge.js';
import {
  buildSampleStationFixture,
  buildSampleTripFixture,
} from './lazy-wasm-fixtures.js';

function makeTier(
  base: ServiceTierEvaluation,
  slug: string,
  name: string,
): ServiceTierEvaluation {
  return {...base, slug, name, tagline: name};
}

function makeTrip(overrides: Partial<TripSnapshot>): TripSnapshot {
  const base = buildSampleTripFixture('orig-id', 'dest-id');
  return {...base, ...overrides};
}

function makeRow(
  overrides: Partial<StationDestinationRow>,
): StationDestinationRow {
  return {
    destSlug: 'dest-a',
    destName: 'Destination A',
    distanceKm: 15,
    tier: 'Urban',
    durMin: 20,
    operator: 'Metro',
    operatorSlug: 'metro',
    mode: 'RAIL',
    wdGrade: '—',
    wdHEff: null,
    weGrade: '—',
    weHEff: null,
    wdCount: 0,
    weCount: 0,
    isPartWeek: false,
    ...overrides,
  };
}

function makeStation(
  destinations: StationDestinationRow[],
): StationHubSnapshot {
  return {
    ...buildSampleStationFixture('station-id'),
    name: 'Union Hub',
    destinations,
  };
}

describe('pickTierFromTrip (#240)', () => {
  it('returns combined for empty, combined, any, and all params', () => {
    const trip = makeTrip({});
    for (const param of [null, undefined, '', '  ', 'Combined', 'ANY', 'all']) {
      expect(pickTierFromTrip(trip, param)).toBe(trip.combined);
    }
  });

  it('prefers explicit tier match by slug or name on single- and multi-operator trips', () => {
    const base = buildSampleTripFixture('orig-id', 'dest-id');
    const local = makeTier(base.combined, 'caltrain-local', 'Caltrain Local');
    const rapid = makeTier(base.combined, 'bart-rapid', 'BART Rapid');
    const multiTrip = makeTrip({
      operators: ['Caltrain', 'BART'],
      feedIds: ['caltrain', 'bart'],
      tiers: [local, rapid],
    });
    const singleTrip = makeTrip({
      operators: ['Caltrain'],
      feedIds: ['caltrain'],
      tiers: [local],
    });

    expect(pickTierFromTrip(singleTrip, 'CALTRAIN-LOCAL')).toBe(local);
    expect(pickTierFromTrip(singleTrip, 'caltrain local')).toBe(local);
    expect(pickTierFromTrip(multiTrip, 'bart-rapid')).toBe(rapid);
    expect(pickTierFromTrip(multiTrip, 'BART Rapid')).toBe(rapid);
  });

  it('returns combined for matching single-operator or single-feed query', () => {
    const withFeedId = makeTrip({
      operators: ['Caltrain'],
      feedIds: ['ct-feed'],
      tiers: [],
    });
    const withoutFeedId = makeTrip({
      operators: ['Caltrain'],
      tiers: [],
    });

    expect(pickTierFromTrip(withFeedId, 'CALTRAIN')).toBe(withFeedId.combined);
    expect(pickTierFromTrip(withFeedId, 'CT-FEED')).toBe(withFeedId.combined);
    expect(pickTierFromTrip(withoutFeedId, 'caltrain')).toBe(
      withoutFeedId.combined,
    );
    expect(pickTierFromTrip(withFeedId, 'unknown')).toBeNull();
  });

  it('returns null for single-operator queries without explicit tier on multi-operator or multi-feed trips', () => {
    const multiOperator = makeTrip({
      operators: ['Caltrain', 'BART'],
      tiers: [],
    });
    const multiFeedSingleOp = makeTrip({
      operators: ['Regional Rail'],
      feedIds: ['caltrain', 'ace'],
      tiers: [],
    });
    const multiHopRaptor = makeTrip({
      operators: ['Caltrain', 'VTA'],
      feedIds: ['caltrain', 'vta'],
      tiers: [],
    });

    expect(pickTierFromTrip(multiOperator, 'caltrain')).toBeNull();
    expect(pickTierFromTrip(multiOperator, 'BART')).toBeNull();
    expect(pickTierFromTrip(multiFeedSingleOp, 'regional rail')).toBeNull();
    expect(pickTierFromTrip(multiFeedSingleOp, 'caltrain')).toBeNull();
    expect(pickTierFromTrip(multiHopRaptor, 'caltrain')).toBeNull();
    expect(pickTierFromTrip(multiHopRaptor, 'VTA')).toBeNull();
  });
});

describe('pickStationSummaryGrades (#446)', () => {
  it('picks the best weekday-operating row and its operator label', () => {
    const station = makeStation([
      makeRow({
        destSlug: 'inactive',
        operator: 'Ghost Line',
        operatorSlug: 'ghost',
      }),
      makeRow({
        destSlug: 'wknd-a',
        operator: 'Weekend Express',
        operatorSlug: 'wknd-express',
        weGrade: 'A',
        weHEff: 5,
        weCount: 30,
      }),
      makeRow({
        destSlug: 'wd-c',
        operator: 'Local Bus',
        operatorSlug: 'local-bus',
        wdGrade: 'C',
        wdHEff: 10,
        weGrade: 'D',
        weHEff: 15,
        wdCount: 50,
      }),
      makeRow({
        destSlug: 'wd-b',
        operator: 'Rapid Rail',
        operatorSlug: 'rapid-rail',
        wdGrade: 'B',
        wdHEff: 6,
        weGrade: 'B',
        weHEff: 7,
        wdCount: 80,
      }),
    ]);

    expect(pickStationSummaryGrades(station, undefined)).toEqual({
      wd: 'B',
      we: 'B',
      operatorLabel: 'Rapid Rail',
    });
  });

  it('picks the best weekend-only row instead of rows[0] when no weekday rows operate', () => {
    const station = makeStation([
      makeRow({
        destSlug: 'inactive-first',
        operator: 'Inactive Operator',
        operatorSlug: 'inactive',
      }),
      makeRow({
        destSlug: 'wknd-c',
        operator: 'Sunday Shuttle',
        operatorSlug: 'sun-shuttle',
        weGrade: 'C',
        weHEff: 20,
        weCount: 12,
      }),
      makeRow({
        destSlug: 'wknd-a',
        operator: 'Weekend Limited',
        operatorSlug: 'wknd-limited',
        weGrade: 'A',
        weHEff: 8,
        weCount: 24,
      }),
    ]);

    expect(pickStationSummaryGrades(station, undefined)).toEqual({
      wd: '—',
      we: 'A',
      operatorLabel: 'Weekend Limited',
    });
  });

  it('returns dashes and station.name when all rows are inactive or destinations is empty', () => {
    const inactiveStation = makeStation([
      makeRow({destSlug: 'a', operator: 'Ghost A', operatorSlug: 'ghost-a'}),
      makeRow({destSlug: 'b', operator: 'Ghost B', operatorSlug: 'ghost-b'}),
    ]);
    const emptyStation = makeStation([]);

    expect(pickStationSummaryGrades(inactiveStation, undefined)).toEqual({
      wd: '—',
      we: '—',
      operatorLabel: 'Union Hub',
    });
    expect(pickStationSummaryGrades(emptyStation, undefined)).toEqual({
      wd: '—',
      we: '—',
      operatorLabel: 'Union Hub',
    });
  });

  it('scopes weekend-only selection by serviceParam slug, name, and all', () => {
    const station = makeStation([
      makeRow({
        destSlug: 'inactive-wknd',
        operator: 'Weekend Ferry',
        operatorSlug: 'wknd-ferry',
      }),
      makeRow({
        destSlug: 'active-wknd',
        operator: 'Weekend Ferry',
        operatorSlug: 'wknd-ferry',
        weGrade: 'B',
        weHEff: 12,
        weCount: 18,
      }),
      makeRow({
        destSlug: 'active-wd',
        operator: 'Commuter Rail',
        operatorSlug: 'commuter-rail',
        wdGrade: 'A',
        wdHEff: 6,
        weGrade: 'C',
        weHEff: 18,
        wdCount: 90,
      }),
    ]);

    expect(pickStationSummaryGrades(station, 'wknd-ferry')).toEqual({
      wd: '—',
      we: 'B',
      operatorLabel: 'Weekend Ferry',
    });
    expect(pickStationSummaryGrades(station, 'Weekend Ferry')).toEqual({
      wd: '—',
      we: 'B',
      operatorLabel: 'Weekend Ferry',
    });
    expect(pickStationSummaryGrades(station, 'all')).toEqual({
      wd: 'A',
      we: 'C',
      operatorLabel: 'Commuter Rail',
    });
  });
});

import {describe, expect, it} from 'vitest';
import {
  formatDirectOnlyTransferNote,
  formatStationRowTransferCue,
  getTransferLiftCue,
} from '../src/core/transfer-display.js';
import type {
  DisplayGrade,
  ServiceTierEvaluation,
  StationDestinationRow,
  TripSnapshot,
} from '../src/core/types.js';
import {DEFAULT_TRANSFER_UPGRADE_LIMIT} from '../src/core/wasm-evaluator.js';

function makeParityDay(
  grade: DisplayGrade,
  hEff: number | null,
  directKept: number,
  transferKept: number,
) {
  return {
    countRaw: directKept + transferKept,
    countActive: directKept + transferKept,
    tFastMin: 20,
    wMin: 1080,
    mMin: 360,
    hEff,
    sumSqMin2: hEff === null ? null : hEff * 1080,
    grade: 'B' as const,
    displayGrade: grade,
    is247: false,
    maxRawGapMin: 360,
    excisedWindow: [60, 420] as [number, number],
    departuresMod1440: [],
    minDurMin: 20,
    medianDurMin: 24,
    directKept,
    transferKept,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeParityTrip(opts: {
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  directWdGrade: DisplayGrade;
  directWdHEff: number | null;
  directWeGrade: DisplayGrade;
  directWeHEff: number | null;
  wdDirectKept: number;
  wdTransferKept: number;
  weDirectKept: number;
  weTransferKept: number;
  hubName?: string;
}): TripSnapshot {
  const summary = {
    weekdayGrade: opts.wdGrade,
    weekdayHEff: opts.wdHEff,
    weekendGrade: opts.weGrade,
    weekendHEff: opts.weHEff,
    directWeekdayGrade: opts.directWdGrade,
    directWeekdayHEff: opts.directWdHEff,
    directWeekendGrade: opts.directWeGrade,
    directWeekendHEff: opts.directWeHEff,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: opts.wdGrade === opts.weGrade,
  };
  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Combined',
    tagline: 'All service',
    summary,
    weekday: makeParityDay(
      opts.wdGrade,
      opts.wdHEff,
      opts.wdDirectKept,
      opts.wdTransferKept,
    ),
    saturday: makeParityDay(
      opts.weGrade,
      opts.weHEff,
      opts.weDirectKept,
      opts.weTransferKept,
    ),
    sunday: makeParityDay(
      opts.weGrade,
      opts.weHEff,
      opts.weDirectKept,
      opts.weTransferKept,
    ),
  };
  return {
    originCode: 'ORIG',
    originSlug: 'test-orig',
    originName: 'Origin Hub',
    destCode: 'DEST',
    destSlug: 'test-dest',
    destName: 'Destination',
    distanceKm: 18,
    distanceSource: '1.2x_haversine',
    tier: 'Regional',
    operators: ['Test Rail'],
    modes: ['RAIL'],
    fastestDurMin: 20,
    medianDurMin: 24,
    combined,
    tiers: [combined],
    directOnlySummary: {
      ...summary,
      weekdayGrade: opts.directWdGrade,
      weekdayHEff: opts.directWdHEff,
      weekendGrade: opts.directWeGrade,
      weekendHEff: opts.directWeHEff,
    },
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'gtfs',
    transferSummary: {
      maxTransfers: 1,
      typicalTransfers: opts.wdTransferKept > 0 ? 1 : 0,
      includesWalkTransfer: false,
      totalWalkMinTypical: 0,
      spansMultipleDays: false,
      directTripCount: opts.wdDirectKept,
      transferTripCount: opts.wdTransferKept,
      transferHubs: opts.hubName ? [opts.hubName] : [],
      representativeLegs: [],
    },
  };
}

describe('station/trip grade parity (#153)', () => {
  it('keeps DEFAULT_TRANSFER_UPGRADE_LIMIT aligned at 40', () => {
    expect(DEFAULT_TRANSFER_UPGRADE_LIMIT).toBe(40);
  });

  it('suppresses transfer cues consistently on direct-dominated A/B corridors', () => {
    const row: StationDestinationRow = {
      destSlug: 'test-dest',
      destName: 'Destination',
      distanceKm: 18,
      tier: 'Regional',
      durMin: 20,
      operator: 'Test Rail',
      operatorSlug: 'test-rail',
      mode: 'RAIL',
      wdGrade: 'B',
      wdHEff: 12.0,
      weGrade: 'B',
      weHEff: 14.0,
      wdCount: 90,
      weCount: 70,
      isPartWeek: false,
    };
    const trip = makeParityTrip({
      wdGrade: 'B',
      wdHEff: 12.0,
      weGrade: 'B',
      weHEff: 14.0,
      directWdGrade: 'B',
      directWdHEff: 12.0,
      directWeGrade: 'B',
      directWeHEff: 14.0,
      wdDirectKept: 90,
      wdTransferKept: 0,
      weDirectKept: 70,
      weTransferKept: 0,
      hubName: 'Central Hub',
    });
    expect(formatStationRowTransferCue(row)).toBeNull();
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });

  it('surfaces weekend-only transfer lift consistently on station rows and trip views', () => {
    const row: StationDestinationRow = {
      destSlug: 'test-dest',
      destName: 'Destination',
      distanceKm: 18,
      tier: 'Regional',
      durMin: 20,
      operator: 'Test Rail',
      operatorSlug: 'test-rail',
      mode: 'RAIL',
      wdGrade: 'B',
      wdHEff: 12.0,
      weGrade: 'C',
      weHEff: 18.0,
      wdCount: 90,
      weCount: 40,
      isPartWeek: false,
      directWdGrade: 'B',
      directWdHEff: 12.0,
      directWeGrade: 'D',
    };
    const trip = makeParityTrip({
      wdGrade: 'B',
      wdHEff: 12.0,
      weGrade: 'C',
      weHEff: 18.0,
      directWdGrade: 'B',
      directWdHEff: 12.0,
      directWeGrade: 'D',
      directWeHEff: 28.0,
      wdDirectKept: 90,
      wdTransferKept: 0,
      weDirectKept: 30,
      weTransferKept: 10,
      hubName: 'Central Hub',
    });
    expect(formatStationRowTransferCue(row)?.label).toBe(
      'With transfer · Weekend direct D',
    );
    expect(getTransferLiftCue(trip, trip.combined)?.label).toBe(
      'Transfer at Central Hub · Direct Weekend: D',
    );
  });

  it('formats weekday lift, H_eff >= 15% lift, < 15% non-lift, and direct-only rows', () => {
    const base: StationDestinationRow = {
      destSlug: 'test-dest',
      destName: 'Destination',
      distanceKm: 24.1,
      tier: 'Regional',
      durMin: 30,
      operator: 'BART',
      operatorSlug: 'bart',
      mode: 'METRO',
      wdGrade: 'D',
      wdHEff: 20.3,
      weGrade: 'D',
      weHEff: 22,
      wdCount: 50,
      weCount: 30,
      isPartWeek: false,
    };
    expect(
      formatStationRowTransferCue({
        ...base,
        wdGrade: 'C',
        directWdGrade: 'D',
        directWdHEff: 26,
      })?.label,
    ).toBe('With transfer · direct D');
    expect(
      formatStationRowTransferCue({
        ...base,
        directWdGrade: 'D',
        directWdHEff: 26.8,
      })?.label,
    ).toBe('With transfer · direct ~27 min');
    expect(
      formatStationRowTransferCue({
        ...base,
        wdHEff: 24.0,
        directWdGrade: 'D',
        directWdHEff: 26.8,
      }),
    ).toBeNull();
    expect(formatStationRowTransferCue(base)).toBeNull();
  });

  it('formats weekday vs weekend-only direct-only transfer notes', () => {
    expect(
      formatDirectOnlyTransferNote({
        weekdayGrade: 'C',
        directWeekdayGrade: 'D',
        directWeekdayHEff: 28,
        weekendGrade: 'C',
        directWeekendGrade: 'D',
        directWeekendHEff: 35,
      }),
    ).toEqual({
      weekendOnly: false,
      grade: 'D',
      monoLabel: 'Weekday D (28 min)',
    });
    expect(
      formatDirectOnlyTransferNote({
        weekdayGrade: 'B',
        directWeekdayGrade: 'B',
        directWeekdayHEff: 12,
        weekendGrade: 'C',
        directWeekendGrade: 'F',
        directWeekendHEff: 60,
      }),
    ).toEqual({
      weekendOnly: true,
      grade: 'F',
      monoLabel: 'Weekend F (60 min)',
    });
  });
});

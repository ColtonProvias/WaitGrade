import {describe, expect, it} from 'vitest';
import {getTransferLiftCue} from '../src/core/transfer-display.js';
import type {
  DisplayGrade,
  ServiceTierEvaluation,
  TransferSummary,
  TripSnapshot,
} from '../src/core/types.js';

function makeDay(
  hEff: number | null,
  directKept: number,
  transferKept: number,
) {
  return {
    countRaw: directKept + transferKept,
    countActive: directKept + transferKept,
    tFastMin: 30,
    wMin: 1050,
    mMin: 390,
    hEff,
    sumSqMin2: hEff === null ? null : hEff * 1050,
    grade: 'D' as const,
    displayGrade: 'D' as DisplayGrade,
    is247: false,
    maxRawGapMin: 360,
    excisedWindow: [60, 450] as [number, number],
    departuresMod1440: [],
    minDurMin: 30,
    medianDurMin: 32,
    directKept,
    transferKept,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeTrip(opts: {
  combinedGrade: DisplayGrade;
  combinedHEff: number | null;
  directGrade: DisplayGrade;
  directHEff: number | null;
  transferSummary?: TransferSummary;
  directKept?: number;
  transferKept?: number;
}): TripSnapshot {
  const directKept = opts.directKept ?? 51;
  const transferKept = opts.transferKept ?? 7;
  const summary = {
    weekdayGrade: opts.combinedGrade,
    weekdayHEff: opts.combinedHEff,
    weekendGrade: opts.combinedGrade,
    weekendHEff: opts.combinedHEff,
    directWeekdayGrade: opts.directGrade,
    directWeekdayHEff: opts.directHEff,
    directWeekendGrade: opts.directGrade,
    directWeekendHEff: opts.directHEff,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: true,
  };
  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Combined',
    tagline: 'Any train',
    summary,
    weekday: makeDay(opts.combinedHEff, directKept, transferKept),
    saturday: makeDay(opts.combinedHEff, directKept, transferKept),
    sunday: makeDay(opts.combinedHEff, directKept, transferKept),
  };
  const express: ServiceTierEvaluation = {
    ...combined,
    slug: 'express',
    name: 'Express',
  };
  const directOnlySummary = {
    ...summary,
    weekdayGrade: opts.directGrade,
    weekdayHEff: opts.directHEff,
    weekendGrade: opts.directGrade,
    weekendHEff: opts.directHEff,
  };
  return {
    originCode: 'MLBR',
    originSlug: 'ussfo-mlbr',
    originName: 'Millbrae',
    destCode: 'CIVC',
    destSlug: 'ussfo-civc',
    destName: 'Civic Center',
    distanceKm: 24.1,
    distanceSource: '1.2x_haversine',
    tier: 'Regional',
    operators: ['BART'],
    modes: ['METRO'],
    fastestDurMin: 30,
    medianDurMin: 32,
    combined,
    tiers: [express],
    directOnlySummary,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'gtfs',
    transferSummary: opts.transferSummary,
  };
}

const sfoTransferSummary: TransferSummary = {
  maxTransfers: 1,
  typicalTransfers: 1,
  includesWalkTransfer: false,
  totalWalkMinTypical: 0,
  spansMultipleDays: false,
  directTripCount: 51,
  transferTripCount: 7,
  transferHubs: ['SFO'],
  representativeLegs: [],
};

describe('getTransferLiftCue (#26)', () => {
  it('surfaces cue when H_eff drops >= 15% and transfers >= 10% (BART MLBR -> CIVC)', () => {
    const trip = makeTrip({
      combinedGrade: 'D',
      combinedHEff: 20.28,
      directGrade: 'D',
      directHEff: 26.8,
      transferSummary: sfoTransferSummary,
    });
    expect(getTransferLiftCue(trip, trip.combined)).toEqual({
      hubName: 'SFO',
      hubNames: ['SFO'],
      directGrade: 'D',
      label: 'Transfer at SFO · Direct alone: D',
    });
  });

  it('surfaces cue when grade improves >= 1 letter and transfers >= 10%', () => {
    const trip = makeTrip({
      combinedGrade: 'C',
      combinedHEff: 18.0,
      directGrade: 'D',
      directHEff: 20.5,
      transferSummary: sfoTransferSummary,
    });
    expect(getTransferLiftCue(trip, trip.combined)).toEqual({
      hubName: 'SFO',
      hubNames: ['SFO'],
      directGrade: 'D',
      label: 'Transfer at SFO · Direct alone: D',
    });
  });

  it('says No direct train when there is no direct service (HAR -> PHL -> WAS)', () => {
    const trip = makeTrip({
      combinedGrade: 'D',
      combinedHEff: 88,
      directGrade: '—',
      directHEff: null,
      directKept: 0,
      transferKept: 8,
      transferSummary: {
        ...sfoTransferSummary,
        directTripCount: 0,
        transferTripCount: 8,
        transferHubs: ['Philadelphia 30th St'],
      },
    });
    expect(getTransferLiftCue(trip, trip.combined)).toEqual({
      hubName: 'Philadelphia 30th St',
      hubNames: ['Philadelphia 30th St'],
      directGrade: '—',
      label: 'Transfer at Philadelphia 30th St · No direct train',
    });
  });

  it('lists all transfer hubs on multi-hop itineraries', () => {
    const trip = makeTrip({
      combinedGrade: 'F',
      combinedHEff: 720,
      directGrade: '—',
      directHEff: null,
      directKept: 0,
      transferKept: 1,
      transferSummary: {
        ...sfoTransferSummary,
        directTripCount: 0,
        transferTripCount: 1,
        typicalTransfers: 2,
        transferHubs: ['San Jose Diridon', 'Chicago Union Station'],
      },
    });
    expect(getTransferLiftCue(trip, trip.combined)).toEqual({
      hubName: 'San Jose Diridon',
      hubNames: ['San Jose Diridon', 'Chicago Union Station'],
      directGrade: '—',
      label:
        '2 transfers (San Jose Diridon, Chicago Union Station) · No direct train',
    });
  });

  it('falls back to representativeLegs transferAfter hub name', () => {
    const trip = makeTrip({
      combinedGrade: 'C',
      combinedHEff: 18,
      directGrade: 'F',
      directHEff: 36,
      transferSummary: {
        ...sfoTransferSummary,
        transferHubs: undefined,
        representativeLegs: [
          {
            feedId: 'bart',
            operator: 'BART',
            serviceName: 'Red',
            mode: 'METRO',
            fromStopName: 'Millbrae',
            toStopName: 'SFO',
            transferAfter: {
              atStopName: 'San Bruno',
              walkMin: 0,
              waitMinTypical: 4,
            },
          },
        ],
      },
    });
    expect(getTransferLiftCue(trip, trip.combined)?.hubName).toBe('San Bruno');
  });

  it('returns null on non-combined service tiers', () => {
    const trip = makeTrip({
      combinedGrade: 'C',
      combinedHEff: 18,
      directGrade: 'F',
      directHEff: 36,
      transferSummary: sfoTransferSummary,
    });
    expect(getTransferLiftCue(trip, trip.tiers[0])).toBeNull();
  });

  it('returns null when transfers are suppressed or absent (WD A/B direct dominance)', () => {
    const trip = makeTrip({
      combinedGrade: 'A',
      combinedHEff: 3.5,
      directGrade: 'A',
      directHEff: 3.5,
      transferSummary: {
        ...sfoTransferSummary,
        typicalTransfers: 0,
        transferTripCount: 0,
      },
      directKept: 432,
      transferKept: 0,
    });
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });

  it('returns null when transfer share is below 10%', () => {
    const trip = makeTrip({
      combinedGrade: 'C',
      combinedHEff: 18,
      directGrade: 'D',
      directHEff: 25,
      transferSummary: {
        ...sfoTransferSummary,
        directTripCount: 100,
        transferTripCount: 5,
      },
    });
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });

  it('returns null when grade is unchanged and H_eff reduction is below 15%', () => {
    const trip = makeTrip({
      combinedGrade: 'D',
      combinedHEff: 24.0,
      directGrade: 'D',
      directHEff: 26.8,
      transferSummary: sfoTransferSummary,
    });
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });

  it('returns null when no hub name is available', () => {
    const trip = makeTrip({
      combinedGrade: 'C',
      combinedHEff: 18,
      directGrade: 'F',
      directHEff: 36,
      transferSummary: {
        ...sfoTransferSummary,
        transferHubs: [],
        representativeLegs: [],
      },
    });
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });

  it('surfaces weekend-only grade lift cue when weekday is unchanged and WE transfer share >= 10%', () => {
    const trip = makeTrip({
      combinedGrade: 'B',
      combinedHEff: 12,
      directGrade: 'B',
      directHEff: 12,
      directKept: 80,
      transferKept: 0,
      transferSummary: {
        ...sfoTransferSummary,
        typicalTransfers: 0,
        directTripCount: 80,
        transferTripCount: 0,
      },
    });
    Object.assign(trip.combined.summary, {
      weekendGrade: 'C',
      weekendHEff: 18,
      directWeekendGrade: 'D',
      directWeekendHEff: 28,
    });
    Object.assign(trip.directOnlySummary, {
      weekendGrade: 'D',
      weekendHEff: 28,
    });
    trip.combined.saturday = makeDay(18, 18, 6);
    trip.combined.sunday = makeDay(18, 18, 6);
    expect(getTransferLiftCue(trip, trip.combined)).toEqual({
      hubName: 'SFO',
      hubNames: ['SFO'],
      directGrade: 'D',
      label: 'Transfer at SFO · Direct Weekend: D',
    });
  });

  it('returns null for weekend-only grade lift when WE transfer share is below 10%', () => {
    const trip = makeTrip({
      combinedGrade: 'B',
      combinedHEff: 12,
      directGrade: 'B',
      directHEff: 12,
      directKept: 80,
      transferKept: 0,
      transferSummary: {
        ...sfoTransferSummary,
        typicalTransfers: 0,
        directTripCount: 80,
        transferTripCount: 0,
      },
    });
    Object.assign(trip.combined.summary, {
      weekendGrade: 'C',
      weekendHEff: 18,
      directWeekendGrade: 'D',
      directWeekendHEff: 28,
    });
    Object.assign(trip.directOnlySummary, {
      weekendGrade: 'D',
      weekendHEff: 28,
    });
    trip.combined.saturday = makeDay(18, 95, 5);
    trip.combined.sunday = makeDay(18, 95, 5);
    expect(getTransferLiftCue(trip, trip.combined)).toBeNull();
  });
});

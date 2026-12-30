import type {
  DisplayGrade,
  OdDayEvaluation,
  OdSummary,
  TripSnapshot,
} from '../src/core/types.js';

/** Minimal spec for constructing a `TripSnapshot` in trip-selection tests. */
export interface TripSelectionFixtureSpec {
  directWdGrade: DisplayGrade;
  directWdHEff: number | null;
  directWeGrade: DisplayGrade;
  directWeHEff: number | null;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  directWd247?: boolean;
  directWe247?: boolean;
  wd247?: boolean;
  we247?: boolean;
  wdCountRaw: number;
  satCountRaw: number;
  sunCountRaw: number;
  usesTransfers: boolean;
}

function makeDay(
  grade: DisplayGrade,
  hEff: number | null,
  countRaw: number,
  transferKept: number,
): OdDayEvaluation {
  return {
    countRaw,
    countActive: countRaw,
    tFastMin: 30,
    wMin: 0,
    mMin: 0,
    hEff,
    sumSqMin2: null,
    grade: 'C',
    displayGrade: grade,
    is247: false,
    maxRawGapMin: 0,
    excisedWindow: null,
    departuresMod1440: [],
    minDurMin: null,
    medianDurMin: null,
    directKept: Math.max(0, countRaw - transferKept),
    transferKept,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

/** Builds a `TripSnapshot` fixture for parity and edge trip-selection tests. */
export function makeTripSelectionSnapshot(
  spec: TripSelectionFixtureSpec,
  options: {source?: string; originSlug?: string; destSlug?: string} = {},
): TripSnapshot {
  const summary: OdSummary = {
    weekdayGrade: spec.wdGrade,
    weekdayHEff: spec.wdHEff,
    weekendGrade: spec.weGrade,
    weekendHEff: spec.weHEff,
    directWeekdayGrade: spec.directWdGrade,
    directWeekdayHEff: spec.directWdHEff,
    directWeekendGrade: spec.directWeGrade,
    directWeekendHEff: spec.directWeHEff,
    is247Weekday: Boolean(spec.wd247 ?? spec.directWd247),
    is247Weekend: Boolean(spec.we247 ?? spec.directWe247),
    condenseDaily: false,
  };
  const directOnlySummary: OdSummary = {
    weekdayGrade: spec.directWdGrade,
    weekdayHEff: spec.directWdHEff,
    weekendGrade: spec.directWeGrade,
    weekendHEff: spec.directWeHEff,
    directWeekdayGrade: spec.directWdGrade,
    directWeekdayHEff: spec.directWdHEff,
    directWeekendGrade: spec.directWeGrade,
    directWeekendHEff: spec.directWeHEff,
    is247Weekday: Boolean(spec.directWd247),
    is247Weekend: Boolean(spec.directWe247),
    condenseDaily: false,
  };
  const transferKept = spec.usesTransfers ? 1 : 0;
  return {
    originCode: 'ORIG',
    originSlug: options.originSlug ?? 'orig',
    originName: 'Origin',
    destCode: 'DEST',
    destSlug: options.destSlug ?? 'dest',
    destName: 'Destination',
    distanceKm: 100,
    distanceSource: 'test',
    tier: 'Inter-City',
    operators: ['Test'],
    modes: [],
    fastestDurMin: null,
    medianDurMin: null,
    combined: {
      slug: 'combined',
      name: 'Combined',
      tagline: '',
      summary,
      weekday: makeDay(
        spec.wdGrade,
        spec.wdHEff,
        spec.wdCountRaw,
        transferKept,
      ),
      saturday: makeDay(spec.weGrade, spec.weHEff, spec.satCountRaw, 0),
      sunday: makeDay(spec.weGrade, spec.weHEff, spec.sunCountRaw, 0),
    },
    tiers: [],
    directOnlySummary,
    dates: {
      weekday: '2026-12-01',
      saturday: '2026-12-05',
      sunday: '2026-12-06',
    },
    source: options.source ?? 'test',
    sourceKind: 'gtfs',
    comparisons: [],
  };
}

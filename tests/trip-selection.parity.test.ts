import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  isBetterTripCandidate,
  shouldBypassMultihop,
} from '../src/core/trip-selection.js';
import type {
  DisplayGrade,
  OdDayEvaluation,
  OdSummary,
  TripSnapshot,
} from '../src/core/types.js';

interface BypassCase {
  name: string;
  directWdGrade: DisplayGrade;
  directWeGrade: DisplayGrade;
  wdCountRaw: number;
  expected: boolean;
}

interface SnapshotSpec {
  directWdGrade: DisplayGrade;
  directWdHEff: number | null;
  directWeGrade: DisplayGrade;
  directWeHEff: number | null;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  wdCountRaw: number;
  satCountRaw: number;
  sunCountRaw: number;
  usesTransfers: boolean;
}

interface ComparatorCase {
  name: string;
  incumbent: SnapshotSpec;
  candidate: SnapshotSpec;
  expected: boolean;
}

interface ParityFixture {
  bypassCases: BypassCase[];
  comparatorCases: ComparatorCase[];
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

function makeSnapshot(spec: SnapshotSpec): TripSnapshot {
  const summary: OdSummary = {
    weekdayGrade: spec.wdGrade,
    weekdayHEff: spec.wdHEff,
    weekendGrade: spec.weGrade,
    weekendHEff: spec.weHEff,
    directWeekdayGrade: spec.directWdGrade,
    directWeekdayHEff: spec.directWdHEff,
    directWeekendGrade: spec.directWeGrade,
    directWeekendHEff: spec.directWeHEff,
    is247Weekday: false,
    is247Weekend: false,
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
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: false,
  };
  const xferKept = spec.usesTransfers ? 1 : 0;
  return {
    originCode: 'ORIG',
    originSlug: 'orig',
    originName: 'Origin',
    destCode: 'DEST',
    destSlug: 'dest',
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
      weekday: makeDay(spec.wdGrade, spec.wdHEff, spec.wdCountRaw, xferKept),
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
    source: 'test',
    sourceKind: 'gtfs',
    comparisons: [],
  };
}

const fixturePath = join(
  process.cwd(),
  'tests/fixtures/trip_selection_parity.json',
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as ParityFixture;

describe('trip selection parity with waitgrade-core', () => {
  it.each(fixture.bypassCases)('shouldBypassMultihop: $name', (c) => {
    const snap = makeSnapshot({
      directWdGrade: c.directWdGrade,
      directWdHEff: null,
      directWeGrade: c.directWeGrade,
      directWeHEff: null,
      wdGrade: c.directWdGrade,
      wdHEff: null,
      weGrade: c.directWeGrade,
      weHEff: null,
      wdCountRaw: c.wdCountRaw,
      satCountRaw: 0,
      sunCountRaw: 0,
      usesTransfers: false,
    });
    expect(shouldBypassMultihop(snap)).toBe(c.expected);
  });

  it.each(fixture.comparatorCases)('isBetterTripCandidate: $name', (c) => {
    const incumbent = makeSnapshot(c.incumbent);
    const candidate = makeSnapshot(c.candidate);
    expect(isBetterTripCandidate(candidate, incumbent)).toBe(c.expected);
  });
});

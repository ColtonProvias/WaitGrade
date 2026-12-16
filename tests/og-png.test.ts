import {describe, expect, it} from 'vitest';
import type {
  DisplayGrade,
  GradeLetter,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  StationHubSnapshot,
  TripSnapshot,
  WeekdayPeriodBreakdown,
} from '../src/core/types.js';
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  renderDefaultOgPng,
  renderMissingOgPng,
  renderStationOgPng,
  renderTripOgPng,
} from '../src/design-system/og-png.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readPngHeader(bytes: Uint8Array): {width: number; height: number} {
  expect(bytes.length).toBeGreaterThan(64);
  expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_MAGIC);
  const ihdrType = String.fromCharCode(
    bytes[12],
    bytes[13],
    bytes[14],
    bytes[15],
  );
  expect(ihdrType).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function makePeriods(
  grade: 'A★' | 'F★' | '—',
  hEff: number | null,
): WeekdayPeriodBreakdown {
  const baseGrade: DisplayGrade =
    grade === '—' ? '—' : (grade.replace('★', '') as GradeLetter);
  const win = {
    hEff,
    count: hEff === null ? 0 : 20,
    grade: baseGrade,
  };
  return {
    amPeak: {...win},
    midday: {...win},
    pmPeak: {...win},
    evening: {...win},
  };
}

function makeTier(
  grade: 'A★' | 'F★' | '—',
  hEff: number | null,
): ServiceTierEvaluation {
  const letter: GradeLetter = grade === 'A★' ? 'A' : 'F';
  const wdDay: OdDayEvaluation = {
    countRaw: hEff === null ? 0 : 120,
    countActive: hEff === null ? 0 : 120,
    tFastMin: 18,
    wMin: 1062,
    mMin: 378,
    hEff,
    sumSqMin2: null,
    grade: letter,
    displayGrade: grade,
    is247: grade.includes('★'),
    maxRawGapMin: grade.includes('★') ? 20 : 120,
    excisedWindow: null,
    minDurMin: 18,
    medianDurMin: 20,
    directKept: hEff === null ? 0 : 120,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440: hEff === null ? [] : [360, 420, 480, 540, 600, 1200],
  };
  const summary: OdSummary = {
    weekdayGrade: grade,
    weekdayHEff: hEff,
    weekendGrade: grade,
    weekendHEff: hEff,
    directWeekdayGrade: grade,
    directWeekdayHEff: hEff,
    directWeekendGrade: grade,
    directWeekendHEff: hEff,
    is247Weekday: grade.includes('★'),
    is247Weekend: grade.includes('★'),
    condenseDaily: grade !== '—',
  };
  return {
    name: 'Combined',
    slug: 'combined',
    tagline: 'Test corridor',
    summary,
    weekday: wdDay,
    saturday: wdDay,
    sunday: wdDay,
    weekdayPeriods: makePeriods(grade, hEff),
  };
}

function makeTrip(
  wdGrade: 'A★' | 'F★' | '—',
  wdHEff: number | null,
  weGrade?: 'A★' | 'F★' | '—',
  weHEff?: number | null,
): TripSnapshot {
  const tier = makeTier(wdGrade, wdHEff);
  if (weGrade !== undefined) {
    tier.summary.weekendGrade = weGrade;
    tier.summary.weekendHEff = weHEff ?? null;
    tier.summary.condenseDaily = wdGrade === weGrade && wdGrade !== '—';
  }
  return {
    originCode: 'USNYC-TSQ',
    originSlug: 'usnyc-tsq',
    originName: 'Times Sq–42 St',
    destCode: 'USNYC-USQ',
    destSlug: 'usnyc-usq',
    destName: '14 St–Union Sq',
    distanceKm: 3.1,
    distanceSource: '1.2x_haversine',
    tier: 'Urban',
    modes: ['METRO'],
    operators: ['NYC Subway'],
    fastestDurMin: 6,
    medianDurMin: 7,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'GTFS',
    combined: tier,
    tiers: [],
    directOnlySummary: tier.summary,
  };
}

function makeStation(grade: 'A★' | 'F★' | '—'): StationHubSnapshot {
  return {
    code: 'USWAS-WAS',
    slug: 'uswas-was',
    name: 'Washington Union Station',
    city: 'Washington',
    citySlug: 'washington',
    location: 'Washington, DC',
    services: [
      {slug: 'wmata-rail', name: 'WMATA Metrorail', mode: 'METRO'},
      {slug: 'marc', name: 'MARC', mode: 'RAIL'},
    ],
    sampleDates: {'WMATA Metrorail': '2026-12-09'},
    bestByTier: {
      Urban: {
        route: 'Red Line',
        destination: 'Metro Center',
        mode: 'METRO',
        wdGrade: grade,
        wdHEff: grade === 'A★' ? 4.5 : grade === 'F★' ? 28 : null,
        weGrade: grade,
        weHEff: grade === 'A★' ? 6.0 : grade === 'F★' ? 29 : null,
      },
      Regional: {
        route: 'Penn Line',
        destination: 'Baltimore Penn Station',
        mode: 'RAIL',
        wdGrade: 'F★',
        wdHEff: 44.0,
        weGrade: '—',
        weHEff: null,
      },
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations: [],
  };
}

describe('PNG OpenGraph card renderer', () => {
  it('renders a valid 1200x630 PNG for the site default card', () => {
    const png = renderDefaultOgPng();
    const hdr = readPngHeader(png);
    expect(hdr.width).toBe(OG_IMAGE_WIDTH);
    expect(hdr.height).toBe(OG_IMAGE_HEIGHT);
  });

  it('renders valid 1200x630 PNG trip cards across A★, F★, and — no-service states', () => {
    for (const [wd, wdH, we, weH] of [
      ['A★', 3.4, 'A★', 4.1],
      ['F★', 26.2, '—', null],
      ['—', null, 'F★', 45.0],
    ] as const) {
      const png = renderTripOgPng(makeTrip(wd, wdH, we, weH));
      const hdr = readPngHeader(png);
      expect(hdr.width).toBe(1200);
      expect(hdr.height).toBe(630);
    }
  });

  it('renders valid 1200x630 PNG station cards and missing-resource fallback cards', () => {
    for (const g of ['A★', 'F★', '—'] as const) {
      const stPng = renderStationOgPng(makeStation(g));
      expect(readPngHeader(stPng)).toEqual({width: 1200, height: 630});
    }
    const missingPng = renderMissingOgPng(
      'Not indexed in fixed-route schedule feeds',
    );
    expect(readPngHeader(missingPng)).toEqual({width: 1200, height: 630});
  });

  it('renders tier-specific trip PNGs when selectedTier differs from combined while keeping default output unchanged', () => {
    const trip = makeTrip('A★', 3.4, 'A★', 4.1);
    const kodamaBase = makeTier('F★', 41.6);
    const kodama: ServiceTierEvaluation = {
      ...kodamaBase,
      slug: 'kodama',
      name: 'Kodama',
      tagline: 'Budget · all stops',
      summary: {
        ...kodamaBase.summary,
        weekdayGrade: 'C',
        weekdayHEff: 41.6,
        weekendGrade: 'C',
        weekendHEff: 41.6,
        is247Weekday: false,
        is247Weekend: false,
        condenseDaily: true,
      },
      weekday: {...kodamaBase.weekday, minDurMin: 230, displayGrade: 'C'},
      saturday: {...kodamaBase.saturday, minDurMin: 230, displayGrade: 'C'},
      sunday: {...kodamaBase.sunday, minDurMin: 230, displayGrade: 'C'},
    };
    const splitBase = makeTier('F★', 28.0);
    const splitTier: ServiceTierEvaluation = {
      ...splitBase,
      slug: 'local',
      name: 'Local',
      tagline: 'All stops',
      summary: {
        ...splitBase.summary,
        weekdayGrade: 'B',
        weekdayHEff: 12.0,
        weekendGrade: 'D',
        weekendHEff: 26.0,
        condenseDaily: false,
      },
    };
    trip.tiers = [kodama, splitTier];

    const defaultBytes = renderTripOgPng(trip);
    const explicitCombinedBytes = renderTripOgPng(trip, trip.combined);
    expect(
      Buffer.from(defaultBytes).equals(Buffer.from(explicitCombinedBytes)),
    ).toBe(true);

    const kodamaBytes = renderTripOgPng(trip, kodama);
    expect(readPngHeader(kodamaBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(kodamaBytes).equals(Buffer.from(defaultBytes))).toBe(
      false,
    );

    const splitBytes = renderTripOgPng(trip, splitTier);
    expect(readPngHeader(splitBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(splitBytes).equals(Buffer.from(kodamaBytes))).toBe(
      false,
    );

    const tripSatDiff = makeTrip('A★', 3.4, 'A★', 4.1);
    if (tripSatDiff.combined.weekdayPeriods) {
      tripSatDiff.combined.weekdayPeriods.evening = {
        hEff: 2.0,
        count: 30,
        grade: 'A',
      };
    }
    const tripMatchingSat = makeTrip('A★', 3.4, 'A★', 4.1);
    if (tripMatchingSat.combined.weekdayPeriods) {
      tripMatchingSat.combined.weekdayPeriods.evening = {
        hEff: 30.0,
        count: 4,
        grade: 'F',
      };
    }
    const diffBytes = renderTripOgPng(tripSatDiff);
    const matchBytes = renderTripOgPng(tripMatchingSat);
    expect(readPngHeader(diffBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(diffBytes).equals(Buffer.from(matchBytes))).toBe(false);
  });
});

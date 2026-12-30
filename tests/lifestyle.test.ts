import {describe, expect, it} from 'vitest';
import {computeHEff, computeWeekdayPeriods} from '../src/core/headway.js';
import {deriveLifestyleReadout} from '../src/core/lifestyle.js';
import type {
  DisplayGrade,
  DistanceTier,
  GradeLetter,
  OdDayEvaluation,
  ServiceTierEvaluation,
  WeekdayPeriodBreakdown,
} from '../src/core/types.js';

function makeDayEval(
  departures: readonly number[],
  tier: DistanceTier,
  tFastMin = 18,
  overrideGrade?: DisplayGrade,
  overrideHEff?: number | null,
  overrideIs247?: boolean,
): OdDayEvaluation {
  const m = computeHEff(departures, tFastMin, tier);
  const displayGrade = overrideGrade ?? m.displayGrade;
  const letter: GradeLetter =
    displayGrade === 'A' ||
    displayGrade === 'B' ||
    displayGrade === 'C' ||
    displayGrade === 'D' ||
    displayGrade === 'F'
      ? displayGrade
      : 'F';
  return {
    ...m,
    hEff: overrideHEff !== undefined ? overrideHEff : m.hEff,
    grade: letter,
    displayGrade,
    is247: Boolean(overrideIs247),
    minDurMin: departures.length > 0 ? tFastMin : null,
    medianDurMin: departures.length > 0 ? tFastMin + 3 : null,
    directKept: m.countRaw,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeTierEval(params: {
  tier?: DistanceTier;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  is247Weekday?: boolean;
  is247Weekend?: boolean;
  wdHEff?: number | null;
  weHEff?: number | null;
  wdDeps?: readonly number[];
  satDeps?: readonly number[];
  sunDeps?: readonly number[];
  weekdayPeriods?: WeekdayPeriodBreakdown;
  omitPeriods?: boolean;
  slug?: string;
  name?: string;
  tagline?: string;
}): ServiceTierEvaluation {
  const tier = params.tier ?? 'Urban';
  const wdDeps =
    params.wdDeps ??
    (params.wdGrade === '—'
      ? []
      : [302, 360, 420, 480, 600, 720, 900, 1020, 1140, 1260, 1380]);
  const satDeps =
    params.satDeps ??
    (params.weGrade === '—' ? [] : [420, 480, 600, 720, 900, 1080, 1260]);
  const sunDeps =
    params.sunDeps ??
    (params.weGrade === '—' ? [] : [480, 540, 660, 780, 960, 1140, 1320]);

  const wdEval = makeDayEval(
    wdDeps,
    tier,
    18,
    params.wdGrade,
    params.wdHEff ?? (params.wdGrade === '—' ? null : 8.4),
    Boolean(params.is247Weekday),
  );
  const satEval = makeDayEval(
    satDeps,
    tier,
    18,
    params.weGrade,
    params.weHEff ?? (params.weGrade === '—' ? null : 16.0),
    Boolean(params.is247Weekend),
  );
  const sunEval = makeDayEval(
    sunDeps,
    tier,
    18,
    params.weGrade,
    params.weHEff ?? (params.weGrade === '—' ? null : 16.0),
    Boolean(params.is247Weekend),
  );

  return {
    slug: params.slug ?? 'combined',
    name: params.name ?? 'Best route',
    tagline: params.tagline ?? 'Test corridor',
    summary: {
      weekdayGrade: params.wdGrade,
      weekdayHEff: params.wdHEff ?? (params.wdGrade === '—' ? null : 8.4),
      weekendGrade: params.weGrade,
      weekendHEff: params.weHEff ?? (params.weGrade === '—' ? null : 16.0),
      directWeekdayGrade: params.wdGrade,
      directWeekdayHEff: params.wdHEff ?? (params.wdGrade === '—' ? null : 8.4),
      directWeekendGrade: params.weGrade,
      directWeekendHEff:
        params.weHEff ?? (params.weGrade === '—' ? null : 16.0),
      is247Weekday: Boolean(params.is247Weekday),
      is247Weekend: Boolean(params.is247Weekend),
      condenseDaily:
        params.wdGrade === params.weGrade && params.wdGrade !== '—',
    },
    weekday: wdEval,
    saturday: satEval,
    sunday: sunEval,
    ...(params.omitPeriods
      ? {}
      : {
          weekdayPeriods: params.weekdayPeriods ?? {
            amPeak: {grade: 'B', hEff: 6.8, count: 18},
            midday: {grade: 'C', hEff: 9.0, count: 34},
            pmPeak: {grade: 'B', hEff: 6.8, count: 18},
            evening: {grade: 'D', hEff: 13.8, count: 18},
          },
        }),
  };
}

describe('deriveLifestyleReadout', () => {
  it('applies canonical isWeekendCliff across B→C, C→D, B→D, C→F, D→—, and —→F', () => {
    const bStarToC = deriveLifestyleReadout(
      makeTierEval({
        wdGrade: 'B',
        is247Weekday: true,
        weGrade: 'C',
        wdHEff: 6.2,
        weHEff: 9.1,
      }),
      'Urban',
    );
    expect(bStarToC.isWeekendCliff).toBe(false);
    expect(bStarToC.is247).toBe(true);
    expect(bStarToC.cliffLabel).toBeNull();
    expect(bStarToC.cards[2].tag).toBeUndefined();
    expect(bStarToC.cards[2].note).toContain(
      '24/7 all-night coverage (max gap ≤ 30 min)',
    );

    const cToDStar = deriveLifestyleReadout(
      makeTierEval({
        wdGrade: 'C',
        weGrade: 'D',
        is247Weekend: true,
        wdHEff: 8.8,
        weHEff: 13.5,
      }),
      'Urban',
    );
    expect(cToDStar.isWeekendCliff).toBe(false);
    expect(cToDStar.is247).toBe(true);
    expect(cToDStar.cliffLabel).toBeNull();
    expect(cToDStar.cards[2].tag).toBeUndefined();
    expect(cToDStar.cards[2].note).toBe(
      '24/7 all-night coverage (max gap ≤ 30 min)',
    );

    const bToDStar = deriveLifestyleReadout(
      makeTierEval({
        wdGrade: 'B',
        weGrade: 'D',
        is247Weekend: true,
        wdHEff: 6.5,
        weHEff: 14.0,
      }),
      'Urban',
    );
    expect(bToDStar.isWeekendCliff).toBe(true);
    expect(bToDStar.is247).toBe(true);
    expect(bToDStar.cliffLabel).toBe('Weekend Cliff (B → D)');
    expect(bToDStar.cards[2].tag).toBe('Weekend Cliff (B → D)');
    expect(bToDStar.cards[2].tagTone).toBe('cliff');

    const bToD = deriveLifestyleReadout(
      makeTierEval({wdGrade: 'B', weGrade: 'D', wdHEff: 6.5, weHEff: 14.0}),
      'Urban',
    );
    expect(bToD.isWeekendCliff).toBe(true);
    expect(bToD.cliffLabel).toBe('Weekend Cliff (B → D)');
    expect(bToD.cards[2].tag).toBe('Weekend Cliff (B → D)');

    const cToF = deriveLifestyleReadout(
      makeTierEval({wdGrade: 'C', weGrade: 'F', wdHEff: 8.4, weHEff: 16.0}),
      'Urban',
    );
    expect(cToF.isWeekendCliff).toBe(true);
    expect(cToF.cliffLabel).toBe('Weekend Cliff (C → F)');
    expect(cToF.cards[0]).toMatchObject({
      id: 'commute',
      title: '9–5 Commute',
      grade: 'B',
      summary: 'Good (~6.8 min effective spacing) · AM B · PM B',
    });
    expect(cToF.cards[1]).toMatchObject({
      id: 'midday',
      title: 'Midday & Errands',
      grade: 'C',
      summary: 'Solid (~9.0 min effective spacing) · 10:00–15:00 · 34 trips',
    });
    expect(cToF.cards[2]).toMatchObject({
      id: 'weekend',
      title: 'Weekends & Late Night',
      grade: 'F',
      summary: 'Sun starts 08:00 · Weekday eve D (~14 min effective)',
      tag: 'Weekend Cliff (C → F)',
      tagTone: 'cliff',
    });

    const dToDash = deriveLifestyleReadout(
      makeTierEval({wdGrade: 'D', weGrade: '—', wdHEff: 13.0, weHEff: null}),
      'Urban',
    );
    expect(dToDash.isWeekendCliff).toBe(true);
    expect(dToDash.cliffLabel).toBe('Weekend Cliff (D → —)');
    expect(dToDash.cards[2].grade).toBe('—');
    expect(dToDash.cards[2].summary).toContain('No weekend service');
    expect(dToDash.cards[2].tag).toBe('Weekend Cliff (D → —)');

    const dashToF = deriveLifestyleReadout(
      makeTierEval({
        wdGrade: '—',
        weGrade: 'F',
        wdHEff: null,
        weHEff: 45.0,
        weekdayPeriods: {
          amPeak: {grade: '—', hEff: null, count: 0},
          midday: {grade: '—', hEff: null, count: 0},
          pmPeak: {grade: '—', hEff: null, count: 0},
          evening: {grade: '—', hEff: null, count: 0},
        },
      }),
      'Regional',
    );
    expect(dashToF.isWeekendCliff).toBe(false);
    expect(dashToF.isWeekendsOnly).toBe(true);
    expect(dashToF.cliffLabel).toBeNull();
    expect(dashToF.cards[0].summary).toBe('No weekday peak service');
    expect(dashToF.cards[1].summary).toBe('No midday service');
    expect(dashToF.cards[2].tag).toBe('Weekends only');
    expect(dashToF.cards[2].tagTone).toBe('info');
  });

  it('explains 24/7 max-gap rules factually for Urban (≤ 30 min) and Regional (≤ 60 min)', () => {
    const urban247 = deriveLifestyleReadout(
      makeTierEval({
        tier: 'Urban',
        wdGrade: 'A',
        weGrade: 'A',
        is247Weekday: true,
        is247Weekend: true,
        wdHEff: 3.4,
        weHEff: 3.8,
        weekdayPeriods: {
          amPeak: {grade: 'A', hEff: 3.0, count: 40},
          midday: {grade: 'A', hEff: 3.6, count: 80},
          pmPeak: {grade: 'A', hEff: 3.2, count: 38},
          evening: {grade: 'A', hEff: 3.9, count: 55},
        },
      }),
      'Urban',
      ['METRO'],
    );
    expect(urban247.is247).toBe(true);
    expect(urban247.cards[2].grade).toBe('A');
    expect(urban247.cards[2].summary).toContain('Runs 24/7');
    expect(urban247.cards[2].note).toBe(
      '24/7 all-night coverage (max gap ≤ 30 min)',
    );

    const regional247 = deriveLifestyleReadout(
      makeTierEval({
        tier: 'Regional',
        wdGrade: 'B',
        weGrade: 'C',
        is247Weekday: true,
        is247Weekend: true,
        wdHEff: 12.0,
        weHEff: 18.0,
      }),
      'Regional',
      ['RAIL'],
    );
    expect(regional247.is247).toBe(true);
    expect(regional247.cards[2].note).toBe(
      '24/7 all-night coverage (max gap ≤ 60 min)',
    );
  });

  it('handles peak-only midday —, AM/PM tie-breaks, and missing weekdayPeriods fallback', () => {
    const peakOnly = deriveLifestyleReadout(
      makeTierEval({
        wdGrade: 'D',
        weGrade: '—',
        wdHEff: 26.0,
        weHEff: null,
        weekdayPeriods: {
          amPeak: {grade: 'B', hEff: 12.0, count: 10},
          midday: {grade: '—', hEff: null, count: 0},
          pmPeak: {grade: 'B', hEff: 14.0, count: 9},
          evening: {grade: '—', hEff: null, count: 0},
        },
      }),
      'Regional',
    );
    expect(peakOnly.cards[0].grade).toBe('B');
    expect(peakOnly.cards[0].summary).toBe(
      'Good (~14 min effective spacing) · AM B · PM B',
    );
    expect(peakOnly.cards[1].grade).toBe('—');
    expect(peakOnly.cards[1].summary).toBe(
      'No midday service · Peak-only route',
    );
    expect(peakOnly.cards[2].summary).toBe(
      'No weekend service · No weekday evening',
    );

    const missingPeriods = deriveLifestyleReadout(
      makeTierEval({
        tier: 'Regional',
        wdGrade: 'C',
        weGrade: 'D',
        wdHEff: 18.0,
        weHEff: 28.0,
        sunDeps: [],
        satDeps: [450, 540, 720, 900],
        omitPeriods: true,
      }),
      'Regional',
    );
    expect(missingPeriods.cards[0]).toMatchObject({
      grade: 'C',
      summary: 'Solid (~18 min effective spacing) · Weekday schedule',
    });
    expect(missingPeriods.cards[1]).toMatchObject({
      grade: 'C',
      summary: 'Solid (~18 min effective spacing) · Weekday schedule',
    });
    expect(missingPeriods.cards[2]).toMatchObject({
      grade: 'D',
      summary: 'Sat starts 07:30 · Limited (~28 min effective spacing)',
    });
  });

  it('formats curated Inter-City Shinkansen schedules cleanly without altering headline grades', () => {
    const kodamaDeps: number[] = [];
    for (let m = 366; m <= 1248; m += 42) {
      kodamaDeps.push(m);
    }
    const kodamaPeriods = computeWeekdayPeriods(kodamaDeps, 'Inter-City');
    const kodama = makeTierEval({
      tier: 'Inter-City',
      slug: 'kodama',
      name: 'Kodama',
      tagline: 'Budget · all stops',
      wdGrade: 'C',
      weGrade: 'C',
      wdHEff: 41.6,
      weHEff: 41.6,
      wdDeps: kodamaDeps,
      satDeps: kodamaDeps,
      sunDeps: kodamaDeps,
      weekdayPeriods: kodamaPeriods,
    });

    const readout = deriveLifestyleReadout(kodama, 'Inter-City', ['HSR']);
    expect(readout.isWeekendCliff).toBe(false);
    expect(readout.is247).toBe(false);
    expect(readout.cards[0].grade).toBe('C');
    expect(readout.cards[1].grade).toBe('C');
    expect(readout.cards[2].grade).toBe('C');
    expect(readout.cards[2].summary).toContain('Sun starts 06:06');
    expect(readout.cards[2].summary).toContain('Weekday eve ends 20:48');
    expect(kodama.summary.weekdayGrade).toBe('C');
    expect(kodama.summary.weekendGrade).toBe('C');
  });
});

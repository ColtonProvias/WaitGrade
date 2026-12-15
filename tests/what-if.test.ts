import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  extractCivicLinksFromFeedMeta,
  isSafeHttpsUrl,
} from '../src/core/civic.js';
import {findWidestRawAndUnforgivenGaps} from '../src/core/grade-explain.js';
import {computeHEff, computeWeekdayPeriods} from '../src/core/headway.js';
import {isWeekendCliff} from '../src/core/tiers.js';
import type {
  DistanceTier,
  FeedMetaEntry,
  ModeCode,
  OdSummary,
  ServiceTierEvaluation,
  TripSnapshot,
} from '../src/core/types.js';
import {
  formatSimParam,
  getAvailableSimPresets,
  parseSimParam,
  simulateSchedule,
} from '../src/core/what-if.js';

function makeTripFixture(params: {
  tier: DistanceTier;
  distanceKm: number;
  wdDepartures: number[];
  satDepartures?: number[];
  sunDepartures?: number[];
  tFastMin?: number;
  modes?: ModeCode[];
}): {trip: TripSnapshot; activeTier: ServiceTierEvaluation} {
  const tFast = params.tFastMin ?? 20;
  const satDeps = params.satDepartures ?? params.wdDepartures;
  const sunDeps = params.sunDepartures ?? satDeps;

  const wdM = computeHEff(params.wdDepartures, tFast, params.tier);
  const satM = computeHEff(satDeps, tFast, params.tier);
  const sunM = computeHEff(sunDeps, tFast, params.tier);

  const worseWe =
    (satM.hEff ?? Number.POSITIVE_INFINITY) >=
    (sunM.hEff ?? Number.POSITIVE_INFINITY)
      ? satM
      : sunM;
  const is247We = satM.is247 && sunM.is247;
  const weGrade =
    worseWe.countRaw <= 0
      ? ('—' as const)
      : is247We
        ? (`${worseWe.grade}★` as const)
        : worseWe.grade;
  const weHEff =
    worseWe.hEff !== null ? Math.round(worseWe.hEff * 10) / 10 : null;
  const wdHEff = wdM.hEff !== null ? Math.round(wdM.hEff * 10) / 10 : null;

  const toEval = (m: ReturnType<typeof computeHEff>) => ({
    ...m,
    minDurMin: m.countRaw > 0 ? tFast : null,
    medianDurMin: m.countRaw > 0 ? tFast + 3 : null,
    directKept: m.countRaw,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  });

  const summary: OdSummary = {
    weekdayGrade: wdM.displayGrade,
    weekdayHEff: wdHEff,
    weekendGrade: weGrade,
    weekendHEff: weHEff,
    directWeekdayGrade: wdM.displayGrade,
    directWeekdayHEff: wdHEff,
    directWeekendGrade: weGrade,
    directWeekendHEff: weHEff,
    is247Weekday: wdM.is247,
    is247Weekend: is247We,
    condenseDaily: wdM.displayGrade === weGrade && weGrade !== '—',
  };

  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Best route',
    tagline: 'Test corridor',
    summary,
    weekday: toEval(wdM),
    saturday: toEval(satM),
    sunday: toEval(sunM),
    weekdayPeriods: computeWeekdayPeriods(wdM.departuresMod1440, params.tier),
  };

  const trip: TripSnapshot = {
    originCode: 'TST-ORIG',
    originSlug: 'tst-orig',
    originName: 'Test Origin',
    destCode: 'TST-DEST',
    destSlug: 'tst-dest',
    destName: 'Test Dest',
    distanceKm: params.distanceKm,
    distanceSource: '1.2x_haversine',
    tier: params.tier,
    operators: ['Test Transit'],
    modes: params.modes ?? ['RAIL'],
    fastestDurMin: tFast,
    medianDurMin: tFast + 3,
    combined,
    tiers: [],
    directOnlySummary: summary,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'TEST FIXTURE',
  };

  return {trip, activeTier: combined};
}

describe('parseSimParam & formatSimParam', () => {
  it('round-trips every allowlisted day:preset combination', () => {
    const days = ['wd', 'we'] as const;
    const presets = [
      'even',
      'fill1',
      'eve',
      'match',
      'c10',
      'c15',
      'c20',
      'c30',
      'c60',
    ] as const;
    for (const day of days) {
      for (const preset of presets) {
        const token = formatSimParam({day, preset});
        expect(token).toBe(`${day}:${preset}`);
        expect(parseSimParam(token)).toEqual({day, preset});
      }
    }
  });

  it('fails closed to null for malformed, untrusted, or whitespace-padded inputs', () => {
    const invalid = [
      null,
      undefined,
      '',
      '   ',
      ' wd:even',
      'wd:even ',
      'wd:even\n',
      'WD:even',
      'wd:EVEN',
      'sat:even',
      'sun:fill1',
      'wd:c5',
      'wd:c45',
      'wd:even;alert(1)',
      'wd:even<script>',
      'even',
      'wd:',
      ':even',
    ];
    for (const raw of invalid) {
      expect(parseSimParam(raw)).toBeNull();
    }
  });
});

describe('civic URL safety & metadata extraction', () => {
  it('allows only well-formed https:// URLs without whitespace or control chars', () => {
    expect(isSafeHttpsUrl('https://bart.gov/board')).toBe(true);
    expect(isSafeHttpsUrl('https://sub.example.org/comment?q=1#top')).toBe(
      true,
    );
    expect(isSafeHttpsUrl('http://bart.gov/board')).toBe(false);
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpsUrl('data:text/html,<script>')).toBe(false);
    expect(isSafeHttpsUrl('https://example.org/has space')).toBe(false);
    expect(isSafeHttpsUrl('https://example.org/\x00test')).toBe(false);
    expect(isSafeHttpsUrl('https://')).toBe(false);
    expect(isSafeHttpsUrl('')).toBe(false);
    expect(isSafeHttpsUrl(null)).toBe(false);
    expect(isSafeHttpsUrl(undefined)).toBe(false);
  });

  it('extracts deduplicated validated civic links from feedMeta with label gating', () => {
    const feedMeta: Record<string, Partial<FeedMetaEntry> & {name: string}> = {
      bart: {
        name: 'BART',
        agencyName: 'Bay Area Rapid Transit',
        publicCommentUrl: 'https://www.bart.gov/about/bod/meetings',
        publicCommentLabel: 'BART Board Meetings',
        riderAdvocacyUrl: 'https://www.seamlessbayarea.org/',
        riderAdvocacyLabel: 'Seamless Bay Area',
      },
      'bart-dup': {
        name: 'BART Copy',
        agencyName: 'Bay Area Rapid Transit',
        publicCommentUrl: 'https://www.bart.gov/about/bod/meetings',
        publicCommentLabel: 'Duplicate Portal',
        riderAdvocacyUrl: 'https://www.seamlessbayarea.org/',
        riderAdvocacyLabel: 'Seamless Bay Area',
      },
      caltrain: {
        name: 'Caltrain',
        publicCommentUrl: 'http://insecure.example.org/comment',
        riderAdvocacyUrl: 'https://transbaycoalition.org/',
        riderAdvocacyLabel: '',
      },
      muni: {
        name: 'SF Muni',
        publicCommentUrl: 'https://www.sfmta.com/committees',
        riderAdvocacyUrl: 'https://sftru.org/',
        riderAdvocacyLabel: undefined,
      },
    };

    const byIds = extractCivicLinksFromFeedMeta(
      ['bart', 'bart-dup', 'caltrain', 'muni'],
      feedMeta,
    );
    expect(byIds).toHaveLength(2);
    expect(byIds[0]).toEqual({
      feedId: 'bart',
      agencyName: 'Bay Area Rapid Transit',
      publicCommentUrl: 'https://www.bart.gov/about/bod/meetings',
      publicCommentLabel: 'BART Board Meetings',
      riderAdvocacyUrl: 'https://www.seamlessbayarea.org/',
      riderAdvocacyLabel: 'Seamless Bay Area',
    });
    expect(byIds[1]).toEqual({
      feedId: 'muni',
      agencyName: 'SF Muni',
      publicCommentUrl: 'https://www.sfmta.com/committees',
    });

    const byFallback = extractCivicLinksFromFeedMeta(undefined, feedMeta, [
      'bay area rapid transit',
    ]);
    expect(byFallback).toHaveLength(1);
    expect(byFallback[0]?.feedId).toBe('bart');
    expect(extractCivicLinksFromFeedMeta(['bart'], undefined)).toEqual([]);
  });
});

describe('isWeekendCliff', () => {
  it('evaluates base-letter drops >= 2 and active-to-none drops while ignoring ★', () => {
    expect(isWeekendCliff('B★', 'C')).toBe(false);
    expect(isWeekendCliff('C', 'D★')).toBe(false);
    expect(isWeekendCliff('—', 'F')).toBe(false);
    expect(isWeekendCliff('C', 'F')).toBe(true);
    expect(isWeekendCliff('D', '—')).toBe(true);
    expect(isWeekendCliff('A', 'C')).toBe(true);
    expect(isWeekendCliff('A★', 'B★')).toBe(false);
    expect(isWeekendCliff('A★', 'C★')).toBe(true);
    expect(isWeekendCliff('F', '—')).toBe(true);
    expect(isWeekendCliff('—', '—')).toBe(false);
    expect(isWeekendCliff('a*', 'c')).toBe(true);
  });
});

describe('what-if schedule simulator presets & transformations', () => {
  it('enforces tier-specific preset availability and disabled preconditions', () => {
    const {trip: urbanTrip, activeTier: urbanTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 6,
      wdDepartures: [420, 480, 540, 600],
    });
    const urbanWd = getAvailableSimPresets(urbanTrip, urbanTier, 'wd');
    expect(urbanWd.map((p) => p.id)).toEqual([
      'even',
      'fill1',
      'eve',
      'c10',
      'c15',
    ]);
    expect(urbanWd.some((p) => p.disabled)).toBe(false);

    const urbanWe = getAvailableSimPresets(urbanTrip, urbanTier, 'we');
    expect(urbanWe.map((p) => p.id)).toEqual([
      'even',
      'fill1',
      'match',
      'eve',
      'c10',
      'c15',
    ]);

    const {trip: regTrip, activeTier: regTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 40,
      wdDepartures: [420, 480],
    });
    expect(
      getAvailableSimPresets(regTrip, regTier, 'wd').map((p) => p.id),
    ).toEqual(['even', 'fill1', 'eve', 'c15', 'c20']);

    const {trip: icTrip, activeTier: icTier} = makeTripFixture({
      tier: 'Inter-City',
      distanceKm: 200,
      wdDepartures: [420, 720, 1020],
    });
    expect(
      getAvailableSimPresets(icTrip, icTier, 'wd').map((p) => p.id),
    ).toEqual(['even', 'fill1', 'c30', 'c60']);

    const {trip: ldTrip, activeTier: ldTier} = makeTripFixture({
      tier: 'Long-Distance',
      distanceKm: 1200,
      wdDepartures: [480],
    });
    const ldPresets = getAvailableSimPresets(ldTrip, ldTier, 'wd');
    expect(ldPresets.map((p) => p.id)).toEqual(['even', 'fill1', 'c60']);
    expect(ldPresets.find((p) => p.id === 'even')?.disabled).toBe(true);
    expect(ldPresets.find((p) => p.id === 'fill1')?.disabled).toBe(true);
  });

  it('preserves owl trips untouched on even (Same-Fleet Re-space) with deltaTrips === 0, lower hEff, and low gap variance', () => {
    // 1 owl trip at 01:40 (100) + 16 tightly bunched daytime trips across 06:00-21:00
    const owl = 100;
    const bunched = [
      owl,
      360,
      370,
      380,
      540,
      550,
      560,
      720,
      730,
      740,
      900,
      910,
      920,
      1080,
      1090,
      1100,
      1260,
    ];
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: bunched,
      tFastMin: 0,
      modes: ['BRT'],
    });
    expect(activeTier.weekday.excisedWindow).not.toBeNull();

    const res = simulateSchedule(trip, activeTier, {day: 'wd', preset: 'even'});
    expect(res).not.toBeNull();
    if (!res) {
      return;
    }

    expect(res.deltaTrips).toBe(0);
    expect(res.afterTrips).toBe(res.beforeTrips);
    expect(res.afterDepartures).toContain(owl);
    expect(res.beforeHEff).not.toBeNull();
    expect(res.afterHEff).not.toBeNull();
    expect(res.afterHEff ?? Number.POSITIVE_INFINITY).toBeLessThan(
      res.beforeHEff ?? 0,
    );
    expect(res.deltaHEff ?? 0).toBeLessThan(0);

    // Check active gaps after re-spacing have near-zero variance
    const activeAfter = res.afterDepartures.filter((d) => d !== owl);
    const gaps: number[] = [];
    for (let i = 0; i < activeAfter.length - 1; i++) {
      gaps.push(activeAfter[i + 1] - activeAfter[i]);
    }
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const variance =
      gaps.reduce((sum, g) => sum + (g - mean) ** 2, 0) / gaps.length;
    expect(variance).toBeLessThan(0.1);

    expect(res.kickerLabel).toBe('SIMULATED · SAME-FLEET RE-SPACE');
    expect(res.kickerLabel).not.toContain('?sim=');
    expect(res.testimonyAddendum.startsWith('What-If Simulation (')).toBe(true);

    // Also verify deltaTrips === 0 when boundary endpoints (00:00 + 06:00) and owl trips coexist
    const boundaryWithOwl = [
      0, 60, 180, 360, 365, 370, 600, 605, 900, 905, 1200, 1205, 1380,
    ];
    const boundaryFix = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: boundaryWithOwl,
      tFastMin: 0,
    });
    const boundaryRes = simulateSchedule(
      boundaryFix.trip,
      boundaryFix.activeTier,
      {day: 'wd', preset: 'even'},
    );
    expect(boundaryRes?.deltaTrips).toBe(0);
    expect(boundaryRes?.afterTrips).toBe(boundaryWithOwl.length);

    // Disabled and returns null when countActive < 2
    const singleFix = makeTripFixture({
      tier: 'Urban',
      distanceKm: 5,
      wdDepartures: [500],
      tFastMin: 10,
    });
    expect(
      getAvailableSimPresets(singleFix.trip, singleFix.activeTier, 'wd').find(
        (p) => p.id === 'even',
      )?.disabled,
    ).toBe(true);
    expect(
      simulateSchedule(singleFix.trip, singleFix.activeTier, {
        day: 'wd',
        preset: 'even',
      }),
    ).toBeNull();
  });

  it('fills the widest un-forgiven lull on fill1 for weekday and binding weekend day', () => {
    const wdDeps: number[] = [];
    for (let h = 6; h <= 23; h++) {
      if (h !== 12 && h !== 13) {
        wdDeps.push(h * 60);
      }
    }
    const sunDeps = wdDeps.filter((d) => d !== 960 && d !== 1020);
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 45,
      wdDepartures: wdDeps,
      satDepartures: wdDeps,
      sunDepartures: sunDeps,
      tFastMin: 20,
    });

    const wdExpectedGap = findWidestRawAndUnforgivenGaps(
      activeTier.weekday.departuresMod1440,
      activeTier.weekday.excisedWindow,
      activeTier.weekday.mMin,
    ).widestUnforgiven;
    expect(wdExpectedGap).not.toBeNull();

    const wdRes = simulateSchedule(trip, activeTier, {
      day: 'wd',
      preset: 'fill1',
    });
    expect(wdRes).not.toBeNull();
    expect(wdRes?.bindingDayLabel).toBe('Weekday');
    expect(wdRes?.deltaTrips).toBe(1);
    expect(wdRes?.afterDepartures).toContain(
      Math.round((wdExpectedGap?.midpointMin ?? 0) * 10) / 10,
    );
    expect(wdRes?.deltaHEff ?? 0).toBeLessThan(0);

    const weRes = simulateSchedule(trip, activeTier, {
      day: 'we',
      preset: 'fill1',
    });
    expect(weRes).not.toBeNull();
    expect(weRes?.bindingDayLabel).toBe('Sunday');
    expect(weRes?.deltaTrips).toBe(1);
    expect(weRes?.deltaSatTrips).toBe(0);
    expect(weRes?.deltaSunTrips).toBe(1);
  });

  it('evaluates match only on weekend and resolves Sat vs Sun binding independently', () => {
    const wdDeps = Array.from({length: 55}, (_, i) => 360 + i * 20); // Regional C (20m)
    const satStrong = Array.from({length: 73}, (_, i) => 360 + i * 15); // Regional B (15m, better than WD)
    const sunWeak = Array.from({length: 19}, (_, i) => 360 + i * 60); // Regional F (60m, worse than WD)

    const sunBindFix = makeTripFixture({
      tier: 'Regional',
      distanceKm: 30,
      wdDepartures: wdDeps,
      satDepartures: satStrong,
      sunDepartures: sunWeak,
      tFastMin: 0,
    });
    expect(
      simulateSchedule(sunBindFix.trip, sunBindFix.activeTier, {
        day: 'wd',
        preset: 'match',
      }),
    ).toBeNull();

    const sunMatch = simulateSchedule(sunBindFix.trip, sunBindFix.activeTier, {
      day: 'we',
      preset: 'match',
    });
    expect(sunMatch).not.toBeNull();
    expect(sunMatch?.bindingDayLabel).toBe('Sunday');
    expect(sunMatch?.deltaSatTrips).toBe(0);
    expect(sunMatch?.deltaSunTrips).toBe(wdDeps.length - sunWeak.length);
    expect(sunMatch?.afterWdGrade).toBe('C');
    expect(sunMatch?.afterWeGrade).toBe('C');
    expect(sunMatch?.weekendCliffBefore).toBe(true);
    expect(sunMatch?.weekendCliffAfter).toBe(false);
    expect(sunMatch?.weekendCliffResolved).toBe(true);
    expect(sunMatch?.kickerLabel).toBe('SIMULATED · MATCH WEEKDAY');
    expect(sunMatch?.summaryProse).toContain('consistent C service all week');

    // Now test Saturday binding with Sunday already stronger
    const satBindFix = makeTripFixture({
      tier: 'Regional',
      distanceKm: 30,
      wdDepartures: wdDeps,
      satDepartures: sunWeak,
      sunDepartures: satStrong,
      tFastMin: 0,
    });
    const satMatch = simulateSchedule(satBindFix.trip, satBindFix.activeTier, {
      day: 'we',
      preset: 'match',
    });
    expect(satMatch?.bindingDayLabel).toBe('Saturday');
    expect(satMatch?.deltaSatTrips).toBe(wdDeps.length - sunWeak.length);
    expect(satMatch?.deltaSunTrips).toBe(0);

    // Empty weekday -> match returns null
    const emptyWdFix = makeTripFixture({
      tier: 'Regional',
      distanceKm: 30,
      wdDepartures: [],
      satDepartures: sunWeak,
      sunDepartures: sunWeak,
      tFastMin: 20,
    });
    expect(
      simulateSchedule(emptyWdFix.trip, emptyWdFix.activeTier, {
        day: 'we',
        preset: 'match',
      }),
    ).toBeNull();
  });

  it('closes evening cliffs on Urban/Regional and returns null on Inter-City/Long-Distance', () => {
    const urbanDay: number[] = [];
    for (let m = 360; m < 1140; m += 10) {
      urbanDay.push(m);
    }
    urbanDay.push(1140, 1200, 1260, 1320);

    const urbanFix = makeTripFixture({
      tier: 'Urban',
      distanceKm: 5,
      wdDepartures: urbanDay,
      tFastMin: 10,
    });
    const urbanEve = simulateSchedule(urbanFix.trip, urbanFix.activeTier, {
      day: 'wd',
      preset: 'eve',
    });
    expect(urbanEve).not.toBeNull();
    expect(urbanEve?.deltaTrips).toBeGreaterThan(0);
    expect(urbanEve?.weekdayPeriodsAfter).toBeDefined();
    const eveningPts = [
      1140,
      ...(urbanEve?.afterDepartures.filter((d) => d >= 1140 && d <= 1380) ??
        []),
      1380,
    ];
    for (let i = 0; i < eveningPts.length - 1; i++) {
      expect(eveningPts[i + 1] - eveningPts[i]).toBeLessThanOrEqual(15 + 1e-6);
    }

    // Check Regional weekend [1080, 1380] with boundary-to-first & last-to-boundary gaps
    const regWe = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: Array.from({length: 55}, (_, i) => 360 + i * 20),
      satDepartures: [360, 480, 720, 1140, 1260],
      sunDepartures: [360, 480, 720, 1140, 1260],
      tFastMin: 20,
    });
    const regEveWe = simulateSchedule(regWe.trip, regWe.activeTier, {
      day: 'we',
      preset: 'eve',
    });
    expect(regEveWe).not.toBeNull();
    expect(regEveWe?.weekendPeriodsAfter).toBeDefined();
    const weEvePts = [
      1080,
      ...(regEveWe?.afterDepartures.filter((d) => d >= 1080 && d <= 1380) ??
        []),
      1380,
    ];
    for (let i = 0; i < weEvePts.length - 1; i++) {
      expect(weEvePts[i + 1] - weEvePts[i]).toBeLessThanOrEqual(30 + 1e-6);
    }

    const icFix = makeTripFixture({
      tier: 'Inter-City',
      distanceKm: 200,
      wdDepartures: [420, 720, 1020],
    });
    expect(
      simulateSchedule(icFix.trip, icFix.activeTier, {
        day: 'wd',
        preset: 'eve',
      }),
    ).toBeNull();

    const ldFix = makeTripFixture({
      tier: 'Long-Distance',
      distanceKm: 1200,
      wdDepartures: [480, 960],
    });
    expect(
      simulateSchedule(ldFix.trip, ldFix.activeTier, {
        day: 'we',
        preset: 'eve',
      }),
    ).toBeNull();
  });

  it('matches computeHEff exactly across all clockface presets c10–c60 and guards consistent-week prose', () => {
    const cases: ReadonlyArray<{
      preset: 'c10' | 'c15' | 'c20' | 'c30' | 'c60';
      step: number;
      tier: DistanceTier;
      tFast: number;
    }> = [
      {preset: 'c10', step: 10, tier: 'Urban', tFast: 12},
      {preset: 'c15', step: 15, tier: 'Regional', tFast: 25},
      {preset: 'c20', step: 20, tier: 'Regional', tFast: 25},
      {preset: 'c30', step: 30, tier: 'Inter-City', tFast: 75},
      {preset: 'c60', step: 60, tier: 'Long-Distance', tFast: 180},
    ];

    for (const {preset, step, tier, tFast} of cases) {
      const {trip, activeTier} = makeTripFixture({
        tier,
        distanceKm: 50,
        wdDepartures: [480, 960],
        satDepartures: [480],
        sunDepartures: [480],
        tFastMin: tFast,
      });
      const expectedDeps: number[] = [];
      for (let t = 360; t <= 1380; t += step) {
        expectedDeps.push(t);
      }
      const direct = computeHEff(expectedDeps, tFast, tier);

      const simWd = simulateSchedule(trip, activeTier, {day: 'wd', preset});
      expect(simWd).not.toBeNull();
      expect(simWd?.afterHEff).toBe(direct.hEff);
      expect(simWd?.afterWdGrade).toBe(direct.displayGrade);
      expect(simWd?.afterTrips).toBe(direct.countRaw);
      expect(simWd?.afterDepartures).toEqual(direct.departuresMod1440);
      if (simWd && simWd.afterWdGrade !== simWd.afterWeGrade) {
        expect(simWd.summaryProse).not.toContain('service all week');
      }

      const simWe = simulateSchedule(trip, activeTier, {day: 'we', preset});
      expect(simWe).not.toBeNull();
      expect(simWe?.afterHEff).toBe(direct.hEff);
      expect(simWe?.afterWeGrade).toBe(direct.displayGrade);
      expect(simWe?.afterTrips).toBe(direct.countRaw);
    }
  });

  it('never leaks internal infrastructure, pricing, or raw query tokens into user-facing UI copy', () => {
    const internalOutputRe = /\$\d+|worker\s+cpu|client-side|\?sim=/i;
    const {trip, activeTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 12,
      wdDepartures: [360, 420, 480, 600, 720, 960, 1200],
      satDepartures: [480, 600, 900, 1140],
      sunDepartures: [540, 720, 1080],
    });

    for (const day of ['wd', 'we'] as const) {
      for (const preset of getAvailableSimPresets(trip, activeTier, day)) {
        expect(preset.label).not.toMatch(internalOutputRe);
        expect(preset.shortTitle).not.toMatch(internalOutputRe);
        const res = simulateSchedule(trip, activeTier, {
          day,
          preset: preset.id,
        });
        if (res) {
          expect(res.kickerLabel).not.toMatch(internalOutputRe);
          expect(res.summaryProse).not.toMatch(internalOutputRe);
          expect(res.testimonyAddendum).not.toMatch(internalOutputRe);
        }
      }
    }

    const uiPatternRe =
      /\$\d+|worker\s+cpu|client-side|copy\s+\?sim=|copied\s+\?sim=/i;
    function walkFiles(dir: string, ext: string): string[] {
      const files: string[] = [];
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walkFiles(full, ext));
        } else if (entry.name.endsWith(ext)) {
          files.push(full);
        }
      }
      return files;
    }

    const targets = [
      ...walkFiles(join(process.cwd(), 'src/islands'), '.tsx'),
      ...walkFiles(join(process.cwd(), 'src/pages'), '.astro'),
    ];
    expect(targets.length).toBeGreaterThan(0);

    const leaks: string[] = [];
    for (const filePath of targets) {
      const stripped = readFileSync(filePath, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      const hit = uiPatternRe.exec(stripped);
      if (hit) {
        leaks.push(`${filePath}: ${hit[0]}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});

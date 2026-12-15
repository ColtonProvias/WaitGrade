import {describe, expect, it} from 'vitest';

import {explainTripGrade} from '../src/core/grade-explain.js';
import {computeHEff, computeWeekdayPeriods} from '../src/core/headway.js';
import {displayGradeRank} from '../src/core/tiers.js';
import type {
  DistanceTier,
  OdSummary,
  ServiceTierEvaluation,
  TripSnapshot,
} from '../src/core/types.js';

function makeTripFixture(params: {
  tier: DistanceTier;
  distanceKm: number;
  wdDepartures: number[];
  tFastMin?: number;
  weGrade?: OdSummary['weekendGrade'];
  weHEff?: number | null;
  transferSummary?: TripSnapshot['transferSummary'];
  directSummary?: Pick<OdSummary, 'directWeekdayGrade' | 'directWeekdayHEff'>;
}): {trip: TripSnapshot; activeTier: ServiceTierEvaluation} {
  const tFast = params.tFastMin ?? 20;
  const wdMetrics = computeHEff(params.wdDepartures, tFast, params.tier);
  const wdEval = {
    ...wdMetrics,
    minDurMin: tFast,
    medianDurMin: tFast + 4,
    directKept: params.transferSummary ? 0 : wdMetrics.countRaw,
    transferKept: params.transferSummary ? wdMetrics.countRaw : 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
  const weGrade = params.weGrade ?? wdMetrics.displayGrade;
  const weHEff =
    params.weHEff !== undefined
      ? params.weHEff
      : wdMetrics.hEff !== null
        ? Math.round(wdMetrics.hEff * 10) / 10
        : null;
  const summary: OdSummary = {
    weekdayGrade: wdMetrics.displayGrade,
    weekdayHEff:
      wdMetrics.hEff !== null ? Math.round(wdMetrics.hEff * 10) / 10 : null,
    weekendGrade: weGrade,
    weekendHEff: weHEff,
    directWeekdayGrade:
      params.directSummary?.directWeekdayGrade ?? wdMetrics.displayGrade,
    directWeekdayHEff:
      params.directSummary?.directWeekdayHEff ??
      (wdMetrics.hEff !== null ? Math.round(wdMetrics.hEff * 10) / 10 : null),
    directWeekendGrade: weGrade,
    directWeekendHEff: weHEff,
    is247Weekday: wdMetrics.is247,
    is247Weekend: wdMetrics.is247,
    condenseDaily: wdMetrics.displayGrade === weGrade && weGrade !== '—',
  };
  const combined: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'Best route',
    tagline: 'Test corridor',
    summary,
    weekday: wdEval,
    saturday: wdEval,
    sunday: wdEval,
    weekdayPeriods: computeWeekdayPeriods(
      wdMetrics.departuresMod1440,
      params.tier,
    ),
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
    operators: ['Test Rail'],
    modes: ['RAIL'],
    fastestDurMin: tFast,
    medianDurMin: tFast + 4,
    combined,
    tiers: [],
    directOnlySummary: summary,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'TEST FIXTURE',
    ...(params.transferSummary
      ? {transferSummary: params.transferSummary}
      : {}),
  };
  return {trip, activeTier: combined};
}

describe('explainTripGrade', () => {
  it('detects bunched schedules where even spacing alone achieves the next grade', () => {
    // 1060m active day, 108 trains would yield ~9.8m uniform wait (C in Regional, next B = 15m;
    // in Urban wMin = 1060, bounds A<=4, B<=7, C<=10, D<=15).
    // Cluster 110 trips into tight 2m bursts every 60m on Urban to create severe bunching:
    const bunched: number[] = [];
    for (let h = 6; h <= 23; h++) {
      for (const offset of [0, 2, 4, 6, 8, 10, 12]) {
        bunched.push(h * 60 + offset);
      }
    }
    const {trip, activeTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 8,
      wdDepartures: bunched,
      tFastMin: 20, // wMin = 1060; 126 trains -> ~8.4m uniform vs huge gaps (~48m)
    });

    const exp = explainTripGrade(trip, activeTier);
    expect(exp.reasons.some((r) => r.includes('Uneven departures'))).toBe(true);
    expect(
      exp.recommendations.some((r) => r.includes('without adding trains')),
    ).toBe(true);
  });

  it('computes exact needed trip counts and simulates midpoint gap fill for Regional corridors', () => {
    // Hourly 07:00-22:00 with a 3-hour midday hole (11:00 -> 14:00 missing 12:00 and 13:00)
    const deps: number[] = [];
    for (let h = 7; h <= 22; h++) {
      if (h !== 12 && h !== 13) {
        deps.push(h * 60);
      }
    }
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 50,
      wdDepartures: deps,
      tFastMin: 40,
    });

    const exp = explainTripGrade(trip, activeTier);
    expect(exp.currentGrade).toBe('F');
    expect(exp.nextGrade).toBe('D');
    expect(exp.nextTargetMaxHEff).toBe(30);
    expect(exp.recommendations.some((r) => r.includes('evenly spaced'))).toBe(
      true,
    );
    expect(
      exp.recommendations.some(
        (r) =>
          r.includes('Adding 1 trip') && r.includes('cuts effective spacing'),
      ),
    ).toBe(true);
  });

  it('recommends closing overnight gaps for Urban A -> A★ and celebrates A★ top tier', () => {
    // Every 3 min from 05:30 to 23:55 (335m overnight gap <= 370m quiet window) -> Grade A, not 24/7 A★
    const dayDeps: number[] = [];
    for (let m = 330; m <= 1435; m += 3) {
      dayDeps.push(m);
    }
    const urbanA = makeTripFixture({
      tier: 'Urban',
      distanceKm: 5,
      wdDepartures: dayDeps,
      tFastMin: 10,
    });
    const expA = explainTripGrade(urbanA.trip, urbanA.activeTier);
    expect(expA.currentGrade).toBe('A');
    expect(expA.nextGrade).toBe('A★');
    expect(
      expA.recommendations.some(
        (r) => r.includes('never exceed 30m') && r.includes('A★'),
      ),
    ).toBe(true);

    // Every 4 min 24 hours -> A★
    const allDayDeps: number[] = [];
    for (let m = 0; m < 1440; m += 4) {
      allDayDeps.push(m);
    }
    const urbanStar = makeTripFixture({
      tier: 'Urban',
      distanceKm: 5,
      wdDepartures: allDayDeps,
      tFastMin: 10,
    });
    const expStar = explainTripGrade(urbanStar.trip, urbanStar.activeTier);
    expect(expStar.currentGrade).toBe('A★');
    expect(expStar.nextGrade).toBeNull();
    expect(expStar.recommendations[0]).toContain('highest rating');
  });

  it('surfaces bottleneck leg grades in multi-hop recommendations', () => {
    const deps = [420, 600, 900, 1140];
    const {trip, activeTier} = makeTripFixture({
      tier: 'Long-Distance',
      distanceKm: 3000,
      wdDepartures: deps,
      tFastMin: 2400,
      transferSummary: {
        maxTransfers: 2,
        typicalTransfers: 1,
        includesWalkTransfer: false,
        totalWalkMinTypical: 0,
        spansMultipleDays: true,
        representativeLegs: [
          {
            feedId: 'caltrain',
            operator: 'Caltrain',
            serviceName: 'Caltrain',
            mode: 'RAIL',
            fromStopName: 'Sunnyvale',
            toStopName: 'Santa Clara',
            rideMinTypical: 8,
            wdGrade: 'B',
            weGrade: 'B',
            wdHEff: 25.0,
          },
          {
            feedId: 'amtrak',
            operator: 'Amtrak',
            serviceName: 'California Zephyr',
            mode: 'RAIL',
            fromStopName: 'Emeryville',
            toStopName: 'Chicago',
            rideMinTypical: 3100,
            wdGrade: 'F',
            weGrade: 'F',
            wdHEff: 720,
          },
        ],
      },
    });

    const exp = explainTripGrade(trip, activeTier);
    expect(exp.nextGrade).toBe('D');
    expect(
      exp.recommendations.some(
        (r) =>
          r.includes('California Zephyr') &&
          r.includes('bottleneck leg') &&
          r.includes('WD F'),
      ),
    ).toBe(true);
  });

  it('skips bottleneck leg recommendations when transfers are supplemental (typicalTransfers === 0)', () => {
    const deps = [420, 600, 900, 1140];
    const {trip, activeTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 2.8,
      wdDepartures: deps,
      tFastMin: 5,
      transferSummary: {
        maxTransfers: 1,
        typicalTransfers: 0,
        includesWalkTransfer: false,
        totalWalkMinTypical: 0,
        spansMultipleDays: false,
        directTripCount: 432,
        transferTripCount: 22,
        transferHubs: ['34 St–Herald Sq'],
        representativeLegs: [
          {
            feedId: 'mta-subway',
            operator: 'NYC Subway',
            serviceName: 'F',
            mode: 'METRO',
            fromStopName: 'Times Sq–42 St',
            toStopName: '34 St–Herald Sq',
            rideMinTypical: 2,
            wdGrade: 'B★',
            weGrade: 'C★',
            wdHEff: 6.5,
          },
          {
            feedId: 'mta-subway',
            operator: 'NYC Subway',
            serviceName: 'Q',
            mode: 'METRO',
            fromStopName: '34 St–Herald Sq',
            toStopName: '14 St–Union Sq',
            rideMinTypical: 3,
            wdGrade: 'C★',
            weGrade: 'C★',
            wdHEff: 8.2,
          },
        ],
      },
    });

    const exp = explainTripGrade(trip, activeTier);
    expect(exp.recommendations.some((r) => r.includes('bottleneck leg'))).toBe(
      false,
    );
  });

  it('targets grade D from F★ and preserves monotonic 11-tier displayGradeRank order', () => {
    const ordered = [
      'A★',
      'A',
      'B★',
      'B',
      'C★',
      'C',
      'D★',
      'D',
      'F★',
      'F',
      '—',
    ] as const;
    const ranks = ordered.map((g) => displayGradeRank(g));
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // 24/7 every 25m on Urban: no gap > 30m (★), H_eff = 25m > 15m -> F★
    const deps: number[] = [];
    for (let m = 0; m < 1440; m += 25) {
      deps.push(m);
    }
    const {trip, activeTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 4,
      wdDepartures: deps,
      tFastMin: 12,
    });
    const exp = explainTripGrade(trip, activeTier);
    expect(exp.currentGrade).toBe('F★');
    expect(exp.nextGrade).toBe('D★');
    expect(exp.nextTargetMaxHEff).toBe(15);
  });

  it('uses grammatically correct article ("an 18h active day") and excludes excised overnight trips from uniform spacing', () => {
    // 18h active window (tFastMin = 0 -> wMin = 1080 -> mMin = 360, e.g. excised ~00:00-06:00).
    // Include 2 late-night departures (01:00, 03:00) inside the excised window plus daytime hourly runs.
    const deps = [60, 180];
    for (let h = 6; h <= 23; h++) {
      deps.push(h * 60);
    }
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 40,
      wdDepartures: deps,
      tFastMin: 0,
    });
    const exp = explainTripGrade(trip, activeTier);
    expect(exp.reasons[0]).toContain('an 18h active day');
    expect(exp.recommendations.some((r) => r.includes('active-day'))).toBe(
      true,
    );
  });

  it('explains weekend frequency drops using the binding weekend day (WD B | WE F)', () => {
    const wdDeps: number[] = [];
    for (let m = 360; m <= 1428; m += 12) {
      wdDeps.push(m);
    }
    const satDeps: number[] = [];
    for (let m = 360; m <= 1420; m += 20) {
      satDeps.push(m);
    }
    const sunDeps: number[] = [];
    for (let m = 360; m <= 1420; m += 45) {
      sunDeps.push(m);
    }
    const satMetrics = computeHEff(satDeps, 18, 'Regional');
    const sunMetrics = computeHEff(sunDeps, 18, 'Regional');
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: wdDeps,
      tFastMin: 18,
      weGrade: sunMetrics.displayGrade,
      weHEff:
        sunMetrics.hEff !== null ? Math.round(sunMetrics.hEff * 10) / 10 : null,
    });
    const customTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {
        ...activeTier.weekday,
        ...satMetrics,
      },
      sunday: {
        ...activeTier.weekday,
        ...sunMetrics,
      },
    };
    const exp = explainTripGrade(trip, customTier, 'weekend');
    expect(exp.currentGrade).toBe('F');
    expect(exp.nextGrade).toBe('D');
    expect(exp.reasons.some((r) => r.includes('Sunday'))).toBe(true);
    expect(exp.reasons.some((r) => r.includes('WD B'))).toBe(true);
    expect(exp.recommendations.some((r) => r.includes('Sunday'))).toBe(true);
  });

  it('explains zero weekend departures and recommends weekend launch (WD C | WE —)', () => {
    const wdDeps: number[] = [];
    for (let m = 360; m <= 1422; m += 18) {
      wdDeps.push(m);
    }
    const emptyMetrics = computeHEff([], 15, 'Regional');
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: wdDeps,
      tFastMin: 15,
      weGrade: '—',
      weHEff: null,
    });
    const customTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {
        ...activeTier.weekday,
        ...emptyMetrics,
      },
      sunday: {
        ...activeTier.weekday,
        ...emptyMetrics,
      },
    };
    const exp = explainTripGrade(trip, customTier, 'weekend');
    expect(exp.currentGrade).toBe('—');
    expect(exp.nextGrade).toBe('D');
    expect(
      exp.reasons.some((r) => r.includes('Saturday or Sunday departures')),
    ).toBe(true);
    expect(
      exp.recommendations.some((r) => r.includes('Saturday and Sunday')),
    ).toBe(true);
  });

  it('uses pickWorseDay tie-break when Saturday and Sunday share equal displayGrade', () => {
    const satDeps = Array.from({length: 12}, (_, k) => 420 + k * 60);
    const sunDeps = Array.from({length: 12}, (_, k) => 430 + k * 60);
    const satMetrics = computeHEff(satDeps, 18, 'Regional');
    const sunMetrics = computeHEff(sunDeps, 18, 'Regional');
    // Slightly higher hEff on Saturday triggers pickWorseDay(sat, sun) === sat even at equal grade
    const satWorse = {...satMetrics, hEff: (sunMetrics.hEff ?? 60) + 1.5};
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: satDeps,
      tFastMin: 18,
      weGrade: satWorse.displayGrade,
      weHEff: Math.round((satWorse.hEff ?? 0) * 10) / 10,
    });
    const customTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {...activeTier.weekday, ...satWorse},
      sunday: {...activeTier.weekday, ...sunMetrics},
    };
    const exp = explainTripGrade(trip, customTier, 'weekend');
    expect(exp.reasons.some((r) => r.includes('Saturday'))).toBe(true);
  });

  it('diagnoses peak-only commuter rail when midday has zero departures and preserves day.countActive across midnight-wrap excised windows', () => {
    // Only AM/PM rush departures -> midday === '—', midnight excised window wraps [1200, 360]
    const commuterDeps = [
      430,
      460,
      490,
      520, // AM Peak 07:10-08:40
      1000,
      1030,
      1060,
      1090, // PM Peak 16:40-18:10
    ];
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 40,
      wdDepartures: commuterDeps,
      tFastMin: 35,
    });
    expect(activeTier.weekdayPeriods?.midday.grade).toBe('—');
    const exp = explainTripGrade(trip, activeTier, 'weekday');
    expect(exp.reasons.some((r) => r.toLowerCase().includes('peak-only'))).toBe(
      true,
    );
    expect(exp.reasons.every((r) => !r.includes('across 0 '))).toBe(true);
  });

  it('blames Sunday rather than Saturday when Saturday is A★ and Sunday is A at equal hEff', () => {
    // 24/7 every 5m -> Regional A★ (hEff ~3.2m <= 5.0m) vs Sunday missing 24/7 with equal hEff
    const satDeps = Array.from({length: 288}, (_, i) => i * 5);
    const satMetrics = computeHEff(satDeps, 15, 'Regional');
    expect(satMetrics.displayGrade).toBe('A★');
    const sunMetrics = {
      ...satMetrics,
      displayGrade: 'A' as const,
      is247: false,
      maxRawGapMin: 90,
    };
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 35,
      wdDepartures: satDeps,
      tFastMin: 15,
      weGrade: 'A',
      weHEff: Math.round((satMetrics.hEff ?? 0) * 10) / 10,
    });
    const customTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {...activeTier.weekday, ...satMetrics},
      sunday: {...activeTier.weekday, ...sunMetrics},
    };
    const exp = explainTripGrade(trip, customTier, 'weekend');
    expect(exp.nextGrade).toBe('A★');
    expect(exp.reasons.some((r) => r.includes('Sunday'))).toBe(true);
    expect(exp.reasons.some((r) => r.includes("Saturday's longest"))).toBe(
      false,
    );
  });

  it('preserves ★ across B★ -> A★ -> null upgrades and uses mode-aware copy for buses and ferries', () => {
    // Regional B★ (every 10m 24/7 -> H_eff=10m <= 15m -> B★; target <= 5m -> A★)
    const deps10m = Array.from({length: 144}, (_, i) => i * 10);
    const {trip: brtTrip, activeTier: brtTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 22,
      wdDepartures: deps10m,
      tFastMin: 20,
    });
    const bStarExp = explainTripGrade(
      {...brtTrip, modes: ['BRT']},
      brtTier,
      'weekday',
    );
    expect(bStarExp.currentGrade).toBe('B★');
    expect(bStarExp.nextGrade).toBe('A★');
    expect(bStarExp.recommendations.join(' ')).toContain(
      'while keeping 24/7 coverage',
    );
    expect(bStarExp.recommendations.join(' ')).not.toContain('trains');

    // Bunched BRT schedule -> 'buses' in uneven-departures / frequency recommendation
    const bunchedBrtDeps = [
      420, 424, 428, 432, 480, 540, 600, 660, 720, 780, 990, 994, 998, 1002,
      1080, 1140,
    ];
    const {trip: brtBunchedBase, activeTier: brtBunchedTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 6,
      wdDepartures: bunchedBrtDeps,
      tFastMin: 15,
    });
    const brtBunchedExp = explainTripGrade(
      {...brtBunchedBase, modes: ['BRT']},
      brtBunchedTier,
      'weekday',
    );
    expect(
      [...brtBunchedExp.reasons, ...brtBunchedExp.recommendations].join(' '),
    ).toContain('buses');
    expect(
      [...brtBunchedExp.reasons, ...brtBunchedExp.recommendations].join(' '),
    ).not.toContain('trains');

    // Ferry A★ -> nextGrade === null, weekday-only with weGrade: '—' uses 'ferries'
    const deps4m = Array.from({length: 360}, (_, i) => i * 4);
    const {trip: ferryBase, activeTier: ferryTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 4,
      wdDepartures: deps4m,
      tFastMin: 10,
      weGrade: '—',
      weHEff: null,
    });
    const aStarExp = explainTripGrade(
      {...ferryBase, modes: ['FERRY']},
      ferryTier,
      'weekday',
    );
    expect(aStarExp.currentGrade).toBe('A★');
    expect(aStarExp.nextGrade).toBeNull();
    expect(aStarExp.reasons.join(' ')).toContain('ferries');
    expect(aStarExp.reasons.join(' ')).not.toContain('trains');
  });

  it('diagnoses evening frequency drop-offs across weekday and weekend schedules', () => {
    // Frequent day every 10m from 06:00-18:50, sparse evening every 60m from 19:00-22:00
    const deps: number[] = [];
    for (let m = 360; m < 1140; m += 10) {
      deps.push(m);
    }
    deps.push(1140, 1200, 1260, 1320);

    const {trip, activeTier} = makeTripFixture({
      tier: 'Urban',
      distanceKm: 5,
      wdDepartures: deps,
      tFastMin: 10,
    });
    const wdExp = explainTripGrade(trip, activeTier, 'weekday');
    expect(wdExp.reasons.some((r) => r.toLowerCase().includes('evening'))).toBe(
      true,
    );

    const weExp = explainTripGrade(trip, activeTier, 'weekend');
    expect(weExp.reasons.some((r) => r.toLowerCase().includes('evening'))).toBe(
      true,
    );
  });

  it('diagnoses missing and weaker weekend morning service (06:00–09:00) without displacing top reasons', () => {
    // Weekend service running 09:00–02:00 every 15m (06:00–09:00 empty)
    const lateStartDeps: number[] = [];
    for (let m = 540; m <= 1560; m += 15) {
      lateStartDeps.push(m % 1440);
    }
    const satLate = computeHEff(lateStartDeps, 15, 'Regional');
    const {trip, activeTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 30,
      wdDepartures: Array.from({length: 72}, (_, i) => 360 + i * 15),
      tFastMin: 15,
      weGrade: satLate.displayGrade,
      weHEff: satLate.hEff !== null ? Math.round(satLate.hEff * 10) / 10 : null,
    });
    const lateTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {...activeTier.weekday, ...satLate},
      sunday: {...activeTier.weekday, ...satLate},
    };
    const lateExp = explainTripGrade(trip, lateTier, 'weekend');
    expect(lateExp.reasons.length).toBeLessThanOrEqual(4);
    expect(
      lateExp.reasons.some((r) =>
        r.includes(
          'morning service starts late: no departures scheduled during 06:00–09:00',
        ),
      ),
    ).toBe(true);

    // Sparse weekend morning (40m 06:00–09:00 -> F) vs 15m daytime -> B
    const weakMorningDeps = [360, 400, 440, 480, 510];
    for (let m = 540; m <= 1425; m += 15) {
      weakMorningDeps.push(m);
    }
    const sunWeak = computeHEff(weakMorningDeps, 15, 'Regional');
    const weakTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {...activeTier.weekday, ...sunWeak},
      sunday: {...activeTier.weekday, ...sunWeak},
      summary: {
        ...activeTier.summary,
        weekendGrade: sunWeak.displayGrade,
        weekendHEff:
          sunWeak.hEff !== null ? Math.round(sunWeak.hEff * 10) / 10 : null,
      },
    };
    const weakExp = explainTripGrade(trip, weakTier, 'weekend');
    expect(weakExp.reasons.length).toBeLessThanOrEqual(4);
    expect(
      weakExp.reasons.some((r) =>
        r.includes('morning service trails daytime:'),
      ),
    ).toBe(true);

    // When Sat vs Sun, WD vs WE, and bunching already fill 4 reasons, morning does not displace them
    const satAllDay = computeHEff(
      Array.from({length: 72}, (_, i) => 360 + i * 15),
      15,
      'Regional',
    );
    const sunOnlyDay = computeHEff(
      Array.from({length: 56}, (_, i) => 540 + i * 15),
      15,
      'Regional',
    );
    const cappedTier: ServiceTierEvaluation = {
      ...activeTier,
      saturday: {...activeTier.weekday, ...satAllDay},
      sunday: {...activeTier.weekday, ...sunOnlyDay},
      summary: {
        ...activeTier.summary,
        weekendGrade: sunOnlyDay.displayGrade,
        weekendHEff:
          sunOnlyDay.hEff !== null
            ? Math.round(sunOnlyDay.hEff * 10) / 10
            : null,
      },
    };
    const cappedExp = explainTripGrade(trip, cappedTier, 'weekend');
    expect(cappedExp.reasons).toHaveLength(4);
    expect(cappedExp.reasons.some((r) => r.includes('morning service'))).toBe(
      false,
    );
  });

  it('surfaces ends-early evening times, starts-late morning times, once-daily guard, and weekend-trailing start-time hint', () => {
    // 1. Early-ending evening (every 15m 06:00–20:30) on weekday & weekend
    const earlyEndDeps: number[] = [];
    for (let m = 360; m <= 1230; m += 15) {
      earlyEndDeps.push(m);
    }
    const {trip: earlyTrip, activeTier: earlyTier} = makeTripFixture({
      tier: 'Regional',
      distanceKm: 40,
      wdDepartures: earlyEndDeps,
      tFastMin: 30,
    });
    const wdEarlyExp = explainTripGrade(earlyTrip, earlyTier, 'weekday');
    expect(
      wdEarlyExp.reasons.some((r) =>
        r.includes('Evening service ends early at 20:30'),
      ),
    ).toBe(true);
    const weEarlyExp = explainTripGrade(earlyTrip, earlyTier, 'weekend');
    expect(
      weEarlyExp.reasons.some((r) =>
        r.includes('evening service ends early at 20:30'),
      ),
    ).toBe(true);

    // 2. Late-starting weekend morning (every 10m 08:00–01:40 -> starts-late at 08:00)
    const lateStartMorningDeps: number[] = [];
    for (let m = 480; m <= 1540; m += 10) {
      lateStartMorningDeps.push(m % 1440);
    }
    const wdFrequent = Array.from({length: 180}, (_, i) => 360 + i * 6);
    const sunStartsLate = computeHEff(lateStartMorningDeps, 15, 'Urban');
    const {trip: lateMorningTrip, activeTier: lateMorningBase} =
      makeTripFixture({
        tier: 'Urban',
        distanceKm: 8,
        wdDepartures: wdFrequent,
        tFastMin: 15,
        weGrade: sunStartsLate.displayGrade,
        weHEff:
          sunStartsLate.hEff !== null
            ? Math.round(sunStartsLate.hEff * 10) / 10
            : null,
      });
    const lateMorningTier: ServiceTierEvaluation = {
      ...lateMorningBase,
      saturday: {...lateMorningBase.weekday, ...sunStartsLate},
      sunday: {...lateMorningBase.weekday, ...sunStartsLate},
    };
    const weLateMorningExp = explainTripGrade(
      lateMorningTrip,
      lateMorningTier,
      'weekend',
    );
    expect(
      weLateMorningExp.reasons.some((r) =>
        r.includes('morning service starts late at 08:00'),
      ),
    ).toBe(true);

    // Cross-day weekday explanation surfaces eff. spacing + Saturday/Sunday late start
    const wdCrossExp = explainTripGrade(
      lateMorningTrip,
      lateMorningTier,
      'weekday',
    );
    expect(
      wdCrossExp.reasons.some(
        (r) =>
          r.includes('eff. spacing') && r.includes('Saturday starts at 08:00'),
      ),
    ).toBe(true);

    // 3. Once-daily route (countRaw === 1) uses once-daily phrasing & skips Peak-only / Evening-ends-early
    const {trip: onceTrip, activeTier: onceTier} = makeTripFixture({
      tier: 'Long-Distance',
      distanceKm: 3000,
      wdDepartures: [445],
      tFastMin: 720,
    });
    const onceExp = explainTripGrade(onceTrip, onceTier, 'weekday');
    expect(onceExp.reasons[0]).toContain(
      'Once-daily weekday service (1 trip across a 12h active day scores ~720m eff. spacing;',
    );
    expect(
      onceExp.reasons.some(
        (r) =>
          r.includes('Peak-only schedule') ||
          r.includes('Evening service ends early'),
      ),
    ).toBe(false);
    const onceWeExp = explainTripGrade(onceTrip, onceTier, 'weekend');
    expect(onceWeExp.reasons[0]).toContain(
      'Once-daily Saturday & Sunday service (1 trip across a 12h active day scores ~720m eff. spacing;',
    );
  });
});

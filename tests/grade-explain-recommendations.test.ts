/**
 * @fileoverview explainTripGrade tests: weekday recommendations.
 */

import {describe, expect, it} from 'vitest';
import {explainTripGrade} from '../src/core/grade-explain.js';
import {displayGradeRank} from '../src/core/tiers.js';
import {makeTripFixture} from './grade-explain-fixtures.js';

describe('explainTripGrade: weekday recommendations', () => {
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

  it('recommends closing overnight gaps for Urban A -> A (24/7) and celebrates A (24/7) top tier', () => {
    // Every 3 min from 05:30 to 23:55 (335m overnight gap <= 370m quiet window) -> Grade A, not 24/7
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
    expect(expA.currentIs247).toBe(false);
    expect(expA.nextGrade).toBe('A');
    expect(expA.nextIs247).toBe(true);
    expect(
      expA.recommendations.some(
        (r) => r.includes('never exceed 30 min') && r.includes('24/7'),
      ),
    ).toBe(true);

    // Every 4 min 24 hours -> A (24/7)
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
    expect(expStar.currentGrade).toBe('A');
    expect(expStar.currentIs247).toBe(true);
    expect(expStar.nextGrade).toBeNull();
    expect(expStar.nextIs247).toBe(false);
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
          r.includes('Weekday F'),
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
            wdGrade: 'B',
            weGrade: 'C',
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
            wdGrade: 'C',
            weGrade: 'C',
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

  it('targets grade D from F (24/7) and preserves monotonic 11-tier displayGradeRank order', () => {
    const ordered: Array<[string, boolean]> = [
      ['A', true],
      ['A', false],
      ['B', true],
      ['B', false],
      ['C', true],
      ['C', false],
      ['D', true],
      ['D', false],
      ['F', true],
      ['F', false],
      ['—', false],
    ];
    const ranks = ordered.map(([g, is247]) => displayGradeRank(g, is247));
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // 24/7 every 25m on Urban: no gap > 30m (24/7), H_eff = 25m > 15m -> F (24/7)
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
    expect(exp.currentGrade).toBe('F');
    expect(exp.nextGrade).toBe('D');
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
    expect(exp.reasons[0]).toContain('an 18 hr active day');
    expect(exp.recommendations.some((r) => r.includes('active-day'))).toBe(
      true,
    );
  });

  it('preserves 24/7 coverage across B -> A -> null upgrades and uses mode-aware copy for buses and ferries', () => {
    // Regional B 24/7 (every 10m 24/7 -> H_eff=10m <= 15m -> B; target <= 5m -> A)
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
    expect(bStarExp.currentGrade).toBe('B');
    expect(bStarExp.nextGrade).toBe('A');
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

    // Ferry A (24/7) -> nextGrade === null, weekday-only with weGrade: '—' uses 'ferries'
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
    expect(aStarExp.currentGrade).toBe('A');
    expect(aStarExp.nextGrade).toBeNull();
    expect(aStarExp.reasons.join(' ')).toContain('ferries');
    expect(aStarExp.reasons.join(' ')).not.toContain('trains');
  });
});

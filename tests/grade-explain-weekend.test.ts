/**
 * @fileoverview explainTripGrade tests: weekend diagnostics.
 */

import {describe, expect, it} from 'vitest';
import {explainTripGrade} from '../src/core/grade-explain.js';
import {computeHEff} from '../src/core/headway.js';
import type {ServiceTierEvaluation} from '../src/core/types.js';
import {makeTripFixture} from './grade-explain-fixtures.js';

describe('explainTripGrade: weekend diagnostics', () => {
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
    expect(exp.reasons.some((r) => r.includes('Weekday B'))).toBe(true);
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

  it('blames Sunday rather than Saturday when Saturday is A 24/7 and Sunday is A at equal hEff', () => {
    // 24/7 every 5m -> Regional A (24/7, hEff ~3.2m <= 5.0m) vs Sunday missing 24/7 with equal hEff
    const satDeps = Array.from({length: 288}, (_, i) => i * 5);
    const satMetrics = computeHEff(satDeps, 15, 'Regional');
    expect(satMetrics.displayGrade).toBe('A');
    expect(satMetrics.is247).toBe(true);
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
      summary: {...activeTier.summary, is247Weekend: false},
      saturday: {...activeTier.weekday, ...satMetrics},
      sunday: {...activeTier.weekday, ...sunMetrics},
    };
    const exp = explainTripGrade(trip, customTier, 'weekend');
    expect(exp.currentIs247).toBe(false);
    expect(exp.nextGrade).toBe('A');
    expect(exp.nextIs247).toBe(true);
    expect(exp.reasons.some((r) => r.includes('Sunday'))).toBe(true);
    expect(exp.reasons.some((r) => r.includes("Saturday's longest"))).toBe(
      false,
    );
  });
});

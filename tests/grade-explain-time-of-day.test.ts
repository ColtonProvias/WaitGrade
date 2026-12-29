/**
 * @fileoverview explainTripGrade tests: time-of-day diagnostics.
 */

import {describe, expect, it} from 'vitest';
import {explainTripGrade} from '../src/core/grade-explain.js';
import {computeHEff} from '../src/core/headway.js';
import type {ServiceTierEvaluation} from '../src/core/types.js';
import {makeTripFixture} from './grade-explain-fixtures.js';

describe('explainTripGrade: time-of-day diagnostics', () => {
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
          r.includes('effective spacing') &&
          r.includes('Saturday starts at 08:00'),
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
      'Once-daily weekday service (1 trip across a 12 hr active day scores ~720 min effective spacing;',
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
      'Once-daily Saturday & Sunday service (1 trip across a 12 hr active day scores ~720 min effective spacing;',
    );
  });
});

/**
 * @fileoverview Shared trip fixture builder for the explainTripGrade test suites.
 */

import {computeHEff, computeWeekdayPeriods} from '../src/core/headway.js';
import type {
  DistanceTier,
  OdSummary,
  ServiceTierEvaluation,
  TripSnapshot,
} from '../src/core/types.js';

/** Builds a synthetic trip and active tier for explainTripGrade tests. */
export function makeTripFixture(params: {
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

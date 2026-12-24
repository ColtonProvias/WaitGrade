import {describe, expect, it} from 'vitest';
import {explainTripGrade} from '../src/core/grade-explain.js';
import {computeHEff, formatClockHhmm} from '../src/core/headway.js';
import {TIER_THRESHOLDS, pickWorseDay} from '../src/core/tiers.js';
import type {
  OdDayEvaluation,
  ServiceTierEvaluation,
  TripSnapshot,
} from '../src/core/types.js';

function makeDepartures(
  startMin: number,
  endMin: number,
  stepMin: number,
): number[] {
  const out: number[] = [];
  for (let m = startMin; m <= endMin; m += stepMin) {
    out.push(m);
  }
  return out;
}

function makeDay(
  departures: number[],
  tier: TripSnapshot['tier'] = 'Regional',
): OdDayEvaluation {
  const res = computeHEff(departures, 0, tier);
  return {
    ...res,
    departuresMod1440: departures,
    tFastMin: 0,
    minDurMin: 24,
    medianDurMin: 26,
    directKept: departures.length,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeTripFixture(
  wdDeps: number[],
  satDeps: number[],
  sunDeps: number[],
  tier: TripSnapshot['tier'] = 'Regional',
): {trip: TripSnapshot; activeTier: ServiceTierEvaluation} {
  const weekday = makeDay(wdDeps, tier);
  const saturday = makeDay(satDeps, tier);
  const sunday = makeDay(sunDeps, tier);
  const weWorst = pickWorseDay(saturday, sunday);
  const activeTier: ServiceTierEvaluation = {
    slug: 'combined',
    name: 'All Services',
    tagline: 'All scheduled rail services',
    weekday,
    saturday,
    sunday,
    summary: {
      weekdayGrade: weekday.displayGrade,
      weekdayHEff: weekday.hEff,
      weekendGrade: weWorst.displayGrade,
      weekendHEff: weWorst.hEff,
      directWeekdayGrade: weekday.displayGrade,
      directWeekdayHEff: weekday.hEff,
      directWeekendGrade: weWorst.displayGrade,
      directWeekendHEff: weWorst.hEff,
      is247Weekday: weekday.is247,
      is247Weekend: weWorst.is247,
      condenseDaily: false,
    },
  };
  const trip: TripSnapshot = {
    originCode: 'USSJC-RDW',
    originSlug: 'ussjc-rdw',
    originName: 'Redwood City',
    destCode: 'USSJC-MTV',
    destSlug: 'ussjc-mtv',
    destName: 'Mountain View',
    distanceKm: 22.4,
    distanceSource: 'gtfs_shape',
    tier,
    modes: ['RAIL'],
    operators: ['Caltrain'],
    feedIds: ['caltrain'],
    source: 'Caltrain GTFS Static',
    sourceKind: 'gtfs',
    dates: {
      weekday: '2026-06-10',
      saturday: '2026-06-13',
      sunday: '2026-06-14',
    },
    fastestDurMin: 24,
    medianDurMin: 26,
    directOnlySummary: activeTier.summary,
    combined: activeTier,
    tiers: [],
  };
  return {trip, activeTier};
}

describe('Trip grade next-grade bullets & math dialog data', () => {
  it('produces quantified next-grade bullets for weekday and weekend D/F trips', () => {
    const wdDeps = makeDepartures(360, 1320, 45);
    const satDeps = makeDepartures(480, 1260, 60);
    const sunDeps = makeDepartures(540, 1200, 60);
    const {trip, activeTier} = makeTripFixture(wdDeps, satDeps, sunDeps);

    const wdExplain = explainTripGrade(trip, activeTier, 'weekday');
    expect(wdExplain.reasons.length).toBeGreaterThanOrEqual(1);
    expect(wdExplain.recommendations.length).toBeGreaterThanOrEqual(1);
    expect(wdExplain.recommendations.length).toBeLessThanOrEqual(3);
    expect(wdExplain.nextGrade).not.toBeNull();
    expect(wdExplain.nextTargetMaxHEff).not.toBeNull();

    const weExplain = explainTripGrade(trip, activeTier, 'weekend');
    expect(weExplain.reasons.length).toBeGreaterThanOrEqual(1);
    expect(weExplain.recommendations.length).toBeGreaterThanOrEqual(1);
    expect(weExplain.recommendations.length).toBeLessThanOrEqual(3);
  });

  it('exposes consistent active window, excised overnight window, and sumSq arithmetic for TripMathDialog', () => {
    const wdDeps = makeDepartures(360, 1320, 20);
    const satDeps = makeDepartures(420, 1320, 30);
    const sunDeps = makeDepartures(480, 1260, 40);
    const {trip, activeTier} = makeTripFixture(wdDeps, satDeps, sunDeps);

    const metric = activeTier.weekday;
    expect(metric.wMin).toBeGreaterThan(0);
    expect(metric.sumSqMin2).not.toBeNull();
    expect(metric.hEff).not.toBeNull();
    expect((metric.sumSqMin2 as number) / metric.wMin).toBeCloseTo(
      metric.hEff as number,
      1,
    );
    expect(metric.excisedWindow).not.toBeNull();
    const [start, end] = metric.excisedWindow as [number, number];
    expect(formatClockHhmm(start)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatClockHhmm(end)).toMatch(/^\d{2}:\d{2}$/);

    const bounds = TIER_THRESHOLDS[trip.tier].bounds;
    expect(bounds.length).toBe(4);
    expect(pickWorseDay(activeTier.saturday, activeTier.sunday)).toBe(
      activeTier.sunday,
    );
  });

  it('handles zero-departure weekend gracefully for math walkthrough', () => {
    const wdDeps = makeDepartures(360, 1320, 30);
    const {trip, activeTier} = makeTripFixture(wdDeps, [], []);

    const weExplain = explainTripGrade(trip, activeTier, 'weekend');
    expect(weExplain.currentGrade).toBe('—');
    expect(weExplain.nextGrade).toBe('D');
    expect(weExplain.recommendations.length).toBeGreaterThanOrEqual(1);
    expect(activeTier.saturday.hEff).toBeNull();
    expect(activeTier.saturday.sumSqMin2).toBeNull();
  });
});

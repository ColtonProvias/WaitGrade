import {describe, expect, it} from 'vitest';
import {
  buildCustomStationSnapshot,
  decodeCalculatorHash,
  encodeCalculatorHash,
  evaluateSyntheticDay,
  extendServiceByOneHour,
  formatDeparturesCompact,
  insertTrainInLargestActiveGap,
  parseDepartureTimesInput,
} from '../src/core/calculator-helpers.js';

describe('Calculator pure helpers & What-If interventions', () => {
  it('parses HH:MM, HH:MM:SS, and >= 24:00 GTFS times cleanly', () => {
    const parsed = parseDepartureTimesInput(
      '05:05, 05:25:00\n24:15; 25:00  05:05 invalid 99:00',
    );
    expect(parsed).toEqual([15, 60, 305, 325]);
    expect(formatDeparturesCompact(parsed)).toBe('00:15, 01:00, 05:05, 05:25');
  });

  it('inserts a train in the largest active gap while keeping overnight M excised and lowers H_eff', () => {
    // 06:00-22:00 every 30m EXCEPT missing 11:30 & 12:00 (so 11:00 -> 12:30 is a 90m daytime hole)
    const deps: number[] = [];
    for (let m = 360; m <= 1320; m += 30) {
      if (m === 690 || m === 720) {
        continue;
      }
      deps.push(m);
    }

    const before = evaluateSyntheticDay(deps, 20, 'Regional');
    const res = insertTrainInLargestActiveGap(deps, 20, 'Regional');
    expect(res.gapBeforeMin).toBeCloseTo(90, 1);
    expect(res.addedMin).toBe(705); // 11:45 midpoint of 11:00-12:30

    const after = evaluateSyntheticDay(res.nextDeps, 20, 'Regional');
    expect(after.countRaw).toBe(before.countRaw + 1);
    expect(after.hEff).not.toBeNull();
    expect(before.hEff).not.toBeNull();
    if (after.hEff === null || before.hEff === null) {
      throw new Error('Expected non-null hEff values');
    }
    expect(after.hEff).toBeLessThan(before.hEff);
  });

  it('extends evening service by +1 hour after a 03:30-anchored transit day', () => {
    const deps = [360, 420, 480, 1380]; // 06:00, 07:00, 08:00, 23:00
    const next = extendServiceByOneHour(deps, 30);
    // Should add 23:30 (1410) and 00:00 (0)
    expect(next).toContain(1410);
    expect(next).toContain(0);
    expect(next.length).toBe(deps.length + 2);
  });

  it('round-trips #cfg= URL hashes including Unicode station names cleanly', () => {
    const state = {
      origin: 'Tokyo 東京',
      dest: 'Shin-Osaka 新大阪',
      distanceKm: 515.4,
      tFastMin: 147,
      mode: 'HSR' as const,
      operator: 'Tokaido Shinkansen · Hikari',
      wdDeps: [360, 390, 420, 1260],
      weDeps: [390, 420, 1230],
    };

    const hash = encodeCalculatorHash(state);
    expect(hash.startsWith('#cfg=')).toBe(true);
    const decoded = decodeCalculatorHash(hash);
    expect(decoded).toEqual(state);
    expect(decodeCalculatorHash('#cfg=invalid_$$$')).toBeNull();

    const hub = buildCustomStationSnapshot({
      originName: state.origin,
      destName: state.dest,
      distanceKm: state.distanceKm,
      tFastMin: state.tFastMin,
      mode: state.mode,
      operator: state.operator,
      wdDeps: state.wdDeps,
      weDeps: state.weDeps,
    });
    expect(hub.bestByTier['Inter-City']).not.toBeNull();
    expect(hub.destinations[0].tier).toBe('Inter-City');
  });
});

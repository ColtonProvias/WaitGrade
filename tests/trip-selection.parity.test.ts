import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  isBetterTripCandidate,
  shouldBypassMultihop,
} from '../src/core/trip-selection.js';
import type {DisplayGrade} from '../src/core/types.js';
import {
  makeTripSelectionSnapshot,
  type TripSelectionFixtureSpec,
} from './trip-selection-fixtures.js';

interface BypassCase {
  name: string;
  directWdGrade: DisplayGrade;
  directWeGrade: DisplayGrade;
  directWd247?: boolean;
  directWe247?: boolean;
  wdCountRaw: number;
  expected: boolean;
}

interface ComparatorCase {
  name: string;
  incumbent: TripSelectionFixtureSpec;
  candidate: TripSelectionFixtureSpec;
  expected: boolean;
}

interface ParityFixture {
  bypassCases: BypassCase[];
  comparatorCases: ComparatorCase[];
}

const fixturePath = join(
  process.cwd(),
  'tests/fixtures/trip_selection_parity.json',
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as ParityFixture;

describe('trip selection parity with waitgrade-core', () => {
  it.each(fixture.bypassCases)('shouldBypassMultihop: $name', (c) => {
    const snap = makeTripSelectionSnapshot({
      directWdGrade: c.directWdGrade,
      directWdHEff: null,
      directWeGrade: c.directWeGrade,
      directWeHEff: null,
      wdGrade: c.directWdGrade,
      wdHEff: null,
      weGrade: c.directWeGrade,
      weHEff: null,
      directWd247: c.directWd247,
      directWe247: c.directWe247,
      wdCountRaw: c.wdCountRaw,
      satCountRaw: 0,
      sunCountRaw: 0,
      usesTransfers: false,
    });
    expect(shouldBypassMultihop(snap)).toBe(c.expected);
  });

  it.each(fixture.comparatorCases)('isBetterTripCandidate: $name', (c) => {
    const incumbent = makeTripSelectionSnapshot(c.incumbent);
    const candidate = makeTripSelectionSnapshot(c.candidate);
    expect(isBetterTripCandidate(candidate, incumbent)).toBe(c.expected);
  });

  it('handles non-finite hEff values identically to Rust', () => {
    const baseSpec = (
      overrides: Partial<TripSelectionFixtureSpec>,
    ): TripSelectionFixtureSpec => ({
      directWdGrade: 'C',
      directWdHEff: 12.0,
      directWeGrade: 'C',
      directWeHEff: 12.0,
      wdGrade: 'C',
      wdHEff: 12.0,
      weGrade: 'C',
      weHEff: 12.0,
      wdCountRaw: 50,
      satCountRaw: 20,
      sunCountRaw: 20,
      usesTransfers: false,
      ...overrides,
    });

    const cases: Array<
      [string, TripSelectionFixtureSpec, TripSelectionFixtureSpec, boolean]
    > = [
      [
        'candidate NaN vs incumbent finite',
        baseSpec({wdHEff: 12.0}),
        baseSpec({wdHEff: Number.NaN}),
        false,
      ],
      [
        'candidate +Infinity vs incumbent finite',
        baseSpec({wdHEff: 12.0}),
        baseSpec({wdHEff: Number.POSITIVE_INFINITY}),
        false,
      ],
      [
        'candidate finite vs incumbent NaN (non-dominant WD C)',
        baseSpec({wdHEff: Number.NaN}),
        baseSpec({wdHEff: 12.0}),
        true,
      ],
      [
        'candidate finite vs incumbent NaN suppressed under direct B (6.8m -> 6.0m)',
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: 6.8,
          wdGrade: 'B',
          wdHEff: Number.NaN,
        }),
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: 6.8,
          wdGrade: 'B',
          wdHEff: 6.0,
          usesTransfers: true,
        }),
        false,
      ],
      [
        'candidate NaN vs incumbent +Infinity falls through to count tie-breaker',
        baseSpec({wdHEff: Number.POSITIVE_INFINITY, wdCountRaw: 50}),
        baseSpec({wdHEff: Number.NaN, wdCountRaw: 60}),
        true,
      ],
      [
        'incumbent directWdHEff NaN does not suppress transfer improvement',
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: Number.NaN,
          wdGrade: 'B',
          wdHEff: 6.8,
        }),
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: Number.NaN,
          wdGrade: 'B',
          wdHEff: 6.3,
          usesTransfers: true,
        }),
        true,
      ],
      [
        'incumbent directWdHEff 0.0 does not suppress transfer improvement',
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: 0.0,
          wdGrade: 'B',
          wdHEff: 6.8,
        }),
        baseSpec({
          directWdGrade: 'B',
          directWdHEff: 0.0,
          wdGrade: 'B',
          wdHEff: 6.3,
          usesTransfers: true,
        }),
        true,
      ],
    ];

    for (const [label, incumbentSpec, candidateSpec, expected] of cases) {
      expect(
        isBetterTripCandidate(
          makeTripSelectionSnapshot(candidateSpec),
          makeTripSelectionSnapshot(incumbentSpec),
        ),
        label,
      ).toBe(expected);
    }
  });

  it('prefers 24/7 weekday service over non-24/7 when base grade A ties', () => {
    // Arrange
    const incumbent = makeTripSelectionSnapshot({
      directWdGrade: 'A',
      directWdHEff: 3.5,
      directWeGrade: 'A',
      directWeHEff: 3.5,
      wdGrade: 'A',
      wdHEff: 3.5,
      weGrade: 'A',
      weHEff: 3.5,
      wd247: false,
      we247: false,
      wdCountRaw: 120,
      satCountRaw: 90,
      sunCountRaw: 90,
      usesTransfers: false,
    });
    const candidate = makeTripSelectionSnapshot({
      directWdGrade: 'A',
      directWdHEff: 3.5,
      directWeGrade: 'A',
      directWeHEff: 3.5,
      wdGrade: 'A',
      wdHEff: 3.5,
      weGrade: 'A',
      weHEff: 3.5,
      wd247: true,
      we247: false,
      wdCountRaw: 120,
      satCountRaw: 90,
      sunCountRaw: 90,
      usesTransfers: false,
    });

    // Act
    const result = isBetterTripCandidate(candidate, incumbent);

    // Assert
    expect(result).toBe(true);
  });
});

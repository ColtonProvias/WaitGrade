import {describe, expect, it} from 'vitest';
import type {ServiceTierEvaluation} from '../core/types.js';
import {
  buildWeekdayPeriodCards,
  formatRideSpan,
  formatTierTagline,
  gradeAttr,
  toBaseGrade,
} from './trip-tier-format.js';

describe('buildWeekdayPeriodCards', () => {
  it('returns null when weekdayPeriods is undefined', () => {
    // Act
    const cards = buildWeekdayPeriodCards(undefined);

    // Assert
    expect(cards).toBeNull();
  });

  it('builds four period cards and defaults missing evening metrics to dash', () => {
    // Arrange
    const periods = {
      amPeak: {grade: 'A', hEff: 4.0, count: 30},
      midday: {grade: 'B', hEff: 6.5, count: 40},
      pmPeak: {grade: 'A', hEff: 4.2, count: 28},
    } as NonNullable<ServiceTierEvaluation['weekdayPeriods']>;

    // Act
    const cards = buildWeekdayPeriodCards(periods);

    // Assert
    expect(cards).not.toBeNull();
    expect(cards?.map((c) => c.label)).toEqual([
      'AM Peak',
      'Midday',
      'PM Peak',
      'Evening',
    ]);
    expect(cards?.[3]?.m).toEqual({hEff: null, grade: '—', count: 0});
  });
});

describe('toBaseGrade', () => {
  it.each<[string, string | null]>([
    ['A', 'A'],
    ['B', 'B'],
    ['C', 'C'],
    ['D', 'D'],
    ['F', 'F'],
    ['—', null],
    ['', null],
    ['A\u2605', null],
  ])('narrows %s to %s', (input, expected) => {
    // Act
    const result = toBaseGrade(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('gradeAttr', () => {
  it.each<[string, string]>([
    ['A', 'a'],
    ['B', 'b'],
    ['F', 'f'],
    ['—', 'none'],
    ['', 'none'],
  ])('maps %s to data-grade=%s', (input, expected) => {
    // Act
    const result = gradeAttr(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatRideSpan', () => {
  it('returns null for null, non-finite, or non-positive durations', () => {
    // Act / Assert
    expect(formatRideSpan(null, 20)).toBeNull();
    expect(formatRideSpan(0, 20)).toBeNull();
    expect(formatRideSpan(-5, 20)).toBeNull();
    expect(formatRideSpan(Number.NaN, 20)).toBeNull();
  });

  it('formats a single ride duration when spread is under 5 minutes', () => {
    // Act
    const result = formatRideSpan(18.2, 21.8);

    // Assert
    expect(result).toBe('~18 min ride');
  });

  it('formats a range when median exceeds fastest duration by at least 5 minutes', () => {
    // Act
    const result = formatRideSpan(18, 26);

    // Assert
    expect(result).toBe('~18 min–26 min ride');
  });
});

describe('formatTierTagline', () => {
  it('deduplicates parts and appends non-null ride span', () => {
    // Act
    const result = formatTierTagline(
      'Express · Limited · Express',
      '~18 min ride',
    );

    // Assert
    expect(result).toBe('Express · Limited · ~18 min ride');
  });

  it('omits null ride span and blank parts', () => {
    // Act
    const result = formatTierTagline('Local ·  ', null);

    // Assert
    expect(result).toBe('Local');
  });
});

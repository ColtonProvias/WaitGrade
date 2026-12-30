import {describe, expect, it} from 'vitest';
import {fmtDayEffCue, fmtEffParen, fmtEffUnit} from './line-strip-copy.js';

describe('fmtEffUnit', () => {
  it('formats finite numbers with approximate SI minutes', () => {
    // Act
    const result = fmtEffUnit(12.4);

    // Assert
    expect(result).toBe('~12 min');
  });

  it.each([null, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns em dash for %s',
    (value) => {
      // Act
      const result = fmtEffUnit(value);

      // Assert
      expect(result).toBe('—');
    },
  );
});

describe('fmtEffParen', () => {
  it('wraps finite values in parentheses with leading space', () => {
    // Act
    const result = fmtEffParen(7.8);

    // Assert
    expect(result).toBe(' (~7.8 min)');
  });

  it.each([null, Number.NaN, Number.NEGATIVE_INFINITY])(
    'returns empty string for %s',
    (value) => {
      // Act
      const result = fmtEffParen(value);

      // Assert
      expect(result).toBe('');
    },
  );
});

describe('fmtDayEffCue', () => {
  it('prefixes Weekday or Weekend when spacing is available', () => {
    // Act
    const wd = fmtDayEffCue('Weekday', 15, 'No weekday service');
    const we = fmtDayEffCue('Weekend', 20, 'No weekend service');

    // Assert
    expect(wd).toBe('Weekday ~15 min effective');
    expect(we).toBe('Weekend ~20 min effective');
  });

  it('returns the fallback no-service label when spacing is null', () => {
    // Act
    const result = fmtDayEffCue('Weekend', null, 'No weekend service');

    // Assert
    expect(result).toBe('No weekend service');
  });
});

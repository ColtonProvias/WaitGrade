import {describe, expect, it} from 'vitest';
import {
  EFFECTIVE_SPACING_FOOTNOTE,
  formatCutoff,
  formatDeltaMinutes,
  formatDistanceKm,
  formatDuration,
  formatEffectiveSpacing,
  formatHours,
  formatMeters,
  formatMinutes,
  formatMinutesValue,
} from '../src/core/units.js';

describe('formatMinutesValue', () => {
  it.each([
    [0, '0.0'],
    [-0.01, '0.0'],
    [4.24, '4.2'],
    [9.94, '9.9'],
    [9.96, '10.0'],
    [14.3, '14'],
    [28, '28'],
  ])('formats %d as %s', (input, expected) => {
    // Act
    const result = formatMinutesValue(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatMinutes', () => {
  it('formats decimal and integer values with the SI min suffix', () => {
    // Act
    const subTen = formatMinutes(4.2);
    const tenPlus = formatMinutes(14);

    // Assert
    expect(subTen).toBe('4.2 min');
    expect(tenPlus).toBe('14 min');
  });

  it('supports approx prefix and integer rounding options', () => {
    // Act
    const approx = formatMinutes(14.2, {approx: true});
    const integer = formatMinutes(5.4, {integer: true});
    const both = formatMinutes(5.4, {approx: true, integer: true});

    // Assert
    expect(approx).toBe('~14 min');
    expect(integer).toBe('5 min');
    expect(both).toBe('~5 min');
  });
});

describe('formatEffectiveSpacing', () => {
  it('formats full, short, and bare styles', () => {
    // Act
    const defaultStyle = formatEffectiveSpacing(4.2);
    const full = formatEffectiveSpacing(4.2, 'full');
    const short = formatEffectiveSpacing(10.1, 'short');
    const bare = formatEffectiveSpacing(16, 'bare');

    // Assert
    expect(defaultStyle).toBe('~4.2 min effective spacing');
    expect(full).toBe('~4.2 min effective spacing');
    expect(short).toBe('~10 min effective');
    expect(bare).toBe('~16 min');
  });

  it.each([null, undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns null for invalid value %s',
    (input) => {
      // Act
      const result = formatEffectiveSpacing(input);

      // Assert
      expect(result).toBeNull();
    },
  );
});

describe('formatDuration', () => {
  it.each([null, undefined, 0, -10, Number.NaN])(
    'returns em dash for non-positive or invalid value %s',
    (input) => {
      // Act
      const result = formatDuration(input);

      // Assert
      expect(result).toBe('—');
    },
  );

  it.each([
    [18, '18 min'],
    [59.4, '59 min'],
    [60, '1 hr'],
    [65, '1 hr 5 min'],
    [120, '2 hr'],
    [145, '2 hr 25 min'],
  ])('formats %d minutes as %s', (input, expected) => {
    // Act
    const result = formatDuration(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatHours', () => {
  it.each([
    [1080, '18 hr'],
    [1050, '17.5 hr'],
    [390, '6.5 hr'],
    [60, '1 hr'],
  ])('formats %d minutes as %s', (input, expected) => {
    // Act
    const result = formatHours(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatDistanceKm', () => {
  it('formats kilometers with 1 decimal below 10 and integer at or above 10', () => {
    // Act
    const shortKm = formatDistanceKm(1.74);
    const longKm = formatDistanceKm(59.2);
    const approxKm = formatDistanceKm(12.4, {approx: true});

    // Assert
    expect(shortKm).toBe('1.7 km');
    expect(longKm).toBe('59 km');
    expect(approxKm).toBe('~12 km');
  });

  it('appends optional miles conversion with optional estimated marker', () => {
    // Act
    const withMiles = formatDistanceKm(16, {includeMiles: true});
    const estimated = formatDistanceKm(50, {
      includeMiles: true,
      estimated: true,
    });

    // Assert
    expect(withMiles).toBe('16 km (9.9 mi)');
    expect(estimated).toBe('50 km (31 mi, est.)');
  });
});

describe('formatMeters', () => {
  it('rounds meters to the nearest integer with SI m suffix', () => {
    // Act
    const result = formatMeters(420.4);

    // Assert
    expect(result).toBe('420 m');
  });
});

describe('formatCutoff', () => {
  it.each([
    ['≤' as const, 15, '≤ 15 min'],
    ['>' as const, 30, '> 30 min'],
    ['<' as const, 4.2, '< 4 min'],
  ])('formats %s %d as %s', (op, limit, expected) => {
    // Act
    const result = formatCutoff(op, limit);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatDeltaMinutes', () => {
  it.each([
    [6, '+6.0 min'],
    [12, '+12 min'],
    [-2.5, '-2.5 min'],
    [0, '0 min'],
    [-0.001, '0 min'],
  ])('formats signed delta %d as %s', (delta, expected) => {
    // Act
    const result = formatDeltaMinutes(delta);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('EFFECTIVE_SPACING_FOOTNOTE', () => {
  it('matches the canonical rider-facing explanation', () => {
    // Assert
    expect(EFFECTIVE_SPACING_FOOTNOTE).toBe(
      'Effective spacing equals how often vehicles run when evenly spaced; uneven gaps raise it.',
    );
  });
});

import {describe, expect, it} from 'vitest';
import {baseGradeKey, formatGradeText, gradeWord} from './grade-labels.js';

describe('baseGradeKey', () => {
  it.each<[string | null | undefined, string]>([
    ['A', 'A'],
    ['b', 'B'],
    ['C', 'C'],
    ['d', 'D'],
    ['F', 'F'],
    ['—', '—'],
    ['none', '—'],
    [null, '—'],
    [undefined, '—'],
    ['', '—'],
    ['invalid', '—'],
    ['A\u2605', '—'],
    ['A*', '—'],
    ['F\u2605', '—'],
  ])('normalizes %s to %s', (input, expected) => {
    // Act
    const result = baseGradeKey(input);

    // Assert
    expect(result).toBe(expected);
  });
});

describe('formatGradeText', () => {
  it('returns plain letter when is247 is false or omitted', () => {
    // Act
    const result = formatGradeText('B');

    // Assert
    expect(result).toBe('B');
  });

  it('appends (24/7) when is247 is true for an active letter grade', () => {
    // Act
    const result = formatGradeText('A', true);

    // Assert
    expect(result).toBe('A (24/7)');
  });

  it('returns No service for dash, missing, or retired star-suffixed grades', () => {
    // Act
    const dash = formatGradeText('—', true);
    const missing = formatGradeText(null, true);
    const star = formatGradeText('A\u2605', false);
    const asterisk = formatGradeText('B*', true);

    // Assert
    expect(dash).toBe('No service');
    expect(missing).toBe('No service');
    expect(star).toBe('No service');
    expect(asterisk).toBe('No service');
  });
});

describe('gradeWord', () => {
  it.each<[string | null | undefined, string]>([
    ['A', 'Great'],
    ['B', 'Good'],
    ['C', 'Solid'],
    ['D', 'Limited'],
    ['F', 'Infrequent'],
    ['—', 'No service'],
    [null, 'No service'],
    [undefined, 'No service'],
    ['A\u2605', 'No service'],
  ])('maps %s to %s', (input, expected) => {
    // Act
    const result = gradeWord(input);

    // Assert
    expect(result).toBe(expected);
  });
});

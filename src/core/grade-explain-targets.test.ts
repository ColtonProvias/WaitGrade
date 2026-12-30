import {describe, expect, it} from 'vitest';
import type {DisplayGrade, DistanceTier} from './types.js';
import {nextGradeFor, tierBandText} from './grade-explain-targets.js';

describe('nextGradeFor', () => {
  it.each<
    [
      DisplayGrade,
      DistanceTier,
      boolean,
      DisplayGrade | null,
      boolean,
      number | null,
    ]
  >([
    ['—', 'Urban', false, 'D', false, 15],
    ['F', 'Urban', false, 'D', false, 15],
    ['F', 'Urban', true, 'D', true, 15],
    ['D', 'Urban', false, 'C', false, 10],
    ['C', 'Urban', false, 'B', false, 7],
    ['B', 'Urban', false, 'A', false, 4],
    ['A', 'Urban', false, 'A', true, 4],
    ['A', 'Urban', true, null, false, null],
    ['A', 'Regional', false, 'A', true, 8],
    ['A', 'Regional', true, null, false, null],
    ['A', 'Inter-City', false, null, false, null],
    ['A', 'Long-Distance', false, null, false, null],
    ['B', 'Inter-City', false, 'A', false, 15],
    ['F', 'Long-Distance', false, 'D', false, 180],
  ])(
    'maps %s (%s, is247=%s) to nextGrade=%s nextIs247=%s maxHEff=%s',
    (grade, tier, is247, nextGrade, nextIs247, nextTargetMaxHEff) => {
      // Act
      const result = nextGradeFor(grade, tier, is247);

      // Assert
      expect(result).toEqual({nextGrade, nextIs247, nextTargetMaxHEff});
    },
  );

  it('returns null target for unrecognized grade strings', () => {
    // Arrange
    const invalid = 'X' as DisplayGrade;

    // Act
    const result = nextGradeFor(invalid, 'Urban', false);

    // Assert
    expect(result).toEqual({
      nextGrade: null,
      nextIs247: false,
      nextTargetMaxHEff: null,
    });
  });

  it('defaults is247 to false when omitted', () => {
    // Act
    const result = nextGradeFor('A', 'Urban');

    // Assert
    expect(result).toEqual({
      nextGrade: 'A',
      nextIs247: true,
      nextTargetMaxHEff: 4,
    });
  });
});

describe('tierBandText', () => {
  it('formats upper bound for grade A on Urban', () => {
    // Act
    const band = tierBandText('A', 'Urban');

    // Assert
    expect(band).toEqual({label: '≤ 4 min', upperBound: 4});
  });

  it.each<[DisplayGrade, string, number]>([
    ['B', '> 4–7 min', 7],
    ['C', '> 7–10 min', 10],
    ['D', '> 10–15 min', 15],
  ])(
    'formats intermediate range for Urban grade %s',
    (grade, label, upperBound) => {
      // Act
      const band = tierBandText(grade, 'Urban');

      // Assert
      expect(band).toEqual({label, upperBound});
    },
  );

  it('formats open-ended range above D cutoff for F and no-service grades', () => {
    // Act
    const fBand = tierBandText('F', 'Regional');
    const dashBand = tierBandText('—', 'Regional');

    // Assert
    expect(fBand).toEqual({label: '> 30 min', upperBound: null});
    expect(dashBand).toEqual({label: '> 30 min', upperBound: null});
  });
});

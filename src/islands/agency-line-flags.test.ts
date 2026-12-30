import {describe, expect, it} from 'vitest';
import type {AgencyLineSummary} from '../core/types.js';
import {buildLineFlags, lineDisplayTitle} from './agency-line-flags.js';

function makeLine(
  overrides: Partial<AgencyLineSummary> = {},
): AgencyLineSummary {
  return {
    entityId: '0000000001001000000000001g',
    lineSlug: 'red-line',
    shortName: 'Red Line',
    longName: 'Millbrae – Richmond',
    color: 'E11B22',
    textColor: 'FFFFFF',
    mode: 'METRO',
    sortRank: 1,
    tier: 'Urban',
    routeLengthKm: 24,
    tierDistanceKm: 12,
    stopCount: 12,
    regularStopCount: 12,
    excludedStopCount: 0,
    partWeekStopCount: 0,
    hubsWdGrade: 'B',
    hubsWeGrade: 'B',
    hubsWdHEff: 8,
    hubsWeHEff: 10,
    floorWdGrade: 'B',
    floorWeGrade: 'B',
    floorWdHEff: 10,
    floorWeHEff: 12,
    equitySpread: 0,
    peakMiddaySkew: 1.0,
    peakWdGrade: 'B',
    middayWdGrade: 'B',
    isWeekendCliff: false,
    isPartWeek: false,
    ...overrides,
  };
}

describe('lineDisplayTitle', () => {
  it('returns shortName when longName is absent or matches shortName case-insensitively', () => {
    // Arrange
    const noLong = makeLine({shortName: 'Blue', longName: undefined});
    const sameLong = makeLine({shortName: 'Green', longName: 'green'});

    // Act / Assert
    expect(lineDisplayTitle(noLong)).toBe('Blue');
    expect(lineDisplayTitle(sameLong)).toBe('Green');
  });

  it('prefers longName for short route codes and bullets', () => {
    // Arrange
    const shortCode = makeLine({shortName: 'F', longName: 'Market & Wharves'});
    const fourChar = makeLine({shortName: 'N-JD', longName: 'N Judah'});

    // Act / Assert
    expect(lineDisplayTitle(shortCode)).toBe('Market & Wharves');
    expect(lineDisplayTitle(fourChar)).toBe('N Judah');
  });

  it('joins distinct short and long names with a middle dot', () => {
    // Arrange
    const line = makeLine({
      shortName: 'Red Line',
      longName: 'Millbrae – Richmond',
    });

    // Act
    const title = lineDisplayTitle(line);

    // Assert
    expect(title).toBe('Red Line · Millbrae – Richmond');
  });
});

describe('buildLineFlags', () => {
  it('returns no flags for a healthy, balanced all-week line', () => {
    // Arrange
    const line = makeLine();

    // Act
    const flags = buildLineFlags(line);

    // Assert
    expect(flags).toEqual([]);
  });

  it('emits hubs Weekend Cliff when hubs drop two or more grades', () => {
    // Arrange
    const line = makeLine({
      isWeekendCliff: true,
      hubsWdGrade: 'B',
      hubsWeGrade: 'F',
    });

    // Act
    const flags = buildLineFlags(line);

    // Assert
    expect(flags).toEqual([{tone: 'cliff', text: 'Weekend Cliff · B→F'}]);
  });

  it('emits floor Weekend Cliff when only the line floor has a cliff', () => {
    // Arrange
    const line = makeLine({
      isWeekendCliff: true,
      hubsWdGrade: 'B',
      hubsWeGrade: 'C',
      floorWdGrade: 'B',
      floorWeGrade: 'F',
    });

    // Act
    const flags = buildLineFlags(line);

    // Assert
    expect(flags).toEqual([{tone: 'cliff', text: 'Weekend Cliff · Floor B→F'}]);
  });

  it('emits weekday Equity Spread when weekday gap >= weekend gap', () => {
    // Arrange
    const line = makeLine({
      equitySpread: 2,
      hubsWdGrade: 'A',
      floorWdGrade: 'C',
      hubsWeGrade: 'B',
      floorWeGrade: 'C',
    });

    // Act
    const flags = buildLineFlags(line);

    // Assert
    expect(flags).toEqual([{tone: 'spread', text: 'Equity Spread · A→C'}]);
  });

  it('emits Weekend Spread when weekend gap exceeds weekday gap', () => {
    // Arrange
    const line = makeLine({
      equitySpread: 2,
      hubsWdGrade: 'B',
      floorWdGrade: 'B',
      hubsWeGrade: 'B',
      floorWeGrade: 'D',
    });

    // Act
    const flags = buildLineFlags(line);

    // Assert
    expect(flags).toEqual([{tone: 'spread', text: 'Weekend Spread · B→D'}]);
  });

  it('labels weekends-only, no-weekend-service, and partial-week stop counts', () => {
    // Arrange
    const weekendsOnly = makeLine({
      isPartWeek: true,
      hubsWdGrade: '—',
      hubsWeGrade: 'C',
    });
    const noWeekend = makeLine({
      isPartWeek: true,
      hubsWdGrade: 'B',
      floorWeGrade: '—',
    });
    const partial = makeLine({
      isPartWeek: true,
      partWeekStopCount: 4,
    });

    // Act / Assert
    expect(buildLineFlags(weekendsOnly)).toEqual([
      {tone: 'partweek', text: 'Weekends only'},
    ]);
    expect(buildLineFlags(noWeekend)).toEqual([
      {tone: 'partweek', text: 'No Weekend service'},
    ]);
    expect(buildLineFlags(partial)).toEqual([
      {tone: 'partweek', text: 'Part-week (4)'},
    ]);
  });
});

import {describe, expect, it} from 'vitest';

import {
  buildAgencyLinesCsv,
  buildCsv,
  buildLineStopsCsv,
  buildStationBoardCsv,
  buildStationDirectoryCsv,
  escapeCsvCell,
  formatGradeFilenamePart,
} from '../src/core/export.js';
import type {
  AgencyReportSnapshot,
  LineReportSnapshot,
} from '../src/core/types.js';

describe('CSV and embed export helpers', () => {
  it('escapes commas, embedded quotes, newlines, and nullish values per RFC 4180', () => {
    expect(escapeCsvCell('Millbrae')).toBe('Millbrae');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(-3.5)).toBe('-3.5');
    expect(escapeCsvCell('—')).toBe('—');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell('New York, NY')).toBe('"New York, NY"');
    expect(escapeCsvCell('She said "Hi"')).toBe('"She said ""Hi"""');
    expect(escapeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
  });

  it('neutralizes spreadsheet formula prefixes on strings without mutating numbers', () => {
    expect(escapeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-foo')).toBe("'-foo");
    expect(escapeCsvCell('-1+2')).toBe("'-1+2");
    expect(escapeCsvCell(-3.5)).toBe('-3.5');
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell('=HYPERLINK("a","b")')).toBe(
      '"\'=HYPERLINK(""a"",""b"")"',
    );
    expect(escapeCsvCell('\t=CMD()')).toBe("'\t=CMD()");
  });

  it('serializes BOM-prefixed header and body rows with trailing newline and Unicode text', () => {
    const csv = buildCsv(
      ['Station', 'Code', 'Grade', 'Headway'],
      [
        ['SF 4th & King', 'USSFO-4THK', 'B', 11.4],
        ['Montréal', 'CAMTL-BER', 'A', 5.2],
        ['Newark, NJ', 'USNWK-NWK', '—', null],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe(
      '\uFEFFStation,Code,Grade,Headway\n' +
        'SF 4th & King,USSFO-4THK,B,11.4\n' +
        'Montréal,CAMTL-BER,A,5.2\n' +
        '"Newark, NJ",USNWK-NWK,—,\n',
    );
  });

  it('builds enriched CSVs for directory and station board exports', () => {
    const dirCsv = buildStationDirectoryCsv([
      {
        code: 'CTB',
        slug: 'usbrl-ctburlingame',
        name: 'Burlingame',
        city: 'Burlingame',
        location: 'Burlingame, CA',
        region: 'bay-area',
        wdGrade: 'C',
        weGrade: 'C',
        services: ['Caltrain'],
        modes: ['RAIL'],
        destinationCount: 25,
        weekdayTrips: 90,
      },
    ]);
    const [dirHdr, dirRow] = dirCsv.trim().split('\n');
    expect(dirHdr).toContain('Slug');
    expect(dirHdr).toContain('WD_Grade');
    expect(dirHdr).toContain('WE_Grade');
    expect(dirHdr).toContain('URL');
    expect(dirRow).toContain('usbrl-ctburlingame');
    expect(dirRow).toContain(
      'https://waitgrade.org/station/usbrl-ctburlingame',
    );

    const boardCsv = buildStationBoardCsv(
      {
        code: 'CTB',
        name: 'Burlingame',
        sampleDates: {Caltrain: '2026-12-09'},
      },
      [
        {
          destSlug: 'ussjc-snv',
          destName: 'Sunnyvale',
          distanceKm: 34.5,
          tier: 'Regional',
          durMin: 35,
          operator: 'Caltrain',
          mode: 'RAIL',
          routeLabel: 'Local',
          wdGrade: 'B',
          wdHEff: 18.2,
          weGrade: 'C',
          weHEff: 30.0,
          satHEff: 30.0,
          sunHEff: 30.0,
          wdCount: 50,
          weCount: 36,
          directWdGrade: 'B',
          isPartWeek: false,
        },
      ],
      'usbrl-ctburlingame',
    );
    const [boardHdr, boardRow] = boardCsv.trim().split('\n');
    for (const col of [
      'Sat_HEff_min',
      'Sun_HEff_min',
      'WD_Count',
      'WE_Count',
      'Direct_WD_Grade',
      'Snapshot_Date',
    ]) {
      expect(boardHdr).toContain(col);
    }
    expect(boardRow).toContain('Caltrain: 2026-12-09');
  });

  it('builds agency lines CSV and line stops CSV with formula neutralization and null handling', () => {
    const agencyReport: AgencyReportSnapshot = {
      entityId: '0000000001001000000000000w',
      feedId: 'caltrain',
      name: 'Caltrain',
      agencyName: 'Caltrain',
      region: 'bay-area',
      mode: 'RAIL',
      modes: ['RAIL'],
      feedKind: 'gtfs-static-regular',
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      stationCount: 31,
      lineCount: 2,
      weekendCliffCount: 1,
      equitySpreadCount: 1,
      medianHubsWdGrade: 'D',
      medianHubsWdHEff: 23.9,
      medianHubsWeGrade: 'F',
      medianHubsWeHEff: 31.7,
      medianFloorWdGrade: 'F',
      medianFloorWdHEff: 182.0,
      medianFloorWeGrade: '—',
      medianFloorWeHEff: null,
      stationDistribution: {A: 0, B: 0, C: 0, D: 18, F: 11, dash: 2},
      lines: [
        {
          entityId: '0000000001001000000000001g',
          lineSlug: 'mainline',
          shortName: 'Mainline',
          longName: '=HYPERLINK("https://evil.example","Main")',
          color: '#E31837',
          textColor: '#FFFFFF',
          mode: 'RAIL',
          sortRank: 1,
          tier: 'Regional',
          routeLengthKm: 77.4,
          tierDistanceKm: 38.7,
          stopCount: 31,
          regularStopCount: 29,
          excludedStopCount: 2,
          partWeekStopCount: 3,
          hubsWdGrade: 'D',
          hubsWdHEff: 23.9,
          hubsWeGrade: 'F',
          hubsWeHEff: 31.7,
          floorWdGrade: 'F',
          floorWdHEff: 182.0,
          floorWeGrade: '—',
          floorWeHEff: null,
          floorStopName: 'Gilroy',
          floorStopSlug: 'ussjc-gilroy',
          equitySpread: 1,
          peakMiddaySkew: 1.65,
          peakWdGrade: 'B',
          middayWdGrade: 'F',
          isWeekendCliff: true,
          isPartWeek: true,
        },
        {
          entityId: '0000000001001000000000001m',
          lineSlug: 'shuttle',
          shortName: 'Shuttle',
          color: '#005EA5',
          mode: 'RAIL',
          sortRank: 2,
          tier: 'Urban',
          routeLengthKm: 12.0,
          tierDistanceKm: 6.0,
          stopCount: 4,
          regularStopCount: 4,
          excludedStopCount: 0,
          partWeekStopCount: 0,
          hubsWdGrade: 'C',
          hubsWdHEff: 10.0,
          hubsWeGrade: 'C',
          hubsWeHEff: 10.0,
          floorWdGrade: 'C',
          floorWdHEff: 10.0,
          floorWeGrade: 'C',
          floorWeHEff: 10.0,
          equitySpread: 0,
          peakMiddaySkew: null,
          peakWdGrade: 'C',
          middayWdGrade: 'C',
          isWeekendCliff: false,
          isPartWeek: false,
        },
      ],
    };

    const agencyCsv = buildAgencyLinesCsv(agencyReport);
    expect(agencyCsv.startsWith('\uFEFF')).toBe(true);
    const agencyLines = agencyCsv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\n');
    expect(agencyLines).toHaveLength(3);
    expect(agencyLines[0]).toContain('Line_Slug');
    expect(agencyLines[0]).toContain('Part_Week_Stops');
    expect(agencyLines[0]).toContain('Peak_Midday_Skew');
    expect(agencyLines[1]).toContain(
      '"\'=HYPERLINK(""https://evil.example"",""Main"")"',
    );
    expect(agencyLines[1]).toContain(
      'https://waitgrade.org/line/0000000001001000000000001g',
    );
    expect(agencyLines[1]).toContain(',1.65,B,F,Yes,Yes,');
    expect(agencyLines[2]).toContain(',0,,C,C,No,No,');

    const filteredCsv = buildAgencyLinesCsv(
      agencyReport,
      'https://waitgrade.org',
      [agencyReport.lines[1]],
    );
    expect(filteredCsv.trim().split('\n')).toHaveLength(2);

    const lineReport: LineReportSnapshot = {
      entityId: '0000000001001000000000001g',
      agencyEntityId: '0000000001001000000000000w',
      feedId: 'caltrain',
      name: 'Caltrain',
      agencyName: 'Caltrain',
      region: 'bay-area',
      lineSlug: 'mainline',
      shortName: 'Mainline',
      color: '#E31837',
      mode: 'RAIL',
      feedKind: 'gtfs-static-regular',
      dates: agencyReport.dates,
      tier: 'Regional',
      routeLengthKm: 77.4,
      tierDistanceKm: 38.7,
      stopCount: 2,
      regularStopCount: 1,
      excludedStopCount: 1,
      wdExcludedStopCount: 1,
      partWeekStopCount: 1,
      hubsWdGrade: 'D',
      hubsWdHEff: 23.9,
      hubsWeGrade: 'F',
      hubsWeHEff: 31.7,
      floorWdGrade: 'D',
      floorWdHEff: 23.9,
      floorWeGrade: 'F',
      floorWeHEff: 31.7,
      equitySpread: 0,
      peakMiddaySkew: 1.5,
      peakWdGrade: 'B',
      middayWdGrade: 'F',
      isWeekendCliff: false,
      stationDistribution: {A: 0, B: 0, C: 0, D: 1, F: 0, dash: 1},
      directions: [],
      stops: [
        {
          order: 0,
          stopSlug: 'ussfo-sf',
          stopName: '+San Francisco',
          stopCode: 'SFK',
          wdGrade: 'D',
          wdHEff: 23.9,
          weGrade: 'F',
          weHEff: 31.7,
          satGrade: 'F',
          satHEff: 31.7,
          sunGrade: 'F',
          sunHEff: 31.7,
          wdTripsDirA: 52,
          wdTripsDirB: 52,
          weTrips: 36,
          satTrips: 36,
          sunTrips: 36,
          directionRule: 'primary',
          isTerminus: true,
          isMajorHub: true,
          isFloorStop: false,
          excludedFromFloor: false,
          excludedFromWdFloor: false,
          isPartWeek: false,
          isWeekendCliff: false,
        },
        {
          order: 1,
          stopSlug: 'ussfo-bway',
          stopName: 'Broadway',
          wdGrade: '—',
          wdHEff: null,
          weGrade: 'F',
          weHEff: 34.9,
          satGrade: 'F',
          satHEff: 34.9,
          sunGrade: 'F',
          sunHEff: 34.9,
          wdTripsDirA: 0,
          wdTripsDirB: 0,
          weTrips: 33,
          satTrips: 33,
          sunTrips: 33,
          directionRule: 'worse',
          isTerminus: false,
          isMajorHub: false,
          isFloorStop: false,
          excludedFromFloor: false,
          excludedFromWdFloor: true,
          isPartWeek: true,
          isWeekendCliff: false,
        },
      ],
    };

    const lineCsv = buildLineStopsCsv(lineReport);
    const lineRows = lineCsv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\n');
    expect(lineRows).toHaveLength(3);
    const hdrCount = lineRows[0].split(',').length;
    expect(lineRows[1].split(',').length).toBe(hdrCount);
    expect(lineRows[2].split(',').length).toBe(hdrCount);
    expect(lineRows[1]).toContain("'+San Francisco");
    expect(lineRows[1]).toContain('https://waitgrade.org/station/ussfo-sf');
    expect(lineRows[2]).toContain('https://waitgrade.org/station/ussfo-bway');
    expect(lineRows[2]).toContain(',—,,F,34.9,');
  });

  it.each<[string, boolean, string]>([
    ['A', true, 'A-247'],
    ['A', false, 'A'],
    ['—', false, 'none'],
    ['—', true, 'none'],
  ])(
    'formats grade filename part for (%s, is247=%s) as %s',
    (grade, is247, expected) => {
      // Act
      const result = formatGradeFilenamePart(grade, is247);

      // Assert
      expect(result).toBe(expected);
    },
  );
});

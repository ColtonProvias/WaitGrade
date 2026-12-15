import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  buildCsv,
  buildStationBoardCsv,
  buildStationDirectoryCsv,
  buildTripCsv,
  escapeCsvCell,
  escapeHtmlAttr,
  escapeMarkdownAlt,
  escapeMarkdownUrl,
  formatGradeFilenamePart,
  triggerFileDownload,
} from '../src/core/export.js';
import {
  WEEKDAY_PERIOD_WINDOWS,
  WEEKEND_PERIOD_WINDOWS,
} from '../src/core/headway.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
        ['Montréal', 'CAMTL-BER', 'A★', 5.2],
        ['Newark, NJ', 'USNWK-NWK', '—', null],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe(
      '\uFEFFStation,Code,Grade,Headway\n' +
        'SF 4th & King,USSFO-4THK,B,11.4\n' +
        'Montréal,CAMTL-BER,A★,5.2\n' +
        '"Newark, NJ",USNWK-NWK,—,\n',
    );
  });

  it('escapes HTML attributes, Markdown alt/URL text, and grade filenames', () => {
    expect(escapeHtmlAttr('A & B "quoted" <tag> \'ok\'')).toBe(
      'A &amp; B &quot;quoted&quot; &lt;tag&gt; &#39;ok&#39;',
    );
    expect(escapeMarkdownAlt('Line [1]\nLine \\2')).toBe(
      'Line \\[1\\] Line \\\\2',
    );
    expect(escapeMarkdownUrl('https://waitgrade.org/a (b) c')).toBe(
      'https://waitgrade.org/a%20%28b%29%20c',
    );
    expect(formatGradeFilenamePart('A★')).toBe('A-247');
    expect(formatGradeFilenamePart('F★')).toBe('F-247');
    expect(formatGradeFilenamePart('—')).toBe('none');
  });

  it('defers URL.revokeObjectURL by 1000ms after triggerFileDownload', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const anchor = {href: '', download: '', click};
    const createElement = vi.fn(() => anchor);
    const createObjectURL = vi.fn(() => 'blob:waitgrade-test');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });
    vi.stubGlobal('document', {
      createElement,
      body: {appendChild, removeChild},
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    triggerFileDownload('a,b\n', 'test.csv', 'text/csv');
    expect(click).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe('test.csv');
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:waitgrade-test');
  });

  it('builds enriched CSVs for directory, station board, and trip exports', () => {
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

    const tripCsv = buildTripCsv({
      originSlug: 'usbrl-ctburlingame',
      originName: 'Burlingame',
      destSlug: 'ussjc-snv',
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      tier: 'Regional',
      modes: ['RAIL'],
      operators: ['Caltrain'],
      fastestDurMin: 35,
      medianDurMin: 38,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      specVersion: '0.3',
      activeTier: {
        name: 'Combined',
        summary: {
          weekdayGrade: 'B',
          weekdayHEff: 18.2,
          weekendGrade: 'C',
          weekendHEff: 30.0,
          directWeekdayGrade: 'B',
          directWeekdayHEff: 18.2,
        },
        weekday: {countRaw: 50},
        saturday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
        sunday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
        weekdayPeriods: {
          amPeak: {hEff: 15, grade: 'B', count: 12},
          midday: {hEff: 20, grade: 'C', count: 14},
          pmPeak: {hEff: 15, grade: 'B', count: 12},
          evening: {hEff: 30, grade: 'C', count: 12},
        },
      },
      weekendPeriods: {
        saturday: {
          morning: {hEff: 25, grade: 'C', count: 6},
          midday: {hEff: 30, grade: 'C', count: 20},
          evening: {hEff: 45, grade: 'D', count: 8},
        },
        sunday: {
          morning: {hEff: 28, grade: 'C', count: 6},
          midday: {hEff: 30, grade: 'C', count: 20},
          evening: {hEff: 45, grade: 'D', count: 8},
        },
      },
    });
    const [tripHdr, tripRow] = tripCsv.trim().split('\n');
    expect(tripHdr).toContain('WD_Evening_HEff');
    expect(tripHdr).toContain('Sat_Morning_Grade');
    expect(tripHdr).toContain('Sat_Morning_HEff');
    expect(tripHdr).toContain('Sat_Evening_Grade');
    expect(tripHdr).toContain('Sun_Morning_Grade');
    expect(tripHdr).toContain('Sun_Morning_HEff');
    expect(tripHdr.split(',').length).toBe(tripRow.split(',').length);
    expect(tripRow).toContain('Burlingame');
    expect(tripRow).toContain('Sunnyvale');
  });

  it('enforces exhaustive 1:1 buildTripCsv period-key parity with headway windows', () => {
    const weekdayCsvPrefixByKey: Record<
      keyof typeof WEEKDAY_PERIOD_WINDOWS,
      string
    > = {
      amPeak: 'WD_AM_Peak',
      midday: 'WD_Midday',
      pmPeak: 'WD_PM_Peak',
      evening: 'WD_Evening',
    };
    const weekendCsvStemByKey: Record<
      keyof typeof WEEKEND_PERIOD_WINDOWS,
      string
    > = {
      morning: 'Morning',
      midday: 'Daytime',
      evening: 'Evening',
    };

    const weekdayKeys = Object.keys(WEEKDAY_PERIOD_WINDOWS) as Array<
      keyof typeof WEEKDAY_PERIOD_WINDOWS
    >;
    const weekendKeys = Object.keys(WEEKEND_PERIOD_WINDOWS) as Array<
      keyof typeof WEEKEND_PERIOD_WINDOWS
    >;
    expect([...weekdayKeys].sort()).toEqual(
      Object.keys(weekdayCsvPrefixByKey).sort(),
    );
    expect([...weekendKeys].sort()).toEqual(
      Object.keys(weekendCsvStemByKey).sort(),
    );

    const weekdayPeriods: Record<
      keyof typeof WEEKDAY_PERIOD_WINDOWS,
      {hEff: number | null; grade: string; count: number}
    > = {
      amPeak: {hEff: 12.1, grade: 'B', count: 12},
      midday: {hEff: 20.2, grade: 'C', count: 14},
      pmPeak: {hEff: 14.3, grade: 'B★', count: 10},
      evening: {hEff: 31.4, grade: 'D', count: 8},
    };
    const weekendPeriods: Record<
      'saturday' | 'sunday',
      Record<
        keyof typeof WEEKEND_PERIOD_WINDOWS,
        {hEff: number | null; grade: string; count: number}
      >
    > = {
      saturday: {
        morning: {hEff: 21.5, grade: 'C', count: 6},
        midday: {hEff: 29.6, grade: 'C', count: 20},
        evening: {hEff: 44.7, grade: 'D', count: 8},
      },
      sunday: {
        morning: {hEff: 22.8, grade: 'C', count: 5},
        midday: {hEff: 33.9, grade: 'D', count: 16},
        evening: {hEff: null, grade: '—', count: 0},
      },
    };

    const csv = buildTripCsv({
      originSlug: 'usbrl-ctburlingame',
      originName: 'Burlingame',
      destSlug: 'ussjc-snv',
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      tier: 'Regional',
      modes: ['RAIL'],
      operators: ['Caltrain'],
      fastestDurMin: 35,
      medianDurMin: 38,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      specVersion: '0.3',
      activeTier: {
        name: 'Combined',
        summary: {
          weekdayGrade: 'B',
          weekdayHEff: 18.2,
          weekendGrade: 'C',
          weekendHEff: 30.0,
          directWeekdayGrade: 'B',
          directWeekdayHEff: 18.2,
        },
        weekday: {countRaw: 50},
        saturday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
        sunday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
        weekdayPeriods,
      },
      weekendPeriods,
    });

    const [hdrLine, rowLine] = csv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\n');
    const headers = hdrLine.split(',');
    const cells = rowLine.split(',');
    expect(headers.length).toBe(cells.length);
    expect(new Set(headers).size).toBe(headers.length);

    const byHeader = new Map(headers.map((h, i) => [h, cells[i]]));
    const expectedPeriodCols = new Set<string>();

    for (const key of weekdayKeys) {
      const prefix = weekdayCsvPrefixByKey[key];
      const gradeCol = `${prefix}_Grade`;
      const heffCol = `${prefix}_HEff`;
      expectedPeriodCols.add(gradeCol);
      expectedPeriodCols.add(heffCol);
      const w = weekdayPeriods[key];
      expect(byHeader.get(gradeCol)).toBe(w.grade);
      expect(byHeader.get(heffCol)).toBe(
        w.hEff !== null ? w.hEff.toFixed(1) : '',
      );
    }

    for (const [dayPrefix, dayPeriods] of [
      ['Sat', weekendPeriods.saturday],
      ['Sun', weekendPeriods.sunday],
    ] as const) {
      for (const key of weekendKeys) {
        const stem = weekendCsvStemByKey[key];
        const gradeCol = `${dayPrefix}_${stem}_Grade`;
        const heffCol = `${dayPrefix}_${stem}_HEff`;
        expectedPeriodCols.add(gradeCol);
        expectedPeriodCols.add(heffCol);
        const w = dayPeriods[key];
        expect(byHeader.get(gradeCol)).toBe(w.grade);
        expect(byHeader.get(heffCol)).toBe(
          w.hEff !== null ? w.hEff.toFixed(1) : '',
        );
      }
    }

    const actualPeriodCols = headers.filter((h) =>
      /^(WD|Sat|Sun)_(?!Grade$|HEff_min$|Count$).+_(Grade|HEff)$/.test(h),
    );
    expect(actualPeriodCols.sort()).toEqual([...expectedPeriodCols].sort());

    const withoutWeekdayPeriods = buildTripCsv({
      originSlug: 'usbrl-ctburlingame',
      originName: 'Burlingame',
      destSlug: 'ussjc-snv',
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      tier: 'Regional',
      modes: ['RAIL'],
      operators: ['Caltrain'],
      fastestDurMin: 35,
      medianDurMin: 38,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      specVersion: '0.3',
      activeTier: {
        name: 'Combined',
        summary: {
          weekdayGrade: 'B',
          weekdayHEff: 18.2,
          weekendGrade: 'C',
          weekendHEff: 30.0,
          directWeekdayGrade: 'B',
          directWeekdayHEff: 18.2,
        },
        weekday: {countRaw: 50},
        saturday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
        sunday: {displayGrade: 'C', hEff: 30.0, countRaw: 36},
      },
      weekendPeriods,
    });
    const [optHdrLine, optRowLine] = withoutWeekdayPeriods
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\n');
    const optHeaders = optHdrLine.split(',');
    const optCells = optRowLine.split(',');
    const optByHeader = new Map(optHeaders.map((h, i) => [h, optCells[i]]));
    for (const key of weekdayKeys) {
      const prefix = weekdayCsvPrefixByKey[key];
      expect(optByHeader.get(`${prefix}_Grade`)).toBe('');
      expect(optByHeader.get(`${prefix}_HEff`)).toBe('');
    }
  });
});

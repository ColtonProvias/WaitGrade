import {describe, expect, it} from 'vitest';
import {MINUTES_PER_DAY} from '../src/core/constants.js';
import type {
  DisplayGrade,
  GradeLetter,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  StationHubSnapshot,
  TripSnapshot,
  WeekdayPeriodBreakdown,
} from '../src/core/types.js';
import {
  CANVAS_BG,
  OgCanvas,
  type Rgb,
  drawScheduleTickBar,
  parseHexRgb,
  truncateToWidth,
} from '../src/design-system/og-card-draw.js';
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  getFallbackOgPng,
  renderDefaultOgPng,
  renderMissingOgPng,
  renderStationOgPng,
  renderTripOgPng,
} from '../src/design-system/og-png.js';
import {GRADE_META} from '../src/design-system/tokens.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readPngHeader(bytes: Uint8Array): {width: number; height: number} {
  expect(bytes.length).toBeGreaterThan(64);
  expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_MAGIC);
  const ihdrType = String.fromCharCode(
    bytes[12],
    bytes[13],
    bytes[14],
    bytes[15],
  );
  expect(ihdrType).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function makePeriods(
  grade: 'A' | 'F' | '—',
  hEff: number | null,
): WeekdayPeriodBreakdown {
  const baseGrade: DisplayGrade = grade;
  const win = {
    hEff,
    count: hEff === null ? 0 : 20,
    grade: baseGrade,
  };
  return {
    amPeak: {...win},
    midday: {...win},
    pmPeak: {...win},
    evening: {...win},
  };
}

function makeTier(
  grade: 'A' | 'F' | '—',
  hEff: number | null,
  is247 = grade !== '—',
): ServiceTierEvaluation {
  const letter: GradeLetter = grade === 'A' ? 'A' : 'F';
  const wdDay: OdDayEvaluation = {
    countRaw: hEff === null ? 0 : 120,
    countActive: hEff === null ? 0 : 120,
    tFastMin: 18,
    wMin: 1062,
    mMin: 378,
    hEff,
    sumSqMin2: null,
    grade: letter,
    displayGrade: grade,
    is247,
    maxRawGapMin: is247 ? 20 : 120,
    excisedWindow: null,
    minDurMin: 18,
    medianDurMin: 20,
    directKept: hEff === null ? 0 : 120,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440: hEff === null ? [] : [360, 420, 480, 540, 600, 1200],
  };
  const summary: OdSummary = {
    weekdayGrade: grade,
    weekdayHEff: hEff,
    weekendGrade: grade,
    weekendHEff: hEff,
    directWeekdayGrade: grade,
    directWeekdayHEff: hEff,
    directWeekendGrade: grade,
    directWeekendHEff: hEff,
    is247Weekday: is247,
    is247Weekend: is247,
    condenseDaily: grade !== '—',
  };
  return {
    name: 'Combined',
    slug: 'combined',
    tagline: 'Test corridor',
    summary,
    weekday: wdDay,
    saturday: wdDay,
    sunday: wdDay,
    weekdayPeriods: makePeriods(grade, hEff),
  };
}

function makeTrip(
  wdGrade: 'A' | 'F' | '—',
  wdHEff: number | null,
  weGrade?: 'A' | 'F' | '—',
  weHEff?: number | null,
  wd247 = wdGrade !== '—',
  we247 = weGrade !== undefined && weGrade !== '—',
): TripSnapshot {
  const tier = makeTier(wdGrade, wdHEff, wd247);
  if (weGrade !== undefined) {
    tier.summary.weekendGrade = weGrade;
    tier.summary.weekendHEff = weHEff ?? null;
    tier.summary.is247Weekend = we247;
    tier.summary.condenseDaily =
      wdGrade === weGrade && wd247 === we247 && wdGrade !== '—';
  }
  return {
    originCode: 'USNYC-TSQ',
    originSlug: 'usnyc-tsq',
    originName: 'Times Sq–42 St',
    destCode: 'USNYC-USQ',
    destSlug: 'usnyc-usq',
    destName: '14 St–Union Sq',
    distanceKm: 3.1,
    distanceSource: '1.2x_haversine',
    tier: 'Urban',
    modes: ['METRO'],
    operators: ['NYC Subway'],
    fastestDurMin: 6,
    medianDurMin: 7,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'GTFS',
    combined: tier,
    tiers: [],
    directOnlySummary: tier.summary,
  };
}

function makeStation(grade: 'A' | 'F' | '—'): StationHubSnapshot {
  return {
    code: 'USWAS-WAS',
    slug: 'uswas-was',
    name: 'Washington Union Station',
    city: 'Washington',
    citySlug: 'washington',
    location: 'Washington, DC',
    services: [
      {slug: 'wmata-rail', name: 'WMATA Metrorail', mode: 'METRO'},
      {slug: 'marc', name: 'MARC', mode: 'RAIL'},
    ],
    sampleDates: {'WMATA Metrorail': '2026-12-09'},
    bestByTier: {
      Urban: {
        route: 'Red Line',
        destination: 'Metro Center',
        mode: 'METRO',
        wdGrade: grade,
        wdHEff: grade === 'A' ? 4.5 : grade === 'F' ? 28 : null,
        weGrade: grade,
        weHEff: grade === 'A' ? 6.0 : grade === 'F' ? 29 : null,
      },
      Regional: {
        route: 'Penn Line',
        destination: 'Baltimore Penn Station',
        mode: 'RAIL',
        wdGrade: 'F',
        wdHEff: 44.0,
        weGrade: '—',
        weHEff: null,
      },
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations: [],
  };
}

describe('PNG OpenGraph card renderer', () => {
  it('renders a valid 1200x630 PNG for the site default card', () => {
    const png = renderDefaultOgPng();
    const hdr = readPngHeader(png);
    expect(hdr.width).toBe(OG_IMAGE_WIDTH);
    expect(hdr.height).toBe(OG_IMAGE_HEIGHT);
  });

  it('renders valid 1200x630 PNG trip cards across A (24/7), F (24/7), and — no-service states', () => {
    for (const [wd, wdH, we, weH] of [
      ['A', 3.4, 'A', 4.1],
      ['F', 26.2, '—', null],
      ['—', null, 'F', 45.0],
    ] as const) {
      const png = renderTripOgPng(makeTrip(wd, wdH, we, weH));
      const hdr = readPngHeader(png);
      expect(hdr.width).toBe(1200);
      expect(hdr.height).toBe(630);
    }
  });

  it('renders valid 1200x630 PNG station cards and missing-resource fallback cards', () => {
    for (const g of ['A', 'F', '—'] as const) {
      const stPng = renderStationOgPng(makeStation(g));
      expect(readPngHeader(stPng)).toEqual({width: 1200, height: 630});
    }
    const missingPng = renderMissingOgPng(
      'Not indexed in fixed-route schedule feeds',
    );
    expect(readPngHeader(missingPng)).toEqual({width: 1200, height: 630});
  });

  it('renders tier-specific trip PNGs when selectedTier differs from combined while keeping default output unchanged', () => {
    const trip = makeTrip('A', 3.4, 'A', 4.1);
    const kodamaBase = makeTier('F', 41.6);
    const kodama: ServiceTierEvaluation = {
      ...kodamaBase,
      slug: 'kodama',
      name: 'Kodama',
      tagline: 'Budget · all stops',
      summary: {
        ...kodamaBase.summary,
        weekdayGrade: 'C',
        weekdayHEff: 41.6,
        weekendGrade: 'C',
        weekendHEff: 41.6,
        is247Weekday: false,
        is247Weekend: false,
        condenseDaily: true,
      },
      weekday: {...kodamaBase.weekday, minDurMin: 230, displayGrade: 'C'},
      saturday: {...kodamaBase.saturday, minDurMin: 230, displayGrade: 'C'},
      sunday: {...kodamaBase.sunday, minDurMin: 230, displayGrade: 'C'},
    };
    const splitBase = makeTier('F', 28.0);
    const splitTier: ServiceTierEvaluation = {
      ...splitBase,
      slug: 'local',
      name: 'Local',
      tagline: 'All stops',
      summary: {
        ...splitBase.summary,
        weekdayGrade: 'B',
        weekdayHEff: 12.0,
        weekendGrade: 'D',
        weekendHEff: 26.0,
        condenseDaily: false,
      },
    };
    trip.tiers = [kodama, splitTier];

    const defaultBytes = renderTripOgPng(trip);
    const explicitCombinedBytes = renderTripOgPng(trip, trip.combined);
    expect(
      Buffer.from(defaultBytes).equals(Buffer.from(explicitCombinedBytes)),
    ).toBe(true);

    const kodamaBytes = renderTripOgPng(trip, kodama);
    expect(readPngHeader(kodamaBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(kodamaBytes).equals(Buffer.from(defaultBytes))).toBe(
      false,
    );

    const splitBytes = renderTripOgPng(trip, splitTier);
    expect(readPngHeader(splitBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(splitBytes).equals(Buffer.from(kodamaBytes))).toBe(
      false,
    );

    const tripSparseDeps = makeTrip('A', 3.4, 'A', 4.1);
    tripSparseDeps.combined.weekday.departuresMod1440 = [360, 720, 1080];
    const tripDenseDeps = makeTrip('A', 3.4, 'A', 4.1);
    tripDenseDeps.combined.weekday.departuresMod1440 = [
      360, 364, 368, 372, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960,
      1020, 1080, 1200,
    ];
    const sparseBytes = renderTripOgPng(tripSparseDeps);
    const denseBytes = renderTripOgPng(tripDenseDeps);
    expect(readPngHeader(sparseBytes)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(sparseBytes).equals(Buffer.from(denseBytes))).toBe(
      false,
    );
  });
});

describe('truncateToWidth', () => {
  const canvas = new OgCanvas(CANVAS_BG);

  it('returns empty string for empty/whitespace input and preserves exact-fit text', () => {
    expect(truncateToWidth(canvas, '   ', 'r24', 200)).toBe('');
    const sample = 'Union Station';
    const exactW = canvas.measureText(sample, 'r24');
    expect(truncateToWidth(canvas, sample, 'r24', exactW)).toBe(sample);
  });

  it('truncates with ellipsis, trims trailing spaces, and keeps first char on tiny maxWidth', () => {
    const spaced = 'Alpha     Beta Gamma';
    const prefixW = canvas.measureText('Alpha', 'r24');
    const ellipsisW = canvas.measureText('…', 'r24');
    const truncated = truncateToWidth(
      canvas,
      spaced,
      'r24',
      prefixW + ellipsisW + 6,
    );
    expect(truncated).toBe('Alpha…');
    expect(canvas.measureText(truncated, 'r24')).toBeLessThanOrEqual(
      prefixW + ellipsisW + 6,
    );

    const tiny = truncateToWidth(canvas, 'Station', 'r24', 1);
    expect(tiny).toBe('S…');
  });

  it('truncates a 50,000-character string in linear time within maxWidth', () => {
    const huge = 'a'.repeat(50_000);
    const start = performance.now();
    const out = truncateToWidth(canvas, huge, 'r24', 240);
    const elapsedMs = performance.now() - start;
    expect(out.endsWith('…')).toBe(true);
    expect(canvas.measureText(out, 'r24')).toBeLessThanOrEqual(240);
    expect(elapsedMs).toBeLessThan(200);
  });
});

describe('getFallbackOgPng', () => {
  it('returns distinct valid 1200x630 memoized PNGs by kind', () => {
    const notFoundA = getFallbackOgPng('not-found');
    const notFoundB = getFallbackOgPng('not-found');
    const unavailableA = getFallbackOgPng('unavailable');
    const unavailableB = getFallbackOgPng('unavailable');

    expect(notFoundA).toBe(notFoundB);
    expect(unavailableA).toBe(unavailableB);
    expect(readPngHeader(notFoundA)).toEqual({width: 1200, height: 630});
    expect(readPngHeader(unavailableA)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(notFoundA).equals(Buffer.from(unavailableA))).toBe(
      false,
    );
  });
});

function pixelAt(canvas: OgCanvas, x: number, y: number): Rgb {
  const idx = (y * canvas.width + x) * 3;
  return [canvas.buf[idx], canvas.buf[idx + 1], canvas.buf[idx + 2]];
}

describe('drawScheduleTickBar', () => {
  const barX = 56;
  const barY = 424;
  const barW = 532;
  const barH = 42;
  const innerW = barW - 6;
  const baselineY = barY + barH - 3;
  const scale = (barH - 6) / 30;
  const gradeARgb = parseHexRgb(GRADE_META.A.bg);
  const gradeFRgb = parseHexRgb(GRADE_META.F.bg);
  const whiteRgb: Rgb = [255, 255, 255];

  function tickColumn(minute: number): number {
    return Math.round(barX + 3 + (minute / MINUTES_PER_DAY) * innerW);
  }

  function tickHeight(grade: 'A' | 'B' | 'C' | 'D' | 'F'): number {
    const heights = {A: 29, B: 25, C: 20, D: 13, F: 7};
    return Math.max(4, Math.round(heights[grade] * scale));
  }

  it('draws the first morning departure of a non-24h Urban schedule at Grade A height and color', () => {
    const canvas = new OgCanvas(CANVAS_BG);
    const tx = tickColumn(360);
    const gradeATopY = baselineY - tickHeight('A');
    const gradeFTopY = baselineY - tickHeight('F');

    drawScheduleTickBar(
      canvas,
      barX,
      barY,
      barW,
      barH,
      'Weekday departures',
      [
        360, 364, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080,
        1140, 1200, 1260, 1320,
      ],
      'Urban',
    );

    expect(pixelAt(canvas, tx, gradeATopY)).toEqual(gradeARgb);
    expect(pixelAt(canvas, tx, gradeFTopY)).toEqual(gradeARgb);
    expect(pixelAt(canvas, tx, gradeFTopY)).not.toEqual(gradeFRgb);
  });

  it('draws post-closure owl departure 360 at Grade A while 10 uses its 20-minute wrap gap', () => {
    const canvas = new OgCanvas(CANVAS_BG);
    const tx10 = tickColumn(10);
    const tx360 = tickColumn(360);
    const gradeATopY = baselineY - tickHeight('A');
    const gradeFTopY = baselineY - tickHeight('F');

    drawScheduleTickBar(
      canvas,
      barX,
      barY,
      barW,
      barH,
      'Weekday departures',
      [
        10, 14, 360, 364, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960,
        1020, 1080, 1140, 1200, 1260, 1320, 1380, 1430,
      ],
      'Urban',
    );

    expect(pixelAt(canvas, tx360, gradeATopY)).toEqual(gradeARgb);
    expect(pixelAt(canvas, tx10, gradeFTopY)).toEqual(gradeFRgb);
    expect(pixelAt(canvas, tx10, gradeATopY)).toEqual(whiteRgb);
  });

  it('scores every tick on a 24/7 Urban schedule under 60 minutes using prevGap', () => {
    const canvas = new OgCanvas(CANVAS_BG);
    const deps: number[] = [];
    for (let m = 0; m < 1440; m += 20) {
      deps.push(m);
    }
    const tx0 = tickColumn(0);
    const gradeATopY = baselineY - tickHeight('A');
    const gradeFTopY = baselineY - tickHeight('F');

    drawScheduleTickBar(
      canvas,
      barX,
      barY,
      barW,
      barH,
      'Weekday departures',
      deps,
      'Urban',
    );

    expect(pixelAt(canvas, tx0, gradeFTopY)).toEqual(gradeFRgb);
    expect(pixelAt(canvas, tx0, gradeATopY)).toEqual(whiteRgb);
  });

  it('renders a hatched bar for empty schedules and Grade F for a single departure', () => {
    const emptyCanvas = new OgCanvas(CANVAS_BG);
    const singleCanvas = new OgCanvas(CANVAS_BG);
    const txSingle = tickColumn(720);
    const gradeATopY = baselineY - tickHeight('A');
    const gradeFTopY = baselineY - tickHeight('F');

    drawScheduleTickBar(
      emptyCanvas,
      barX,
      barY,
      barW,
      barH,
      'Weekday departures',
      [],
      'Urban',
    );
    drawScheduleTickBar(
      singleCanvas,
      barX,
      barY,
      barW,
      barH,
      'Weekday departures',
      [720],
      'Urban',
    );

    expect(pixelAt(emptyCanvas, barX + 10, barY + 10)).not.toEqual(whiteRgb);
    expect(pixelAt(singleCanvas, txSingle, gradeFTopY)).toEqual(gradeFRgb);
    expect(pixelAt(singleCanvas, txSingle, gradeATopY)).toEqual(whiteRgb);
  });

  it('produces distinct renderTripOgPng bytes for a non-24h schedule versus a single departure', () => {
    const multiTrip = makeTrip('A', 3.4, 'A', 4.1);
    multiTrip.combined.weekday.departuresMod1440 = [360, 364, 368, 372, 1320];
    const singleTrip = makeTrip('A', 3.4, 'A', 4.1);
    singleTrip.combined.weekday.departuresMod1440 = [360];

    const multiPng = renderTripOgPng(multiTrip);
    const singlePng = renderTripOgPng(singleTrip);

    expect(readPngHeader(multiPng)).toEqual({width: 1200, height: 630});
    expect(readPngHeader(singlePng)).toEqual({width: 1200, height: 630});
    expect(Buffer.from(multiPng).equals(Buffer.from(singlePng))).toBe(false);
  });
});

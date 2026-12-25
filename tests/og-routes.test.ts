import type {APIRoute} from 'astro';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {TripSnapshot} from '../src/core/types.js';
import type * as edgeModule from '../src/data/edge.js';
import {getFallbackOgPng} from '../src/design-system/og-png.js';
import * as stationOgPng from '../src/pages/og/station/[stationSlug].png.js';
import * as tripOgPng from '../src/pages/og/trip/[originSlug]/[destSlug].png.js';

const mockEnv = vi.hoisted(() => ({}));
const mockEdge = vi.hoisted(() => ({
  hasEdgeSnapshotMeta: vi.fn<() => Promise<boolean>>(),
  resolveOrEvaluateStationEdge:
    vi.fn<(req: Request, slug: string) => Promise<unknown>>(),
  resolveOrEvaluateTripEdge:
    vi.fn<(req: Request, origin: string, dest: string) => Promise<unknown>>(),
  logEdgeEvent: vi.fn(),
}));

vi.mock('cloudflare:workers', () => ({env: mockEnv}));
vi.mock('../src/data/edge.js', async (importOriginal) => {
  const actual = await importOriginal<typeof edgeModule>();
  return {
    ...actual,
    hasEdgeSnapshotMeta: mockEdge.hasEdgeSnapshotMeta,
    resolveOrEvaluateStationEdge: mockEdge.resolveOrEvaluateStationEdge,
    resolveOrEvaluateTripEdge: mockEdge.resolveOrEvaluateTripEdge,
    logEdgeEvent: mockEdge.logEdgeEvent,
  };
});

type ApiCtx = Parameters<APIRoute>[0];

function makeCtx(urlStr: string, params: Record<string, string>): ApiCtx {
  const url = new URL(urlStr);
  return {
    request: new Request(url),
    params,
    url,
  } as unknown as ApiCtx;
}

function makeSampleTrip(): TripSnapshot {
  const day: TripSnapshot['combined']['weekday'] = {
    countRaw: 40,
    countActive: 40,
    tFastMin: 18,
    wMin: 1000,
    mMin: 440,
    hEff: 12,
    sumSqMin2: null,
    grade: 'B',
    displayGrade: 'B',
    is247: false,
    maxRawGapMin: 30,
    excisedWindow: null,
    minDurMin: 18,
    medianDurMin: 20,
    directKept: 40,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440: [360, 420, 480, 540, 600],
  };
  const summary: TripSnapshot['combined']['summary'] = {
    weekdayGrade: 'B',
    weekdayHEff: 12,
    weekendGrade: 'B',
    weekendHEff: 12,
    directWeekdayGrade: 'B',
    directWeekdayHEff: 12,
    directWeekendGrade: 'B',
    directWeekendHEff: 12,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: true,
  };
  const win = {hEff: 12, count: 10, grade: 'B' as const};
  const combined: TripSnapshot['combined'] = {
    name: 'Combined',
    slug: 'combined',
    tagline: 'Test corridor',
    summary,
    weekday: day,
    saturday: day,
    sunday: day,
    weekdayPeriods: {amPeak: win, midday: win, pmPeak: win, evening: win},
  };
  return {
    originCode: 'ORG',
    originSlug: 'origin-a',
    originName: 'Origin A',
    destCode: 'DST',
    destSlug: 'dest-b',
    destName: 'Dest B',
    distanceKm: 12,
    distanceSource: '1.2x_haversine',
    tier: 'Regional',
    modes: ['RAIL'],
    operators: ['Test Rail'],
    fastestDurMin: 18,
    medianDurMin: 20,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'GTFS',
    combined,
    tiers: [],
    directOnlySummary: summary,
  };
}

async function expectFallbackPngResponse(
  res: Response,
  status: number,
  kind: 'not-found' | 'unavailable',
): Promise<void> {
  expect(res.status).toBe(status);
  expect(res.headers.get('Content-Type')).toBe('image/png');
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  const bytes = new Uint8Array(await res.arrayBuffer());
  expect(Buffer.from(bytes).equals(Buffer.from(getFallbackOgPng(kind)))).toBe(
    true,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEdge.hasEdgeSnapshotMeta.mockResolvedValue(true);
  mockEdge.resolveOrEvaluateStationEdge.mockResolvedValue(null);
  mockEdge.resolveOrEvaluateTripEdge.mockResolvedValue(null);
});

describe('/og/station/[stationSlug].png validation and fallback memoization', () => {
  it('rejects oversized, traversal, and control-char slugs with 400 and zero storage calls', async () => {
    const cases = [
      'a'.repeat(4000),
      '../secret',
      'bad\u0000id',
      'foo/bar',
      'bad%0aid',
    ];
    for (const slug of cases) {
      const res = await stationOgPng.GET(
        makeCtx('https://waitgrade.org/og/station/test.png', {
          stationSlug: slug,
        }),
      );
      await expectFallbackPngResponse(res, 400, 'not-found');
    }
    expect(mockEdge.resolveOrEvaluateStationEdge).not.toHaveBeenCalled();
    expect(mockEdge.hasEdgeSnapshotMeta).not.toHaveBeenCalled();
  });

  it('serves identical memoized 404 PNG bytes for distinct missing station slugs', async () => {
    const resA = await stationOgPng.GET(
      makeCtx('https://waitgrade.org/og/station/nonexistent-a.png', {
        stationSlug: 'nonexistent-a',
      }),
    );
    const resB = await stationOgPng.GET(
      makeCtx('https://waitgrade.org/og/station/nonexistent-b.png', {
        stationSlug: 'nonexistent-b',
      }),
    );
    await expectFallbackPngResponse(resA, 404, 'not-found');
    await expectFallbackPngResponse(resB, 404, 'not-found');
  });

  it('serves memoized 503 unavailable PNG when snapshot metadata is missing', async () => {
    mockEdge.hasEdgeSnapshotMeta.mockResolvedValue(false);
    const res = await stationOgPng.GET(
      makeCtx('https://waitgrade.org/og/station/nonexistent-a.png', {
        stationSlug: 'nonexistent-a',
      }),
    );
    await expectFallbackPngResponse(res, 503, 'unavailable');
  });
});

describe('/og/trip/[originSlug]/[destSlug].png validation and fallback memoization', () => {
  it('rejects oversized service, origin, and dest params with 400 and zero storage calls', async () => {
    const oversizedService = await tripOgPng.GET(
      makeCtx(
        `https://waitgrade.org/og/trip/a/b.png?service=${'s'.repeat(8000)}`,
        {originSlug: 'a', destSlug: 'b'},
      ),
    );
    await expectFallbackPngResponse(oversizedService, 400, 'not-found');

    const oversizedOrigin = await tripOgPng.GET(
      makeCtx('https://waitgrade.org/og/trip/long/b.png', {
        originSlug: 'o'.repeat(4000),
        destSlug: 'b',
      }),
    );
    await expectFallbackPngResponse(oversizedOrigin, 400, 'not-found');

    const oversizedDest = await tripOgPng.GET(
      makeCtx('https://waitgrade.org/og/trip/a/long.png', {
        originSlug: 'a',
        destSlug: 'd'.repeat(4000),
      }),
    );
    await expectFallbackPngResponse(oversizedDest, 400, 'not-found');

    expect(mockEdge.resolveOrEvaluateTripEdge).not.toHaveBeenCalled();
    expect(mockEdge.hasEdgeSnapshotMeta).not.toHaveBeenCalled();
  });

  it('serves memoized 404 and 503 fallback PNGs for missing trips', async () => {
    const res404 = await tripOgPng.GET(
      makeCtx('https://waitgrade.org/og/trip/missing-a/missing-b.png', {
        originSlug: 'missing-a',
        destSlug: 'missing-b',
      }),
    );
    await expectFallbackPngResponse(res404, 404, 'not-found');

    mockEdge.hasEdgeSnapshotMeta.mockResolvedValue(false);
    const res503 = await tripOgPng.GET(
      makeCtx('https://waitgrade.org/og/trip/missing-a/missing-b.png', {
        originSlug: 'missing-a',
        destSlug: 'missing-b',
      }),
    );
    await expectFallbackPngResponse(res503, 503, 'unavailable');
  });

  it('serves memoized 404 fallback PNG for unknown valid-format service tier on an existing trip', async () => {
    mockEdge.resolveOrEvaluateTripEdge.mockResolvedValue(makeSampleTrip());
    const res = await tripOgPng.GET(
      makeCtx(
        'https://waitgrade.org/og/trip/origin-a/dest-b.png?service=bogus',
        {originSlug: 'origin-a', destSlug: 'dest-b'},
      ),
    );
    await expectFallbackPngResponse(res, 404, 'not-found');
  });
});

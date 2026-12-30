import type {APIContext} from 'astro';
import {beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('cloudflare:workers', () => ({env: {}}));

import {SPEC_VERSION} from '../src/core/constants.js';
import type {TripSnapshot} from '../src/core/types.js';
import {
  buildLazySnapshotEtagSeed,
  invalidBadgeResponse,
} from '../src/http/edge-http.js';

const mockEdge = vi.hoisted(() => ({
  hasEdgeSnapshotMeta: vi.fn<() => Promise<boolean>>(),
  hasStationService: vi.fn<() => boolean>(),
  logEdgeEvent: vi.fn(),
  pickStationSummaryGrades: vi.fn<() => {wd: string; we: string}>(),
  pickTierFromTrip: vi.fn(),
  resolveEdgeSnapshotEpoch: vi.fn<() => Promise<string>>(),
  resolveOrEvaluateRawOdEdge: vi.fn(),
  resolveOrEvaluateStationEdge: vi.fn(),
  resolveOrEvaluateTripEdge: vi.fn(),
}));

vi.mock('../src/data/edge.js', () => mockEdge);

import {GET as apiOdGet} from '../src/pages/api/v1/od/[agency]/[origin]/[dest].js';
import {GET as badgeOdGet} from '../src/pages/badge/od/[agency]/[origin]/[dest].svg.js';
import {GET as badgeStationGet} from '../src/pages/badge/station/[stationSlug].svg.js';
import {GET as badgeTripGet} from '../src/pages/badge/trip/[originSlug]/[destSlug].svg.js';

const DATES = {
  weekday: '2026-12-01',
  saturday: '2026-12-05',
  sunday: '2026-12-06',
};

function makeTripStub(): TripSnapshot {
  return {
    originSlug: 'orig-id',
    destSlug: 'dest-id',
    dates: DATES,
    combined: {
      slug: 'combined',
      summary: {weekdayGrade: 'A', weekendGrade: 'B'},
    },
  } as unknown as TripSnapshot;
}

function makeRouteContext(
  urlString: string,
  params: Record<string, string | undefined>,
): APIContext {
  const url = new URL(urlString);
  return {
    request: new Request(url),
    params,
    url,
  } as unknown as APIContext;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEdge.hasEdgeSnapshotMeta.mockResolvedValue(true);
  mockEdge.hasStationService.mockReturnValue(true);
  mockEdge.pickStationSummaryGrades.mockReturnValue({wd: 'A', we: 'B'});
  mockEdge.resolveEdgeSnapshotEpoch.mockResolvedValue('2026-12-01T00:00:00Z');
  mockEdge.pickTierFromTrip.mockReturnValue(undefined);
  mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValue(null);
  mockEdge.resolveOrEvaluateStationEdge.mockResolvedValue(null);
  mockEdge.resolveOrEvaluateTripEdge.mockResolvedValue(null);
});

describe('buildLazySnapshotEtagSeed', () => {
  it('emits bit-identical legacy JSON when extra is omitted', () => {
    const seed = buildLazySnapshotEtagSeed({
      kind: 'api-line',
      epoch: '2026-12-01T00:00:00Z',
      ids: ['line-1'],
      dates: DATES,
      variant: 'all',
    });

    expect(seed).toBe(
      JSON.stringify({
        v: SPEC_VERSION,
        k: 'api-line',
        g: '2026-12-01T00:00:00Z',
        id: ['line-1'],
        dates: DATES,
        var: 'all',
      }),
    );
  });

  it('changes output when extra is provided and supports omitted dates', () => {
    const base = buildLazySnapshotEtagSeed({
      kind: 'location',
      epoch: '2026-12-01T00:00:00Z',
      ids: ['loc-1'],
    });
    const withCount = buildLazySnapshotEtagSeed({
      kind: 'location',
      epoch: '2026-12-01T00:00:00Z',
      ids: ['loc-1'],
      extra: {n: 12},
    });
    const withOtherCount = buildLazySnapshotEtagSeed({
      kind: 'location',
      epoch: '2026-12-01T00:00:00Z',
      ids: ['loc-1'],
      extra: {n: 13},
    });

    expect(withCount).not.toBe(base);
    expect(withCount).not.toBe(withOtherCount);
    expect(JSON.parse(base)).not.toHaveProperty('dates');
    expect(JSON.parse(base)).not.toHaveProperty('extra');
  });
});

describe('invalidBadgeResponse', () => {
  it('returns HTTP 400 hatched SVG with no-store caching and CSP', async () => {
    const url = new URL('https://waitgrade.org/badge/station/bad..slug.svg');
    const request = new Request(url);

    const response = await invalidBadgeResponse(request, url);
    const body = await response.text();

    expect(response.status).toBe(400);
    expect(response.headers.get('Content-Type')).toBe(
      'image/svg+xml; charset=utf-8',
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Security-Policy')).toContain(
      "default-src 'none'",
    );
    expect(body).toContain('<svg');
    expect(body).toContain('—');
  });
});

describe('/badge/* parameter validation', () => {
  it('returns 400 hatched SVG for invalid station badge params', async () => {
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/station/a..b.svg',
      {stationSlug: 'a..b'},
    );

    const response = await badgeStationGet(ctx);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('—');
    expect(mockEdge.resolveOrEvaluateStationEdge).not.toHaveBeenCalled();
  });

  it('returns 400 hatched SVG for invalid trip badge params', async () => {
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/trip/orig/a..b.svg',
      {originSlug: 'orig', destSlug: 'a..b'},
    );

    const response = await badgeTripGet(ctx);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('—');
    expect(mockEdge.resolveOrEvaluateTripEdge).not.toHaveBeenCalled();
  });

  it('returns 400 hatched SVG for invalid OD badge params', async () => {
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/od/BAD_ID/1/2.svg',
      {agency: 'BAD_ID', origin: '1', dest: '2'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('—');
    expect(mockEdge.resolveOrEvaluateRawOdEdge).not.toHaveBeenCalled();
  });

  it('returns 404 hatched SVG for valid-but-missing station lookup', async () => {
    mockEdge.hasEdgeSnapshotMeta.mockResolvedValueOnce(true);
    mockEdge.resolveOrEvaluateStationEdge.mockResolvedValueOnce(null);
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/station/valid.svg',
      {stationSlug: 'valid'},
    );

    const response = await badgeStationGet(ctx);

    expect(response.status).toBe(404);
    expect(await response.text()).toContain('—');
  });

  it('returns 404 hatched SVG for valid-but-missing trip lookup', async () => {
    mockEdge.hasEdgeSnapshotMeta.mockResolvedValueOnce(true);
    mockEdge.resolveOrEvaluateTripEdge.mockResolvedValueOnce(null);
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/trip/orig/dest.svg',
      {originSlug: 'orig', destSlug: 'dest'},
    );

    const response = await badgeTripGet(ctx);

    expect(response.status).toBe(404);
    expect(await response.text()).toContain('—');
  });

  it('falls back to agency when /badge/od/ service query param is omitted', async () => {
    const trip = makeTripStub();
    mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValueOnce({
      trip,
      resolvedFeedId: 'bart',
    });
    mockEdge.pickTierFromTrip.mockReturnValueOnce(trip.combined);
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/od/bart/EMBR/DALY.svg',
      {agency: 'bart', origin: 'EMBR', dest: 'DALY'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(200);
    expect(mockEdge.pickTierFromTrip).toHaveBeenCalledWith(trip, 'bart');
  });

  it('returns 404 when /badge/od/ specifies an unknown service query param', async () => {
    const trip = makeTripStub();
    mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValueOnce({
      trip,
      resolvedFeedId: 'bart',
    });
    mockEdge.pickTierFromTrip.mockReturnValueOnce(null);
    const ctx = makeRouteContext(
      'https://waitgrade.org/badge/od/bart/EMBR/DALY.svg?service=unknown',
      {agency: 'bart', origin: 'EMBR', dest: 'DALY'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(404);
    expect(mockEdge.pickTierFromTrip).toHaveBeenCalledWith(trip, 'unknown');
  });

  it('passes resolvedFeedId instead of raw agency UUID to pickTierFromTrip on /badge/od/', async () => {
    const agencyUuid = '0000000001001000000000001b';
    const trip = makeTripStub();
    mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValueOnce({
      trip,
      resolvedFeedId: 'bart',
    });
    mockEdge.pickTierFromTrip.mockReturnValueOnce(trip.combined);
    const ctx = makeRouteContext(
      `https://waitgrade.org/badge/od/${agencyUuid}/EMBR/DALY.svg`,
      {agency: agencyUuid, origin: 'EMBR', dest: 'DALY'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(200);
    expect(mockEdge.pickTierFromTrip).toHaveBeenCalledWith(trip, 'bart');
    expect(mockEdge.logEdgeEvent).toHaveBeenCalledWith('badge_od_alias', {
      agency: 'bart',
      originSlug: trip.originSlug,
      destSlug: trip.destSlug,
    });
  });

  it('falls back to resolvedFeedId when /badge/od/ has an empty service query param', async () => {
    const agencyUuid = '0000000001001000000000001b';
    const trip = makeTripStub();
    mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValueOnce({
      trip,
      resolvedFeedId: 'bart',
    });
    mockEdge.pickTierFromTrip.mockReturnValueOnce(trip.combined);
    const ctx = makeRouteContext(
      `https://waitgrade.org/badge/od/${agencyUuid}/EMBR/DALY.svg?service=`,
      {agency: agencyUuid, origin: 'EMBR', dest: 'DALY'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(200);
    expect(mockEdge.pickTierFromTrip).toHaveBeenCalledWith(trip, 'bart');
  });

  it('passes resolvedFeedId and echoes normalized alias params on /api/v1/od/', async () => {
    const agencyUuid = '0000000001001000000000001b';
    const trip = makeTripStub();
    mockEdge.resolveOrEvaluateRawOdEdge.mockResolvedValueOnce({
      trip,
      resolvedFeedId: 'bart',
    });
    mockEdge.pickTierFromTrip.mockReturnValueOnce(trip.combined);
    const ctx = makeRouteContext(
      `https://waitgrade.org/api/v1/od/${agencyUuid}/%20EMBR%20/%20DALY%20?service=`,
      {agency: agencyUuid, origin: '%20EMBR%20', dest: '%20DALY%20'},
    );

    const response = await apiOdGet(ctx);
    const body = (await response.json()) as {
      resolvedFromAlias: {
        agency: string;
        origin: string;
        destination: string;
      };
    };

    expect(response.status).toBe(200);
    expect(mockEdge.pickTierFromTrip).toHaveBeenCalledWith(trip, 'bart');
    expect(body.resolvedFromAlias).toEqual({
      agency: agencyUuid,
      origin: 'EMBR',
      destination: 'DALY',
    });
  });

  it('returns 400 no-store for >128-char path param on /badge/station/', async () => {
    const overlong = 'a'.repeat(129);
    const ctx = makeRouteContext(
      `https://waitgrade.org/badge/station/${overlong}.svg`,
      {stationSlug: overlong},
    );

    const response = await badgeStationGet(ctx);

    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(mockEdge.resolveOrEvaluateStationEdge).not.toHaveBeenCalled();
  });

  it('returns 400 no-store for >128-char service param on /badge/trip/', async () => {
    const overlong = 's'.repeat(129);
    const ctx = makeRouteContext(
      `https://waitgrade.org/badge/trip/orig/dest.svg?service=${overlong}`,
      {originSlug: 'orig', destSlug: 'dest'},
    );

    const response = await badgeTripGet(ctx);

    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(mockEdge.resolveOrEvaluateTripEdge).not.toHaveBeenCalled();
  });

  it('returns 400 no-store for >128-char path param on /badge/od/', async () => {
    const overlong = 'o'.repeat(129);
    const ctx = makeRouteContext(
      `https://waitgrade.org/badge/od/bart/${overlong}/DALY.svg`,
      {agency: 'bart', origin: overlong, dest: 'DALY'},
    );

    const response = await badgeOdGet(ctx);

    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(mockEdge.resolveOrEvaluateRawOdEdge).not.toHaveBeenCalled();
  });
});

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  EDGE_PAGE_CACHE_CONTROL,
  ROBOTS_NOINDEX_FOLLOW,
  SPEC_HEADER_NAME,
  SPEC_VERSION,
} from '../src/core/constants.js';
import {buildLocationScorecard} from '../src/core/scorecard.js';
import {locationPageSchema} from '../src/core/snapshot-schemas.js';
import type {LocationPageSnapshot} from '../src/core/types.js';
import {
  applySnapshotPageHeaders,
  isValidSlug,
  safeDecodeParam,
} from '../src/data/edge-http.js';
import type * as edgeResourceIoMod from '../src/data/edge-resource-io.js';
import {loadEdgeLocationPage} from '../src/data/edge-storage.js';

const mockFiles = vi.hoisted(() => new Map<string, unknown>());

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('../src/data/edge-resource-io.js', async (importOriginal) => {
  const actual = await importOriginal<typeof edgeResourceIoMod>();
  return {
    ...actual,
    loadEdgeJson: vi.fn(async (_req: Request, path: string) => {
      return mockFiles.get(path) ?? null;
    }),
  };
});

const oaklandSnapshot: LocationPageSnapshot = {
  specVersion: SPEC_VERSION,
  generatedAt: '2026-12-20T00:00:00.000Z',
  locationSlug: 'usoak',
  city: 'Oakland, CA',
  primaryRegionId: 'bay-area',
  primaryRegionLabel: 'San Francisco Bay Area',
  serviceList: ['BART', 'Amtrak'],
  stations: [
    {
      code: 'USOAK-12TH',
      slug: 'usoak-12th',
      name: '12th St. Oakland City Center',
      city: 'Oakland, CA',
      citySlug: 'usoak',
      location: 'Oakland, CA',
      region: 'bay-area',
      services: ['BART'],
      modes: ['METRO'],
      destinationCount: 40,
      weekdayTrips: 640,
      wdGrade: 'A',
      weGrade: 'B',
      isFeatured: true,
    },
  ],
};

const saintJeromeSnapshot: LocationPageSnapshot = {
  specVersion: SPEC_VERSION,
  generatedAt: '2026-12-20T00:00:00.000Z',
  locationSlug: 'casjr',
  city: 'Saint-Jérôme, QC',
  primaryRegionId: 'montreal',
  primaryRegionLabel: 'Montreal',
  serviceList: ['exo'],
  stations: [
    {
      code: 'CASJR-SJR',
      slug: 'casjr-sjr',
      name: 'Gare Saint-Jérôme',
      city: 'Saint-Jérôme, QC',
      citySlug: 'casjr',
      location: 'Saint-Jérôme, QC',
      region: 'montreal',
      services: ['exo'],
      modes: ['RAIL'],
      destinationCount: 14,
      weekdayTrips: 26,
      wdGrade: 'D',
      weGrade: 'F',
    },
  ],
};

beforeEach(() => {
  mockFiles.clear();
  mockFiles.set('locations/usoak.json', oaklandSnapshot);
  mockFiles.set('locations/casjr.json', saintJeromeSnapshot);
});

afterEach(() => {
  vi.clearAllMocks();
});

async function simulateLocationSsr(
  rawLocationSlug: string,
  headers?: Record<string, string>,
) {
  const request = new Request(
    `https://waitgrade.org/location/${rawLocationSlug}`,
    {headers},
  );
  const response = {status: 200, headers: new Headers()};
  const cleanSlug = safeDecodeParam(rawLocationSlug).toLowerCase();
  const page = isValidSlug(cleanSlug)
    ? await loadEdgeLocationPage(request, cleanSlug)
    : null;

  const notModified = await applySnapshotPageHeaders(
    request,
    response,
    Boolean(page),
    false,
    page
      ? JSON.stringify({
          k: 'location',
          g: page.generatedAt,
          s: page.locationSlug,
          n: page.stations.length,
        })
      : undefined,
  );
  if (notModified) {
    return {status: notModified.status, headers: notModified.headers, page};
  }
  return {status: response.status, headers: response.headers, page};
}

describe('locationPageSchema & loadEdgeLocationPage', () => {
  it('validates location snapshots and rejects invalid payloads or traversal slugs', async () => {
    expect(locationPageSchema.safeParse(oaklandSnapshot).success).toBe(true);
    expect(locationPageSchema.safeParse({city: 'Broken'}).success).toBe(false);

    mockFiles.set('locations/corrupt.json', {bad: true});
    const req = new Request('https://waitgrade.org/location/corrupt');
    expect(await loadEdgeLocationPage(req, 'corrupt')).toBeNull();
    expect(await loadEdgeLocationPage(req, '../etc/passwd')).toBeNull();
    expect(await loadEdgeLocationPage(req, 'usoak')).toEqual(oaklandSnapshot);
  });

  it('serves 200 with ETag/s-maxage/X-WaitGrade-Spec for usoak and casjr, and 304 on matching If-None-Match', async () => {
    const oak = await simulateLocationSsr('usoak');
    expect(oak.status).toBe(200);
    expect(oak.page?.city).toBe('Oakland, CA');
    expect(oak.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(oak.headers.get('Cache-Control')).toBe(EDGE_PAGE_CACHE_CONTROL);
    expect(oak.headers.get('X-Robots-Tag')).toBeNull();
    const etag = oak.headers.get('ETag');
    expect(etag).toBeTruthy();

    const oak304 = await simulateLocationSsr('usoak', {
      'If-None-Match': etag ?? '',
    });
    expect(oak304.status).toBe(304);

    const sjr = await simulateLocationSsr('casjr');
    expect(sjr.status).toBe(200);
    expect(sjr.page?.city).toBe('Saint-Jérôme, QC');
    const scorecard = buildLocationScorecard(
      sjr.page?.city ?? '',
      sjr.page?.stations ?? [],
      sjr.page?.locationSlug,
    );
    expect(scorecard.citySlug).toBe('casjr');
    expect(scorecard.totalStations).toBe(1);
  });

  it('returns 404 with ROBOTS_NOINDEX_FOLLOW and Cache-Control: no-store for omitted or invalid slugs', async () => {
    for (const slug of ['usamr', 'united-states', 'invalid_slug!', '%2e%2e']) {
      const res = await simulateLocationSsr(slug);
      expect(res.status).toBe(404);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);
      expect(res.headers.get('ETag')).toBeNull();
    }
  });
});

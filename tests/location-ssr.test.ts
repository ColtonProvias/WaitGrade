import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  EDGE_PAGE_CACHE_CONTROL,
  ROBOTS_NOINDEX_FOLLOW,
  SPEC_HEADER_NAME,
  SPEC_VERSION,
} from '../src/core/constants.js';
import {computeIdBucketHex, idBucketRelPath} from '../src/core/id-buckets.js';
import {formatUuidAsEntityId} from '../src/core/ids.js';
import {buildLocationScorecard} from '../src/core/scorecard.js';
import {
  type IdBucketFile,
  locationPageSchema,
} from '../src/core/snapshot-schemas.js';
import type {LocationPageSnapshot} from '../src/core/types.js';
import {
  applySnapshotPageHeaders,
  canonicalRedirectResponse,
  safeDecodeParam,
} from '../src/http/edge-http.js';
import {
  loadEdgeLocationPage,
  resetEdgeIdLookupCache,
  resolveEdgeLocation,
} from '../src/data/edge-storage.js';

const mockFiles = vi.hoisted(() => new Map<string, unknown>());

vi.mock('cloudflare:workers', () => ({
  env: {
    DATA_BUCKET: {
      get: vi.fn(async (key: string) => {
        const rel = key.replace(/^v1\//, '');
        const body = mockFiles.get(rel);
        if (body === undefined) {
          return null;
        }
        const raw = JSON.stringify(body);
        const buf = new TextEncoder().encode(raw).buffer;
        return {
          json: async () => body,
          text: async () => raw,
          arrayBuffer: async () => buf,
        };
      }),
    },
  },
}));

const OAKLAND_ID = formatUuidAsEntityId('11111111-2222-4333-8444-555555555555');
const SAINT_JEROME_ID = formatUuidAsEntityId(
  'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
);

const oaklandSnapshot: LocationPageSnapshot = {
  specVersion: SPEC_VERSION,
  generatedAt: '2026-12-20T00:00:00.000Z',
  entityId: OAKLAND_ID,
  locationSlug: OAKLAND_ID,
  locode: 'usoak',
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
      citySlug: OAKLAND_ID,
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
  entityId: SAINT_JEROME_ID,
  locationSlug: SAINT_JEROME_ID,
  locode: 'casjr',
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
      citySlug: SAINT_JEROME_ID,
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

function putBucketEntry(
  key: string,
  mutate: (bucket: IdBucketFile) => void,
): void {
  const hex = computeIdBucketHex(key);
  const path = idBucketRelPath(hex);
  const existing = (mockFiles.get(path) as IdBucketFile | undefined) ?? {
    schemaVersion: 1,
    bucket: hex,
    stations: {},
    stationAliases: {},
    agencies: {},
    agencyAliases: {},
    lines: {},
    lineAliases: {},
    locations: {},
    locationAliases: {},
  };
  mutate(existing);
  mockFiles.set(path, existing);
}

beforeEach(() => {
  mockFiles.clear();
  resetEdgeIdLookupCache();
  mockFiles.set(`locations/${OAKLAND_ID}.json`, oaklandSnapshot);
  mockFiles.set(`locations/${SAINT_JEROME_ID}.json`, saintJeromeSnapshot);
  putBucketEntry(OAKLAND_ID, (b) => {
    if (b.locations) {
      b.locations[OAKLAND_ID] = {
        city: 'Oakland, CA',
        locode: 'usoak',
        region: 'bay-area',
        aliases: ['usoak', 'oakland-ca'],
      };
    }
  });
  for (const alias of ['usoak', 'oakland-ca']) {
    putBucketEntry(alias, (b) => {
      if (b.locationAliases) {
        b.locationAliases[alias] = OAKLAND_ID;
      }
    });
  }
  putBucketEntry(SAINT_JEROME_ID, (b) => {
    if (b.locations) {
      b.locations[SAINT_JEROME_ID] = {
        city: 'Saint-Jérôme, QC',
        locode: 'casjr',
        region: 'montreal',
        aliases: ['casjr', 'saint-jerome-qc', 'saint-j-r-me-qc'],
      };
    }
  });
  for (const alias of ['casjr', 'saint-jerome-qc', 'saint-j-r-me-qc']) {
    putBucketEntry(alias, (b) => {
      if (b.locationAliases) {
        b.locationAliases[alias] = SAINT_JEROME_ID;
      }
    });
  }
});

afterEach(() => {
  vi.clearAllMocks();
});

async function simulateLocationSsr(
  rawLocationSlug: string,
  headers?: Record<string, string>,
  search = '',
) {
  const url = `https://waitgrade.org/location/${rawLocationSlug}${search}`;
  const request = new Request(url, {headers});
  const response = {status: 200, headers: new Headers()};
  const decodedParam = safeDecodeParam(rawLocationSlug.trim());
  const resolved = decodedParam
    ? await resolveEdgeLocation(request, decodedParam)
    : null;
  if (resolved && !resolved.isCanonicalMatch) {
    const redirect = canonicalRedirectResponse(
      `/location/${encodeURIComponent(resolved.entityId)}${search}`,
    );
    return {status: redirect.status, headers: redirect.headers, page: null};
  }
  const page = resolved
    ? await loadEdgeLocationPage(request, resolved.entityId)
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
  it('validates location snapshots and rejects non-UUID or corrupt payloads', async () => {
    expect(locationPageSchema.safeParse(oaklandSnapshot).success).toBe(true);
    expect(locationPageSchema.safeParse({city: 'Broken'}).success).toBe(false);

    mockFiles.set('locations/corrupt.json', {bad: true});
    const req = new Request(`https://waitgrade.org/location/${OAKLAND_ID}`);
    expect(await loadEdgeLocationPage(req, 'corrupt')).toBeNull();
    expect(await loadEdgeLocationPage(req, 'usoak')).toBeNull();
    expect(await loadEdgeLocationPage(req, '../etc/passwd')).toBeNull();
    expect(await loadEdgeLocationPage(req, OAKLAND_ID)).toEqual(
      oaklandSnapshot,
    );
  });

  it('serves 200 with ETag/s-maxage/X-WaitGrade-Spec for canonical UUIDs and 304 on matching If-None-Match', async () => {
    const oak = await simulateLocationSsr(OAKLAND_ID);
    expect(oak.status).toBe(200);
    expect(oak.page?.city).toBe('Oakland, CA');
    expect(oak.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(oak.headers.get('Cache-Control')).toBe(EDGE_PAGE_CACHE_CONTROL);
    expect(oak.headers.get('X-Robots-Tag')).toBeNull();
    const etag = oak.headers.get('ETag');
    expect(etag).toBeTruthy();

    const oak304 = await simulateLocationSsr(OAKLAND_ID, {
      'If-None-Match': etag ?? '',
    });
    expect(oak304.status).toBe(304);

    const sjr = await simulateLocationSsr(SAINT_JEROME_ID);
    expect(sjr.status).toBe(200);
    expect(sjr.page?.city).toBe('Saint-Jérôme, QC');
    const scorecard = buildLocationScorecard(
      sjr.page?.city ?? '',
      sjr.page?.stations ?? [],
      sjr.page?.locationSlug,
    );
    expect(scorecard.citySlug).toBe(SAINT_JEROME_ID);
    expect(scorecard.totalStations).toBe(1);
  });

  it('301-redirects legacy UN/LOCODE, city slug, and uppercase UUID to canonical UUID preserving query string', async () => {
    const byLocode = await simulateLocationSsr('usoak', undefined, '?foo=1');
    expect(byLocode.status).toBe(301);
    expect(byLocode.headers.get('Location')).toBe(
      `/location/${OAKLAND_ID}?foo=1`,
    );

    const byCitySlug = await simulateLocationSsr('oakland-ca');
    expect(byCitySlug.status).toBe(301);
    expect(byCitySlug.headers.get('Location')).toBe(`/location/${OAKLAND_ID}`);

    const byUpper = await simulateLocationSsr(OAKLAND_ID.toUpperCase());
    expect(byUpper.status).toBe(301);
    expect(byUpper.headers.get('Location')).toBe(`/location/${OAKLAND_ID}`);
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

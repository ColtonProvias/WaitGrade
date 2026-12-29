/**
 * @fileoverview Behavior tests for evaluateNearStops region matching and fallback rules.
 */

import {beforeEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {
  GeoIndex,
  GeoRegionStopsFile,
  GeoStopEntry,
  RegionId,
} from '../src/core/types.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

const loadEdgeGeoIndex = vi.fn();
const loadEdgeGeoRegionStops = vi.fn();

vi.mock('../src/data/edge-storage.js', () => ({
  loadEdgeGeoIndex,
  loadEdgeGeoRegionStops,
}));

const {evaluateNearStops, NEAR_NATIONAL_MAX_PROXIMITY_M} =
  await import('../src/data/near.js');

const TOKYO_STOP: GeoStopEntry = {
  slug: 'toei-tokyo-station',
  code: 'TYO',
  name: 'Tokyo',
  city: 'Chiyoda',
  location: 'Chiyoda, Tokyo',
  region: 'japan',
  lat: 35.6812,
  lon: 139.7671,
  modes: ['METRO'],
  services: ['Toei Asakusa Line'],
  feeds: ['toei-tokyo'],
  wdGrade: 'A',
  weGrade: 'A',
  weekdayTrips: 240,
};

const NATIONAL_STOP: GeoStopEntry = {
  slug: 'amtrak-rural-hub',
  code: 'RUR',
  name: 'Rural Junction',
  city: 'Nowhere',
  location: 'Nowhere, MT',
  region: 'national',
  lat: 48.0,
  lon: -110.0,
  modes: ['RAIL'],
  services: ['Amtrak Empire Builder'],
  feeds: ['amtrak'],
  wdGrade: 'F',
  weGrade: 'F',
  weekdayTrips: 2,
};

const GEO_INDEX: GeoIndex = {
  specVersion: SPEC_VERSION,
  generatedAt: '2026-12-01T00:00:00Z',
  regions: {
    japan: {
      bbox: {minLat: 35.4, maxLat: 35.9, minLon: 139.4, maxLon: 140.1},
      stopCount: 1,
      stopsFile: 'geo/japan.stops.json',
      placesFile: 'geo/japan.places.json',
    },
    national: {
      bbox: {minLat: 47.0, maxLat: 49.0, minLon: -112.0, maxLon: -108.0},
      stopCount: 1,
      stopsFile: 'geo/national.stops.json',
      placesFile: 'geo/national.places.json',
    },
  },
  zip3ToRegion: {},
  fsa1ToRegions: {},
};

function makeStopsFile(
  region: RegionId,
  stops: GeoStopEntry[],
): GeoRegionStopsFile {
  return {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-01T00:00:00Z',
    region,
    stops,
  };
}

const REQUEST = new Request('https://waitgrade.test/api/v1/near');

describe('evaluateNearStops', () => {
  beforeEach(() => {
    loadEdgeGeoIndex.mockReset();
    loadEdgeGeoRegionStops.mockReset();
    loadEdgeGeoIndex.mockResolvedValue(GEO_INDEX);
    loadEdgeGeoRegionStops.mockImplementation(
      async (_req: Request, region: RegionId) => {
        if (region === 'japan') {
          return makeStopsFile('japan', [TOKYO_STOP]);
        }
        if (region === 'national') {
          return makeStopsFile('national', [NATIONAL_STOP]);
        }
        return null;
      },
    );
  });

  it('serves in-radius japan stops when the point falls inside the japan bbox', async () => {
    const result = await evaluateNearStops(REQUEST, 35.681, 139.767, 800);
    expect(result.unavailable).toBe(false);
    if (result.unavailable) {
      return;
    }
    expect(result.payload.covered).toBe(true);
    expect(result.payload.stops).toHaveLength(1);
    expect(result.payload.stops[0].slug).toBe(TOKYO_STOP.slug);
    expect(result.payload.stops[0].region).toBe('japan');
    expect(result.payload.stops[0].distanceM).toBeGreaterThanOrEqual(20);
    expect(result.payload.stops[0].distanceM).toBeLessThanOrEqual(30);
    expect(result.payload.outsideRadiusNearest).toEqual([]);
    expect(loadEdgeGeoRegionStops).toHaveBeenCalledWith(REQUEST, 'japan');
  });

  it('returns outsideRadiusNearest for an out-of-radius point inside the japan bbox', async () => {
    const result = await evaluateNearStops(REQUEST, 35.72, 139.767, 800);
    expect(result.unavailable).toBe(false);
    if (result.unavailable) {
      return;
    }
    expect(result.payload.covered).toBe(true);
    expect(result.payload.stops).toEqual([]);
    expect(result.payload.outsideRadiusNearest).toHaveLength(1);
    expect(result.payload.outsideRadiusNearest[0].slug).toBe(TOKYO_STOP.slug);
    expect(result.payload.outsideRadiusNearest[0].distanceM).toBeGreaterThan(
      800,
    );
  });

  it('respects NEAR_NATIONAL_MAX_PROXIMITY_M for national-only fallback', async () => {
    // ~1.1 km north of NATIONAL_STOP: within NEAR_NATIONAL_MAX_PROXIMITY_M (3350 m)
    const nearby = await evaluateNearStops(REQUEST, 48.01, -110.0, 800);
    expect(nearby.unavailable).toBe(false);
    if (!nearby.unavailable) {
      expect(nearby.payload.covered).toBe(true);
      expect(nearby.payload.stops).toEqual([]);
      expect(nearby.payload.outsideRadiusNearest).toHaveLength(1);
      expect(nearby.payload.outsideRadiusNearest[0].slug).toBe(
        NATIONAL_STOP.slug,
      );
      expect(
        nearby.payload.outsideRadiusNearest[0].distanceM,
      ).toBeLessThanOrEqual(NEAR_NATIONAL_MAX_PROXIMITY_M);
    }

    // ~11 km north of NATIONAL_STOP: inside national bbox, outside max proximity
    const tooFar = await evaluateNearStops(REQUEST, 48.1, -110.0, 800);
    expect(tooFar.unavailable).toBe(false);
    if (!tooFar.unavailable) {
      expect(tooFar.payload.covered).toBe(false);
      expect(tooFar.payload.stops).toEqual([]);
      expect(tooFar.payload.outsideRadiusNearest).toEqual([]);
    }
  });

  it('returns covered: false for coordinates outside every region bbox', async () => {
    const result = await evaluateNearStops(REQUEST, 10.0, 10.0, 800);
    expect(result.unavailable).toBe(false);
    if (result.unavailable) {
      return;
    }
    expect(result.payload.covered).toBe(false);
    expect(result.payload.stops).toEqual([]);
    expect(result.payload.outsideRadiusNearest).toEqual([]);
    expect(loadEdgeGeoRegionStops).not.toHaveBeenCalled();
  });
});

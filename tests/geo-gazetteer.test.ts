import {describe, expect, it} from 'vitest';
import {
  buildAdminBoundariesFile,
  filterBoundariesByBboxes,
} from '../scripts/geo/build-boundaries.js';
import {
  parseGeoJsonPolygonRings,
  parseWofFeature,
} from '../scripts/geo/fetch-wof.js';
import {
  loadCuratedPlaces,
  mergeCuratedAndDiscoveredPlaces,
} from '../scripts/build-geo-gazetteer.js';

describe('WOF GeoJSON boundary parsing', () => {
  it('parses a GeoJSON Polygon with an outer ring and hole in [lon, lat] order', () => {
    const geometry = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-74.0, 40.7],
          [-73.9, 40.7],
          [-73.9, 40.8],
          [-74.0, 40.8],
          [-74.0, 40.7],
        ],
        [
          [-73.97, 40.73],
          [-73.93, 40.73],
          [-73.93, 40.77],
          [-73.97, 40.77],
          [-73.97, 40.73],
        ],
      ],
    };

    const parsed = parseGeoJsonPolygonRings(geometry);

    expect(parsed).toEqual({
      bbox: [40.7, -74.0, 40.8, -73.9],
      rings: [geometry.coordinates],
    });
  });

  it('parses a GeoJSON MultiPolygon into separate polygon ring arrays', () => {
    const geometry = {
      type: 'MultiPolygon' as const,
      coordinates: [
        [
          [
            [-122.5, 37.7],
            [-122.4, 37.7],
            [-122.4, 37.8],
            [-122.5, 37.8],
            [-122.5, 37.7],
          ],
        ],
        [
          [
            [-122.3, 37.75],
            [-122.2, 37.75],
            [-122.2, 37.85],
            [-122.3, 37.85],
            [-122.3, 37.75],
          ],
        ],
      ],
    };

    const parsed = parseGeoJsonPolygonRings(geometry);

    expect(parsed).toEqual({
      bbox: [37.7, -122.5, 37.85, -122.2],
      rings: geometry.coordinates,
    });
  });

  it('extracts a normalized AdminBoundaryRecord from a WOF feature', () => {
    const feature = {
      type: 'Feature' as const,
      properties: {
        'wof:id': 85922583,
        'wof:name': 'San Francisco',
        'wof:country': 'US',
        'sg:province': 'CA',
        'wof:placetype': 'locality',
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-122.52, 37.7],
            [-122.35, 37.7],
            [-122.35, 37.84],
            [-122.52, 37.84],
            [-122.52, 37.7],
          ],
        ],
      },
    };

    const record = parseWofFeature(feature, 'US');

    expect(record).toEqual({
      wofId: 85922583,
      label: 'San Francisco, CA',
      country: 'US',
      bbox: [37.7, -122.52, 37.84, -122.35],
      rings: feature.geometry.coordinates ? [feature.geometry.coordinates] : [],
    });
  });

  it('preserves parentLabel when provided on a WOF borough feature', () => {
    const feature = {
      type: 'Feature' as const,
      properties: {
        'wof:id': 421205765,
        'wof:name': 'Brooklyn',
        'wof:country': 'US',
        'sg:province': 'NY',
        'wof:placetype': 'borough',
        'wof:parent_label': 'New York, NY',
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-74.05, 40.57],
            [-73.83, 40.57],
            [-73.83, 40.74],
            [-74.05, 40.74],
            [-74.05, 40.57],
          ],
        ],
      },
    };

    const record = parseWofFeature(feature, 'US');

    expect(record?.parentLabel).toBe('New York, NY');
    expect(record?.label).toBe('Brooklyn, NY');
  });
});

describe('admin boundaries file builder', () => {
  it('emits version 1 boundaries sorted deterministically by country, label, and wofId', () => {
    const records = [
      {
        wofId: 2,
        label: 'Zürich',
        country: 'CH',
        bbox: [47.3, 8.4, 47.4, 8.6] as [number, number, number, number],
        rings: [],
      },
      {
        wofId: 3,
        label: 'Oakland, CA',
        country: 'US',
        bbox: [37.7, -122.3, 37.9, -122.1] as [number, number, number, number],
        rings: [],
      },
      {
        wofId: 1,
        label: 'Berkeley, CA',
        country: 'US',
        bbox: [37.8, -122.3, 37.9, -122.2] as [number, number, number, number],
        rings: [],
      },
    ];

    const file = buildAdminBoundariesFile(records);

    expect(file.version).toBe(1);
    expect(file.boundaries.map((b) => `${b.country}:${b.label}`)).toEqual([
      'CH:Zürich',
      'US:Berkeley, CA',
      'US:Oakland, CA',
    ]);
  });

  it('filters boundaries to those overlapping padded region bounding boxes', () => {
    const records = [
      {
        wofId: 10,
        label: 'Alpha City, XX',
        country: 'US',
        bbox: [37.75, -122.45, 37.82, -122.38] as [
          number,
          number,
          number,
          number,
        ],
        rings: [],
      },
      {
        wofId: 20,
        label: 'Far Away, YY',
        country: 'US',
        bbox: [25.7, -80.3, 25.8, -80.1] as [number, number, number, number],
        rings: [],
      },
    ];

    const kept = filterBoundariesByBboxes(
      records,
      [{minLat: 37.7, maxLat: 37.85, minLon: -122.5, maxLon: -122.35}],
      0.1,
    );

    expect(kept.map((b) => b.wofId)).toEqual([10]);
  });
});

describe('curated places loading and merging', () => {
  it('loads all 141 curated places (75 US/CA + 66 EU/JP) from config/geo/curated-places.cue', () => {
    const curated = loadCuratedPlaces(process.cwd());
    const euJpRegions = new Set(['france', 'germany', 'japan', 'switzerland']);
    const euJpCount = curated.filter((p) => euJpRegions.has(p.region)).length;

    expect(curated).toHaveLength(141);
    expect(euJpCount).toBe(66);
  });

  it('retains all 66 EU/JP curated places unconditionally even without EU/JP stop coverage', () => {
    const curated = loadCuratedPlaces(process.cwd());
    const euJpRegions = new Set(['france', 'germany', 'japan', 'switzerland']);

    const merged = mergeCuratedAndDiscoveredPlaces(curated, []);
    const keptEuJp = merged.filter((p) => euJpRegions.has(p.region));

    expect(keptEuJp).toHaveLength(66);
    expect(keptEuJp.some((p) => p.key === 'zurich-ch')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'tokyo-jp')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'paris-fr')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'berlin-de')).toBe(true);
  });
});

import {describe, expect, it} from 'vitest';
import {inferGeoRegionsForQuery} from '../src/core/postal-codes.js';
import type {GeoIndex, GeoRegionMeta, RegionId} from '../src/core/types.js';

function regionMeta(slug: string): GeoRegionMeta {
  return {
    bbox: {minLat: 0, maxLat: 1, minLon: 0, maxLon: 1},
    stopCount: 1,
    stopsFile: `geo/${slug}.stops.json`,
    placesFile: `geo/${slug}.places.json`,
  };
}

function makeGeoIndex(overrides?: Partial<GeoIndex>): GeoIndex {
  return {
    generatedAt: '2026-01-01T00:00:00Z',
    specVersion: '0.4',
    regions: {
      nyc: regionMeta('nyc'),
      'bay-area': regionMeta('bay-area'),
      japan: regionMeta('japan'),
      switzerland: regionMeta('switzerland'),
      france: regionMeta('france'),
      germany: regionMeta('germany'),
    },
    zip3ToRegion: {
      '100': 'nyc',
      '101': 'nyc',
      '123': 'nyc',
      '941': 'bay-area',
      '999': 'nyc',
    } as Record<string, RegionId>,
    fsa1ToRegions: {},
    postalPrefixToRegions: {
      '1003': ['switzerland'],
      '100-': ['japan'],
      '10117': ['germany'],
      '75001': ['france'],
    } as Record<string, RegionId[]>,
    ...overrides,
  };
}

describe('inferGeoRegionsForQuery', () => {
  const geoIndex = makeGeoIndex();
  const allRegions = Object.keys(geoIndex.regions);

  it('resolves 4-digit European postal codes without falling back to US zip3', () => {
    expect(inferGeoRegionsForQuery('1003', geoIndex)).toEqual(['switzerland']);
    expect(inferGeoRegionsForQuery('9999', geoIndex)).toEqual([]);
  });

  it('distinguishes US 5-digit ZIP codes from colliding 5-digit European postal codes', () => {
    expect(inferGeoRegionsForQuery('10001', geoIndex)).toEqual(['nyc']);
    expect(inferGeoRegionsForQuery('10117', geoIndex)).toEqual(['germany']);
    expect(inferGeoRegionsForQuery('10118', geoIndex)).toEqual(['nyc']);
    expect(inferGeoRegionsForQuery('75001', geoIndex)).toEqual(['france']);
  });

  it('resolves Japanese NNN-NNNN postal codes without colliding with US zip3', () => {
    expect(inferGeoRegionsForQuery('100-0005', geoIndex)).toEqual(['japan']);
  });

  it('treats leading street numbers as general queries while matching exact 3-digit zip3', () => {
    expect(inferGeoRegionsForQuery('123 Valencia St', geoIndex)).toEqual(
      allRegions,
    );
    expect(inferGeoRegionsForQuery('941', geoIndex)).toEqual(['bay-area']);
  });
});

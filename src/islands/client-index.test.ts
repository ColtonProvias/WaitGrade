import {describe, expect, it} from 'vitest';
import type {GeoPlaceEntry} from '../core/types.js';
import {
  computePlacePopulationBonus,
  resolveBestGeoPlace,
  scoreGeoPlaceMatch,
} from './client-index.js';

const BROOKLYN_NY: GeoPlaceEntry = {
  kind: 'city',
  key: 'brooklyn-ny',
  label: 'Brooklyn, NY',
  region: 'nyc',
  lat: 40.6501,
  lon: -73.94958,
  population: 2_736_074,
};

const BROOKLYN_MD: GeoPlaceEntry = {
  kind: 'city',
  key: 'brooklyn-md',
  label: 'Brooklyn, MD',
  region: 'dc-baltimore',
  lat: 39.2248,
  lon: -76.6125,
  population: 11_500,
};

describe('computePlacePopulationBonus', () => {
  it('returns 0 for missing, non-positive, or non-finite values', () => {
    expect(computePlacePopulationBonus(undefined)).toBe(0);
    expect(computePlacePopulationBonus(0)).toBe(0);
    expect(computePlacePopulationBonus(-100)).toBe(0);
    expect(computePlacePopulationBonus(Number.NaN)).toBe(0);
    expect(computePlacePopulationBonus(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('returns a monotonic bonus bounded strictly within (0, 0.99]', () => {
    const small = computePlacePopulationBonus(11_500);
    const large = computePlacePopulationBonus(2_736_074);
    const huge = computePlacePopulationBonus(1e20);

    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThan(small);
    expect(huge).toBe(0.99);
  });
});

describe('scoreGeoPlaceMatch and resolveBestGeoPlace', () => {
  it('prefers Brooklyn, NY over Brooklyn, MD regardless of input order', () => {
    expect(resolveBestGeoPlace([BROOKLYN_MD, BROOKLYN_NY], 'Brooklyn')).toEqual(
      BROOKLYN_NY,
    );
    expect(resolveBestGeoPlace([BROOKLYN_NY, BROOKLYN_MD], 'Brooklyn')).toEqual(
      BROOKLYN_NY,
    );
  });

  it('keeps preferredRegion ahead of population', () => {
    const result = resolveBestGeoPlace(
      [BROOKLYN_NY, BROOKLYN_MD],
      'Brooklyn',
      'dc-baltimore',
    );
    expect(result).toEqual(BROOKLYN_MD);
  });

  it('keeps match tier and kind priority ahead of population', () => {
    // Arrange
    const smallExactCity: GeoPlaceEntry = {
      kind: 'city',
      key: 'alpha-small',
      label: 'Alpha, CA',
      region: 'bay-area',
      lat: 37.7,
      lon: -122.4,
      population: 1_000,
    };
    const hugePrefixNeighborhood: GeoPlaceEntry = {
      kind: 'neighborhood',
      key: 'alpha-heights',
      label: 'Alpha Heights, CA',
      region: 'bay-area',
      lat: 37.71,
      lon: -122.41,
      population: 9_000_000,
    };
    const hugeLandmarkExact: GeoPlaceEntry = {
      kind: 'landmark',
      key: 'alpha-landmark',
      label: 'Alpha, CA',
      region: 'bay-area',
      lat: 37.72,
      lon: -122.42,
      population: 9_000_000,
    };

    // Act
    const cityVsPrefix = scoreGeoPlaceMatch(smallExactCity, 'Alpha');
    const prefixScore = scoreGeoPlaceMatch(hugePrefixNeighborhood, 'Alpha');
    const landmarkScore = scoreGeoPlaceMatch(hugeLandmarkExact, 'Alpha');

    // Assert
    expect(cityVsPrefix).toBeGreaterThan(prefixScore);
    expect(cityVsPrefix).toBeGreaterThan(landmarkScore);
  });

  it('falls back to alphabetical order when populations are missing, zero, or NaN', () => {
    // Arrange
    const bPlace: GeoPlaceEntry = {
      kind: 'city',
      key: 'springfield-b',
      label: 'Springfield, OH',
      region: 'nyc',
      lat: 39.9,
      lon: -83.8,
      population: Number.NaN,
    };
    const aPlace: GeoPlaceEntry = {
      kind: 'city',
      key: 'springfield-a',
      label: 'Springfield, IL',
      region: 'chicago',
      lat: 39.78,
      lon: -89.65,
      population: 0,
    };

    // Act
    const resolved = resolveBestGeoPlace([bPlace, aPlace], 'Springfield');

    // Assert
    expect(resolved).toEqual(aPlace);
  });

  it('prefers metro places over national fallback regardless of population', () => {
    // Arrange
    const nationalHuge: GeoPlaceEntry = {
      kind: 'city',
      key: 'center-city-us',
      label: 'Center City, TX',
      region: 'national',
      lat: 32.7,
      lon: -96.8,
      population: 5_000_000,
    };
    const metroSmall: GeoPlaceEntry = {
      kind: 'city',
      key: 'center-city-ca',
      label: 'Center City, CA',
      region: 'bay-area',
      lat: 37.7,
      lon: -122.4,
      population: 5_000,
    };

    // Act
    const resolved = resolveBestGeoPlace(
      [nationalHuge, metroSmall],
      'Center City',
    );

    // Assert
    expect(resolved).toEqual(metroSmall);
  });
});

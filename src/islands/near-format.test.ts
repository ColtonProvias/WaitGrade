import {describe, expect, it} from 'vitest';
import type {GeoPlaceEntry} from '../core/types.js';
import {rankNearPlaceSuggestions} from './near-format.js';

const BROOKLYN_MD: GeoPlaceEntry = {
  kind: 'city',
  key: 'brooklyn-md',
  label: 'Brooklyn, MD',
  region: 'dc-baltimore',
  lat: 39.2248,
  lon: -76.6125,
  population: 11_500,
};

const BROOKLYN_NY: GeoPlaceEntry = {
  kind: 'city',
  key: 'brooklyn-ny',
  label: 'Brooklyn, NY',
  region: 'nyc',
  lat: 40.6501,
  lon: -73.94958,
  population: 2_736_074,
};

describe('rankNearPlaceSuggestions', () => {
  it('ranks Brooklyn, NY ahead of Brooklyn, MD when contextRegion is unset', () => {
    // Act
    const result = rankNearPlaceSuggestions(
      [BROOKLYN_MD, BROOKLYN_NY],
      'Brooklyn',
      undefined,
    );

    // Assert
    expect(result).toEqual([BROOKLYN_NY, BROOKLYN_MD]);
  });

  it('ranks Brooklyn, MD ahead of Brooklyn, NY when contextRegion is dc-baltimore', () => {
    // Act
    const result = rankNearPlaceSuggestions(
      [BROOKLYN_NY, BROOKLYN_MD],
      'Brooklyn',
      'dc-baltimore',
    );

    // Assert
    expect(result).toEqual([BROOKLYN_MD, BROOKLYN_NY]);
  });
});

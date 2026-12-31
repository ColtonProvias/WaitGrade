import {describe, expect, it} from 'vitest';
import type {GeoPlaceEntry} from '../core/types.js';
import type {LookupStationOption} from './client-index.js';
import {buildUnifiedSuggestions} from './trip-lookup-state.js';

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

describe('buildUnifiedSuggestions', () => {
  it('ranks Brooklyn, NY ahead of Brooklyn, MD for query "Brooklyn"', () => {
    // Act
    const result = buildUnifiedSuggestions(
      [],
      [BROOKLYN_MD, BROOKLYN_NY],
      'Brooklyn',
      10,
    );

    // Assert
    expect(result.total).toBe(2);
    expect(result.items[0]).toEqual({kind: 'place', place: BROOKLYN_NY});
    expect(result.items[1]).toEqual({kind: 'place', place: BROOKLYN_MD});
  });

  it('keeps a featured exact-name station ahead of a high-population metro city', () => {
    // Arrange
    const featuredStation: LookupStationOption = {
      slug: 'brooklyn-hub',
      name: 'Brooklyn',
      location: 'Brooklyn, NY',
      region: 'nyc',
      isFeatured: true,
      weekdayTrips: 5000,
    };

    // Act
    const result = buildUnifiedSuggestions(
      [featuredStation],
      [BROOKLYN_MD, BROOKLYN_NY],
      'Brooklyn',
      10,
    );

    // Assert
    expect(result.items[0]).toEqual({
      kind: 'station',
      station: featuredStation,
    });
    expect(result.items[1]).toEqual({kind: 'place', place: BROOKLYN_NY});
  });
});

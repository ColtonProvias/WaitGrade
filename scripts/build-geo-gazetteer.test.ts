import {describe, expect, it} from 'vitest';
import type {GeoPlaceEntry} from '../src/core/types.js';
import {
  GEO_PLACES_MAX_BYTES,
  formatPlacesTsv,
  mergeCuratedAndDiscoveredPlaces,
} from './build-geo-gazetteer.js';
import type {CandidatePlace} from './geo/fetch-geonames.js';

describe('build-geo-gazetteer', () => {
  it('exports GEO_PLACES_MAX_BYTES as 256 KiB', () => {
    expect(GEO_PLACES_MAX_BYTES).toBe(256 * 1024);
  });

  it('formats 8-column places.tsv with rounded positive population and blank non-positive population', () => {
    // Arrange
    const rows: CandidatePlace[] = [
      {
        kind: 'city',
        key: 'brooklyn-ny',
        label: 'Brooklyn, NY',
        region: 'nyc',
        lat: 40.6501,
        lon: -73.94958,
        aliases: ['Kings County', 'BK'],
        isCurated: false,
        isIndexedCity: true,
        isZcta: false,
        population: 2_736_074.4,
        minDistKm: 0.2,
      },
      {
        kind: 'neighborhood',
        key: 'park-slope-brooklyn',
        label: 'Park Slope · Brooklyn, NY',
        region: 'nyc',
        lat: 40.6721,
        lon: -73.9815,
        isCurated: true,
        isIndexedCity: true,
        isZcta: false,
        population: 0,
        minDistKm: 0,
      },
    ];

    // Act
    const tsv = formatPlacesTsv(rows);

    // Assert
    expect(tsv).toBe(
      [
        'kind\tkey\tlabel\tregion\tlat\tlon\taliases\tpopulation',
        'city\tbrooklyn-ny\tBrooklyn, NY\tnyc\t40.6501\t-73.94958\tKings County|BK\t2736074',
        'neighborhood\tpark-slope-brooklyn\tPark Slope · Brooklyn, NY\tnyc\t40.6721\t-73.9815\t\t',
        '',
      ].join('\n'),
    );
  });

  it('defaults curated city population to 1_000_000, neighborhood to 0, and keeps explicit/discovered populations', () => {
    // Arrange
    const curated: GeoPlaceEntry[] = [
      {
        kind: 'city',
        key: 'paris-fr',
        label: 'Paris, FR',
        region: 'paris',
        lat: 48.8566,
        lon: 2.3522,
      },
      {
        kind: 'neighborhood',
        key: 'castro-sf',
        label: 'The Castro · San Francisco, CA',
        region: 'bay-area',
        lat: 37.7609,
        lon: -122.435,
      },
      {
        kind: 'neighborhood',
        key: 'mission-district',
        label: 'Mission District · San Francisco, CA',
        region: 'bay-area',
        lat: 37.75993,
        lon: -122.41914,
        population: 60_000,
      },
    ];
    const discovered: CandidatePlace[] = [
      {
        kind: 'city',
        key: 'brooklyn-md',
        label: 'Brooklyn, MD',
        region: 'dc-baltimore',
        lat: 39.2248,
        lon: -76.6125,
        isCurated: false,
        isIndexedCity: false,
        isZcta: false,
        population: 11_500,
        minDistKm: 1.5,
      },
    ];

    // Act
    const merged = mergeCuratedAndDiscoveredPlaces(curated, discovered);
    const popByKey = new Map(merged.map((p) => [p.key, p.population]));

    // Assert
    expect(popByKey.get('paris-fr')).toBe(1_000_000);
    expect(popByKey.get('castro-sf')).toBe(0);
    expect(popByKey.get('mission-district')).toBe(60_000);
    expect(popByKey.get('brooklyn-md')).toBe(11_500);
  });
});

import {describe, expect, it, vi} from 'vitest';

vi.mock('cloudflare:workers', () => ({env: {}}));

const {parseNearQueryParams} = await import('../src/data/near.js');

const LAT_RANGE = 'Parameter lat must be a finite number in [-90, 90]';
const LON_RANGE = 'Parameter lon must be a finite number in [-180, 180]';

function parse(query: string) {
  return parseNearQueryParams(new URLSearchParams(query));
}

describe('parseNearQueryParams', () => {
  it.each([
    ['lon=-122', 'Missing required query parameter: lat'],
    ['lat=&lon=-122', 'Missing required query parameter: lat'],
    ['lat=%20%20&lon=-122', 'Missing required query parameter: lat'],
    ['lat=37', 'Missing required query parameter: lon'],
    ['lat=37&lon=', 'Missing required query parameter: lon'],
    ['lat=abc&lon=', 'Missing required query parameter: lon'],
    ['lat=abc&lon=-122', LAT_RANGE],
    ['lat=90.0001&lon=0', LAT_RANGE],
    ['lat=-91&lon=0', LAT_RANGE],
    ['lat=Infinity&lon=0', LAT_RANGE],
    ['lat=NaN&lon=0', LAT_RANGE],
    ['lat=0&lon=180.5', LON_RANGE],
  ])('rejects %s', (query, error) => {
    expect(parse(query)).toEqual({ok: false, error});
  });

  it.each([
    ['lat=90&lon=-180', 90, -180, 800],
    ['lat=%2037.5%20&lon=-122', 37.5, -122, 800],
    ['lat=0x10&lon=0', 16, 0, 800],
    ['lat=1e1&lon=0', 10, 0, 800],
    ['lat=37.75249&lon=-122.41549', 37.752, -122.415, 800],
    ['lat=-0.0001&lon=0', 0, 0, 800],
    ['lat=10&lat=20&lon=0', 10, 0, 800],
    ['lat=0&lon=0&radius_m=150', 0, 0, 400],
    ['lat=0&lon=0&radius_m=1649', 0, 0, 1600],
    ['lat=0&lon=0&radius_m=5000', 0, 0, 3200],
    ['lat=0&lon=0&radius_m=abc', 0, 0, 800],
    ['lat=0&lon=0&radius_m=', 0, 0, 800],
  ])('accepts %s', (query, lat, lon, radiusM) => {
    const parsed = parse(query);
    expect(parsed).toEqual({ok: true, lat, lon, radiusM});
    if (parsed.ok) {
      expect(Object.is(parsed.lat, -0)).toBe(false);
    }
  });
});

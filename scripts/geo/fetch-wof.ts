import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {SPEC_VERSION} from '../../src/core/constants.js';

/** Bounding box tuple in `[minLat, minLon, maxLat, maxLon]` order. */
export type LatLonBbox = [number, number, number, number];

/** GeoJSON position tuple in `[lon, lat]` order. */
export type LonLatCoord = [number, number];

/** Single administrative boundary record serialized to `.cache/geo/admin-boundaries.json`. */
export interface AdminBoundaryRecord {
  readonly wofId: number;
  readonly label: string;
  readonly country: string;
  readonly parentLabel?: string;
  readonly bbox: LatLonBbox;
  /** MultiPolygon rings in GeoJSON `[lon, lat]` order (`rings[poly][ring][pt]`). */
  readonly rings: LonLatCoord[][][];
}

/** Envelope serialized to `.cache/geo/admin-boundaries.json`. */
export interface AdminBoundariesFile {
  readonly version: 1;
  readonly boundaries: AdminBoundaryRecord[];
}

/** GeoJSON Polygon or MultiPolygon geometry payload. */
export interface GeoJsonGeometry {
  readonly type: 'Polygon' | 'MultiPolygon';
  readonly coordinates: unknown;
}

/** Minimal Who's On First GeoJSON Feature shape consumed by {@link parseWofFeature}. */
export interface WofGeoJsonFeature {
  readonly type: 'Feature';
  readonly properties?: Readonly<Record<string, unknown>> | null;
  readonly geometry?: GeoJsonGeometry | null;
}

/**
 * Default Who's On First administrative boundary GeoJSON archive URLs keyed by ISO-2 country.
 * Derived from public-domain / CC0 Who's On First data repositories (geocode.earth / sfomuseum).
 */
export const WOF_BOUNDARY_ARCHIVE_URLS: Readonly<Record<string, string>> = {
  US: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-us-locality-latest.geojson.gz',
  CA: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-ca-locality-latest.geojson.gz',
  FR: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-fr-locality-latest.geojson.gz',
  DE: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-de-locality-latest.geojson.gz',
  CH: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-ch-locality-latest.geojson.gz',
  JP: 'https://data.geocode.earth/wof/dist/shapefiles/whosonfirst-data-admin-jp-locality-latest.geojson.gz',
};

function parseRing(rawRing: unknown): LonLatCoord[] | null {
  if (!Array.isArray(rawRing) || rawRing.length < 4) {
    return null;
  }
  const coords: LonLatCoord[] = [];
  for (const pt of rawRing) {
    if (!Array.isArray(pt) || pt.length < 2) {
      return null;
    }
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return null;
    }
    coords.push([lon, lat]);
  }
  if (coords.length < 4) {
    return null;
  }
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([first[0], first[1]]);
  }
  return coords;
}

function parsePolygonRings(rawPoly: unknown): LonLatCoord[][] | null {
  if (!Array.isArray(rawPoly) || rawPoly.length === 0) {
    return null;
  }
  const outer = parseRing(rawPoly[0]);
  if (!outer) {
    return null;
  }
  const rings: LonLatCoord[][] = [outer];
  for (let i = 1; i < rawPoly.length; i += 1) {
    const hole = parseRing(rawPoly[i]);
    if (hole) {
      rings.push(hole);
    }
  }
  return rings;
}

/**
 * Parses a GeoJSON `Polygon` or `MultiPolygon` geometry into `[lon, lat]` MultiPolygon
 * ring arrays and computes its `[minLat, minLon, maxLat, maxLon]` bounding box.
 */
export function parseGeoJsonPolygonRings(
  geometry: GeoJsonGeometry | null | undefined,
): {bbox: LatLonBbox; rings: LonLatCoord[][][]} | null {
  if (!geometry || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const rawPolys =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];

  const rings: LonLatCoord[][][] = [];
  for (const rawPoly of rawPolys) {
    const parsedPoly = parsePolygonRings(rawPoly);
    if (parsedPoly) {
      rings.push(parsedPoly);
    }
  }
  if (rings.length === 0) {
    return null;
  }

  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLon = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;

  for (const poly of rings) {
    const outer = poly[0];
    for (const [lon, lat] of outer) {
      if (lat < minLat) {
        minLat = lat;
      }
      if (lat > maxLat) {
        maxLat = lat;
      }
      if (lon < minLon) {
        minLon = lon;
      }
      if (lon > maxLon) {
        maxLon = lon;
      }
    }
  }
  if (!Number.isFinite(minLat) || !Number.isFinite(minLon)) {
    return null;
  }
  return {bbox: [minLat, minLon, maxLat, maxLon], rings};
}

function readStringProp(
  props: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const val = props[key];
  return typeof val === 'string' && val.trim().length > 0
    ? val.trim()
    : undefined;
}

/** Converts a Who's On First GeoJSON feature into an {@link AdminBoundaryRecord}. */
export function parseWofFeature(
  feature: WofGeoJsonFeature,
  fallbackCountry: string,
): AdminBoundaryRecord | null {
  const props = feature.properties;
  if (!props) {
    return null;
  }
  const rawId = props['wof:id'];
  const wofId = typeof rawId === 'number' ? rawId : Number(rawId);
  if (!Number.isInteger(wofId) || wofId <= 0) {
    return null;
  }
  const name = readStringProp(props, 'wof:name');
  if (!name) {
    return null;
  }
  const country = (
    readStringProp(props, 'wof:country') ?? fallbackCountry
  ).toUpperCase();
  const province =
    readStringProp(props, 'sg:province') ??
    readStringProp(props, 'wof:region_code');
  const label = province && !name.includes(',') ? `${name}, ${province}` : name;
  const parentLabel = readStringProp(props, 'wof:parent_label');
  const parsedGeom = parseGeoJsonPolygonRings(feature.geometry);
  if (!parsedGeom) {
    return null;
  }
  return {
    wofId,
    label,
    country,
    ...(parentLabel ? {parentLabel} : {}),
    bbox: parsedGeom.bbox,
    rings: parsedGeom.rings,
  };
}

/** Downloads and caches a raw WOF GeoJSON boundary file for `country` if not already cached. */
export async function fetchWofCountryGeoJson(
  country: string,
  cacheDir: string,
  refresh = false,
): Promise<string | null> {
  const iso = country.toUpperCase();
  const cachedGeoJson = join(cacheDir, `wof-${iso.toLowerCase()}.geojson`);
  if (!refresh && existsSync(cachedGeoJson)) {
    return readFileSync(cachedGeoJson, 'utf-8');
  }
  const url = WOF_BOUNDARY_ARCHIVE_URLS[iso];
  if (!url) {
    return null;
  }
  console.log(`[build-geo-gazetteer] Downloading WOF ${iso} from ${url}...`);
  const res = await fetch(url, {
    headers: {'User-Agent': `WaitGrade-Gazetteer/${SPEC_VERSION}`},
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading WOF ${iso} (${url})`);
  }
  const text = await res.text();
  writeFileSync(cachedGeoJson, text, 'utf-8');
  return text;
}

import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {SPEC_VERSION} from '../../src/core/constants.js';
import {writeJsonArrayStream} from './build-boundaries.js';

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
 * Default Who's On First administrative boundary Shapefile ZIP archive URLs keyed by ISO-2 country.
 * Derived from public-domain / CC0 Who's On First data repositories (geocode.earth / sfomuseum).
 */
export const WOF_BOUNDARY_ARCHIVE_URLS: Readonly<Record<string, string>> = {
  US: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-us-latest.zip',
  CA: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-ca-latest.zip',
  FR: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-fr-latest.zip',
  DE: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-de-latest.zip',
  CH: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-ch-latest.zip',
  JP: 'https://data.geocode.earth/wof/dist/shapefile/whosonfirst-data-admin-jp-latest.zip',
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

/**
 * Downloads and caches parsed WOF locality + borough boundary records for `country`
 * via HTTP Range extraction of `whosonfirst-data-admin-<cc>-latest.zip`.
 */
export async function fetchWofCountryBoundaries(
  country: string,
  cacheDir: string,
  refresh = false,
): Promise<AdminBoundaryRecord[]> {
  const iso = country.toUpperCase();
  const cachedPath = join(cacheDir, `wof-${iso.toLowerCase()}-boundaries.json`);
  if (!refresh && existsSync(cachedPath)) {
    return JSON.parse(
      readFileSync(cachedPath, 'utf-8'),
    ) as AdminBoundaryRecord[];
  }
  const url = WOF_BOUNDARY_ARCHIVE_URLS[iso];
  if (!url) {
    return [];
  }
  const {
    attachBoroughParentLabels,
    fetchZipEntriesViaRange,
    parseRegionCodeMap,
    parseWofShapefileBoundaries,
  } = await import('./wof-shapefile.js');
  const prefix = `whosonfirst-data-admin-${iso.toLowerCase()}-`;
  const wanted = new Set([
    `${prefix}region-polygon.dbf`,
    `${prefix}locality-polygon.shp`,
    `${prefix}locality-polygon.dbf`,
    `${prefix}borough-polygon.shp`,
    `${prefix}borough-polygon.dbf`,
  ]);
  console.log(
    `[build-geo-gazetteer] Range-fetching WOF ${iso} polygons from ${url}...`,
  );
  const files = await fetchZipEntriesViaRange(
    url,
    `WaitGrade-Gazetteer/${SPEC_VERSION}`,
    (name) => wanted.has(name),
  );
  const regionDbf = files.get(`${prefix}region-polygon.dbf`);
  const regionCodes = regionDbf
    ? parseRegionCodeMap(regionDbf)
    : new Map<string, string>();
  const locShp = files.get(`${prefix}locality-polygon.shp`);
  const locDbf = files.get(`${prefix}locality-polygon.dbf`);
  const rawLocalities =
    locShp && locDbf
      ? parseWofShapefileBoundaries({
          shp: locShp,
          dbf: locDbf,
          country: iso,
          regionCodes,
        })
      : [];
  const localities: AdminBoundaryRecord[] = rawLocalities.map(
    ({parentId: _parentId, ...rest}) => rest,
  );
  const borShp = files.get(`${prefix}borough-polygon.shp`);
  const borDbf = files.get(`${prefix}borough-polygon.dbf`);
  const rawBoroughs =
    borShp && borDbf
      ? parseWofShapefileBoundaries({
          shp: borShp,
          dbf: borDbf,
          country: iso,
          regionCodes,
        })
      : [];
  const boroughs = attachBoroughParentLabels(rawBoroughs, localities);
  const combined = [...localities, ...boroughs];
  writeJsonArrayStream(cachedPath, combined);
  return combined;
}

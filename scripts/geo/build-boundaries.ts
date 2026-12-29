import {closeSync, mkdirSync, openSync, writeSync} from 'node:fs';
import {dirname} from 'node:path';
import type {
  AdminBoundariesFile,
  AdminBoundaryRecord,
  LatLonBbox,
} from './fetch-wof.js';

/** Default padding in degrees (~2 km) around each polygon bbox for stop-proximity filtering. */
export const STOP_BOUNDARY_PAD_DEG = 0.02;

const STOP_GRID_CELL_DEG = 0.1;

/** Axis-aligned geographic bounding box used for spatial filtering. */
export interface GeoBbox {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}

/** Minimal latitude/longitude coordinate used for stop-proximity filtering. */
export interface StopCoord {
  readonly lat: number;
  readonly lon: number;
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bboxesOverlap(a: LatLonBbox, b: GeoBbox, padDeg: number): boolean {
  const [aMinLat, aMinLon, aMaxLat, aMaxLon] = a;
  return (
    aMaxLat >= b.minLat - padDeg &&
    aMinLat <= b.maxLat + padDeg &&
    aMaxLon >= b.minLon - padDeg &&
    aMinLon <= b.maxLon + padDeg
  );
}

/** Filters boundary records to those intersecting at least one padded region bbox. */
export function filterBoundariesByBboxes(
  records: readonly AdminBoundaryRecord[],
  bboxes: readonly GeoBbox[],
  padDeg: number,
): AdminBoundaryRecord[] {
  if (bboxes.length === 0) {
    return [...records];
  }
  return records.filter((rec) =>
    bboxes.some((bbox) => bboxesOverlap(rec.bbox, bbox, padDeg)),
  );
}

/**
 * Filters boundary records to those whose padded bounding box contains at least
 * one transit stop coordinate, avoiding pulling unrelated rural polygons inside
 * broad national bounding boxes.
 */
export function filterBoundariesByStops(
  records: readonly AdminBoundaryRecord[],
  stops: readonly StopCoord[],
  padDeg = STOP_BOUNDARY_PAD_DEG,
): AdminBoundaryRecord[] {
  if (stops.length === 0) {
    return [...records];
  }
  const grid = new Map<string, StopCoord[]>();
  for (const s of stops) {
    const key = `${Math.floor(s.lat / STOP_GRID_CELL_DEG)}:${Math.floor(s.lon / STOP_GRID_CELL_DEG)}`;
    const bucket = grid.get(key);
    if (bucket) {
      bucket.push(s);
    } else {
      grid.set(key, [s]);
    }
  }
  return records.filter((rec) => {
    const minLat = rec.bbox[0] - padDeg;
    const minLon = rec.bbox[1] - padDeg;
    const maxLat = rec.bbox[2] + padDeg;
    const maxLon = rec.bbox[3] + padDeg;
    const c0Lat = Math.floor(minLat / STOP_GRID_CELL_DEG);
    const c1Lat = Math.floor(maxLat / STOP_GRID_CELL_DEG);
    const c0Lon = Math.floor(minLon / STOP_GRID_CELL_DEG);
    const c1Lon = Math.floor(maxLon / STOP_GRID_CELL_DEG);
    for (let cLat = c0Lat; cLat <= c1Lat; cLat += 1) {
      for (let cLon = c0Lon; cLon <= c1Lon; cLon += 1) {
        const pts = grid.get(`${cLat}:${cLon}`);
        if (!pts) {
          continue;
        }
        for (const pt of pts) {
          if (
            pt.lat >= minLat &&
            pt.lat <= maxLat &&
            pt.lon >= minLon &&
            pt.lon <= maxLon
          ) {
            return true;
          }
        }
      }
    }
    return false;
  });
}

/** Builds a deterministically sorted `version: 1` admin boundaries envelope. */
export function buildAdminBoundariesFile(
  records: readonly AdminBoundaryRecord[],
): AdminBoundariesFile {
  const sorted = [...records].sort(
    (a, b) =>
      compareLex(a.country, b.country) ||
      compareLex(a.label, b.label) ||
      a.wofId - b.wofId,
  );
  return {
    version: 1,
    boundaries: sorted,
  };
}

/**
 * Streams a JSON array to `outPath` one element at a time so large polygon
 * collections cannot hit V8's maximum string length during serialization.
 */
export function writeJsonArrayStream<T>(
  outPath: string,
  items: readonly T[],
  prefix = '[',
  suffix = ']\n',
): void {
  mkdirSync(dirname(outPath), {recursive: true});
  const fd = openSync(outPath, 'w');
  try {
    writeSync(fd, prefix, null, 'utf-8');
    for (let i = 0; i < items.length; i += 1) {
      const chunk = (i > 0 ? ',' : '') + JSON.stringify(items[i]);
      writeSync(fd, chunk, null, 'utf-8');
    }
    writeSync(fd, suffix, null, 'utf-8');
  } finally {
    closeSync(fd);
  }
}

/** Writes an {@link AdminBoundariesFile} JSON document to `outPath` via streaming. */
export function writeAdminBoundaries(
  outPath: string,
  file: AdminBoundariesFile,
): void {
  writeJsonArrayStream(
    outPath,
    file.boundaries,
    `{"version":${file.version},"boundaries":[`,
    ']}\n',
  );
}

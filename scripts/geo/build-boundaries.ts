import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import type {
  AdminBoundariesFile,
  AdminBoundaryRecord,
  LatLonBbox,
} from './fetch-wof.js';

/** Axis-aligned geographic bounding box used for spatial filtering. */
export interface GeoBbox {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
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

/** Writes an {@link AdminBoundariesFile} JSON document to `outPath`. */
export function writeAdminBoundaries(
  outPath: string,
  file: AdminBoundariesFile,
): void {
  mkdirSync(dirname(outPath), {recursive: true});
  writeFileSync(outPath, `${JSON.stringify(file)}\n`, 'utf-8');
}

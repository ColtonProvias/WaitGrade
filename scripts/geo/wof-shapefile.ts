/**
 * Pure Node parser and HTTP Range ZIP extractor for Who's On First
 * administrative Shapefile archives (`whosonfirst-data-admin-<cc>-latest.zip`).
 */

import {inflateRawSync} from 'node:zlib';
import type {
  AdminBoundaryRecord,
  LatLonBbox,
  LonLatCoord,
} from './fetch-wof.js';

const COUNTRY_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  FR: 'France',
  DE: 'Germany',
  CH: 'Switzerland',
  JP: 'Japan',
};

const STATE_CODE_COUNTRIES = new Set(['US', 'CA']);

interface DbfField {
  readonly name: string;
  readonly length: number;
  readonly offset: number;
}

interface ParsedDbf {
  readonly fields: DbfField[];
  readonly rows: Array<Record<string, string>>;
}

/** Parsed boundary record with WOF parent ID preserved for borough joining. */
export interface WofShapefileBoundary extends AdminBoundaryRecord {
  readonly parentId?: number;
}

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly localHeaderOffset: number;
}

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i += 1) {
    const ch = bytes[i];
    if (ch === 0) {
      break;
    }
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

/** Parses an ESRI `.dbf` table buffer into UTF-8 trimmed row objects. */
export function parseDbfRows(dbf: Uint8Array): ParsedDbf {
  const dv = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength);
  const recordCount = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  const decoder = new TextDecoder('utf-8');

  const fields: DbfField[] = [];
  let fieldOffset = 1;
  for (let pos = 32; pos + 32 <= headerLen && dbf[pos] !== 0x0d; pos += 32) {
    const name = readAscii(dbf, pos, pos + 11);
    const length = dbf[pos + 16];
    fields.push({name, length, offset: fieldOffset});
    fieldOffset += length;
  }

  const rows: Array<Record<string, string>> = [];
  for (let i = 0; i < recordCount; i += 1) {
    const rowStart = headerLen + i * recordLen;
    if (rowStart + recordLen > dbf.byteLength) {
      break;
    }
    // 0x2A ('*') marks a logically deleted DBF record.
    if (dbf[rowStart] === 0x2a) {
      continue;
    }
    const row: Record<string, string> = {};
    for (const f of fields) {
      const start = rowStart + f.offset;
      const val = decoder.decode(dbf.subarray(start, start + f.length)).trim();
      if (val) {
        row[f.name] = val;
      }
    }
    rows.push(row);
  }
  return {fields, rows};
}

/** Maps WOF `region_id` values to 2-letter US state / CA province codes. */
export function parseRegionCodeMap(regionDbf: Uint8Array): Map<string, string> {
  const {rows} = parseDbfRows(regionDbf);
  const map = new Map<string, string>();
  for (const row of rows) {
    const id = row.id;
    const rawCode = row.iso_code || row.hasc_id || '';
    if (!id || !rawCode) {
      continue;
    }
    const code = rawCode.includes('-')
      ? rawCode.slice(rawCode.lastIndexOf('-') + 1).toUpperCase()
      : rawCode.toUpperCase();
    if (/^[A-Z]{2}$/.test(code)) {
      map.set(id, code);
    }
  }
  return map;
}

/** Computes signed shoelace area (`< 0` = clockwise outer ring in ESRI SHP). */
function ringSignedArea(ring: readonly LonLatCoord[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum;
}

function groupRingsIntoMultiPolygon(
  rawRings: readonly LonLatCoord[][],
): LonLatCoord[][][] {
  const polygons: LonLatCoord[][][] = [];
  for (const ring of rawRings) {
    if (ring.length < 4) {
      continue;
    }
    // ESRI Shapefile convention: positive shoelace sum = clockwise = outer shell;
    // negative = counter-clockwise = interior hole of the preceding outer shell.
    const isOuter = ringSignedArea(ring) >= 0 || polygons.length === 0;
    if (isOuter) {
      polygons.push([ring]);
    } else {
      polygons[polygons.length - 1].push(ring);
    }
  }
  return polygons;
}

function formatLocalityLabel(
  name: string,
  country: string,
  regionId: string | undefined,
  regionCodes: ReadonlyMap<string, string>,
): string {
  if (name.includes(',')) {
    return name;
  }
  if (STATE_CODE_COUNTRIES.has(country) && regionId) {
    const code = regionCodes.get(regionId);
    if (code) {
      return `${name}, ${code}`;
    }
  }
  const countryName = COUNTRY_DISPLAY_NAMES[country];
  return countryName ? `${name}, ${countryName}` : name;
}

function computeBbox(rings: readonly LonLatCoord[][][]): LatLonBbox | null {
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLon = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;
  for (const poly of rings) {
    for (const [lon, lat] of poly[0] ?? []) {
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
  return [minLat, minLon, maxLat, maxLon];
}

/** Options for {@link parseWofShapefileBoundaries}. */
export interface ParseWofShapefileOptions {
  readonly shp: Uint8Array;
  readonly dbf: Uint8Array;
  readonly country: string;
  readonly regionCodes: ReadonlyMap<string, string>;
}

/**
 * Parses ESRI Shapefile Polygon (type 5) + DBF buffers into normalized
 * {@link WofShapefileBoundary} records with GeoJSON `[lon, lat]` rings.
 */
export function parseWofShapefileBoundaries(
  opts: ParseWofShapefileOptions,
): WofShapefileBoundary[] {
  const {shp, dbf, country, regionCodes} = opts;
  const iso = country.toUpperCase();
  const {rows} = parseDbfRows(dbf);
  const dv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);

  const out: WofShapefileBoundary[] = [];
  let offset = 100;
  let rowIdx = 0;

  while (offset + 8 <= shp.byteLength && rowIdx < rows.length) {
    const contentLenWords = dv.getInt32(offset + 4, false);
    const contentLen = contentLenWords * 2;
    const recStart = offset + 8;
    const recEnd = recStart + contentLen;
    offset = recEnd;
    const row = rows[rowIdx];
    rowIdx += 1;

    if (recEnd > shp.byteLength || contentLen < 44) {
      continue;
    }
    const shapeType = dv.getInt32(recStart, true);
    if (shapeType !== 5 && shapeType !== 15 && shapeType !== 25) {
      continue;
    }
    const wofId = Number(row.id);
    const name = row.name;
    if (!Number.isInteger(wofId) || wofId <= 0 || !name) {
      continue;
    }
    const numParts = dv.getInt32(recStart + 36, true);
    const numPoints = dv.getInt32(recStart + 40, true);
    if (numParts <= 0 || numPoints < 4) {
      continue;
    }

    const partsStart = recStart + 44;
    const pointsStart = partsStart + numParts * 4;
    const rawRings: LonLatCoord[][] = [];
    for (let p = 0; p < numParts; p += 1) {
      const startPt = dv.getInt32(partsStart + p * 4, true);
      const endPt =
        p + 1 < numParts
          ? dv.getInt32(partsStart + (p + 1) * 4, true)
          : numPoints;
      const ring: LonLatCoord[] = [];
      for (let idx = startPt; idx < endPt; idx += 1) {
        const ptOff = pointsStart + idx * 16;
        if (ptOff + 16 > recEnd) {
          break;
        }
        ring.push([
          Math.round(dv.getFloat64(ptOff, true) * 100_000) / 100_000 || 0,
          Math.round(dv.getFloat64(ptOff + 8, true) * 100_000) / 100_000 || 0,
        ]);
      }
      if (ring.length >= 4) {
        rawRings.push(ring);
      }
    }

    const rings = groupRingsIntoMultiPolygon(rawRings);
    if (rings.length === 0) {
      continue;
    }
    const bbox = computeBbox(rings);
    if (!bbox) {
      continue;
    }
    const parentIdRaw = Number(row.parent_id);
    const record: WofShapefileBoundary = {
      wofId,
      label: formatLocalityLabel(name, iso, row.region_id, regionCodes),
      country: iso,
      ...(Number.isInteger(parentIdRaw) && parentIdRaw > 0
        ? {parentId: parentIdRaw}
        : {}),
      bbox,
      rings,
    };
    out.push(record);
  }
  return out;
}

/** Attaches `parentLabel` to borough records by matching `parentId` to locality `wofId`. */
export function attachBoroughParentLabels(
  boroughs: readonly WofShapefileBoundary[],
  localities: readonly AdminBoundaryRecord[],
): AdminBoundaryRecord[] {
  const byId = new Map<number, string>();
  for (const loc of localities) {
    byId.set(loc.wofId, loc.label);
  }
  return boroughs.map(({parentId, ...rest}) => {
    const parentLabel = parentId !== undefined ? byId.get(parentId) : undefined;
    return parentLabel ? {...rest, parentLabel} : rest;
  });
}

function parseCentralDirectory(cdBytes: Uint8Array): ZipEntry[] {
  const dv = new DataView(
    cdBytes.buffer,
    cdBytes.byteOffset,
    cdBytes.byteLength,
  );
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder('utf-8');
  let pos = 0;
  while (pos + 46 <= cdBytes.byteLength) {
    if (dv.getUint32(pos, true) !== 0x02014b50) {
      break;
    }
    const method = dv.getUint16(pos + 10, true);
    const compressedSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHeaderOffset = dv.getUint32(pos + 42, true);
    const name = decoder.decode(cdBytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({name, method, compressedSize, localHeaderOffset});
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function inflateZipEntry(entry: ZipEntry, localSlice: Uint8Array): Uint8Array {
  const dv = new DataView(
    localSlice.buffer,
    localSlice.byteOffset,
    localSlice.byteLength,
  );
  if (dv.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`Invalid ZIP local header for ${entry.name}`);
  }
  const nameLen = dv.getUint16(26, true);
  const extraLen = dv.getUint16(28, true);
  const dataStart = 30 + nameLen + extraLen;
  const payload = localSlice.subarray(
    dataStart,
    dataStart + entry.compressedSize,
  );
  if (entry.method === 0) {
    return new Uint8Array(payload);
  }
  if (entry.method === 8) {
    return new Uint8Array(inflateRawSync(payload));
  }
  throw new Error(
    `Unsupported ZIP compression method ${entry.method} for ${entry.name}`,
  );
}

/**
 * Downloads only matching entries from a remote HTTP Range-capable ZIP archive
 * without pulling the full archive.
 */
export async function fetchZipEntriesViaRange(
  url: string,
  userAgent: string,
  shouldInclude: (filename: string) => boolean,
): Promise<Map<string, Uint8Array>> {
  const tailRes = await fetch(url, {
    headers: {'User-Agent': userAgent, Range: 'bytes=-65536'},
    signal: AbortSignal.timeout(60_000),
  });
  if (tailRes.status !== 206) {
    throw new Error(
      `Expected HTTP 206 for Range tail on ${url}, got ${tailRes.status}`,
    );
  }
  const tail = new Uint8Array(await tailRes.arrayBuffer());
  const tailDv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocdPos = -1;
  for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
    if (tailDv.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error(`ZIP EOCD signature not found in ${url}`);
  }
  const cdSize = tailDv.getUint32(eocdPos + 12, true);
  const cdOffset = tailDv.getUint32(eocdPos + 16, true);
  const cdRes = await fetch(url, {
    headers: {
      'User-Agent': userAgent,
      Range: `bytes=${cdOffset}-${cdOffset + cdSize - 1}`,
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (cdRes.status !== 206) {
    throw new Error(
      `Expected HTTP 206 for Central Directory on ${url}, got ${cdRes.status}`,
    );
  }
  const cdBytes = new Uint8Array(await cdRes.arrayBuffer());
  const entries = parseCentralDirectory(cdBytes).filter((e) =>
    shouldInclude(e.name),
  );

  const out = new Map<string, Uint8Array>();
  for (const entry of entries) {
    // Allocate 512 bytes headroom for variable local-header name/extra fields.
    const endByte = entry.localHeaderOffset + 30 + 512 + entry.compressedSize;
    const entryRes = await fetch(url, {
      headers: {
        'User-Agent': userAgent,
        Range: `bytes=${entry.localHeaderOffset}-${endByte}`,
      },
      signal: AbortSignal.timeout(120_000),
    });
    if (entryRes.status !== 206) {
      throw new Error(
        `Expected HTTP 206 for ${entry.name} on ${url}, got ${entryRes.status}`,
      );
    }
    const localSlice = new Uint8Array(await entryRes.arrayBuffer());
    out.set(entry.name, inflateZipEntry(entry, localSlice));
  }
  return out;
}

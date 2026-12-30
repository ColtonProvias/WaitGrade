import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  buildAdminBoundariesFile,
  filterBoundariesByBboxes,
  filterBoundariesByStops,
  writeAdminBoundaries,
} from '../scripts/geo/build-boundaries.js';
import {
  parseGeoJsonPolygonRings,
  parseWofFeature,
} from '../scripts/geo/fetch-wof.js';
import {resolveGeoCacheArgs} from '../scripts/geo/geo-cache-args.js';
import {
  loadCuratedPlaces,
  mergeCuratedAndDiscoveredPlaces,
} from '../scripts/build-geo-gazetteer.js';

describe('WOF GeoJSON boundary parsing', () => {
  it('parses a GeoJSON Polygon with an outer ring and hole in [lon, lat] order', () => {
    const geometry = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-74.0, 40.7],
          [-73.9, 40.7],
          [-73.9, 40.8],
          [-74.0, 40.8],
          [-74.0, 40.7],
        ],
        [
          [-73.97, 40.73],
          [-73.93, 40.73],
          [-73.93, 40.77],
          [-73.97, 40.77],
          [-73.97, 40.73],
        ],
      ],
    };

    const parsed = parseGeoJsonPolygonRings(geometry);

    expect(parsed).toEqual({
      bbox: [40.7, -74.0, 40.8, -73.9],
      rings: [geometry.coordinates],
    });
  });

  it('parses a GeoJSON MultiPolygon into separate polygon ring arrays', () => {
    const geometry = {
      type: 'MultiPolygon' as const,
      coordinates: [
        [
          [
            [-122.5, 37.7],
            [-122.4, 37.7],
            [-122.4, 37.8],
            [-122.5, 37.8],
            [-122.5, 37.7],
          ],
        ],
        [
          [
            [-122.3, 37.75],
            [-122.2, 37.75],
            [-122.2, 37.85],
            [-122.3, 37.85],
            [-122.3, 37.75],
          ],
        ],
      ],
    };

    const parsed = parseGeoJsonPolygonRings(geometry);

    expect(parsed).toEqual({
      bbox: [37.7, -122.5, 37.85, -122.2],
      rings: geometry.coordinates,
    });
  });

  it('extracts a normalized AdminBoundaryRecord from a WOF feature', () => {
    const feature = {
      type: 'Feature' as const,
      properties: {
        'wof:id': 85922583,
        'wof:name': 'San Francisco',
        'wof:country': 'US',
        'sg:province': 'CA',
        'wof:placetype': 'locality',
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-122.52, 37.7],
            [-122.35, 37.7],
            [-122.35, 37.84],
            [-122.52, 37.84],
            [-122.52, 37.7],
          ],
        ],
      },
    };

    const record = parseWofFeature(feature, 'US');

    expect(record).toEqual({
      wofId: 85922583,
      label: 'San Francisco, CA',
      country: 'US',
      bbox: [37.7, -122.52, 37.84, -122.35],
      rings: feature.geometry.coordinates ? [feature.geometry.coordinates] : [],
    });
  });

  it('preserves parentLabel when provided on a WOF borough feature', () => {
    const feature = {
      type: 'Feature' as const,
      properties: {
        'wof:id': 421205765,
        'wof:name': 'Brooklyn',
        'wof:country': 'US',
        'sg:province': 'NY',
        'wof:placetype': 'borough',
        'wof:parent_label': 'New York, NY',
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-74.05, 40.57],
            [-73.83, 40.57],
            [-73.83, 40.74],
            [-74.05, 40.74],
            [-74.05, 40.57],
          ],
        ],
      },
    };

    const record = parseWofFeature(feature, 'US');

    expect(record?.parentLabel).toBe('New York, NY');
    expect(record?.label).toBe('Brooklyn, NY');
  });
});

describe('admin boundaries file builder', () => {
  it('emits version 1 boundaries sorted deterministically by country, label, and wofId', () => {
    const records = [
      {
        wofId: 2,
        label: 'Zürich',
        country: 'CH',
        bbox: [47.3, 8.4, 47.4, 8.6] as [number, number, number, number],
        rings: [],
      },
      {
        wofId: 3,
        label: 'Oakland, CA',
        country: 'US',
        bbox: [37.7, -122.3, 37.9, -122.1] as [number, number, number, number],
        rings: [],
      },
      {
        wofId: 1,
        label: 'Berkeley, CA',
        country: 'US',
        bbox: [37.8, -122.3, 37.9, -122.2] as [number, number, number, number],
        rings: [],
      },
    ];

    const file = buildAdminBoundariesFile(records);

    expect(file.version).toBe(1);
    expect(file.boundaries.map((b) => `${b.country}:${b.label}`)).toEqual([
      'CH:Zürich',
      'US:Berkeley, CA',
      'US:Oakland, CA',
    ]);
  });

  it('filters boundaries to those overlapping padded region bounding boxes', () => {
    const records = [
      {
        wofId: 10,
        label: 'Alpha City, XX',
        country: 'US',
        bbox: [37.75, -122.45, 37.82, -122.38] as [
          number,
          number,
          number,
          number,
        ],
        rings: [],
      },
      {
        wofId: 20,
        label: 'Far Away, YY',
        country: 'US',
        bbox: [25.7, -80.3, 25.8, -80.1] as [number, number, number, number],
        rings: [],
      },
    ];

    const kept = filterBoundariesByBboxes(
      records,
      [{minLat: 37.7, maxLat: 37.85, minLon: -122.5, maxLon: -122.35}],
      0.1,
    );

    expect(kept.map((b) => b.wofId)).toEqual([10]);
  });
});

describe('curated places loading and merging', () => {
  it('loads all 141 curated places (75 US/CA + 66 EU/JP) from config/geo/curated-places.cue', () => {
    const curated = loadCuratedPlaces(process.cwd());
    const euJpRegions = new Set(['france', 'germany', 'japan', 'switzerland']);
    const euJpCount = curated.filter((p) => euJpRegions.has(p.region)).length;

    expect(curated).toHaveLength(141);
    expect(euJpCount).toBe(66);
  });

  it('retains all 66 EU/JP curated places unconditionally even without EU/JP stop coverage', () => {
    const curated = loadCuratedPlaces(process.cwd());
    const euJpRegions = new Set(['france', 'germany', 'japan', 'switzerland']);

    const merged = mergeCuratedAndDiscoveredPlaces(curated, []);
    const keptEuJp = merged.filter((p) => euJpRegions.has(p.region));

    expect(keptEuJp).toHaveLength(66);
    expect(keptEuJp.some((p) => p.key === 'zurich-ch')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'tokyo-jp')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'paris-fr')).toBe(true);
    expect(keptEuJp.some((p) => p.key === 'berlin-de')).toBe(true);
  });
});

function buildShpPolygonBuffer(
  shapes: ReadonlyArray<ReadonlyArray<ReadonlyArray<[number, number]>>>,
): Uint8Array {
  const records: Uint8Array[] = [];
  let gMinX = Number.POSITIVE_INFINITY;
  let gMinY = Number.POSITIVE_INFINITY;
  let gMaxX = Number.NEGATIVE_INFINITY;
  let gMaxY = Number.NEGATIVE_INFINITY;

  shapes.forEach((rings, idx) => {
    const numParts = rings.length;
    const numPoints = rings.reduce((sum, r) => sum + r.length, 0);
    const contentLenBytes = 4 + 32 + 4 + 4 + numParts * 4 + numPoints * 16;
    const buf = new ArrayBuffer(8 + contentLenBytes);
    const dv = new DataView(buf);
    dv.setInt32(0, idx + 1, false);
    dv.setInt32(4, contentLenBytes / 2, false);
    dv.setInt32(8, 5, true);

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const r of rings) {
      for (const [x, y] of r) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    gMinX = Math.min(gMinX, minX);
    gMinY = Math.min(gMinY, minY);
    gMaxX = Math.max(gMaxX, maxX);
    gMaxY = Math.max(gMaxY, maxY);

    dv.setFloat64(12, minX, true);
    dv.setFloat64(20, minY, true);
    dv.setFloat64(28, maxX, true);
    dv.setFloat64(36, maxY, true);
    dv.setInt32(44, numParts, true);
    dv.setInt32(48, numPoints, true);

    let ptOffset = 0;
    rings.forEach((r, pIdx) => {
      dv.setInt32(52 + pIdx * 4, ptOffset, true);
      ptOffset += r.length;
    });
    let writeOff = 52 + numParts * 4;
    for (const r of rings) {
      for (const [x, y] of r) {
        dv.setFloat64(writeOff, x, true);
        dv.setFloat64(writeOff + 8, y, true);
        writeOff += 16;
      }
    }
    records.push(new Uint8Array(buf));
  });

  const totalBytes = 100 + records.reduce((s, r) => s + r.byteLength, 0);
  const out = new Uint8Array(totalBytes);
  const hdr = new DataView(out.buffer);
  hdr.setInt32(0, 9994, false);
  hdr.setInt32(24, totalBytes / 2, false);
  hdr.setInt32(28, 1000, true);
  hdr.setInt32(32, 5, true);
  hdr.setFloat64(36, Number.isFinite(gMinX) ? gMinX : 0, true);
  hdr.setFloat64(44, Number.isFinite(gMinY) ? gMinY : 0, true);
  hdr.setFloat64(52, Number.isFinite(gMaxX) ? gMaxX : 0, true);
  hdr.setFloat64(60, Number.isFinite(gMaxY) ? gMaxY : 0, true);
  let pos = 100;
  for (const r of records) {
    out.set(r, pos);
    pos += r.byteLength;
  }
  return out;
}

function buildDbfBuffer(
  fields: ReadonlyArray<[string, number]>,
  rows: ReadonlyArray<Readonly<Record<string, string>>>,
): Uint8Array {
  const hdrLen = 32 + fields.length * 32 + 1;
  const recLen = 1 + fields.reduce((s, [, len]) => s + len, 0);
  const out = new Uint8Array(hdrLen + rows.length * recLen + 1);
  const dv = new DataView(out.buffer);
  out[0] = 3;
  dv.setUint32(4, rows.length, true);
  dv.setUint16(8, hdrLen, true);
  dv.setUint16(10, recLen, true);
  const enc = new TextEncoder();

  fields.forEach(([name, len], idx) => {
    const off = 32 + idx * 32;
    out.set(enc.encode(name).slice(0, 10), off);
    out[off + 11] = 'C'.charCodeAt(0);
    out[off + 16] = len;
  });
  out[hdrLen - 1] = 0x0d;

  rows.forEach((row, rIdx) => {
    let off = hdrLen + rIdx * recLen;
    out[off] = 0x20;
    off += 1;
    for (const [name, len] of fields) {
      const val = (row[name] ?? '').slice(0, len).padEnd(len, ' ');
      out.set(enc.encode(val).slice(0, len), off);
      off += len;
    }
  });
  out[out.length - 1] = 0x1a;
  return out;
}

describe('WOF binary Shapefile and DBF parsing', () => {
  it('parses a polygon with outer CW ring and CCW hole ring and US state label', async () => {
    const {parseRegionCodeMap, parseWofShapefileBoundaries} =
      await import('../scripts/geo/wof-shapefile.js');
    const regionDbf = buildDbfBuffer(
      [
        ['id', 10],
        ['iso_code', 10],
      ],
      [{id: '85688637', iso_code: 'US-CA'}],
    );
    const outerCw: Array<[number, number]> = [
      [-122.5, 37.7],
      [-122.5, 37.8],
      [-122.4, 37.8],
      [-122.4, 37.7],
      [-122.5, 37.7],
    ];
    const holeCcw: Array<[number, number]> = [
      [-122.47, 37.73],
      [-122.43, 37.73],
      [-122.43, 37.77],
      [-122.47, 37.77],
      [-122.47, 37.73],
    ];
    const shp = buildShpPolygonBuffer([[outerCw, holeCcw]]);
    const dbf = buildDbfBuffer(
      [
        ['id', 12],
        ['parent_id', 12],
        ['region_id', 12],
        ['name', 24],
        ['country', 2],
      ],
      [
        {
          id: '85922583',
          parent_id: '85688637',
          region_id: '85688637',
          name: 'San Francisco',
          country: 'US',
        },
      ],
    );

    const regionCodes = parseRegionCodeMap(regionDbf);
    const records = parseWofShapefileBoundaries({
      shp,
      dbf,
      country: 'US',
      regionCodes,
    });

    expect(records).toEqual([
      {
        wofId: 85922583,
        label: 'San Francisco, CA',
        country: 'US',
        parentId: 85688637,
        bbox: [37.7, -122.5, 37.8, -122.4],
        rings: [[outerCw, holeCcw]],
      },
    ]);
  });

  it('formats international locality labels with country display names', async () => {
    const {parseWofShapefileBoundaries} =
      await import('../scripts/geo/wof-shapefile.js');
    const outerCw: Array<[number, number]> = [
      [139.6, 35.6],
      [139.6, 35.75],
      [139.8, 35.75],
      [139.8, 35.6],
      [139.6, 35.6],
    ];
    const shp = buildShpPolygonBuffer([[outerCw]]);
    const dbf = buildDbfBuffer(
      [
        ['id', 12],
        ['parent_id', 12],
        ['region_id', 12],
        ['name', 16],
        ['country', 2],
      ],
      [
        {
          id: '102032355',
          parent_id: '-1',
          region_id: '-1',
          name: 'Tokyo',
          country: 'JP',
        },
      ],
    );

    const records = parseWofShapefileBoundaries({
      shp,
      dbf,
      country: 'JP',
      regionCodes: new Map(),
    });

    expect(records[0]?.label).toBe('Tokyo, Japan');
    expect(records[0]?.country).toBe('JP');
  });

  it('joins borough parent_id to parent locality label', async () => {
    const {attachBoroughParentLabels, parseWofShapefileBoundaries} =
      await import('../scripts/geo/wof-shapefile.js');
    const nycCw: Array<[number, number]> = [
      [-74.1, 40.5],
      [-74.1, 40.9],
      [-73.7, 40.9],
      [-73.7, 40.5],
      [-74.1, 40.5],
    ];
    const bkCw: Array<[number, number]> = [
      [-74.05, 40.57],
      [-74.05, 40.74],
      [-73.83, 40.74],
      [-73.83, 40.57],
      [-74.05, 40.57],
    ];
    const regionCodes = new Map([['85688543', 'NY']]);
    const localities = parseWofShapefileBoundaries({
      shp: buildShpPolygonBuffer([[nycCw]]),
      dbf: buildDbfBuffer(
        [
          ['id', 12],
          ['parent_id', 12],
          ['region_id', 12],
          ['name', 16],
          ['country', 2],
        ],
        [
          {
            id: '85977539',
            parent_id: '85688543',
            region_id: '85688543',
            name: 'New York',
            country: 'US',
          },
        ],
      ),
      country: 'US',
      regionCodes,
    });
    const boroughs = parseWofShapefileBoundaries({
      shp: buildShpPolygonBuffer([[bkCw]]),
      dbf: buildDbfBuffer(
        [
          ['id', 12],
          ['parent_id', 12],
          ['region_id', 12],
          ['name', 16],
          ['country', 2],
        ],
        [
          {
            id: '421205765',
            parent_id: '85977539',
            region_id: '85688543',
            name: 'Brooklyn',
            country: 'US',
          },
        ],
      ),
      country: 'US',
      regionCodes,
    });

    const merged = attachBoroughParentLabels(boroughs, localities);

    expect(merged[0]?.label).toBe('Brooklyn, NY');
    expect(merged[0]?.parentLabel).toBe('New York, NY');
  });

  it('rounds high-precision shapefile coordinates to 5 decimal places and derives consistent bbox', async () => {
    const {parseWofShapefileBoundaries} =
      await import('../scripts/geo/wof-shapefile.js');
    const outerCw: Array<[number, number]> = [
      [-122.4194155, 37.7749295],
      [-122.4194155, 37.8044444],
      [-122.3812349, 37.8044444],
      [-122.3812349, 37.7749295],
      [-122.4194155, 37.7749295],
    ];
    const shp = buildShpPolygonBuffer([[outerCw]]);
    const dbf = buildDbfBuffer(
      [
        ['id', 12],
        ['parent_id', 12],
        ['region_id', 12],
        ['name', 16],
        ['country', 2],
      ],
      [
        {
          id: '100',
          parent_id: '-1',
          region_id: '-1',
          name: 'Testville',
          country: 'US',
        },
      ],
    );

    const records = parseWofShapefileBoundaries({
      shp,
      dbf,
      country: 'US',
      regionCodes: new Map(),
    });

    expect(records[0]?.bbox).toEqual([
      37.77493, -122.41942, 37.80444, -122.38123,
    ]);
    expect(records[0]?.rings[0]?.[0]?.[0]).toEqual([-122.41942, 37.77493]);
  });
});

describe('stop-proximity boundary filtering and streaming output', () => {
  it('keeps only boundaries whose padded bbox contains at least one stop', () => {
    const records = [
      {
        wofId: 1,
        label: 'Near Stop, CA',
        country: 'US',
        bbox: [37.7, -122.5, 37.8, -122.4] as [number, number, number, number],
        rings: [],
      },
      {
        wofId: 2,
        label: 'Distant Rural, NV',
        country: 'US',
        bbox: [39.0, -117.0, 39.2, -116.8] as [number, number, number, number],
        rings: [],
      },
    ];
    const stops = [{lat: 37.81, lon: -122.45}];

    const kept = filterBoundariesByStops(records, stops, 0.02);

    expect(kept.map((b) => b.wofId)).toEqual([1]);
  });

  it('returns all records when stop list is empty', () => {
    const records = [
      {
        wofId: 1,
        label: 'Alpha, US',
        country: 'US',
        bbox: [37.7, -122.5, 37.8, -122.4] as [number, number, number, number],
        rings: [],
      },
    ];

    const kept = filterBoundariesByStops(records, [], 0.02);

    expect(kept.map((b) => b.wofId)).toEqual([1]);
  });

  it('streams valid AdminBoundariesFile JSON for empty and multi-record arrays', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wg-boundaries-stream-'));
    try {
      const emptyPath = join(dir, 'empty.json');
      const multiPath = join(dir, 'multi.json');
      const records = [
        {
          wofId: 1,
          label: 'Alpha, CA',
          country: 'US',
          bbox: [37.7, -122.5, 37.8, -122.4] as [
            number,
            number,
            number,
            number,
          ],
          rings: [],
        },
        {
          wofId: 2,
          label: 'Beta, CA',
          country: 'US',
          bbox: [37.8, -122.4, 37.9, -122.3] as [
            number,
            number,
            number,
            number,
          ],
          rings: [],
        },
      ];

      writeAdminBoundaries(emptyPath, buildAdminBoundariesFile([]));
      writeAdminBoundaries(multiPath, buildAdminBoundariesFile(records));

      expect(JSON.parse(readFileSync(emptyPath, 'utf-8'))).toEqual({
        version: 1,
        boundaries: [],
      });
      expect(JSON.parse(readFileSync(multiPath, 'utf-8'))).toEqual({
        version: 1,
        boundaries: records,
      });
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe('resolveGeoCacheArgs', () => {
  it('returns both --places and --boundaries when both cache artifacts exist', () => {
    const args = resolveGeoCacheArgs({
      geoCacheDir: '/tmp/wg-geo',
      exists: () => true,
    });

    expect(args).toEqual([
      '--places',
      '/tmp/wg-geo/places.tsv',
      '--boundaries',
      '/tmp/wg-geo/admin-boundaries.json',
    ]);
  });

  it('throws an actionable error when places.tsv is missing by default', () => {
    expect(() =>
      resolveGeoCacheArgs({
        geoCacheDir: '/tmp/wg-geo',
        exists: (p) => p.endsWith('admin-boundaries.json'),
      }),
    ).toThrow(
      /Missing required geo cache artifact\(s\):.*places\.tsv.*build:geo/,
    );
  });

  it('throws an actionable error when admin-boundaries.json is missing by default', () => {
    expect(() =>
      resolveGeoCacheArgs({
        geoCacheDir: '/tmp/wg-geo',
        exists: (p) => p.endsWith('places.tsv'),
      }),
    ).toThrow(
      /Missing required geo cache artifact\(s\):.*admin-boundaries\.json.*build:geo/,
    );
  });

  it('returns only present flags when requireFiles is false', () => {
    const args = resolveGeoCacheArgs({
      geoCacheDir: '/tmp/wg-geo',
      requireFiles: false,
      exists: (p) => p.endsWith('places.tsv'),
    });

    expect(args).toEqual(['--places', '/tmp/wg-geo/places.tsv']);
  });
});

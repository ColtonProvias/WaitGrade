/**
 * Shared file-reading, manifest-assertion, and geographic payload checks used
 * by `scripts/verify-build-data.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  idBucketPrefixBits,
  isValidIdBucketCount,
} from '../src/core/id-buckets.js';
import {
  GEO_INDEX_MAX_BYTES,
  GEO_PLACES_MAX_BYTES,
  GEO_STOPS_MAX_BYTES,
} from './snapshot-caps.js';

/** Map of relative `data/v1` paths to manifest metadata entries. */
export type ManifestFiles = Readonly<Record<string, unknown>>;

/** Paths and manifest lookup context passed across build-data verifiers. */
export interface DataCtx {
  readonly root: string;
  readonly privateRoot: string;
  readonly files: ManifestFiles;
}

/** Reads and parses a JSON file from disk. */
export function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

/** Throws if `rel` is missing from the compiled `manifest.json` file map. */
export function assertManifest(
  files: ManifestFiles,
  rel: string,
  lbl: string,
): void {
  if (!files[rel]) {
    throw new Error(`Missing manifest entry for ${lbl}: ${rel}`);
  }
}

/**
 * Verifies a compiled artifact exists (with optional byte cap) and is listed
 * in `manifest.json`.
 */
export function requireFile(
  ctx: DataCtx,
  rel: string,
  lbl: string,
  max?: number,
  lt = false,
  baseRoot: string = ctx.root,
): string {
  const full = path.join(baseRoot, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing ${lbl}: ${full}`);
  }
  if (max !== undefined) {
    const size = fs.statSync(full).size;
    if (lt ? size >= max : size > max) {
      throw new Error(`${lbl} exceeds ${max} byte cap: ${full} (${size})`);
    }
  }
  assertManifest(ctx.files, rel, lbl);
  return full;
}

/** Reads and returns a manifest-tracked JSON artifact along with its path. */
export function requireJson<T>(
  ctx: DataCtx,
  rel: string,
  lbl: string,
  max?: number,
  lt = false,
): [string, T] {
  const filePath = requireFile(ctx, rel, lbl, max, lt);
  return [filePath, readJson<T>(filePath)];
}

/** Verifies a manifest-tracked artifact exists and has non-zero byte size. */
export function requireNonEmpty(
  ctx: DataCtx,
  rel: string,
  lbl: string,
  baseRoot: string = ctx.root,
): void {
  const full = path.join(baseRoot, rel);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    throw new Error(`Missing or empty ${lbl}: ${full}`);
  }
  assertManifest(ctx.files, rel, lbl);
}

/** Validates `geo/index.json` and every region's stops and places payloads. */
export function verifyGeoData(ctx: DataCtx): void {
  interface GeoReg {
    stopsFile: string;
    stopCount: number;
    placesFile: string;
  }
  const [, geo] = requireJson<{regions?: Record<string, GeoReg>}>(
    ctx,
    'geo/index.json',
    'geo/index.json',
    GEO_INDEX_MAX_BYTES,
  );
  for (const [regId, rm] of Object.entries(geo.regions ?? {})) {
    const [sPath, sd] = requireJson<{
      region?: string;
      stops?: Array<Record<string, unknown>>;
    }>(ctx, rm.stopsFile, 'geo stops file', GEO_STOPS_MAX_BYTES);
    if (
      sd.region !== regId ||
      !Array.isArray(sd.stops) ||
      sd.stops.length !== rm.stopCount
    ) {
      throw new Error(`Invalid geo stops payload: ${sPath}`);
    }
    for (const st of sd.stops) {
      const lat = st.lat as number;
      const lon = st.lon as number;
      const zero = Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || zero) {
        throw new Error(
          `Invalid stop coords in ${rm.stopsFile}: ${String(st.slug)}`,
        );
      }
      if ('feedStops' in st || 'walkMin' in st || 'walkMinutes' in st) {
        throw new Error(
          `Forbidden field in ${rm.stopsFile}: ${String(st.slug)}`,
        );
      }
      const badW = st.wdHEff !== undefined && !Number.isFinite(st.wdHEff);
      const badWe = st.weHEff !== undefined && !Number.isFinite(st.weHEff);
      if (badW || badWe) {
        throw new Error(
          `Non-finite wdHEff/weHEff in ${rm.stopsFile}: ${String(st.slug)}`,
        );
      }
    }
    const [pPath, pd] = requireJson<{
      region?: string;
      places?: Array<{lat?: number; lon?: number; key?: string}>;
    }>(ctx, rm.placesFile, 'geo places file', GEO_PLACES_MAX_BYTES);
    if (
      pd.region !== regId ||
      !Array.isArray(pd.places) ||
      pd.places.length === 0
    ) {
      throw new Error(`Invalid geo places payload: ${pPath}`);
    }
    for (const pl of pd.places) {
      if (!Number.isFinite(pl.lat) || !Number.isFinite(pl.lon)) {
        throw new Error(
          `Invalid place coords in ${rm.placesFile}: ${String(pl.key)}`,
        );
      }
    }
  }
}

/** Exact 26-char lowercase Crockford Base32 entity ID pattern. */
export const CANONICAL_ENTITY_ID_RE = /^[0-9a-hjkmnp-tv-z]{26}$/;
const CANONICAL_ENTITY_FILE_RE = /^[0-9a-hjkmnp-tv-z]{26}\.json$/;

/** Asserts that `dirPath` exists and contains only flat canonical UUIDv4 `.json` files. */
export function assertUuidJsonDir(dirPath: string, label: string): void {
  if (!fs.existsSync(dirPath)) {
    throw new Error(`Missing ${label} directory: ${dirPath}`);
  }
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    if (entry.isDirectory()) {
      throw new Error(`Unexpected subdirectory under ${label}/: ${entry.name}`);
    }
    if (!CANONICAL_ENTITY_FILE_RE.test(entry.name)) {
      throw new Error(`Non-UUID filename under ${label}/: ${entry.name}`);
    }
  }
}

/** Rejects retired `stations/`, `trips/`, or `lines/` dirs and manifest entries. */
export function assertNoRetiredSnapshots(
  root: string,
  privateRoot: string,
  files?: ManifestFiles,
): void {
  for (const retired of ['stations', 'trips', 'lines']) {
    for (const dir of [root, privateRoot]) {
      const full = path.join(dir, retired);
      if (fs.existsSync(full)) {
        throw new Error(`Unexpected retired ${retired}/ directory: ${full}`);
      }
    }
  }
  if (files) {
    for (const key of Object.keys(files)) {
      if (
        key.startsWith('stations/') ||
        key.startsWith('trips/') ||
        key.startsWith('lines/')
      ) {
        throw new Error(`Unexpected retired manifest entry: ${key}`);
      }
    }
  }
}

/** Validates `meta.json` schemaVersion, `idBucketCount`, and optional `idBucketPrefixBits`, returning the validated bucket count. */
export function assertMetaBucketSchema(meta: {
  schemaVersion?: number;
  idBucketCount?: number;
  idBucketPrefixBits?: number;
}): number {
  const count = meta.idBucketCount;
  if (
    meta.schemaVersion !== 3 ||
    typeof count !== 'number' ||
    !isValidIdBucketCount(count) ||
    (meta.idBucketPrefixBits !== undefined &&
      meta.idBucketPrefixBits !== idBucketPrefixBits(count))
  ) {
    throw new Error('Invalid meta.json schemaVersion or idBucketCount');
  }
  return count;
}

// Keep in sync with `DisplayGrade` in `src/core/types.ts`.
const DISPLAY_GRADE_RE = /^(?:[ABCDF]|—)$/;

/** Validates a single `agencies/<uuid>.json` line rollup summary entry. */
export function assertValidAgencyLineSummary(
  ln: Readonly<Record<string, unknown>>,
  agencyPath: string,
): void {
  const id = ln.entityId;
  const slug = ln.lineSlug;
  if (typeof id !== 'string' || !CANONICAL_ENTITY_ID_RE.test(id)) {
    throw new Error(`Invalid line entityId in ${agencyPath}: ${String(id)}`);
  }
  if (typeof slug !== 'string' || !slug.trim()) {
    throw new Error(`Invalid lineSlug in ${agencyPath}: ${String(slug)}`);
  }
  const grades = [
    ln.hubsWdGrade,
    ln.hubsWeGrade,
    ln.floorWdGrade,
    ln.floorWeGrade,
  ];
  if (!grades.every((g) => typeof g === 'string' && DISPLAY_GRADE_RE.test(g))) {
    throw new Error(`Invalid Hubs/Floor grades in ${agencyPath} for ${slug}`);
  }
}

/**
 * Validates compiled data artifacts under `data/v1` inside the built Worker
 * output against CUE configuration, size caps, schemas, and manifest entries.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Subset of `cue export ./config -e exportedConfig --out json` used for checks. */
export interface ExportedCueConfig {
  readonly feeds?: readonly unknown[];
  readonly curated?: ReadonlyArray<{readonly id: string}>;
  readonly regionMeta?: Readonly<Record<string, unknown>>;
}

/** Summary counts returned by {@link verifyBuildData}. */
export interface VerifyBuildDataResult {
  readonly feedCount: number;
  readonly lineReportCount: number;
}

type ManifestFiles = Readonly<Record<string, unknown>>;

interface DataCtx {
  readonly root: string;
  readonly files: ManifestFiles;
}

interface DataIndexPayload {
  readonly stations?: readonly unknown[];
  readonly feedMeta?: Readonly<Record<string, unknown>>;
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function assertManifest(files: ManifestFiles, rel: string, lbl: string): void {
  if (!files[rel]) {
    throw new Error(`Missing manifest entry for ${lbl}: ${rel}`);
  }
}

function requireFile(
  ctx: DataCtx,
  rel: string,
  lbl: string,
  max?: number,
  lt = false,
): string {
  const full = path.join(ctx.root, rel);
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

function requireJson<T>(
  ctx: DataCtx,
  rel: string,
  lbl: string,
  max?: number,
  lt = false,
): [string, T] {
  const p = requireFile(ctx, rel, lbl, max, lt);
  return [p, readJson<T>(p)];
}

function requireNonEmpty(ctx: DataCtx, rel: string, lbl: string): void {
  const full = path.join(ctx.root, rel);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    throw new Error(`Missing or empty ${lbl}: ${full}`);
  }
  assertManifest(ctx.files, rel, lbl);
}

function verifyChangelog(root: string): void {
  const p = path.join(root, 'changelog.json');
  const size = fs.statSync(p).size;
  if (size >= 100 * 1024) {
    throw new Error(`changelog.json exceeds 100 KB limit: ${size}`);
  }
  const cl = readJson<{schemaVersion?: number; days?: unknown}>(p);
  if (cl.schemaVersion !== 1 || !Array.isArray(cl.days)) {
    throw new Error('Invalid changelog.json schema');
  }
}

function verifyAgenciesAndLegacy(
  root: string,
  cfg: ExportedCueConfig,
  expFeeds: number,
  expCurated: number,
  expRegions: number,
): void {
  const ag = readJson<{
    feeds?: unknown[];
    curated?: unknown[];
    regions?: unknown[];
  }>(path.join(root, 'agencies.json'));
  if (!Array.isArray(ag.feeds) || ag.feeds.length !== expFeeds) {
    const n = Array.isArray(ag.feeds) ? ag.feeds.length : 0;
    throw new Error(`Expected ${expFeeds} feeds in agencies.json, found ${n}`);
  }
  if (!Array.isArray(ag.curated) || ag.curated.length !== expCurated) {
    throw new Error(
      `Expected ${expCurated} curated benchmark(s) in agencies.json`,
    );
  }
  if (!Array.isArray(ag.regions) || ag.regions.length !== expRegions) {
    throw new Error(`Expected ${expRegions} regions in agencies.json`);
  }
  for (const c of cfg.curated ?? []) {
    if (fs.existsSync(path.join(root, 'agencies', `${c.id}.json`))) {
      throw new Error(`Unexpected curated agency report JSON: ${c.id}`);
    }
    if (fs.existsSync(path.join(root, 'lines', c.id))) {
      throw new Error(`Unexpected curated line reports directory: ${c.id}`);
    }
  }
  for (const e of fs.readdirSync(path.join(root, 'feeds'))) {
    if (e.endsWith('.schedule.json')) {
      throw new Error(`Unexpected legacy JSON schedule shard present: ${e}`);
    }
  }
  if (fs.existsSync(path.join(root, 'transfers.json'))) {
    throw new Error('Unexpected legacy transfers.json present');
  }
  if (fs.existsSync(path.join(root, 'transfers.capnp.bin'))) {
    throw new Error('Unexpected monolithic transfers.capnp.bin present');
  }
}

function verifyClientIndex(ctx: DataCtx, index: DataIndexPayload): void {
  interface RegMeta {
    searchFile: string;
    stationCount: number;
  }
  const [, idx] = requireJson<{
    totalStationCount?: number;
    stations?: Array<Record<string, unknown>>;
    regions?: Record<string, RegMeta>;
  }>(ctx, 'client-index.json', 'client-index.json', 500 * 1024);
  if (idx.totalStationCount !== (index.stations ?? []).length) {
    throw new Error('client-index totalStationCount mismatch');
  }
  for (const st of idx.stations ?? []) {
    if ('feedStops' in st) {
      throw new Error(
        `Unexpected feedStops in client-index.json station: ${String(st.slug)}`,
      );
    }
  }
  for (const [regId, rm] of Object.entries(idx.regions ?? {})) {
    const [p, d] = requireJson<{
      region?: string;
      stations?: Array<Record<string, unknown>>;
    }>(ctx, rm.searchFile, 'region search file', 8 * 1024 * 1024);
    if (
      d.region !== regId ||
      !Array.isArray(d.stations) ||
      d.stations.length !== rm.stationCount
    ) {
      throw new Error(`Invalid region search payload: ${p}`);
    }
    for (const st of d.stations) {
      if ('feedStops' in st) {
        throw new Error(
          `Unexpected feedStops in ${rm.searchFile} station: ${String(st.slug)}`,
        );
      }
    }
  }
}

function verifyCoreIndexes(ctx: DataCtx): void {
  const [, entity] = requireJson<{
    schemaVersion?: number;
    agencies?: Record<string, unknown>;
    lines?: Record<string, unknown>;
  }>(ctx, 'entity-index.json', 'entity-index.json');
  if (
    entity.schemaVersion !== 1 ||
    Object.keys(entity.agencies ?? {}).length === 0 ||
    Object.keys(entity.lines ?? {}).length === 0
  ) {
    throw new Error('Invalid entity-index.json payload');
  }
  requireNonEmpty(ctx, 'registry.capnp.bin', 'registry.capnp.bin');
  const [, meta] = requireJson<{
    schemaVersion?: number;
    idBucketCount?: number;
    transferRegions?: string[];
  }>(ctx, 'meta.json', 'meta.json', 50 * 1024, true);
  if (meta.schemaVersion !== 3 || meta.idBucketCount !== 64) {
    throw new Error('Invalid meta.json schemaVersion or idBucketCount');
  }
  if (
    !Array.isArray(meta.transferRegions) ||
    meta.transferRegions.length === 0
  ) {
    throw new Error('Missing transferRegions array in meta.json');
  }
  for (const tr of meta.transferRegions) {
    requireNonEmpty(ctx, `transfers/${tr}.capnp.bin`, 'regional transfer file');
  }
  assertManifest(ctx.files, 'locations/usoak.json', 'locations/usoak.json');
  for (const loc of ['usamr', 'caxxx', 'jpxxx', 'chxxx', 'frxxx', 'dexxx']) {
    if (fs.existsSync(path.join(ctx.root, `locations/${loc}.json`))) {
      throw new Error(
        `Unexpected omitted location JSON: locations/${loc}.json`,
      );
    }
  }
  for (let b = 0; b < 64; b++) {
    requireFile(
      ctx,
      `ids/${b.toString(16).padStart(2, '0')}.json`,
      'partitioned ID bucket',
      1024 * 1024,
    );
  }
}

function verifyGeoData(ctx: DataCtx): void {
  interface GeoReg {
    stopsFile: string;
    stopCount: number;
    placesFile: string;
  }
  const [, geo] = requireJson<{regions?: Record<string, GeoReg>}>(
    ctx,
    'geo/index.json',
    'geo/index.json',
    50 * 1024,
  );
  for (const [regId, rm] of Object.entries(geo.regions ?? {})) {
    const [sPath, sd] = requireJson<{
      region?: string;
      stops?: Array<Record<string, unknown>>;
    }>(ctx, rm.stopsFile, 'geo stops file', 4 * 1024 * 1024);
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
    }>(ctx, rm.placesFile, 'geo places file', 150 * 1024);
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

function verifyFeeds(
  ctx: DataCtx,
  index: DataIndexPayload,
  expFeeds: number,
): VerifyBuildDataResult {
  const fids = Object.keys(index.feedMeta ?? {});
  if (fids.length < expFeeds) {
    throw new Error(
      `Expected at least ${expFeeds} feeds in index.feedMeta, found ${fids.length}`,
    );
  }
  let lineReportCount = 0;
  for (const fid of fids) {
    requireFile(ctx, `feeds/${fid}.schedule.capnp.bin`, "Cap'n Proto shard");
    const [aPath, ag] = requireJson<{
      feedId?: string;
      lines?: Array<{lineSlug: string}>;
    }>(ctx, `agencies/${fid}.json`, 'agency report JSON', 1024 * 1024);
    if (
      ag.feedId !== fid ||
      !Array.isArray(ag.lines) ||
      ag.lines.length === 0
    ) {
      throw new Error(`Invalid agency report payload: ${aPath}`);
    }
    for (const lnMeta of ag.lines) {
      const [lPath, ln] = requireJson<{lineSlug?: string; stops?: unknown}>(
        ctx,
        `lines/${fid}/${lnMeta.lineSlug}.json`,
        'line report JSON',
        120 * 1024,
      );
      if (ln.lineSlug !== lnMeta.lineSlug || !Array.isArray(ln.stops)) {
        throw new Error(`Invalid line report payload: ${lPath}`);
      }
      lineReportCount++;
    }
  }
  return {feedCount: fids.length, lineReportCount};
}

/**
 * Verifies all compiled `data/v1` snapshot artifacts under `dataRoot` against
 * the exported CUE config, manifest entries, size limits, and schemas.
 */
export function verifyBuildData(
  dataRoot: string,
  cfg: ExportedCueConfig,
): VerifyBuildDataResult {
  verifyChangelog(dataRoot);
  const expFeeds = Array.isArray(cfg.feeds) ? cfg.feeds.length : 0;
  const expCurated = Array.isArray(cfg.curated) ? cfg.curated.length : 0;
  const expRegions = cfg.regionMeta ? Object.keys(cfg.regionMeta).length : 0;
  if (expFeeds <= 0 || expCurated < 0 || expRegions <= 0) {
    throw new Error(
      'Expected positive feeds/regions and non-negative curated count in exported CUE config',
    );
  }
  verifyAgenciesAndLegacy(dataRoot, cfg, expFeeds, expCurated, expRegions);
  const indexPath = path.join(dataRoot, 'index.json');
  const indexSize = fs.statSync(indexPath).size;
  if (indexSize > 24 * 1024 * 1024) {
    throw new Error(`index.json exceeds 24 MiB limit: ${indexSize}`);
  }
  const index = readJson<DataIndexPayload>(indexPath);
  const files =
    readJson<{files?: ManifestFiles}>(path.join(dataRoot, 'manifest.json'))
      .files ?? {};
  const ctx: DataCtx = {root: dataRoot, files};
  verifyClientIndex(ctx, index);
  verifyCoreIndexes(ctx);
  verifyGeoData(ctx);
  return verifyFeeds(ctx, index, expFeeds);
}

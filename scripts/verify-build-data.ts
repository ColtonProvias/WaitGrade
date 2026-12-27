/**
 * Validates compiled data artifacts under `data/v1` inside the built Worker
 * output against CUE configuration, size caps, schemas, and manifest entries.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_ENTITY_ID_RE,
  type DataCtx,
  type ManifestFiles,
  assertManifest,
  assertUuidJsonDir,
  readJson,
  requireFile,
  requireJson,
  requireNonEmpty,
  verifyGeoData,
} from './verify-build-data-checks.js';

/** Subset of `cue export ./config -e exportedConfig --out json` used for checks. */
export interface ExportedCueConfig {
  readonly feeds?: readonly unknown[];
  readonly curated?: ReadonlyArray<{readonly id: string}>;
  readonly regionMeta?: Readonly<Record<string, unknown>>;
}

/** Options for {@link verifyBuildData}. */
export interface VerifyBuildDataOptions {
  /** Directory containing R2-only private artifacts outside public Static Assets. */
  readonly privateDataRoot?: string;
}

/** Summary counts returned by {@link verifyBuildData}. */
export interface VerifyBuildDataResult {
  readonly feedCount: number;
  readonly lineReportCount: number;
}

interface DataIndexPayload {
  readonly stations?: readonly unknown[];
  readonly feedMeta?: Readonly<Record<string, unknown>>;
}

// Parity with INDEX_JSON_MAX_BYTES in tools/gtfs-compiler/src/snapshot_caps.rs.
// index.json is private/R2-only (pruned from Workers Static Assets).
const PRIVATE_INDEX_JSON_MAX_BYTES = 64 * 1024 * 1024;
const META_SIDECAR_MAX_BYTES = 256 * 1024;

function verifyChangelog(root: string): void {
  const filePath = path.join(root, 'changelog.json');
  const size = fs.statSync(filePath).size;
  if (size >= 100 * 1024) {
    throw new Error(`changelog.json exceeds 100 KB limit: ${size}`);
  }
  const cl = readJson<{schemaVersion?: number; days?: unknown}>(filePath);
  if (cl.schemaVersion !== 1 || !Array.isArray(cl.days)) {
    throw new Error('Invalid changelog.json schema');
  }
}

function verifyAgenciesAndLegacy(
  root: string,
  privateRoot: string,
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
    throw new Error(`Expected ${expFeeds} feeds in agencies.json, found ${Array.isArray(ag.feeds) ? ag.feeds.length : 0}`);
  }
  if (!Array.isArray(ag.curated) || ag.curated.length !== expCurated) {
    throw new Error(`Expected ${expCurated} curated benchmark(s) in agencies.json`);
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
  for (const entry of fs.readdirSync(path.join(privateRoot, 'feeds'))) {
    if (entry.endsWith('.schedule.json')) {
      throw new Error(`Unexpected legacy JSON schedule shard present: ${entry}`);
    }
  }
  if (fs.existsSync(path.join(privateRoot, 'transfers.json'))) {
    throw new Error('Unexpected legacy transfers.json present');
  }
  if (fs.existsSync(path.join(privateRoot, 'transfers.capnp.bin'))) {
    throw new Error('Unexpected monolithic transfers.capnp.bin present');
  }
  for (const retired of ['stations', 'trips']) {
    for (const dir of [root, privateRoot]) {
      const full = path.join(dir, retired);
      if (fs.existsSync(full)) { throw new Error(`Unexpected retired ${retired}/ directory: ${full}`); }
    }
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
    const [searchPath, data] = requireJson<{
      region?: string;
      stations?: Array<Record<string, unknown>>;
    }>(ctx, rm.searchFile, 'region search file', 8 * 1024 * 1024);
    if (
      data.region !== regId ||
      !Array.isArray(data.stations) ||
      data.stations.length !== rm.stationCount
    ) {
      throw new Error(`Invalid region search payload: ${searchPath}`);
    }
    for (const st of data.stations) {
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
    locations?: Record<string, unknown>;
    locationAliases?: Record<string, string>;
  }>(ctx, 'entity-index.json', 'entity-index.json');
  const usoakUuid = entity.locationAliases?.usoak;
  const validEntity =
    entity.schemaVersion === 1 &&
    Object.keys(entity.agencies ?? {}).length > 0 &&
    Object.keys(entity.lines ?? {}).length > 0 &&
    Object.keys(entity.locations ?? {}).length > 0 &&
    Boolean(
      usoakUuid &&
      CANONICAL_ENTITY_ID_RE.test(usoakUuid) &&
      usoakUuid in (entity.locations ?? {}),
    );
  if (!validEntity || !usoakUuid) {
    throw new Error('Invalid entity-index.json payload');
  }
  requireNonEmpty(
    ctx,
    'registry.capnp.bin',
    'registry.capnp.bin',
    ctx.privateRoot,
  );
  const [, meta] = requireJson<{
    schemaVersion?: number;
    idBucketCount?: number;
    transferRegions?: string[];
    stationImportance?: unknown;
    featuredTripKeys?: unknown;
  }>(ctx, 'meta.json', 'meta.json', 50 * 1024, true);
  if (meta.schemaVersion !== 3 || meta.idBucketCount !== 64) {
    throw new Error('Invalid meta.json schemaVersion or idBucketCount');
  }
  if ('stationImportance' in meta || 'featuredTripKeys' in meta) {
    throw new Error(
      'meta.json must omit stationImportance and featuredTripKeys',
    );
  }
  if (
    !Array.isArray(meta.transferRegions) ||
    meta.transferRegions.length === 0
  ) {
    throw new Error('Missing transferRegions array in meta.json');
  }
  const [, imp] = requireJson<{schemaVersion?: number; stations?: unknown}>(
    ctx,
    'station-importance.json',
    'station-importance.json',
    META_SIDECAR_MAX_BYTES,
    true,
  );
  if (
    imp.schemaVersion !== 1 ||
    !imp.stations ||
    typeof imp.stations !== 'object' ||
    Array.isArray(imp.stations)
  ) {
    throw new Error('Invalid station-importance.json payload');
  }
  const [, ft] = requireJson<{schemaVersion?: number; keys?: unknown}>(
    ctx,
    'featured-trips.json',
    'featured-trips.json',
    META_SIDECAR_MAX_BYTES,
    true,
  );
  if (ft.schemaVersion !== 1 || !Array.isArray(ft.keys)) {
    throw new Error('Invalid featured-trips.json payload');
  }
  for (const tr of meta.transferRegions) {
    requireNonEmpty(
      ctx,
      `transfers/${tr}.capnp.bin`,
      'regional transfer file',
      ctx.privateRoot,
    );
  }
  assertUuidJsonDir(path.join(ctx.root, 'agencies'), 'agencies');
  assertUuidJsonDir(path.join(ctx.root, 'lines'), 'lines');
  assertUuidJsonDir(path.join(ctx.root, 'locations'), 'locations');
  assertManifest(
    ctx.files,
    `locations/${usoakUuid}.json`,
    `locations/${usoakUuid}.json`,
  );
  for (const loc of ['usamr', 'caxxx', 'jpxxx', 'chxxx', 'frxxx', 'dexxx']) {
    if (loc in (entity.locationAliases ?? {})) {
      throw new Error(`Unexpected omitted location alias: ${loc}`);
    }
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
  const agenciesDir = readJson<{
    feeds?: Array<{id: string; entityId: string}>;
  }>(path.join(ctx.root, 'agencies.json'));
  const agencyIdByFeed = new Map<string, string>();
  for (const f of agenciesDir.feeds ?? []) {
    agencyIdByFeed.set(f.id, f.entityId);
  }
  let lineReportCount = 0;
  for (const fid of fids) {
    requireFile(
      ctx,
      `feeds/${fid}.schedule.capnp.bin`,
      "Cap'n Proto shard",
      undefined,
      false,
      ctx.privateRoot,
    );
    const agencyId = agencyIdByFeed.get(fid);
    if (!agencyId || !CANONICAL_ENTITY_ID_RE.test(agencyId)) {
      throw new Error(`Missing canonical agency entityId for feed: ${fid}`);
    }
    const [aPath, ag] = requireJson<{
      feedId?: string;
      entityId?: string;
      lines?: Array<{entityId: string; lineSlug: string}>;
    }>(ctx, `agencies/${agencyId}.json`, 'agency report JSON', 1024 * 1024);
    if (
      ag.feedId !== fid ||
      ag.entityId !== agencyId ||
      !Array.isArray(ag.lines) ||
      ag.lines.length === 0
    ) {
      throw new Error(`Invalid agency report payload: ${aPath}`);
    }
    for (const lnMeta of ag.lines) {
      if (!CANONICAL_ENTITY_ID_RE.test(lnMeta.entityId)) {
        throw new Error(
          `Invalid canonical line entityId in ${aPath}: ${lnMeta.entityId}`,
        );
      }
      const [lPath, ln] = requireJson<{
        entityId?: string;
        lineSlug?: string;
        stops?: unknown;
      }>(ctx, `lines/${lnMeta.entityId}.json`, 'line report JSON', 120 * 1024);
      if (
        ln.entityId !== lnMeta.entityId ||
        ln.lineSlug !== lnMeta.lineSlug ||
        !Array.isArray(ln.stops)
      ) {
        throw new Error(`Invalid line report payload: ${lPath}`);
      }
      lineReportCount++;
    }
  }
  return {feedCount: fids.length, lineReportCount};
}

/**
 * Verifies all compiled `data/v1` snapshot artifacts under `dataRoot`
 * (and optional `opts.privateDataRoot` for R2-only artifacts) against the
 * exported CUE config, manifest entries, size limits, and schemas.
 */
export function verifyBuildData(
  dataRoot: string,
  cfg: ExportedCueConfig,
  opts: VerifyBuildDataOptions = {},
): VerifyBuildDataResult {
  const privateRoot = opts.privateDataRoot ?? dataRoot;
  verifyChangelog(dataRoot);
  const expFeeds = Array.isArray(cfg.feeds) ? cfg.feeds.length : 0;
  const expCurated = Array.isArray(cfg.curated) ? cfg.curated.length : 0;
  const expRegions = cfg.regionMeta ? Object.keys(cfg.regionMeta).length : 0;
  if (expFeeds <= 0 || expCurated < 0 || expRegions <= 0) {
    throw new Error(
      'Expected positive feeds/regions and non-negative curated count in exported CUE config',
    );
  }
  verifyAgenciesAndLegacy(
    dataRoot,
    privateRoot,
    cfg,
    expFeeds,
    expCurated,
    expRegions,
  );
  const indexPath = path.join(privateRoot, 'index.json');
  const indexSize = fs.statSync(indexPath).size;
  if (indexSize > PRIVATE_INDEX_JSON_MAX_BYTES) {
    throw new Error(`index.json exceeds 64 MiB limit: ${indexSize}`);
  }
  const index = readJson<DataIndexPayload>(indexPath);
  const files = readJson<{files?: ManifestFiles}>(path.join(dataRoot, 'manifest.json')).files ?? {};
  for (const key of Object.keys(files)) {
    if (key.startsWith('stations/') || key.startsWith('trips/')) {
      throw new Error(`Unexpected retired manifest entry: ${key}`);
    }
  }
  const ctx: DataCtx = {root: dataRoot, privateRoot, files};
  verifyClientIndex(ctx, index);
  verifyCoreIndexes(ctx);
  verifyGeoData(ctx);
  return verifyFeeds(ctx, index, expFeeds);
}

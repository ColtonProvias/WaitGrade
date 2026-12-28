/**
 * Verifies Cloudflare Build Output v1 invariants after `npm run build`:
 * asset-first routing, zero-KV Worker config, required static/data assets,
 * unshadowed dynamic SSR routes, sitemap featured-trip parity, WASM bundle
 * presence, and compiled `data/v1` shard integrity.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {PRIVATE_STATIC_ASSET_PATHS} from './prune-private-static-assets.js';
import {
  type ExportedCueConfig,
  verifyBuildData,
  type VerifyBuildDataResult,
} from './verify-build-data.js';

/** Default Cloudflare Build Output v1 directory for the Worker. */
export const DEFAULT_WORKER_DIR = '.cloudflare/output/v1/workers/default';

/** Options for {@link verifyBuildOutput}. */
export interface VerifyBuildOutputOptions {
  readonly workerDir?: string;
  /** Directory holding R2-only private artifacts outside public Static Assets. */
  readonly privateDataDir?: string;
  readonly cfg?: ExportedCueConfig;
}

/** Summary counts returned by {@link verifyBuildOutput}. */
export type VerifyBuildOutputResult = VerifyBuildDataResult;

interface WorkerConfigPayload {
  readonly name?: string;
  readonly workersDev?: boolean;
  readonly previewUrls?: boolean;
  readonly cache?: {readonly enabled?: boolean};
  readonly observability?: {
    readonly enabled?: boolean;
    readonly logs?: {readonly enabled?: boolean};
    readonly traces?: {readonly enabled?: boolean};
  };
  readonly env?: Readonly<
    Record<string, {readonly type?: string; readonly name?: string} | undefined>
  >;
  readonly assets?: {
    readonly runWorkerFirst?: boolean;
    readonly run_worker_first?: boolean;
  };
  readonly domains?: ReadonlyArray<string | {readonly hostname?: string}>;
  readonly manifest?: {
    readonly modules?: Readonly<
      Record<string, {readonly type?: string} | undefined>
    >;
  };
}

interface FeaturedTrip {
  readonly originSlug: string;
  readonly destSlug: string;
}

const REQUIRED_ASSETS: readonly string[] = [
  '_headers',
  '_redirects',
  'robots.txt',
  'sitemap.xml',
  'index.html',
  'agencies/index.html',
  'about/index.html',
  'methodology/index.html',
  'terms/index.html',
  'spec/index.html',
  'design/index.html',
  'explore/index.html',
  'data/v1/client-index.json',
  'data/v1/geo/index.json',
  'data/v1/agencies.json',
  'data/v1/changelog.json',
  'data/v1/feed-routes.json',
  'data/v1/manifest.json',
  'data/v1/meta.json',
  'data/v1/station-importance.json',
  'data/v1/featured-trips.json',
];

const SHADOWED_DYNAMIC_ROUTES: readonly string[] = [
  'changes/index.html',
  'changes.xml',
  'location/usoak/index.html',
];

const REQUIRED_CUSTOM_DOMAINS: readonly string[] = [
  'waitgrade.org',
  'www.waitgrade.org',
];

/** Cloudflare Workers Static Assets per-file size limit (25 MiB). */
const WORKERS_STATIC_ASSET_MAX_BYTES = 25 * 1024 * 1024;

function findCapnpBinFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findCapnpBinFiles(full));
    } else if (entry.name.endsWith('.capnp.bin')) {
      found.push(full);
    }
  }
  return found;
}

function verifyNoPrivateStaticAssets(
  assetsDir: string,
  privateDataDir?: string,
): void {
  for (const rel of PRIVATE_STATIC_ASSET_PATHS) {
    const target = path.join(assetsDir, rel);
    if (fs.existsSync(target)) {
      throw new Error(`Private artifact leaked into Static Assets: ${target}`);
    }
  }
  const leaked = findCapnpBinFiles(path.join(assetsDir, 'data/v1'));
  if (leaked.length > 0) {
    throw new Error(
      `Private .capnp.bin artifact leaked into Static Assets: ${leaked[0]}`,
    );
  }
  for (const retired of [
    'data/v1/stations',
    'data/v1/trips',
    'data/v1/lines',
  ]) {
    const assetRetired = path.join(assetsDir, retired);
    if (fs.existsSync(assetRetired)) {
      throw new Error(`Retired snapshot directory present: ${assetRetired}`);
    }
  }
  if (privateDataDir) {
    for (const retired of ['stations', 'trips', 'lines']) {
      const privRetired = path.join(privateDataDir, retired);
      if (fs.existsSync(privRetired)) {
        throw new Error(`Retired snapshot directory present: ${privRetired}`);
      }
    }
  }
}

function verifyStaticAssetSizeLimits(assetsDir: string, dir = assetsDir): void {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      verifyStaticAssetSizeLimits(assetsDir, full);
    } else if (entry.isFile()) {
      const size = fs.statSync(full).size;
      if (size > WORKERS_STATIC_ASSET_MAX_BYTES) {
        const rel = path.relative(assetsDir, full);
        throw new Error(
          `Static Asset exceeds 25 MiB limit: ${rel} (${size} bytes)`,
        );
      }
    }
  }
}

function verifyWorkerConfig(
  workerCfgPath: string,
  wc: WorkerConfigPayload,
): void {
  if (wc.name !== 'waitgrade-web') {
    throw new Error(`Expected worker name waitgrade-web in ${workerCfgPath}`);
  }
  if (wc.workersDev !== false) {
    throw new Error(`Expected workersDev === false in ${workerCfgPath}`);
  }
  if (wc.previewUrls !== false) {
    throw new Error(`Expected previewUrls === false in ${workerCfgPath}`);
  }
  if (wc.cache?.enabled !== true) {
    throw new Error(`Expected cache.enabled === true in ${workerCfgPath}`);
  }
  if (
    wc.observability?.enabled !== true ||
    wc.observability?.logs?.enabled !== true ||
    wc.observability?.traces?.enabled !== true
  ) {
    throw new Error(
      `Expected observability logs & traces enabled in ${workerCfgPath}`,
    );
  }
  const kvBindings = Object.entries(wc.env ?? {}).filter(
    ([, binding]) => binding && binding.type === 'kv',
  );
  if (kvBindings.length !== 0) {
    throw new Error('Expected zero KV bindings for asset-first architecture');
  }
  if (wc.env?.ASSETS?.type !== 'assets') {
    throw new Error(`Missing ASSETS binding in ${workerCfgPath}`);
  }
  if (
    wc.assets?.runWorkerFirst === true ||
    wc.assets?.run_worker_first === true
  ) {
    throw new Error('Global runWorkerFirst must not be enabled');
  }
  if (
    wc.env?.DATA_BUCKET?.type !== 'r2' ||
    wc.env?.DATA_BUCKET?.name !== 'waitgrade-snapshots'
  ) {
    throw new Error(
      `Missing R2 binding DATA_BUCKET -> waitgrade-snapshots in ${workerCfgPath}`,
    );
  }
  const customDomains = new Set(
    (wc.domains ?? [])
      .map((d) => (typeof d === 'string' ? d : (d.hostname ?? null)))
      .filter((host): host is string => Boolean(host)),
  );
  for (const host of REQUIRED_CUSTOM_DOMAINS) {
    if (!customDomains.has(host)) {
      throw new Error(`Missing custom domain in ${workerCfgPath}: ${host}`);
    }
  }
}

function verifySitemap(assetsDir: string, privateDataDir: string): void {
  const index = JSON.parse(
    fs.readFileSync(path.join(privateDataDir, 'index.json'), 'utf8'),
  ) as {featuredTrips?: FeaturedTrip[]};
  const sitemapXml = fs.readFileSync(
    path.join(assetsDir, 'sitemap.xml'),
    'utf8',
  );
  if (!sitemapXml.includes('<urlset') || !sitemapXml.includes('</urlset>')) {
    throw new Error('Invalid XML in sitemap.xml');
  }
  const featuredTripSet = new Set(
    (index.featuredTrips ?? []).map(
      (ft) =>
        `/trip/${encodeURIComponent(ft.originSlug)}/${encodeURIComponent(ft.destSlug)}`,
    ),
  );
  const sitemapTripMatches = Array.from(
    sitemapXml.matchAll(/<loc>https:\/\/waitgrade\.org(\/trip\/[^<]+)<\/loc>/g),
    (match) => match[1],
  );
  for (const tripPath of sitemapTripMatches) {
    if (tripPath === undefined || !featuredTripSet.has(tripPath)) {
      throw new Error(`Non-featured trip URL in sitemap.xml: ${tripPath}`);
    }
  }
  if (sitemapTripMatches.length !== featuredTripSet.size) {
    throw new Error(
      `Expected ${featuredTripSet.size} featuredTrips in sitemap.xml, found ${sitemapTripMatches.length}`,
    );
  }
}

function hasWasmFileInDir(dir: string): boolean {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (hasWasmFileInDir(full)) {
        return true;
      }
    } else if (
      entry.name.endsWith('.wasm') &&
      entry.name.includes('waitgrade_wasm')
    ) {
      return true;
    }
  }
  return false;
}

function loadExportedCueConfig(): ExportedCueConfig {
  const explicitCfg = process.env.WAITGRADE_CONFIG_JSON?.trim();
  if (explicitCfg) {
    const resolved = path.resolve(explicitCfg);
    return JSON.parse(fs.readFileSync(resolved, 'utf8')) as ExportedCueConfig;
  }
  const raw = execFileSync(
    'cue',
    ['export', './config', '-e', 'exportedConfig', '--out', 'json'],
    {encoding: 'utf8', maxBuffer: 10 * 1024 * 1024},
  );
  return JSON.parse(raw) as ExportedCueConfig;
}

/**
 * Verifies the built Worker config, assets, dynamic SSR route shadowing,
 * sitemap parity, `data/v1` artifacts, and WASM bundle declarations.
 */
export function verifyBuildOutput(
  opts: VerifyBuildOutputOptions = {},
): VerifyBuildOutputResult {
  const workerDir = opts.workerDir ?? DEFAULT_WORKER_DIR;
  const privateDataDir = opts.privateDataDir ?? path.resolve('public/data/v1');
  const assetsDir = path.join(workerDir, 'assets');
  const bundleDir = path.join(workerDir, 'bundle');
  const workerCfgPath = path.join(workerDir, 'worker.config.json');
  const wc = JSON.parse(
    fs.readFileSync(workerCfgPath, 'utf8'),
  ) as WorkerConfigPayload;

  verifyWorkerConfig(workerCfgPath, wc);

  for (const rel of REQUIRED_ASSETS) {
    const assetPath = path.join(assetsDir, rel);
    if (!fs.existsSync(assetPath)) {
      throw new Error(`Missing built asset: ${assetPath}`);
    }
  }
  verifyNoPrivateStaticAssets(assetsDir, privateDataDir);
  verifyStaticAssetSizeLimits(assetsDir);
  for (const shadowedRel of SHADOWED_DYNAMIC_ROUTES) {
    const shadowedPath = path.join(assetsDir, shadowedRel);
    if (fs.existsSync(shadowedPath)) {
      throw new Error(
        `Dynamic SSR route shadowed by static asset: ${shadowedPath}`,
      );
    }
  }

  const assetsDataRoot = path.join(assetsDir, 'data/v1');
  const cfg = opts.cfg ?? loadExportedCueConfig();
  const dataResult = verifyBuildData(assetsDataRoot, cfg, {
    privateDataRoot: privateDataDir,
  });
  verifySitemap(assetsDir, privateDataDir);

  if (!hasWasmFileInDir(bundleDir)) {
    throw new Error(`Missing waitgrade_wasm*.wasm bundle in ${bundleDir}`);
  }
  const hasManifestWasm = Object.entries(wc.manifest?.modules ?? {}).some(
    ([key, value]) =>
      key.endsWith('.wasm') &&
      key.includes('waitgrade_wasm') &&
      value?.type === 'wasm',
  );
  if (!hasManifestWasm) {
    throw new Error(
      `Missing waitgrade_wasm*.wasm module declaration in ${workerCfgPath}`,
    );
  }
  return dataResult;
}

function main(): void {
  const {feedCount, lineSummaryCount} = verifyBuildOutput();
  console.log(
    `Verified Build Output v1, asset-first, zero-KV, WASM, ${feedCount} shards & ${lineSummaryCount} line summaries.`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}

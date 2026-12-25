/**
 * Smoke-checks live WaitGrade production and workers.dev endpoints after
 * deployment or scheduled GTFS refresh. Supports `full` (post-deploy) and
 * `refresh` (post-GTFS-refresh) verification modes with bounded retries.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Primary custom domain base URL. */
export const PRIMARY_BASE_URL = 'https://waitgrade.org';

/** Default workers.dev fallback origin when WORKERS_DEV_URL is unset. */
export const DEFAULT_WORKERS_DEV_URL =
  'https://waitgrade-web.cj-77a.workers.dev';

/** Default compiled agencies metadata path produced by the build. */
export const DEFAULT_AGENCIES_JSON =
  '.cloudflare/output/v1/workers/default/assets/data/v1/agencies.json';

/** Representative metro stations checked for branded line colors. */
export const METRO_SLUGS = [
  'usbos-bos',
  'uswas-met',
  'uslax-7mc',
  'cator-un',
  'camtr-gct',
] as const;

const OK_PATHS = [
  '/station/times-sq-42-st',
  '/agencies',
  '/about',
  '/changes',
  '/spec',
  '/data/v1/feeds/caltrain.schedule.capnp.bin',
  '/data/v1/registry.capnp.bin',
  '/data/v1/transfers/bay-area.capnp.bin',
  '/data/v1/transfers/cross-region.capnp.bin',
  '/location/usoak',
] as const;

/** Smoke-check execution mode. */
export type SmokeCheckMode = 'full' | 'refresh';

/** Parsed CLI and environment options for smoke checks. */
export interface SmokeCheckOptions {
  readonly mode: SmokeCheckMode;
  readonly materialChanges: boolean;
  readonly primaryBaseUrl: string;
  readonly workersDevUrl: string;
  readonly agenciesJsonPath: string;
  readonly primaryRetries: number;
  readonly primaryDelayMs: number;
  readonly fallbackRetries: number;
  readonly fallbackDelayMs: number;
}

/** Injectable runtime dependencies for {@link runSmokeChecks}. */
export interface SmokeCheckDeps {
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly readFileSync?: (filePath: string) => string;
  readonly log?: (message: string) => void;
  readonly error?: (message: string) => void;
}

/** Outcome returned by {@link runSmokeChecks}. */
export interface SmokeCheckResult {
  readonly ok: boolean;
  readonly passedBaseUrl?: string;
  readonly lastError?: string;
}

type JsonObject = Record<string, unknown>;

function stripSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function parseIntFlag(raw: string, flag: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid integer for ${flag}: ${raw}`);
  }
  return value;
}

/** Parses CLI flags for the live smoke-check runner. */
export function parseSmokeCheckArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): SmokeCheckOptions {
  const opts = {
    mode: 'full' as SmokeCheckMode,
    materialChanges: env.MATERIAL_CHANGES === 'true',
    primaryBaseUrl: PRIMARY_BASE_URL,
    workersDevUrl: env.WORKERS_DEV_URL || DEFAULT_WORKERS_DEV_URL,
    agenciesJsonPath: DEFAULT_AGENCIES_JSON,
    primaryRetries: 3,
    primaryDelayMs: 5000,
    fallbackRetries: 6,
    fallbackDelayMs: 10000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      return argv[++i];
    };
    if (arg === '--mode') {
      const value = next();
      assert(
        value === 'full' || value === 'refresh',
        `Invalid --mode value: ${value}`,
      );
      opts.mode = value as SmokeCheckMode;
    } else if (arg === '--material-changes') {
      opts.materialChanges = true;
    } else if (arg === '--workers-dev-url') {
      opts.workersDevUrl = next();
    } else if (arg === '--agencies-json') {
      opts.agenciesJsonPath = next();
    } else if (arg === '--primary-retries') {
      opts.primaryRetries = parseIntFlag(next(), arg);
    } else if (arg === '--primary-delay-ms') {
      opts.primaryDelayMs = parseIntFlag(next(), arg);
    } else if (arg === '--fallback-retries') {
      opts.fallbackRetries = parseIntFlag(next(), arg);
    } else if (arg === '--fallback-delay-ms') {
      opts.fallbackDelayMs = parseIntFlag(next(), arg);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  opts.workersDevUrl = stripSlash(opts.workersDevUrl);
  return opts;
}

async function fetchText(
  url: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Smoke-check failed for ${url} (HTTP ${res.status})`);
  }
  return res.text();
}

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
): Promise<JsonObject> {
  const parsed: unknown = JSON.parse(await fetchText(url, fetchImpl));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Expected JSON object from ${url}`);
  }
  return parsed as JsonObject;
}

function assert(cond: unknown, message: string): void {
  if (!cond) {
    throw new Error(message);
  }
}

async function checkJson(
  url: string,
  fetchImpl: typeof fetch,
  predicate: (data: JsonObject) => boolean,
  label: string,
): Promise<void> {
  assert(predicate(await fetchJson(url, fetchImpl)), `${label} (${url})`);
}

async function checkHostIsolation(
  hostPath: string,
  expectedLoc: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const www = await fetchImpl(`https://www.waitgrade.org${hostPath}`, {
    redirect: 'manual',
  });
  assert(
    www.status === 301 && www.headers.get('location') === expectedLoc,
    `Expected 301 -> ${expectedLoc} on www${hostPath}`,
  );
  const apex = await fetchImpl(`https://waitgrade.org${hostPath}`, {
    redirect: 'manual',
  });
  assert(apex.status === 200, `Expected 200 on apex${hostPath}`);
}

function isValidFeed(feed: unknown): boolean {
  const rec = feed as JsonObject | null;
  const cov = rec?.coverage as JsonObject | undefined;
  return Boolean(cov?.includedSummary) && Array.isArray(rec?.modes);
}

function hasBrandedColor(line: unknown): boolean {
  const color = (line as JsonObject | null)?.color;
  return typeof color === 'string' && color.toUpperCase() !== '#005EA5';
}

function getCount(
  agenciesJsonPath: string,
  read: (p: string) => string,
): number {
  const feeds = (JSON.parse(read(agenciesJsonPath)) as JsonObject).feeds;
  assert(Array.isArray(feeds) && feeds.length > 0, `Empty feeds`);
  return (feeds as unknown[]).length;
}

/** Verifies every post-deploy endpoint contract on `baseUrl`. */
export async function checkFullEndpoints(
  baseUrl: string,
  agenciesJsonPath: string,
  deps: SmokeCheckDeps = {},
): Promise<void> {
  const f = deps.fetchImpl ?? fetch;
  const read = deps.readFileSync ?? ((p: string) => fs.readFileSync(p, 'utf8'));
  const log = deps.log ?? console.log;

  if (baseUrl === PRIMARY_BASE_URL) {
    await checkHostIsolation('/', 'https://waitgrade.org/', f);
    await checkHostIsolation('/agencies', 'https://waitgrade.org/agencies', f);
  } else {
    const root = await f(`${baseUrl}/`, {redirect: 'manual'});
    assert(root.status === 200, `Expected 200 on ${baseUrl}/`);
  }

  await checkJson(
    `${baseUrl}/api/v1/health`,
    f,
    (d) => Boolean(d.ok),
    'health',
  );
  log(`Live health check passed on ${baseUrl}`);

  const src = await f(`${baseUrl}/sources`, {redirect: 'manual'});
  const loc = src.headers.get('location') ?? '';
  assert(src.status === 301 && loc.endsWith('/agencies'), `Bad /sources 301`);

  for (const okPath of OK_PATHS) {
    await fetchText(`${baseUrl}${okPath}`, f);
  }

  const n = getCount(agenciesJsonPath, read);
  const okAgencies = (d: JsonObject): boolean =>
    Array.isArray(d.feeds) &&
    d.feeds.length === n &&
    d.feeds.every(isValidFeed);
  const okSources = (d: JsonObject): boolean =>
    Array.isArray(d.feeds) && d.feeds.length === n;
  const okChanges = (d: JsonObject): boolean =>
    d.schemaVersion === 1 &&
    Boolean(d.lastCheckedAt) &&
    typeof d.feedsCheckedCount === 'number';
  const okHop = (d: JsonObject): boolean => {
    const legs = (d.transferSummary as JsonObject | undefined)
      ?.representativeLegs;
    return Array.isArray(legs) && legs.length >= 2;
  };
  const okMetro = (d: JsonObject): boolean =>
    Array.isArray(d.serviceLines) &&
    d.serviceLines.length > 0 &&
    d.serviceLines.some(hasBrandedColor);

  await checkJson(`${baseUrl}/api/v1/agencies`, f, okAgencies, 'agencies');
  await checkJson(`${baseUrl}/api/v1/sources`, f, okSources, 'sources');
  await checkJson(`${baseUrl}/api/v1/changes`, f, okChanges, 'changes');

  const xml = await fetchText(`${baseUrl}/changes.xml`, f);
  assert(xml.includes('<feed'), `Missing <feed in /changes.xml`);
  const design = await fetchText(`${baseUrl}/design`, f);
  assert(design.includes('WaitGrade Badge Generator'), `Missing badge text`);

  await checkJson(
    `${baseUrl}/api/v1/station/usbrl-ctburlingame`,
    f,
    (d) => Boolean(d.code) && Array.isArray(d.destinations),
    'station',
  );
  await checkJson(
    `${baseUrl}/api/v1/trip/usbrl-ctburlingame/ussjc-snv`,
    f,
    (d) => Boolean((d.combined as JsonObject | undefined)?.summary),
    'trip',
  );
  await checkJson(
    `${baseUrl}/api/v1/trip/ussjc-snv/ussfo-sfo`,
    f,
    okHop,
    'hop',
  );

  for (const slug of METRO_SLUGS) {
    await checkJson(
      `${baseUrl}/api/v1/station/${slug}`,
      f,
      okMetro,
      `missing branded line color for ${slug}`,
    );
  }
}

/** Verifies post-refresh endpoint contracts on `baseUrl`. */
export async function checkRefreshEndpoints(
  baseUrl: string,
  materialChanges: boolean,
  deps: SmokeCheckDeps = {},
): Promise<void> {
  const f = deps.fetchImpl ?? fetch;
  const okChanges = (d: JsonObject): boolean =>
    d.schemaVersion === 1 && Boolean(d.lastCheckedAt);
  await checkJson(`${baseUrl}/api/v1/health`, f, (d) => Boolean(d.ok), 'hp');
  await fetchText(`${baseUrl}/changes`, f);
  const xml = await fetchText(`${baseUrl}/changes.xml`, f);
  assert(xml.includes('<feed'), `Missing <feed in /changes.xml`);
  await checkJson(`${baseUrl}/api/v1/changes`, f, okChanges, 'changes');
  if (materialChanges) {
    for (const p of [
      '/agencies',
      '/api/v1/station/usbrl-ctburlingame',
      '/api/v1/trip/usbrl-ctburlingame/ussjc-snv',
    ]) {
      await fetchText(`${baseUrl}${p}`, f);
    }
  }
}

/** Runs smoke checks against primary then fallback origins with retries. */
export async function runSmokeChecks(
  opts: SmokeCheckOptions,
  deps: SmokeCheckDeps = {},
): Promise<SmokeCheckResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = deps.log ?? console.log;
  const errorLog = deps.error ?? console.error;
  const runBase = (base: string): Promise<void> =>
    opts.mode === 'full'
      ? checkFullEndpoints(base, opts.agenciesJsonPath, deps)
      : checkRefreshEndpoints(base, opts.materialChanges, deps);
  const targets: Array<[string, number, number]> = [
    [opts.primaryBaseUrl, opts.primaryRetries, opts.primaryDelayMs],
    [opts.workersDevUrl, opts.fallbackRetries, opts.fallbackDelayMs],
  ];
  let lastError: string | undefined;
  for (let t = 0; t < targets.length; t++) {
    const [url, retries, delay] = targets[t];
    for (let i = 1; i <= retries; i++) {
      try {
        await runBase(url);
        return {ok: true, passedBaseUrl: url};
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        log(`Attempt ${i}: ${url} failed (${lastError}); retrying...`);
        if (i < retries || (t === 0 && targets[1][1] > 0)) {
          await sleep(delay);
        }
      }
    }
  }
  if (opts.mode === 'full') {
    errorLog(`Both ${opts.primaryBaseUrl} and ${opts.workersDevUrl} failed.`);
    await fetchImpl(`${opts.workersDevUrl}/api/v1/health`).catch(() => {});
  } else {
    errorLog('Post-refresh live smoke checks failed.');
  }
  return {ok: false, lastError};
}

async function main(): Promise<void> {
  const opts = parseSmokeCheckArgs(process.argv.slice(2));
  if (!(await runSmokeChecks(opts)).ok) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  await main();
}

/**
 * Detects whether commits since the last successful production deployment
 * require a Worker deploy or dataset reassembly. Defaults fail-safe on missing
 * context, API errors, diverged history, or truncated compare payloads.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const EXCLUDED_SUFFIXES = [
  '.md',
  '_test.sh',
  '.test.ts',
  '.test.tsx',
  '.spec.ts',
  '.spec.tsx',
];
const PROD_EXCLUDED_PREFIXES = [
  'tests/',
  'e2e/',
  'testing/',
  'docs/',
  '.github/',
  'infra/',
  'feeds/',
  'tools/',
];
const PROD_INCLUDED_PREFIXES = [
  'src/',
  'public/',
  'crates/',
  'schemas/',
  'cue.mod/',
  'scripts/lib/',
];
const PROD_INCLUDED_FILES = new Set([
  'astro.config.mjs',
  'cloudflare.config.ts',
  'config/config.cue',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'Cargo.toml',
  'Cargo.lock',
  'rust-toolchain.toml',
  'scripts/ensure-wasm.ts',
  'scripts/check-wasm-binary.ts',
  'scripts/build-wasm.sh',
  'scripts/changelog-rss.ts',
  'scripts/changelog-diff.ts',
  'scripts/changelog-trigger.ts',
  'scripts/changelog-snapshot-loader.ts',
  'scripts/prune-private-static-assets.ts',
]);
const REASSEMBLE_PREFIXES = [
  'config/',
  'cue.mod/',
  'schemas/',
  'crates/waitgrade-core/',
  'tools/gtfs-compiler/',
  'scripts/geo/',
];
const REASSEMBLE_FILES = new Set(['scripts/build-geo-gazetteer.ts']);
const GITHUB_API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};
const COMPARE_FILE_LIMIT = 300;

/** Options accepted by {@link checkProdCodeChanges}. */
export interface ProdCodeChangeOptions {
  readonly token?: string;
  readonly repo?: string;
  readonly headSha?: string;
  readonly environment?: string;
  readonly fetchFn?: typeof fetch;
  readonly logger?: Pick<Console, 'warn' | 'log'>;
}

/** Result returned by {@link checkProdCodeChanges}. */
export interface ProdCodeChangeResult {
  readonly codeChanged: boolean;
  readonly reassembleRequired: boolean;
  readonly lastDeployedSha: string;
  readonly changedFilesCount: number;
  readonly reason: string;
}

function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

/** Returns `true` when `filePath` affects the deployed Worker or build toolchain. */
export function isProductionDeployPath(filePath: string): boolean {
  const norm = normalizeRepoPath(filePath);
  if (
    EXCLUDED_SUFFIXES.some((suffix) => norm.endsWith(suffix)) ||
    PROD_EXCLUDED_PREFIXES.some((prefix) => norm.startsWith(prefix))
  ) {
    return false;
  }
  return (
    PROD_INCLUDED_FILES.has(norm) ||
    PROD_INCLUDED_PREFIXES.some((prefix) => norm.startsWith(prefix))
  );
}

/** Returns `true` when `filePath` can alter compiled shards or assembled datasets. */
export function isReassemblePath(filePath: string): boolean {
  const norm = normalizeRepoPath(filePath);
  if (
    EXCLUDED_SUFFIXES.some((suffix) => norm.endsWith(suffix)) ||
    norm.includes('/tests/')
  ) {
    return false;
  }
  return (
    REASSEMBLE_FILES.has(norm) ||
    REASSEMBLE_PREFIXES.some((prefix) => norm.startsWith(prefix))
  );
}

async function fetchJson(
  url: string,
  token: string,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: {Authorization: `Bearer ${token}`, ...GITHUB_API_HEADERS},
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

async function findLastSuccessfulDeploymentSha(
  repo: string,
  environment: string,
  token: string,
  fetchFn: typeof fetch,
  logger: Pick<Console, 'warn'>,
): Promise<{sha: string; reason?: string}> {
  const base = `https://api.github.com/repos/${repo}/deployments`;
  try {
    const raw = await fetchJson(
      `${base}?environment=${encodeURIComponent(environment)}&per_page=10`,
      token,
      fetchFn,
    );
    if (!Array.isArray(raw)) {
      return {sha: '', reason: 'deployments-api-error'};
    }
    for (const deployment of raw as Array<{id?: number; sha?: string}>) {
      if (
        typeof deployment?.id !== 'number' ||
        typeof deployment.sha !== 'string'
      ) {
        continue;
      }
      const statuses = await fetchJson(
        `${base}/${deployment.id}/statuses?per_page=10`,
        token,
        fetchFn,
      );
      if (!Array.isArray(statuses)) {
        return {sha: '', reason: 'deployments-api-error'};
      }
      if (
        (statuses[0] as {state?: string} | undefined)?.state === 'success' &&
        deployment.sha.length > 0
      ) {
        return {sha: deployment.sha};
      }
    }
    return {sha: '', reason: 'no-successful-deployment'};
  } catch (err) {
    logger.warn(`Failed to query deployments: ${String(err)}`);
    return {sha: '', reason: 'deployments-api-error'};
  }
}

/**
 * Compares `headSha` against the newest successful GitHub deployment for
 * `environment` and classifies whether deploy or reassembly is needed.
 */
export async function checkProdCodeChanges(
  options: ProdCodeChangeOptions = {},
): Promise<ProdCodeChangeResult> {
  const token = options.token ?? process.env.GITHUB_TOKEN ?? '';
  const repo = options.repo ?? process.env.GITHUB_REPOSITORY ?? '';
  const headSha = options.headSha ?? process.env.GITHUB_SHA ?? '';
  const environment = options.environment ?? 'production';
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const logger = options.logger ?? console;
  const fail = (
    reason: string,
    lastDeployedSha = '',
    reassembleRequired = false,
  ): ProdCodeChangeResult => ({
    codeChanged: true,
    reassembleRequired,
    lastDeployedSha,
    changedFilesCount: 0,
    reason,
  });

  if (!token || !repo || !headSha) {
    return fail('missing-github-context');
  }
  const last = await findLastSuccessfulDeploymentSha(
    repo,
    environment,
    token,
    fetchFn,
    logger,
  );
  if (!last.sha) {
    return fail(last.reason ?? 'no-successful-deployment');
  }
  const lastDeployedSha = last.sha;
  if (lastDeployedSha === headSha) {
    return {
      codeChanged: false,
      reassembleRequired: false,
      lastDeployedSha,
      changedFilesCount: 0,
      reason: 'head-already-deployed',
    };
  }

  const compareUrl = `https://api.github.com/repos/${repo}/compare/${encodeURIComponent(lastDeployedSha)}...${encodeURIComponent(headSha)}`;
  let payload: {status?: string; files?: unknown};
  try {
    payload = ((await fetchJson(compareUrl, token, fetchFn)) ?? {}) as {
      status?: string;
      files?: unknown;
    };
  } catch (err) {
    logger.warn(`Failed to compare deployments: ${String(err)}`);
    return fail('compare-fallback', lastDeployedSha, true);
  }
  if (
    payload.status === 'diverged' ||
    !Array.isArray(payload.files) ||
    // GitHub's compare API truncates `files` at 300 entries, so treat full pages as incomplete.
    payload.files.length >= COMPARE_FILE_LIMIT
  ) {
    return fail('compare-fallback', lastDeployedSha, true);
  }

  let codeChanged = false;
  let reassembleRequired = false;
  for (const file of payload.files as Array<{
    filename?: string;
    previous_filename?: string;
  }>) {
    for (const candidatePath of [file.filename, file.previous_filename]) {
      if (typeof candidatePath !== 'string' || candidatePath.length === 0) {
        continue;
      }
      if (isProductionDeployPath(candidatePath)) {
        codeChanged = true;
      }
      if (isReassemblePath(candidatePath)) {
        reassembleRequired = true;
      }
    }
  }
  const reason = codeChanged
    ? 'production-code-changed'
    : reassembleRequired
      ? 'reassemble-required'
      : 'no-production-code-changes';
  return {
    codeChanged,
    reassembleRequired,
    lastDeployedSha,
    changedFilesCount: payload.files.length,
    reason,
  };
}

/** Appends `code_changed`, `reassemble_required`, and `last_deployed_sha` to `outputPath`. */
export function writeGithubProdChangeOutputs(
  result: ProdCodeChangeResult,
  outputPath: string | undefined,
): void {
  if (outputPath !== undefined && outputPath.length > 0) {
    fs.appendFileSync(
      outputPath,
      `code_changed=${result.codeChanged ? 'true' : 'false'}\nreassemble_required=${result.reassembleRequired ? 'true' : 'false'}\nlast_deployed_sha=${result.lastDeployedSha}\n`,
    );
  }
}

function parseCliArgs(argv: readonly string[]): {
  dryRun: boolean;
  repo?: string;
  headSha?: string;
  environment?: string;
} {
  const args: {
    dryRun: boolean;
    repo?: string;
    headSha?: string;
    environment?: string;
  } = {dryRun: false};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--repo' && i + 1 < argv.length) {
      args.repo = argv[++i];
    } else if (arg.startsWith('--repo=')) {
      args.repo = arg.slice('--repo='.length);
    } else if (arg === '--head' && i + 1 < argv.length) {
      args.headSha = argv[++i];
    } else if (arg.startsWith('--head=')) {
      args.headSha = arg.slice('--head='.length);
    } else if (arg === '--environment' && i + 1 < argv.length) {
      args.environment = argv[++i];
    } else if (arg.startsWith('--environment=')) {
      args.environment = arg.slice('--environment='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = await checkProdCodeChanges({
    repo: cli.repo,
    headSha: cli.headSha,
    environment: cli.environment,
  });
  if (!cli.dryRun) {
    writeGithubProdChangeOutputs(result, process.env.GITHUB_OUTPUT);
  }
  console.log(JSON.stringify(result));
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  await main();
}

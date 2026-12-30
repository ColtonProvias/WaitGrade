/**
 * Inspects and rolls back Cloudflare Worker deployments to a previous version
 * using the Cloudflare Workers Deployments v4 API.
 */

import path from 'node:path';
import {pathToFileURL} from 'node:url';

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/** Default production Cloudflare Worker script name. */
export const DEFAULT_WORKER_NAME = 'waitgrade-web';

/** Version allocation entry within a Cloudflare Worker deployment. */
export interface WorkerDeploymentVersion {
  readonly version_id: string;
  readonly percentage: number;
}

/** Deployment record returned by the Cloudflare Workers Deployments API. */
export interface WorkerDeployment {
  readonly id?: string;
  readonly source?: string;
  readonly strategy?: string;
  readonly versions: readonly WorkerDeploymentVersion[];
  readonly created_on?: string;
  readonly annotations?: Readonly<Record<string, string>>;
}

/** Parsed CLI flags for {@link rollback-worker}. */
export interface RollbackArgs {
  readonly printActive: boolean;
  readonly versionId?: string;
  readonly reason: string;
  readonly worker: string;
  readonly dryRun: boolean;
  readonly bestEffort: boolean;
}

/** Options for {@link listWorkerDeployments}. */
export interface ListDeploymentsOptions {
  readonly apiToken: string;
  readonly accountId: string;
  readonly scriptName?: string;
  readonly fetchFn?: typeof fetch;
}

/** Options for {@link deployWorkerVersion}. */
export interface DeployWorkerVersionOptions {
  readonly apiToken: string;
  readonly accountId: string;
  readonly scriptName?: string;
  readonly versionId: string;
  readonly reason: string;
  readonly dryRun?: boolean;
  readonly fetchFn?: typeof fetch;
}

/** Result returned by {@link deployWorkerVersion}. */
export interface DeployWorkerVersionResult {
  readonly status: 'deployed' | 'dry-run';
  readonly scriptName: string;
  readonly versionId: string;
  readonly reason: string;
  readonly deploymentId?: string;
}

interface CloudflareErrorEntry {
  code?: number;
  message?: string;
}

interface CloudflareApiEnvelope<T> {
  success?: boolean;
  errors?: CloudflareErrorEntry[];
  result?: T;
}

function formatCloudflareErrors(errors?: CloudflareErrorEntry[]): string {
  if (!Array.isArray(errors) || errors.length === 0) {
    return 'unknown API error';
  }
  return errors
    .map((entry) => {
      const code = typeof entry.code === 'number' ? `[${entry.code}] ` : '';
      const message =
        typeof entry.message === 'string' && entry.message.trim()
          ? entry.message.trim()
          : 'error';
      return `${code}${message}`;
    })
    .join('; ');
}

function pickPrimaryVersionId(
  deployment: WorkerDeployment | undefined,
): string | undefined {
  if (!deployment || !Array.isArray(deployment.versions)) {
    return undefined;
  }
  let best: WorkerDeploymentVersion | undefined;
  for (const entry of deployment.versions) {
    if (
      typeof entry?.version_id !== 'string' ||
      entry.version_id.trim().length === 0
    ) {
      continue;
    }
    if (!best || entry.percentage > best.percentage) {
      best = entry;
    }
  }
  return best?.version_id.trim();
}

/**
 * Returns the primary version ID from the most recent deployment in
 * `deployments`, or `undefined` when no valid version entry exists.
 */
export function extractActiveVersionId(
  deployments: readonly WorkerDeployment[],
): string | undefined {
  if (deployments.length === 0) {
    return undefined;
  }
  return pickPrimaryVersionId(deployments[0]);
}

/**
 * Finds the most recent deployment version ID that differs from
 * `currentVersionId` (defaulting to the active version of `deployments[0]`).
 */
export function findPreviousVersionId(
  deployments: readonly WorkerDeployment[],
  currentVersionId?: string,
): string | undefined {
  const baseline =
    currentVersionId?.trim() || extractActiveVersionId(deployments);
  for (const deployment of deployments) {
    const candidate = pickPrimaryVersionId(deployment);
    if (candidate && candidate !== baseline) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Lists deployments for a Cloudflare Worker script. Accepts either a
 * `{deployments: [...]}` object or a raw array in the API `result` field.
 */
export async function listWorkerDeployments(
  options: ListDeploymentsOptions,
): Promise<WorkerDeployment[]> {
  const scriptName = options.scriptName?.trim() || DEFAULT_WORKER_NAME;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const url = `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(options.accountId)}/workers/scripts/${encodeURIComponent(scriptName)}/deployments`;

  const response = await fetchFn(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${options.apiToken}`,
    },
  });

  const payload = (await response
    .json()
    .catch(() => ({}))) as CloudflareApiEnvelope<
    WorkerDeployment[] | {deployments?: WorkerDeployment[]}
  >;
  if (!response.ok || payload.success !== true) {
    const detail = formatCloudflareErrors(payload.errors);
    throw new Error(
      `Failed to list deployments for ${scriptName} (HTTP ${response.status}): ${detail}`,
    );
  }

  if (Array.isArray(payload.result)) {
    return payload.result;
  }
  if (
    payload.result &&
    typeof payload.result === 'object' &&
    Array.isArray(payload.result.deployments)
  ) {
    return payload.result.deployments;
  }
  throw new Error(
    `Unexpected deployments payload shape for Worker ${scriptName}.`,
  );
}

/**
 * Deploys a specific Worker version at 100% traffic with an annotation message.
 * When `dryRun` is true, no network request is performed.
 */
export async function deployWorkerVersion(
  options: DeployWorkerVersionOptions,
): Promise<DeployWorkerVersionResult> {
  const scriptName = options.scriptName?.trim() || DEFAULT_WORKER_NAME;
  const versionId = options.versionId.trim();
  const reason = options.reason.trim();
  if (!versionId) {
    throw new Error('versionId must be a non-empty string.');
  }

  if (options.dryRun) {
    return {status: 'dry-run', scriptName, versionId, reason};
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const url = `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(options.accountId)}/workers/scripts/${encodeURIComponent(scriptName)}/deployments`;
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      strategy: 'percentage',
      versions: [{version_id: versionId, percentage: 100}],
      annotations: {'workers/message': reason},
    }),
  });

  const payload = (await response
    .json()
    .catch(() => ({}))) as CloudflareApiEnvelope<{
    id?: string;
  }>;
  if (!response.ok || payload.success !== true) {
    const detail = formatCloudflareErrors(payload.errors);
    throw new Error(
      `Failed to deploy version ${versionId} for ${scriptName} (HTTP ${response.status}): ${detail}`,
    );
  }

  return {
    status: 'deployed',
    scriptName,
    versionId,
    reason,
    deploymentId:
      typeof payload.result?.id === 'string' ? payload.result.id : undefined,
  };
}

/** Parses CLI flags for Worker inspection and rollback. */
export function parseRollbackArgs(argv: readonly string[]): RollbackArgs {
  let printActive = false;
  let versionId: string | undefined;
  let reason = 'Automated rollback to previous Worker version';
  let worker = DEFAULT_WORKER_NAME;
  let dryRun = false;
  let bestEffort = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--print-active') {
      printActive = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--best-effort') {
      bestEffort = true;
    } else if (arg === '--version-id' && i + 1 < argv.length) {
      versionId = argv[++i];
    } else if (arg.startsWith('--version-id=')) {
      versionId = arg.slice('--version-id='.length);
    } else if (arg === '--reason' && i + 1 < argv.length) {
      reason = argv[++i];
    } else if (arg.startsWith('--reason=')) {
      reason = arg.slice('--reason='.length);
    } else if (arg === '--worker' && i + 1 < argv.length) {
      worker = argv[++i];
    } else if (arg.startsWith('--worker=')) {
      worker = arg.slice('--worker='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {printActive, versionId, reason, worker, dryRun, bestEffort};
}

async function main(): Promise<void> {
  const args = parseRollbackArgs(process.argv.slice(2));
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN ?? '').trim();
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim();

  if (args.printActive) {
    try {
      if (!apiToken || !accountId) {
        throw new Error(
          'CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required.',
        );
      }
      const deployments = await listWorkerDeployments({
        apiToken,
        accountId,
        scriptName: args.worker,
      });
      console.log(extractActiveVersionId(deployments) ?? '');
    } catch (err) {
      if (args.bestEffort) {
        console.warn(
          `[rollback-worker] --print-active skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
        console.log('');
        return;
      }
      throw err;
    }
    return;
  }

  if (args.dryRun && args.versionId) {
    const result = await deployWorkerVersion({
      apiToken,
      accountId,
      scriptName: args.worker,
      versionId: args.versionId,
      reason: args.reason,
      dryRun: true,
    });
    console.log(JSON.stringify(result));
    return;
  }

  if (!apiToken || !accountId) {
    throw new Error(
      'CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required.',
    );
  }

  let targetVersionId = args.versionId?.trim();
  if (!targetVersionId) {
    const deployments = await listWorkerDeployments({
      apiToken,
      accountId,
      scriptName: args.worker,
    });
    targetVersionId = findPreviousVersionId(deployments);
    if (!targetVersionId) {
      throw new Error(
        `No previous deployment version found for Worker ${args.worker}.`,
      );
    }
  }

  const result = await deployWorkerVersion({
    apiToken,
    accountId,
    scriptName: args.worker,
    versionId: targetVersionId,
    reason: args.reason,
    dryRun: args.dryRun,
  });
  console.log(JSON.stringify(result));
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err: unknown) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`[rollback-worker] Failed: ${detail}`);
    process.exit(1);
  });
}

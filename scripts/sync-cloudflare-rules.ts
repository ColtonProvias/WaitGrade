import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';

/** Base URL for the Cloudflare v4 REST API. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
/** Default path to the declarative Cloudflare rulesets JSON config. */
export const DEFAULT_RULESETS_PATH = join(
  REPO_ROOT,
  'infra',
  'cloudflare',
  'rulesets.json',
);

/** Cloudflare Rulesets phases managed by this script. */
export const MANAGED_PHASES = [
  'http_request_dynamic_redirect',
  'http_request_cache_settings',
  'http_ratelimit',
  'http_request_firewall_custom',
] as const;

/** Union of managed Cloudflare Rulesets phase names. */
export type ManagedPhase = (typeof MANAGED_PHASES)[number];

const ALLOWED_ACTIONS_BY_PHASE: Record<ManagedPhase, ReadonlySet<string>> = {
  http_request_dynamic_redirect: new Set(['redirect']),
  http_request_cache_settings: new Set(['set_cache_settings']),
  http_ratelimit: new Set([
    'block',
    'managed_challenge',
    'js_challenge',
    'log',
  ]),
  http_request_firewall_custom: new Set([
    'skip',
    'block',
    'managed_challenge',
    'js_challenge',
    'log',
  ]),
};

/** Static asset path markers that must be excluded from rate-limiting rules. */
export const REQUIRED_RATELIMIT_EXCLUSIONS = [
  '/_astro/',
  '/brand/',
  '/data/',
  '/robots.txt',
  '/sitemap.xml',
  '/changes.xml',
  '/favicon',
] as const;

/** Rate-limiting configuration attached to an `http_ratelimit` rule. */
export interface CloudflareRuleRateLimit {
  characteristics: string[];
  period: number;
  requests_per_period: number;
  mitigation_timeout?: number;
}

/** Single rule entry in a Cloudflare Rulesets phase definition. */
export interface CloudflareRule {
  ref?: string;
  description: string;
  expression: string;
  action: string;
  action_parameters?: Record<string, unknown>;
  ratelimit?: CloudflareRuleRateLimit;
  enabled: boolean;
}

/** Configuration for a single managed Cloudflare Rulesets phase. */
export interface CloudflarePhaseConfig {
  description: string;
  rules: CloudflareRule[];
}

/** Top-level declarative Cloudflare Rulesets configuration schema. */
export interface CloudflareRulesetConfig {
  zone: string;
  phases: Record<ManagedPhase, CloudflarePhaseConfig>;
}

/** Parsed CLI flags for `scripts/sync-cloudflare-rules.ts`. */
export interface SyncArgs {
  mode: 'plan' | 'apply';
  configPath: string;
  strict: boolean;
}

/** Outcome returned by `syncCloudflareRules`. */
export interface SyncResult {
  status: 'planned' | 'applied' | 'skipped';
  zone: string;
  zoneId?: string;
  phases: string[];
  diffs: string[];
  reason?: string;
}

interface CloudflareApiEnvelope<T> {
  success: boolean;
  errors?: Array<{code?: number; message?: string}>;
  result?: T;
}

interface CloudflareZoneSummary {
  id: string;
  name: string;
}

interface CloudflareRulesetEntrypoint {
  id?: string;
  name?: string;
  description?: string;
  rules?: CloudflareRule[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a parsed Cloudflare ruleset configuration object and returns the
 * typed configuration. Throws an Error describing every schema violation.
 */
export function validateRulesetConfig(raw: unknown): CloudflareRulesetConfig {
  if (!isRecord(raw)) {
    throw new Error('Ruleset config must be a JSON object.');
  }
  const errors: string[] = [];
  if (typeof raw.zone !== 'string' || raw.zone.trim().length === 0) {
    errors.push('Field "zone" must be a non-empty string.');
  }
  if (!isRecord(raw.phases)) {
    throw new Error('Field "phases" must be an object.');
  }

  for (const key of Object.keys(raw.phases)) {
    if (!(MANAGED_PHASES as readonly string[]).includes(key)) {
      errors.push(`Unknown phase "${key}".`);
    }
  }

  for (const phase of MANAGED_PHASES) {
    const phaseConfig = raw.phases[phase];
    if (!isRecord(phaseConfig)) {
      errors.push(`Missing required phase "${phase}".`);
      continue;
    }
    if (
      typeof phaseConfig.description !== 'string' ||
      phaseConfig.description.trim().length === 0
    ) {
      errors.push(`Phase "${phase}" must have a non-empty "description".`);
    }
    if (!Array.isArray(phaseConfig.rules) || phaseConfig.rules.length === 0) {
      errors.push(`Phase "${phase}" must contain at least one rule.`);
      continue;
    }

    const allowedActions = ALLOWED_ACTIONS_BY_PHASE[phase];
    phaseConfig.rules.forEach((rule, index) => {
      const label = `${phase}.rules[${index}]`;
      if (!isRecord(rule)) {
        errors.push(`${label} must be an object.`);
        return;
      }
      if (
        typeof rule.description !== 'string' ||
        rule.description.trim().length === 0
      ) {
        errors.push(`${label}.description must be a non-empty string.`);
      }
      if (
        typeof rule.expression !== 'string' ||
        rule.expression.trim().length === 0
      ) {
        errors.push(`${label}.expression must be a non-empty string.`);
      }
      if (typeof rule.action !== 'string' || !allowedActions.has(rule.action)) {
        errors.push(
          `${label}.action "${String(rule.action)}" is invalid for phase "${phase}".`,
        );
      }
      if (typeof rule.enabled !== 'boolean') {
        errors.push(`${label}.enabled must be a boolean.`);
      }
      if (phase === 'http_ratelimit') {
        if (!isRecord(rule.ratelimit)) {
          errors.push(`${label}.ratelimit must be an object.`);
        } else if (
          typeof rule.ratelimit.period !== 'number' ||
          typeof rule.ratelimit.requests_per_period !== 'number'
        ) {
          errors.push(
            `${label}.ratelimit must include numeric period and requests_per_period.`,
          );
        }
        const expr = typeof rule.expression === 'string' ? rule.expression : '';
        if (!/\bnot\s*\(/i.test(expr)) {
          errors.push(
            `${label}.expression must explicitly exclude static assets via "not (...)".`,
          );
        }
        for (const excluded of REQUIRED_RATELIMIT_EXCLUSIONS) {
          if (!expr.includes(excluded)) {
            errors.push(
              `${label}.expression is missing static asset exclusion "${excluded}".`,
            );
          }
        }
      }
    });
  }

  if (errors.length > 0) {
    throw new Error(
      `Invalid Cloudflare ruleset config:\n- ${errors.join('\n- ')}`,
    );
  }

  return raw as unknown as CloudflareRulesetConfig;
}

/**
 * Parses CLI arguments for the Cloudflare rulesets sync script.
 */
export function parseSyncArgs(argv: readonly string[]): SyncArgs {
  const args = [...argv];
  const hasApply = args.includes('--apply');
  const hasPlan = args.includes('--plan');
  if (hasApply && hasPlan) {
    throw new Error('Pass either --plan or --apply, not both.');
  }
  const configArg = takeArg(args, '--config');
  const strict = args.includes('--strict');
  return {
    mode: hasApply ? 'apply' : 'plan',
    configPath: configArg ? resolve(configArg) : DEFAULT_RULESETS_PATH,
    strict,
  };
}

function formatApiErrors(envelope: CloudflareApiEnvelope<unknown>): string {
  const messages = (envelope.errors ?? [])
    .map((entry) =>
      entry.code !== undefined
        ? `${entry.code}: ${entry.message ?? 'Unknown error'}`
        : (entry.message ?? 'Unknown error'),
    )
    .filter((msg) => msg.length > 0);
  return messages.length > 0 ? messages.join('; ') : 'Unknown API error';
}

function isPermissionError(status: number, message: string): boolean {
  return (
    status === 401 ||
    status === 403 ||
    /auth|permission|forbidden|unauthorized|not authorized/i.test(message)
  );
}

class CloudflareRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'CloudflareRequestError';
    this.status = status;
  }
}

async function cfRequest<T>(
  fetchImpl: typeof fetch,
  apiToken: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetchImpl(`${CLOUDFLARE_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  let envelope: CloudflareApiEnvelope<T> | undefined;
  try {
    envelope = (await response.json()) as CloudflareApiEnvelope<T>;
  } catch {
    throw new CloudflareRequestError(
      response.status,
      `Cloudflare API returned HTTP ${response.status} with non-JSON body.`,
    );
  }

  if (!response.ok || !envelope.success) {
    const details = formatApiErrors(envelope);
    throw new CloudflareRequestError(
      response.status,
      `Cloudflare API error (HTTP ${response.status}): ${details}`,
    );
  }

  if (envelope.result === undefined) {
    throw new CloudflareRequestError(
      response.status,
      'Cloudflare API response succeeded without a result payload.',
    );
  }

  return envelope.result;
}

/**
 * Resolves the Cloudflare zone ID from `envZoneId` when provided, otherwise
 * looks it up via `GET /zones?name=<zoneName>`.
 */
export async function resolveZoneId(options: {
  zoneName: string;
  apiToken: string;
  envZoneId?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const trimmedEnv = options.envZoneId?.trim();
  if (trimmedEnv) {
    return trimmedEnv;
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const zones = await cfRequest<CloudflareZoneSummary[]>(
    fetchImpl,
    options.apiToken,
    `/zones?name=${encodeURIComponent(options.zoneName)}`,
    {method: 'GET'},
  );
  const match =
    zones.find((zone) => zone.name === options.zoneName) ?? zones[0];
  if (!match?.id) {
    throw new Error(`Cloudflare zone "${options.zoneName}" was not found.`);
  }
  return match.id;
}

function summarizeRuleCount(
  rules: readonly CloudflareRule[] | undefined,
): number {
  return rules?.length ?? 0;
}

function rulesEqual(
  current: readonly CloudflareRule[] | undefined,
  desired: readonly CloudflareRule[],
): boolean {
  if (!current || current.length !== desired.length) {
    return false;
  }
  return current.every((rule, index) => {
    const next = desired[index];
    if (!next) {
      return false;
    }
    return (
      rule.expression === next.expression &&
      rule.action === next.action &&
      rule.enabled === next.enabled &&
      rule.description === next.description &&
      JSON.stringify(rule.action_parameters ?? null) ===
        JSON.stringify(next.action_parameters ?? null) &&
      JSON.stringify(rule.ratelimit ?? null) ===
        JSON.stringify(next.ratelimit ?? null)
    );
  });
}

/**
 * Validates the declarative Cloudflare ruleset config and either plans diffs
 * or applies each managed phase entrypoint via the Cloudflare Rulesets API.
 */
export async function syncCloudflareRules(options: {
  config: CloudflareRulesetConfig;
  mode: 'plan' | 'apply';
  strict?: boolean;
  apiToken?: string;
  zoneId?: string;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}): Promise<SyncResult> {
  const log = options.log ?? console.log;
  const strict = options.strict ?? false;
  const validated = validateRulesetConfig(options.config);
  const phases = [...MANAGED_PHASES];
  const apiToken = options.apiToken?.trim();

  if (!apiToken) {
    const reason =
      'CLOUDFLARE_API_TOKEN is not configured; skipping live Cloudflare API call.';
    if (strict) {
      throw new Error(reason);
    }
    log(`[cf-rules] Validated ${phases.length} phases offline. ${reason}`);
    return {
      status: 'skipped',
      zone: validated.zone,
      phases,
      diffs: [],
      reason,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let zoneId: string;
  try {
    zoneId = await resolveZoneId({
      zoneName: validated.zone,
      apiToken,
      envZoneId: options.zoneId,
      fetchImpl,
    });
  } catch (err) {
    const status = err instanceof CloudflareRequestError ? err.status : 0;
    const message = err instanceof Error ? err.message : String(err);
    if (!strict && isPermissionError(status, message)) {
      const reason = `Insufficient permissions to resolve zone "${validated.zone}"; skipping live sync.`;
      log(`[cf-rules] Validated ${phases.length} phases offline. ${reason}`);
      return {
        status: 'skipped',
        zone: validated.zone,
        phases,
        diffs: [],
        reason,
      };
    }
    throw err;
  }

  const diffs: string[] = [];

  if (options.mode === 'plan') {
    for (const phase of phases) {
      const desired = validated.phases[phase];
      const endpoint = `/zones/${encodeURIComponent(zoneId)}/rulesets/phases/${phase}/entrypoint`;
      let current: CloudflareRulesetEntrypoint | undefined;
      try {
        current = await cfRequest<CloudflareRulesetEntrypoint>(
          fetchImpl,
          apiToken,
          endpoint,
          {method: 'GET'},
        );
      } catch (err) {
        if (err instanceof CloudflareRequestError && err.status === 404) {
          diffs.push(
            `${phase}: create entrypoint (${desired.rules.length} rule(s))`,
          );
          continue;
        }
        const status = err instanceof CloudflareRequestError ? err.status : 0;
        const message = err instanceof Error ? err.message : String(err);
        if (!strict && isPermissionError(status, message)) {
          const reason = `Insufficient permissions to read phase "${phase}"; skipping live diff.`;
          log(
            `[cf-rules] Validated ${phases.length} phases offline. ${reason}`,
          );
          return {
            status: 'skipped',
            zone: validated.zone,
            zoneId,
            phases,
            diffs,
            reason,
          };
        }
        throw err;
      }

      if (rulesEqual(current.rules, desired.rules)) {
        diffs.push(`${phase}: up to date (${desired.rules.length} rule(s))`);
      } else {
        diffs.push(
          `${phase}: update (${summarizeRuleCount(current.rules)} -> ${desired.rules.length} rule(s))`,
        );
      }
    }

    for (const line of diffs) {
      log(`[cf-rules] [plan] ${line}`);
    }
    return {
      status: 'planned',
      zone: validated.zone,
      zoneId,
      phases,
      diffs,
    };
  }

  for (const phase of phases) {
    const desired = validated.phases[phase];
    const endpoint = `/zones/${encodeURIComponent(zoneId)}/rulesets/phases/${phase}/entrypoint`;
    const body = {
      name: `${validated.zone} ${phase}`,
      description: desired.description,
      kind: 'zone',
      phase,
      rules: desired.rules,
    };

    try {
      await cfRequest<CloudflareRulesetEntrypoint>(
        fetchImpl,
        apiToken,
        endpoint,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    } catch (err) {
      const status = err instanceof CloudflareRequestError ? err.status : 0;
      const message = err instanceof Error ? err.message : String(err);
      if (!strict && isPermissionError(status, message)) {
        const reason = `Insufficient permissions to update phase "${phase}"; skipping live apply.`;
        log(`[cf-rules] ${reason}`);
        return {
          status: 'skipped',
          zone: validated.zone,
          zoneId,
          phases,
          diffs,
          reason,
        };
      }
      throw err;
    }

    const summary = `${phase}: applied (${desired.rules.length} rule(s))`;
    diffs.push(summary);
    log(`[cf-rules] [apply] ${summary}`);
  }

  return {
    status: 'applied',
    zone: validated.zone,
    zoneId,
    phases,
    diffs,
  };
}

/**
 * CLI entry point for validating, planning, or applying Cloudflare Rulesets.
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const args = parseSyncArgs(argv);
  const raw = JSON.parse(readFileSync(args.configPath, 'utf-8')) as unknown;
  const config = validateRulesetConfig(raw);
  const result = await syncCloudflareRules({
    config,
    mode: args.mode,
    strict: args.strict,
    apiToken: process.env.CLOUDFLARE_API_TOKEN,
    zoneId: process.env.CLOUDFLARE_ZONE_ID,
  });
  console.log(
    `[cf-rules] Finished ${args.mode} for ${result.zone} (status=${result.status}, phases=${result.phases.length}).`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[cf-rules] Error: ${message}`);
    process.exitCode = 1;
  });
}

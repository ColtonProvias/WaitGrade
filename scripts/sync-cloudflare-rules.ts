import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';

/** Base URL for the Cloudflare v4 REST API. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
/** Default path to the declarative Cloudflare rulesets JSON config. */
export const DEFAULT_RULESETS_PATH = join(
  REPO_ROOT,
  'infra/cloudflare/rulesets.json',
);
/** Cloudflare Rulesets phases managed by this script. */
export const MANAGED_PHASES = [
  'http_request_dynamic_redirect',
  'http_request_cache_settings',
  'http_ratelimit',
  'http_request_firewall_custom',
] as const;
/** Static asset path markers excluded from rate-limiting rules. */
export const REQUIRED_RATELIMIT_EXCLUSIONS = [
  '/_astro/',
  '/brand/',
  '/data/',
  '/robots.txt',
  '/sitemap.xml',
  '/changes.xml',
  '/favicon',
] as const;

/** Union of managed Cloudflare Rulesets phase names. */
export type ManagedPhase = (typeof MANAGED_PHASES)[number];

/** Single rule entry in a Cloudflare Rulesets phase definition. */
export interface CloudflareRule {
  ref?: string;
  description: string;
  expression: string;
  action: string;
  action_parameters?: Record<string, unknown>;
  ratelimit?: Record<string, unknown>;
  enabled: boolean;
}
/** Top-level declarative Cloudflare Rulesets configuration schema. */
export interface CloudflareRulesetConfig {
  zone: string;
  phases: Record<ManagedPhase, {description: string; rules: CloudflareRule[]}>;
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

const ACTIONS: Record<ManagedPhase, string[]> = {
  http_request_dynamic_redirect: ['redirect'],
  http_request_cache_settings: ['set_cache_settings'],
  http_ratelimit: ['block', 'managed_challenge', 'js_challenge', 'log'],
  http_request_firewall_custom: [
    'skip',
    'block',
    'managed_challenge',
    'js_challenge',
    'log',
  ],
};

class CfError extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isPerm(e: unknown): boolean {
  const s = e instanceof CfError ? e.status : 0;
  return s === 401 || s === 403 || /auth|permission|forbidden/i.test(String(e));
}

/** Validates a parsed Cloudflare ruleset config and throws on any violation. */
export function validateRulesetConfig(raw: unknown): CloudflareRulesetConfig {
  if (!isObj(raw) || !isObj(raw.phases)) {
    throw new Error('Ruleset config must be an object with "phases".');
  }
  const errs: string[] = [];
  if (typeof raw.zone !== 'string' || !raw.zone.trim()) {
    errs.push('zone must be a non-empty string.');
  }
  const validPhases: readonly string[] = MANAGED_PHASES;
  for (const k of Object.keys(raw.phases)) {
    if (!validPhases.includes(k)) {
      errs.push(`Unknown phase "${k}".`);
    }
  }
  for (const p of MANAGED_PHASES) {
    const c = raw.phases[p];
    if (
      !isObj(c) ||
      typeof c.description !== 'string' ||
      !c.description.trim()
    ) {
      errs.push(`Phase "${p}" needs a description.`);
      continue;
    }
    if (!Array.isArray(c.rules) || c.rules.length === 0) {
      errs.push(`Phase "${p}" needs at least one rule.`);
      continue;
    }
    for (const [i, r] of (c.rules as unknown[]).entries()) {
      const loc = `${p}.rules[${i}]`;
      if (
        !isObj(r) ||
        typeof r.description !== 'string' ||
        typeof r.expression !== 'string' ||
        typeof r.enabled !== 'boolean'
      ) {
        errs.push(`${loc} missing description/expression/enabled.`);
        continue;
      }
      if (typeof r.action !== 'string' || !ACTIONS[p].includes(r.action)) {
        errs.push(`${loc}.action invalid for ${p}.`);
      }
      if (p === 'http_ratelimit') {
        const rl = r.ratelimit;
        if (
          !isObj(rl) ||
          typeof rl.period !== 'number' ||
          typeof rl.requests_per_period !== 'number'
        ) {
          errs.push(`${loc}.ratelimit needs numeric period/requests.`);
        }
        const ex = r.expression;
        if (
          !/\bnot\s*\(/i.test(ex) ||
          !REQUIRED_RATELIMIT_EXCLUSIONS.every((m) => ex.includes(m))
        ) {
          errs.push(`${loc}.expression must exclude static assets.`);
        }
      }
    }
  }
  if (errs.length > 0) {
    throw new Error(`Invalid ruleset:\n- ${errs.join('\n- ')}`);
  }
  return raw as unknown as CloudflareRulesetConfig;
}

/** Parses CLI arguments for the Cloudflare rulesets sync script. */
export function parseSyncArgs(argv: readonly string[]): SyncArgs {
  const args = [...argv];
  const apply = args.includes('--apply');
  if (apply && args.includes('--plan')) {
    throw new Error('Pass either --plan or --apply, not both.');
  }
  const cfg = takeArg(args, '--config');
  return {
    mode: apply ? 'apply' : 'plan',
    configPath: cfg ? resolve(cfg) : DEFAULT_RULESETS_PATH,
    strict: args.includes('--strict'),
  };
}

async function cfReq<T>(
  f: typeof fetch,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await f(`${CLOUDFLARE_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  let env: {
    success?: boolean;
    errors?: Array<{code?: number; message?: string}>;
    result?: T;
  };
  try {
    env = (await res.json()) as typeof env;
  } catch {
    throw new CfError(res.status, `HTTP ${res.status}: non-JSON body.`);
  }
  if (!res.ok || !env.success || env.result === undefined) {
    const d = (env.errors ?? [])
      .map((e) => `${e.code ?? ''}: ${e.message ?? 'Error'}`)
      .join('; ');
    throw new CfError(res.status, `HTTP ${res.status}: ${d || 'API error'}`);
  }
  return env.result;
}

/** Resolves zone ID from `envZoneId` or `GET /zones?name=<zoneName>`. */
export async function resolveZoneId(opts: {
  zoneName: string;
  apiToken: string;
  envZoneId?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  if (opts.envZoneId?.trim()) {
    return opts.envZoneId.trim();
  }
  const url = `/zones?name=${encodeURIComponent(opts.zoneName)}`;
  const zones = await cfReq<Array<{id: string; name: string}>>(
    opts.fetchImpl ?? fetch,
    opts.apiToken,
    url,
  );
  const id = (zones.find((z) => z.name === opts.zoneName) ?? zones[0])?.id;
  if (!id) {
    throw new Error(`Zone "${opts.zoneName}" not found.`);
  }
  return id;
}

function canonicalize(v: unknown): unknown {
  if (Array.isArray(v)) {
    return v.map(canonicalize);
  }
  return isObj(v)
    ? Object.fromEntries(
        Object.keys(v)
          .sort()
          .filter((k) => v[k] !== undefined)
          .map((k) => [k, canonicalize(v[k])]),
      )
    : v;
}

function ruleSig(r: CloudflareRule): string {
  return JSON.stringify([
    r.expression,
    r.action,
    r.enabled,
    r.description,
    canonicalize(r.action_parameters),
    canonicalize(r.ratelimit),
  ]);
}

/** Validates config and plans diffs or applies each managed phase entrypoint. */
export async function syncCloudflareRules(opts: {
  config: CloudflareRulesetConfig;
  mode: 'plan' | 'apply';
  strict?: boolean;
  apiToken?: string;
  zoneId?: string;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
}): Promise<SyncResult> {
  const log = opts.log ?? console.log;
  const cfg = validateRulesetConfig(opts.config);
  const phases = [...MANAGED_PHASES];
  const token = opts.apiToken?.trim();
  const skip = (
    reason: string,
    zoneId?: string,
    diffs: string[] = [],
  ): SyncResult => {
    log(`[cf-rules] Validated ${phases.length} phases offline. ${reason}`);
    return {status: 'skipped', zone: cfg.zone, zoneId, phases, diffs, reason};
  };
  if (!token) {
    if (opts.strict) {
      throw new Error('CLOUDFLARE_API_TOKEN is not configured.');
    }
    return skip('CLOUDFLARE_API_TOKEN is not configured; skipping live call.');
  }
  const f = opts.fetchImpl ?? fetch;
  let zoneId: string;
  try {
    zoneId = await resolveZoneId({
      zoneName: cfg.zone,
      apiToken: token,
      envZoneId: opts.zoneId,
      fetchImpl: f,
    });
  } catch (err) {
    if (!opts.strict && isPerm(err)) {
      return skip(`No permission for ${cfg.zone}.`);
    }
    throw err;
  }
  const diffs: string[] = [];
  for (const p of phases) {
    const d = cfg.phases[p];
    const url = `/zones/${encodeURIComponent(zoneId)}/rulesets/phases/${p}/entrypoint`;
    try {
      let msg: string;
      if (opts.mode === 'plan') {
        const cur = (await cfReq<{rules?: CloudflareRule[]}>(f, token, url))
          .rules;
        const ok =
          cur?.length === d.rules.length &&
          cur.every((r, i) => d.rules[i] && ruleSig(r) === ruleSig(d.rules[i]));
        msg = ok
          ? `${p}: up to date (${d.rules.length})`
          : `${p}: update (${cur?.length ?? 0} -> ${d.rules.length})`;
      } else {
        const body = JSON.stringify({
          name: `${cfg.zone} ${p}`,
          description: d.description,
          rules: d.rules,
        });
        await cfReq(f, token, url, {method: 'PUT', body});
        msg = `${p}: applied (${d.rules.length})`;
      }
      diffs.push(msg);
      log(`[cf-rules] [${opts.mode}] ${msg}`);
    } catch (err) {
      if (
        opts.mode === 'plan' &&
        err instanceof CfError &&
        err.status === 404
      ) {
        diffs.push(`${p}: create entrypoint (${d.rules.length})`);
        log(`[cf-rules] [plan] ${p}: create entrypoint (${d.rules.length})`);
      } else if (!opts.strict && isPerm(err)) {
        return skip(`No permission for phase "${p}".`, zoneId, diffs);
      } else {
        throw err;
      }
    }
  }
  return {
    status: opts.mode === 'plan' ? 'planned' : 'applied',
    zone: cfg.zone,
    zoneId,
    phases,
    diffs,
  };
}

/** CLI entry point for validating, planning, or applying Cloudflare Rulesets. */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const args = parseSyncArgs(argv);
  const raw = JSON.parse(readFileSync(args.configPath, 'utf-8')) as unknown;
  const res = await syncCloudflareRules({
    config: validateRulesetConfig(raw),
    mode: args.mode,
    strict: args.strict,
    apiToken: process.env.CLOUDFLARE_API_TOKEN,
    zoneId: process.env.CLOUDFLARE_ZONE_ID,
  });
  console.log(`[cf-rules] ${args.mode} ${res.zone}: ${res.status}.`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((e: unknown) => {
    console.error(
      `[cf-rules] Error: ${e instanceof Error ? e.message : String(e)}`,
    );
    process.exitCode = 1;
  });
}

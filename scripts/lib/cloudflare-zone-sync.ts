/** Base URL for the Cloudflare v4 REST API. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

const ZONE_SETTING_KEYS = [
  'smart_tiered_cache',
  'ssl',
  'early_hints',
  '0rtt',
  'email_obfuscation',
  'security_header',
] as const;

const STANDARD_SETTING_KEYS = [
  'ssl',
  'early_hints',
  '0rtt',
  'email_obfuscation',
  'security_header',
] as const;

const BOT_MANAGEMENT_STRING_KEYS = [
  'ai_bots_protection',
  'ai_training',
  'ai_search',
  'ai_user',
] as const;

const BOT_MANAGEMENT_BOOL_KEYS = [
  'fight_mode',
  'enable_js',
  'is_robots_txt_managed',
] as const;

/** Declarative zone settings managed alongside Cloudflare Rulesets. */
export interface ZoneSettingsConfig {
  smart_tiered_cache?: 'on' | 'off';
  ssl?: string;
  early_hints?: 'on' | 'off';
  '0rtt'?: 'on' | 'off';
  email_obfuscation?: 'on' | 'off';
  security_header?: Record<string, unknown>;
}

/** Declarative bot management fields managed alongside Cloudflare Rulesets. */
export interface BotManagementConfig {
  ai_bots_protection?: string;
  ai_training?: string;
  ai_search?: string;
  ai_user?: string;
  fight_mode?: boolean;
  enable_js?: boolean;
  is_robots_txt_managed?: boolean;
}

/** Error returned by the Cloudflare v4 REST API with its HTTP status code. */
export class CfApiError extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

/** Returns true when `v` is a non-null, non-array plain object. */
export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Returns true when an error represents a Cloudflare 401/403 permission failure. */
export function isPermError(e: unknown): boolean {
  const s = e instanceof CfApiError ? e.status : 0;
  return s === 401 || s === 403 || /auth|permission|forbidden/i.test(String(e));
}

/** Recursively sorts object keys and drops `undefined` values for stable comparison. */
export function canonicalize(v: unknown): unknown {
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

/** Sends a JSON request to the Cloudflare v4 REST API and returns `env.result`. */
export async function cfReq<T>(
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
    throw new CfApiError(res.status, `HTTP ${res.status}: non-JSON body.`);
  }
  if (!res.ok || !env.success || env.result === undefined) {
    const d = (env.errors ?? [])
      .map((e) => `${e.code ?? ''}: ${e.message ?? 'Error'}`)
      .join('; ');
    throw new CfApiError(res.status, `HTTP ${res.status}: ${d || 'API error'}`);
  }
  return env.result;
}

function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

/** Validates optional `zone_settings` config and collects validation errors. */
export function validateZoneSettings(
  raw: unknown,
  errs: string[],
): ZoneSettingsConfig | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isObj(raw)) {
    errs.push('zone_settings must be an object.');
    return undefined;
  }
  const allowed: readonly string[] = ZONE_SETTING_KEYS;
  for (const k of Object.keys(raw)) {
    if (!allowed.includes(k)) {
      errs.push(`Unknown zone_settings key "${k}".`);
    }
  }
  for (const k of [
    'smart_tiered_cache',
    'early_hints',
    '0rtt',
    'email_obfuscation',
  ] as const) {
    if (raw[k] !== undefined && raw[k] !== 'on' && raw[k] !== 'off') {
      errs.push(`zone_settings.${k} must be "on" or "off".`);
    }
  }
  if (
    raw.ssl !== undefined &&
    (typeof raw.ssl !== 'string' || !raw.ssl.trim())
  ) {
    errs.push('zone_settings.ssl must be a non-empty string.');
  }
  if (raw.security_header !== undefined && !isObj(raw.security_header)) {
    errs.push('zone_settings.security_header must be an object.');
  }
  return raw as ZoneSettingsConfig;
}

/** Validates optional `bot_management` config and collects validation errors. */
export function validateBotManagement(
  raw: unknown,
  errs: string[],
): BotManagementConfig | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isObj(raw)) {
    errs.push('bot_management must be an object.');
    return undefined;
  }
  const allowed: readonly string[] = [
    ...BOT_MANAGEMENT_STRING_KEYS,
    ...BOT_MANAGEMENT_BOOL_KEYS,
  ];
  for (const k of Object.keys(raw)) {
    if (!allowed.includes(k)) {
      errs.push(`Unknown bot_management key "${k}".`);
    }
  }
  for (const k of BOT_MANAGEMENT_STRING_KEYS) {
    if (
      raw[k] !== undefined &&
      (typeof raw[k] !== 'string' || !raw[k].trim())
    ) {
      errs.push(`bot_management.${k} must be a non-empty string.`);
    }
  }
  for (const k of BOT_MANAGEMENT_BOOL_KEYS) {
    if (raw[k] !== undefined && typeof raw[k] !== 'boolean') {
      errs.push(`bot_management.${k} must be a boolean.`);
    }
  }
  return raw as BotManagementConfig;
}

async function syncSingleSetting(opts: {
  key: string;
  url: string;
  desired: unknown;
  mode: 'plan' | 'apply';
  strict: boolean;
  token: string;
  fetchImpl: typeof fetch;
  log: (msg: string) => void;
}): Promise<string> {
  const {key, url, desired, mode, strict, token, fetchImpl, log} = opts;
  try {
    const label = `zone_settings/${key}`;
    if (mode === 'plan') {
      const cur = await cfReq<{value?: unknown}>(fetchImpl, token, url);
      const ok = stableEqual(cur.value, desired);
      const msg = ok ? `${label}: up to date` : `${label}: update`;
      log(`[cf-rules] [plan] ${msg}`);
      return msg;
    }
    await cfReq(fetchImpl, token, url, {
      method: 'PATCH',
      body: JSON.stringify({value: desired}),
    });
    const msg = `${label}: applied`;
    log(`[cf-rules] [apply] ${msg}`);
    return msg;
  } catch (err) {
    if (!strict && isPermError(err)) {
      const msg = `zone_settings/${key}: skipped (missing Zone Settings: Edit)`;
      log(`[cf-rules] Warning: ${msg}`);
      return msg;
    }
    throw err;
  }
}

/** Plans or applies declarative `zone_settings` and `bot_management` entries. */
export async function syncZoneConfig(opts: {
  zoneId: string;
  token: string;
  mode: 'plan' | 'apply';
  strict: boolean;
  fetchImpl: typeof fetch;
  log: (msg: string) => void;
  zoneSettings?: ZoneSettingsConfig;
  botManagement?: BotManagementConfig;
}): Promise<string[]> {
  const {zoneId, token, mode, strict, fetchImpl, log} = opts;
  const base = `/zones/${encodeURIComponent(zoneId)}`;
  const diffs: string[] = [];
  const settings = opts.zoneSettings;
  if (settings) {
    if (settings.smart_tiered_cache !== undefined) {
      diffs.push(
        await syncSingleSetting({
          key: 'smart_tiered_cache',
          url: `${base}/cache/tiered_cache_smart_topology_enable`,
          desired: settings.smart_tiered_cache,
          mode,
          strict,
          token,
          fetchImpl,
          log,
        }),
      );
    }
    for (const key of STANDARD_SETTING_KEYS) {
      const desired = settings[key];
      if (desired === undefined) {
        continue;
      }
      diffs.push(
        await syncSingleSetting({
          key,
          url: `${base}/settings/${key}`,
          desired,
          mode,
          strict,
          token,
          fetchImpl,
          log,
        }),
      );
    }
  }
  const botMgmt = opts.botManagement;
  if (botMgmt && Object.keys(botMgmt).length > 0) {
    const url = `${base}/bot_management`;
    try {
      if (mode === 'plan') {
        const cur = await cfReq<Record<string, unknown>>(fetchImpl, token, url);
        const changed = Object.entries(botMgmt)
          .filter(([k, v]) => !stableEqual(cur[k], v))
          .map(([k]) => k);
        const msg =
          changed.length === 0
            ? 'bot_management: up to date'
            : `bot_management: update (${changed.join(', ')})`;
        log(`[cf-rules] [plan] ${msg}`);
        diffs.push(msg);
      } else {
        await cfReq(fetchImpl, token, url, {
          method: 'PUT',
          body: JSON.stringify(botMgmt),
        });
        const msg = 'bot_management: applied';
        log(`[cf-rules] [apply] ${msg}`);
        diffs.push(msg);
      }
    } catch (err) {
      if (!strict && isPermError(err)) {
        const msg = 'bot_management: skipped (missing Bot Management: Edit)';
        log(`[cf-rules] Warning: ${msg}`);
        diffs.push(msg);
      } else {
        throw err;
      }
    }
  }
  return diffs;
}

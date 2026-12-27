import {env} from 'cloudflare:workers';
import {logEdgeEvent} from './edge-http.js';

/** Isolate in-memory TTL (`5m`) balancing fresh R2 snapshots against edge compute. */
export const ISOLATE_TTL_MS = 5 * 60 * 1000;

/** Returns `true` only when the isolated visual/a11y fixture server sets `WAITGRADE_FIXTURE_SNAPSHOTS=1`. */
export function isFixtureSnapshotsEnabled(): boolean {
  return (
    (env as unknown as Record<string, unknown>).WAITGRADE_FIXTURE_SNAPSHOTS ===
    '1'
  );
}

const SAFE_REL_PATH_RE = /^[a-z0-9/_.-]+$/i;

const bytesInFlight = new Map<string, Promise<Uint8Array | null>>();

/** Minimal `zod/mini`-compatible schema interface for runtime JSON validation. */
export interface MiniSchema {
  safeParse: (v: unknown) => {success: boolean; error?: {issues: unknown[]}};
}

/** Validates raw JSON against a `zod/mini` schema, logging structured failures and returning `null`. */
export function validateJson<T>(
  path: string,
  raw: unknown,
  schema: MiniSchema,
): T | null {
  if (raw === null) {
    return null;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    logEdgeEvent('r2_json_validation_error', {
      path,
      issueCount: parsed.error?.issues.length ?? 0,
    });
    return null;
  }
  return raw as T;
}

/** Cached entry returned by singleton isolate loaders. */
export interface SingletonCacheEntry<T> {
  value: T;
  loadedAt: number;
}

/** Singleton TTL + in-flight deduplicating loader with optional post-load hook and cache reset. */
export interface SingletonLoader<T> {
  load: (request: Request) => Promise<SingletonCacheEntry<T> | null>;
  loadValue: (request: Request) => Promise<T | null>;
  reset: () => void;
}

/** Creates an isolate-cached singleton JSON loader backed by R2/Static Assets with `zod/mini` validation. */
export function createSingletonLoader<T>(
  path: string,
  schema: MiniSchema,
  opts?: {onLoad?: (value: T) => void},
): SingletonLoader<T> {
  let cached: (SingletonCacheEntry<T> & {expiresAt: number}) | null = null;
  let inFlight: Promise<SingletonCacheEntry<T> | null> | null = null;

  const load = async (
    request: Request,
  ): Promise<SingletonCacheEntry<T> | null> => {
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached;
    }
    if (inFlight) {
      return inFlight;
    }
    inFlight = (async () => {
      const value = validateJson<T>(
        path,
        await loadEdgeJson<unknown>(request, path),
        schema,
      );
      if (!value) {
        return null;
      }
      const loadedAt = Date.now();
      opts?.onLoad?.(value);
      cached = {value, expiresAt: loadedAt + ISOLATE_TTL_MS, loadedAt};
      return cached;
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return {
    load,
    loadValue: async (request: Request) => (await load(request))?.value ?? null,
    reset: () => {
      cached = null;
      inFlight = null;
    },
  };
}

/** Keyed TTL + optional LRU + in-flight deduplicating JSON loader. */
export interface KeyedLoader<T> {
  load: (request: Request, rawKey: string) => Promise<T | null>;
  clear: () => void;
  reset: () => void;
}

/** Creates an isolate-cached keyed JSON loader with optional key validation and LRU eviction. */
export function createKeyedLoader<T>(opts: {
  pathForKey: (key: string) => string;
  schema: MiniSchema;
  validateKey: (key: string) => boolean;
  maxEntries?: number;
}): KeyedLoader<T> {
  const cached = new Map<string, {value: T; expiresAt: number}>();
  const inFlight = new Map<string, Promise<T | null>>();

  const touch = (key: string, value: T): void => {
    cached.delete(key);
    cached.set(key, {value, expiresAt: Date.now() + ISOLATE_TTL_MS});
    if (opts.maxEntries !== undefined) {
      while (cached.size > opts.maxEntries) {
        const oldest = cached.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        cached.delete(oldest);
      }
    }
  };

  const load = async (request: Request, rawKey: string): Promise<T | null> => {
    const key = rawKey.trim().toLowerCase();
    if (!opts.validateKey(key)) {
      return null;
    }
    const now = Date.now();
    const hit = cached.get(key);
    if (hit && hit.expiresAt > now) {
      if (opts.maxEntries !== undefined) {
        cached.delete(key);
        cached.set(key, hit);
      }
      return hit.value;
    }
    const pending = inFlight.get(key);
    if (pending) {
      return pending;
    }
    const path = opts.pathForKey(key);
    const promise = (async () => {
      const value = validateJson<T>(
        path,
        await loadEdgeJson<unknown>(request, path),
        opts.schema,
      );
      if (!value) {
        return null;
      }
      touch(key, value);
      return value;
    })().finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });
    inFlight.set(key, promise);
    return promise;
  };

  return {
    load,
    clear: () => {
      cached.clear();
    },
    reset: () => {
      cached.clear();
      inFlight.clear();
    },
  };
}

function isSafeDataRelPath(cleanRel: string): boolean {
  if (!cleanRel || cleanRel.length > 256) {
    return false;
  }
  if (
    cleanRel.startsWith('/') ||
    cleanRel.includes('\\') ||
    cleanRel.includes('%') ||
    cleanRel.includes('?') ||
    cleanRel.includes('#') ||
    !SAFE_REL_PATH_RE.test(cleanRel)
  ) {
    return false;
  }
  return cleanRel
    .split('/')
    .every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

/**
 * Returns `true` for compiled artifacts that must be read exclusively from R2
 * (`DATA_BUCKET`) and never fall back to public Static Assets (`ASSETS`).
 */
export function isPrivateR2OnlyRelPath(cleanRel: string): boolean {
  const lower = cleanRel.toLowerCase();
  return (
    lower === 'index.json' ||
    lower === 'registry.capnp.bin' ||
    lower.startsWith('feeds/') ||
    lower.startsWith('transfers/') ||
    lower.endsWith('.capnp.bin')
  );
}

async function readEdgeResource<T>(
  request: Request,
  relPath: string,
  mode: 'json' | 'bytes',
): Promise<T | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const r2Key = `v1/${cleanRel}`;
  const r2ErrEvent = mode === 'json' ? 'r2_read_error' : 'r2_binary_read_error';
  const assetsErrEvent =
    mode === 'json' ? 'assets_fallback_error' : 'assets_binary_fallback_error';

  let r2Available = false;
  if (env.DATA_BUCKET) {
    try {
      const obj = await env.DATA_BUCKET.get(r2Key);
      r2Available = true;
      if (obj) {
        if (mode === 'json') {
          return await obj.json<T>();
        }
        return new Uint8Array(await obj.arrayBuffer()) as T;
      }
      return null;
    } catch (err) {
      logEdgeEvent(r2ErrEvent, {
        key: r2Key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!r2Available && !isPrivateR2OnlyRelPath(cleanRel) && env.ASSETS) {
    try {
      const assetUrl = new URL(`/data/v1/${cleanRel}`, request.url);
      if (!assetUrl.pathname.startsWith('/data/v1/')) {
        return null;
      }
      const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
      if (res.ok) {
        if (mode === 'json') {
          return (await res.json()) as T;
        }
        return new Uint8Array(await res.arrayBuffer()) as T;
      }
      await res.body?.cancel();
    } catch (err) {
      logEdgeEvent(assetsErrEvent, {
        relPath: cleanRel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

/**
 * Loads a JSON artifact from R2 (`v1/<relPath>`) with Static Assets fallback when R2 is unbound
 * or errors. Rejects unsafe or traversal-like relative paths and returns `null` if missing.
 */
export async function loadEdgeJson<T>(
  request: Request,
  relPath: string,
): Promise<T | null> {
  return readEdgeResource<T>(request, relPath, 'json');
}

/**
 * Loads a binary Cap'n Proto or data artifact from R2 (`v1/<relPath>`) with Static Assets fallback
 * when R2 is unbound or errors, deduplicating concurrent in-flight reads per key.
 */
export async function loadEdgeBytes(
  request: Request,
  relPath: string,
): Promise<Uint8Array | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const existing = bytesInFlight.get(cleanRel);
  if (existing) {
    return existing;
  }
  const promise = readEdgeResource<Uint8Array>(
    request,
    cleanRel,
    'bytes',
  ).finally(() => {
    bytesInFlight.delete(cleanRel);
  });
  bytesInFlight.set(cleanRel, promise);
  return promise;
}

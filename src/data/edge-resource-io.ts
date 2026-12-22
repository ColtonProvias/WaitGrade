import {env} from 'cloudflare:workers';
import {logEdgeEvent} from './edge-http.js';

/** Isolate in-memory TTL (`5m`) balancing fresh R2 snapshots against edge compute. */
export const ISOLATE_TTL_MS = 5 * 60 * 1000;

const SAFE_REL_PATH_RE = /^[a-z0-9/_.-]+$/i;

const bytesInFlight = new Map<string, Promise<Uint8Array | null>>();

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

  if (!r2Available && env.ASSETS) {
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

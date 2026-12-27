import {z} from 'zod/mini';
import {
  EDGE_CACHE_CONTROL,
  EDGE_CDN_CACHE_CONTROL,
  EDGE_PAGE_CACHE_CONTROL,
  EDGE_REDIRECT_CACHE_CONTROL,
  EDGE_SVG_CSP,
  ROBOTS_NOINDEX_FOLLOW,
  ROBOTS_NOINDEX_NOFOLLOW,
  SPEC_HEADER_NAME,
  SPEC_VERSION,
} from '../core/constants.js';
import {parseBadgeQuery, renderBadgeSvg} from '../design-system/badge.js';

const slugSchema = z
  .string()
  .check(z.minLength(1), z.maxLength(128), z.regex(/^[a-z0-9-]+$/));

/**
 * Validates that a station, agency, or feed slug contains only lowercase ASCII
 * alphanumerics and hyphens (`<= 128` chars), preventing path traversal in R2/asset keys.
 */
export function isValidSlug(value: string): boolean {
  return slugSchema.safeParse(value).success;
}

/**
 * Safely trims and URI-decodes a URL path or query parameter.
 * Returns `''` for non-string inputs or malformed percent-encoding instead of throwing.
 */
export function safeDecodeParam(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  try {
    return decodeURIComponent(trimmed).trim();
  } catch {
    return '';
  }
}

/**
 * Evaluates an HTTP `If-None-Match` request header against an entity tag using weak
 * (`W/`-stripped) comma-separated comparison and `*` wildcard support.
 */
export function matchesIfNoneMatch(
  headerValue: string | null,
  etag: string,
): boolean {
  if (!headerValue) {
    return false;
  }
  const stripWeak = (tag: string) => tag.trim().replace(/^W\//i, '');
  const target = stripWeak(etag);
  for (const part of headerValue.split(',')) {
    const trimmed = part.trim();
    if (trimmed === '*') {
      return true;
    }
    if (stripWeak(trimmed) === target) {
      return true;
    }
  }
  return false;
}

/**
 * Builds a permissive `204` CORS preflight response for read-only WaitGrade API and SVG routes.
 */
export function corsPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'If-None-Match, Content-Type',
      'Access-Control-Max-Age': '86400',
      [SPEC_HEADER_NAME]: SPEC_VERSION,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Emits a structured single-line JSON log record to Workers stdout/stderr for observability.
 * Events ending in or containing `'error'` log to `console.error`; all others use `console.log`.
 */
export function logEdgeEvent(
  event: string,
  fields: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    event,
    ...fields,
  });
  if (event.endsWith('_error') || event.includes('error')) {
    console.error(line);
  } else {
    console.log(line);
  }
}

/** Computes a quoted 24-hex-char SHA-256 ETag (`"wg-<hex>"`) for a UTF-8 response body. */
export async function computeEtag(body: string): Promise<string> {
  return computeBytesEtag(new TextEncoder().encode(body));
}

/** Computes a quoted 24-hex-char SHA-256 ETag (`"wg-<hex>"`) for a binary payload. */
export async function computeBytesEtag(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  const hex = Array.from(new Uint8Array(digest.slice(0, 12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `"wg-${hex}"`;
}

/** Parameters used to derive a deterministic snapshot-epoch ETag seed for lazy endpoints. */
export interface LazySnapshotEtagSeedInput {
  kind: string;
  epoch: string;
  ids: readonly string[];
  dates: unknown;
  variant?: string | null;
}

/**
 * Builds a deterministic snapshot-epoch ETag seed string derived from {@link SPEC_VERSION},
 * snapshot epoch (`meta.generatedAt` or `index.generatedAt`), canonical entity ID(s),
 * evaluated service dates, and optional service/query variant.
 */
export function buildLazySnapshotEtagSeed(
  input: LazySnapshotEtagSeedInput,
): string {
  return JSON.stringify({
    v: SPEC_VERSION,
    k: input.kind,
    g: input.epoch,
    id: input.ids,
    dates: input.dates,
    var: input.variant ?? '',
  });
}

/**
 * Builds a CORS-enabled HTTP response with `X-WaitGrade-Spec`, `X-Content-Type-Options: nosniff`,
 * and caching headers. Status `200` responses include a deterministic ETag (from `etagSeed` when
 * provided, otherwise from `body`), `EDGE_CACHE_CONTROL`, `EDGE_CDN_CACHE_CONTROL`, and `304`
 * short-circuiting; non-`200` responses are marked `Cache-Control: no-store`.
 */
export async function cachedEdgeResponse(
  request: Request,
  body: string,
  contentType: string,
  status = 200,
  extraHeaders?: Record<string, string>,
  etagSeed?: string,
): Promise<Response> {
  const baseHeaders: Record<string, string> = {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    [SPEC_HEADER_NAME]: SPEC_VERSION,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': status === 200 ? EDGE_CACHE_CONTROL : 'no-store',
    ...(status === 200 ? {'CDN-Cache-Control': EDGE_CDN_CACHE_CONTROL} : {}),
    'X-Robots-Tag': ROBOTS_NOINDEX_NOFOLLOW,
    ...extraHeaders,
  };

  if (status === 200) {
    const etag = etagSeed
      ? await computeSnapshotEtag(etagSeed)
      : await computeEtag(body);
    baseHeaders.ETag = etag;
    if (matchesIfNoneMatch(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, {status: 304, headers: baseHeaders});
    }
  }

  return new Response(body, {status, headers: baseHeaders});
}

/** Serializes a JSON payload into an edge-cached CORS response with `304` ETag negotiation. */
export async function cachedJsonResponse(
  request: Request,
  payload: unknown,
  status = 200,
  etagSeed?: string,
): Promise<Response> {
  return cachedEdgeResponse(
    request,
    JSON.stringify(payload),
    'application/json; charset=utf-8',
    status,
    undefined,
    etagSeed,
  );
}

/** Returns an edge-cached UTF-8 SVG response with strict sandbox CSP, CORS headers, and `304` ETag negotiation. */
export async function cachedSvgResponse(
  request: Request,
  svg: string,
  status = 200,
  etagSeed?: string,
): Promise<Response> {
  return cachedEdgeResponse(
    request,
    svg,
    'image/svg+xml; charset=utf-8',
    status,
    {'Content-Security-Policy': EDGE_SVG_CSP},
    etagSeed,
  );
}

/** Returns an edge-cached PNG binary response with CORS headers and `304` ETag negotiation. */
export async function cachedPngResponse(
  request: Request,
  png: Uint8Array,
  status = 200,
  etagSeed?: string,
): Promise<Response> {
  const payload = new Uint8Array(png);
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'image/png',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    [SPEC_HEADER_NAME]: SPEC_VERSION,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': status === 200 ? EDGE_CACHE_CONTROL : 'no-store',
    ...(status === 200 ? {'CDN-Cache-Control': EDGE_CDN_CACHE_CONTROL} : {}),
    'X-Robots-Tag': ROBOTS_NOINDEX_NOFOLLOW,
  };

  if (status === 200) {
    const etag = etagSeed
      ? await computeSnapshotEtag(etagSeed)
      : await computeBytesEtag(payload);
    baseHeaders.ETag = etag;
    if (matchesIfNoneMatch(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, {status: 304, headers: baseHeaders});
    }
  }

  return new Response(payload, {status, headers: baseHeaders});
}

/**
 * Builds an uncached (`Cache-Control: no-store`) CORS-enabled JSON response.
 * Intended for dynamic operational/health endpoints that must not be edge-cached.
 */
export function uncachedJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      [SPEC_HEADER_NAME]: SPEC_VERSION,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': ROBOTS_NOINDEX_NOFOLLOW,
    },
  });
}

/** Optional cache-control and validator overrides for {@link applyEdgePageHeaders}. */
export interface EdgePageHeaderOptions {
  /** Deterministic entity tag emitted on `200` SSR page responses. */
  etag?: string;
  /** Override for the `Cache-Control` header on `200` SSR page responses. */
  cacheControl?: string;
  /** Emit `X-Robots-Tag: noindex, follow` on `200` SSR page responses. */
  noindex?: boolean;
}

/**
 * Computes a deterministic quoted ETag (`"wg-<hex>"`) scoped to {@link SPEC_VERSION}
 * and a caller-provided snapshot seed string.
 */
export async function computeSnapshotEtag(seed: string): Promise<string> {
  return computeEtag(`${SPEC_VERSION}:${seed}`);
}

/**
 * Sets standard WaitGrade spec, `nosniff`, `X-Robots-Tag`, and cache headers on an Astro SSR page response.
 * When `unavailable` is true, sets HTTP `503`, `no-store`, and `X-Robots-Tag: noindex, follow`.
 * When `found` is false, sets HTTP `404`, disables caching (`no-store`), and sets `X-Robots-Tag: noindex, follow`.
 */
export function applyEdgePageHeaders(
  response: {status?: number; headers: Headers},
  found: boolean,
  unavailable = false,
  options?: EdgePageHeaderOptions,
): void {
  response.headers.set(SPEC_HEADER_NAME, SPEC_VERSION);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  if (unavailable) {
    response.status = 503;
    response.headers.set('Cache-Control', 'no-store');
    response.headers.delete('CDN-Cache-Control');
    response.headers.delete('ETag');
    response.headers.set('X-Robots-Tag', ROBOTS_NOINDEX_FOLLOW);
  } else if (found) {
    response.headers.set(
      'Cache-Control',
      options?.cacheControl ?? EDGE_CACHE_CONTROL,
    );
    response.headers.set('CDN-Cache-Control', EDGE_CDN_CACHE_CONTROL);
    if (options?.etag) {
      response.headers.set('ETag', options.etag);
    }
    if (options?.noindex === true) {
      response.headers.set('X-Robots-Tag', ROBOTS_NOINDEX_FOLLOW);
    } else {
      response.headers.delete('X-Robots-Tag');
    }
  } else {
    response.status = 404;
    response.headers.set('Cache-Control', 'no-store');
    response.headers.delete('CDN-Cache-Control');
    response.headers.delete('ETag');
    response.headers.set('X-Robots-Tag', ROBOTS_NOINDEX_FOLLOW);
  }
}

/**
 * Applies snapshot-hashed `ETag` and `s-maxage=86400` / `stale-while-revalidate=604800`
 * caching headers to a `200` SSR HTML response, returning a `304 Not Modified` `Response`
 * when the request's `If-None-Match` header matches. Preserves `404`/`503` `no-store` semantics.
 */
export async function applySnapshotPageHeaders(
  request: Request,
  response: {status?: number; headers: Headers},
  found: boolean,
  unavailable: boolean,
  etagSeed?: string,
  options?: {noindex?: boolean},
): Promise<Response | null> {
  if (unavailable || !found) {
    applyEdgePageHeaders(response, found, unavailable, options);
    return null;
  }
  const etag = etagSeed ? await computeSnapshotEtag(etagSeed) : undefined;
  applyEdgePageHeaders(response, true, false, {
    etag,
    cacheControl: EDGE_PAGE_CACHE_CONTROL,
    noindex: options?.noindex,
  });
  if (etag && matchesIfNoneMatch(request.headers.get('If-None-Match'), etag)) {
    const headers = new Headers(response.headers);
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    return new Response(null, {status: 304, headers});
  }
  return null;
}

/**
 * Builds a permanent (`301`) canonical redirect response carrying spec and security headers.
 * Host-dependent redirects should pass `{edgeCache: false}` because Workers Cache keys do not
 * include the request hostname, preventing cross-domain redirect loops.
 */
export function canonicalRedirectResponse(
  location: string,
  options?: {edgeCache?: boolean},
): Response {
  const edgeCache = options?.edgeCache ?? true;
  const headers: Record<string, string> = {
    Location: location,
    'Cache-Control': EDGE_REDIRECT_CACHE_CONTROL,
    'CDN-Cache-Control': edgeCache ? EDGE_CDN_CACHE_CONTROL : 'no-store',
    [SPEC_HEADER_NAME]: SPEC_VERSION,
    'X-Content-Type-Options': 'nosniff',
  };
  if (!edgeCache) {
    headers['Cloudflare-CDN-Cache-Control'] = 'no-store';
    headers.Vary = 'Host';
  }
  return new Response(null, {
    status: 301,
    headers,
  });
}

/**
 * Renders a `404` hatched (`—` / `—`) placeholder SVG badge honoring the request's layout
 * query parameters (`size`, `lockup`, `surface`, etc.) with `Cache-Control: no-store` and CSP.
 */
export async function missingBadgeResponse(
  request: Request,
  url: URL,
): Promise<Response> {
  const svg = renderBadgeSvg({wd: '—', we: '—', ...parseBadgeQuery(url)});
  return cachedSvgResponse(request, svg, 404);
}

/**
 * Renders a `503` hatched (`—` / `—`) placeholder SVG badge when backing index data is unavailable,
 * with `Cache-Control: no-store` and strict SVG CSP.
 */
export async function unavailableBadgeResponse(
  request: Request,
  url: URL,
): Promise<Response> {
  const svg = renderBadgeSvg({wd: '—', we: '—', ...parseBadgeQuery(url)});
  return cachedSvgResponse(request, svg, 503);
}

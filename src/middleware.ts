import {defineMiddleware} from 'astro:middleware';
import {canonicalRedirectResponse} from './data/edge-http.js';

function withMissingHeaders(
  response: Response,
  entries: ReadonlyArray<readonly [string, string]>,
): Response {
  try {
    for (const [name, value] of entries) {
      if (!response.headers.has(name)) {
        response.headers.set(name, value);
      }
    }
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const [name, value] of entries) {
      if (!headers.has(name)) {
        headers.set(name, value);
      }
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

/**
 * Redirects `www.waitgrade.org` requests to `waitgrade.org` and applies default
 * clickjacking and referrer headers on non-embed SSR HTML responses.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const url = new URL(context.request.url);
  if (url.hostname.toLowerCase() === 'www.waitgrade.org') {
    return canonicalRedirectResponse(
      `https://waitgrade.org${url.pathname}${url.search}`,
      {edgeCache: false},
    );
  }
  const response = await next();
  const contentType = (
    response.headers.get('Content-Type') ?? ''
  ).toLowerCase();
  const pathLow = url.pathname.toLowerCase();
  const isEmbed = pathLow === '/embed' || pathLow.startsWith('/embed/');
  if (contentType.includes('text/html') && !isEmbed) {
    return withMissingHeaders(response, [
      ['X-Frame-Options', 'DENY'],
      ['Referrer-Policy', 'strict-origin-when-cross-origin'],
      ['X-Content-Type-Options', 'nosniff'],
    ]);
  }
  return response;
});

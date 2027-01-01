import {defineMiddleware} from 'astro:middleware';
import {HTML_CSP, HTML_PERMISSIONS_POLICY} from './core/constants.js';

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
 * Applies default clickjacking, referrer, CSP, and Permissions-Policy headers on non-embed
 * SSR HTML responses; `public/_headers` sets the same ones on prerendered pages.
 * `www.waitgrade.org` requests are redirected earlier, in `src/worker.ts`.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const url = new URL(context.request.url);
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
      ['Content-Security-Policy', HTML_CSP],
      ['Permissions-Policy', HTML_PERMISSIONS_POLICY],
    ]);
  }
  return response;
});

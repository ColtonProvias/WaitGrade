import {handle} from '@astrojs/cloudflare/handler';
import {canonicalRedirectResponse} from './http/edge-http.js';

/**
 * Cloudflare Worker entrypoint blocking `workers.dev` hosts as defense-in-depth,
 * enforcing canonical `www.waitgrade.org` -> `waitgrade.org` 301 fallback redirects
 * ahead of static asset fallback, then delegating to Astro's SSR handler. Primary
 * `www` redirects are handled by the zone Single Redirect Rule; this fallback
 * disables CDN/Workers caching (`edgeCache: false`) because Workers Cache keys are
 * hostless.
 */
export default {
  fetch: async (
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> => {
    const url = new URL(request.url);
    const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
    if (hostname === 'workers.dev' || hostname.endsWith('.workers.dev')) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }
    if (hostname === 'www.waitgrade.org') {
      return canonicalRedirectResponse(
        `https://waitgrade.org${url.pathname}${url.search}`,
        {edgeCache: false},
      );
    }
    return handle(request, env, ctx);
  },
};

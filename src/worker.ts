import {handle} from '@astrojs/cloudflare/handler';
import {canonicalRedirectResponse} from './data/edge-http.js';

/**
 * Cloudflare Worker entrypoint enforcing canonical `www.waitgrade.org` -> `waitgrade.org`
 * 301 redirects ahead of static asset fallback, then delegating to Astro's SSR handler.
 */
export default {
  fetch: async (
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> => {
    const url = new URL(request.url);
    if (url.hostname.toLowerCase() === 'www.waitgrade.org') {
      return canonicalRedirectResponse(
        `https://waitgrade.org${url.pathname}${url.search}`,
      );
    }
    return handle(request, env, ctx);
  },
};

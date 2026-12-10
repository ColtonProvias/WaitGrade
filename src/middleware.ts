import {defineMiddleware} from 'astro:middleware';
import {canonicalRedirectResponse} from './data/edge-http.js';

/** Redirects `www.waitgrade.org` requests to the canonical `waitgrade.org` origin during Astro request handling. */
export const onRequest = defineMiddleware((context, next) => {
  const url = new URL(context.request.url);
  if (url.hostname.toLowerCase() === 'www.waitgrade.org') {
    return canonicalRedirectResponse(
      `https://waitgrade.org${url.pathname}${url.search}`,
      {edgeCache: false},
    );
  }
  return next();
});

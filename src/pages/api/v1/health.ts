import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {SPEC_VERSION} from '../../../core/constants.js';
import {
  corsPreflightResponse,
  uncachedJsonResponse,
} from '../../../http/edge-http.js';

/** Marks the health endpoint as dynamic Cloudflare Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the health endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns service health status, spec version, and R2 bucket availability. */
export const GET: APIRoute = async () => {
  const hasBucket = typeof env.DATA_BUCKET !== 'undefined';
  return uncachedJsonResponse({
    ok: true,
    specVersion: SPEC_VERSION,
    r2Bound: hasBucket,
  });
};

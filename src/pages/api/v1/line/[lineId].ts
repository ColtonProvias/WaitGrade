import type {APIRoute} from 'astro';
import {parseLineApiParams} from '../../../../core/api-param-schemas.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../../http/edge-http.js';
import {respondLineReportApi} from '../../../../http/line-api.js';

/** Marks the per-line report card JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/line/[lineId]`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Evaluates and serves a line strip-map report card lazily from its feed's
 * Cap'n Proto schedule shard via WASM, accepting canonical line UUIDs or aliases.
 */
export const GET: APIRoute = async ({request, params}) => {
  const parsed = parseLineApiParams(params.lineId);
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  return respondLineReportApi(request, {
    feedOrLineId: parsed.lineId,
    notFoundLabel: parsed.lineId,
  });
};

import type {APIRoute} from 'astro';
import {parseLinePairApiParams} from '../../../../../core/api-param-schemas.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../../../http/edge-http.js';
import {respondLineReportApi} from '../../../../../http/line-api.js';

/** Marks the 2-segment line report card JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/line/[feedId]/[lineSlug]`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Evaluates and serves a line strip-map report card lazily from its feed's
 * Cap'n Proto schedule shard via WASM for a `(feedOrAgency, lineSlug)` pair.
 */
export const GET: APIRoute = async ({request, params}) => {
  const parsed = parseLinePairApiParams(params.feedId, params.lineSlug);
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  return respondLineReportApi(request, {
    feedOrLineId: parsed.feedId,
    lineSlug: parsed.lineSlug,
    notFoundLabel: `${parsed.feedId}/${parsed.lineSlug}`,
  });
};

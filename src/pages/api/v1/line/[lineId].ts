import type {APIRoute} from 'astro';
import {parseLineApiParams} from '../../../../core/api-param-schemas.js';
import {
  buildLazySnapshotEtagSeed,
  cachedJsonResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateLineEdge,
} from '../../../../data/edge.js';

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
  const cleanParam = parsed.lineId;

  const report = await resolveOrEvaluateLineEdge(request, cleanParam);
  if (!report) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return cachedJsonResponse(
        request,
        {error: 'Line report index unavailable'},
        503,
      );
    }
    return cachedJsonResponse(
      request,
      {error: `Line '${cleanParam}' not found`},
      404,
    );
  }

  const epoch = await resolveEdgeSnapshotEpoch(request);
  logEdgeEvent('api_line', {
    entityId: report.entityId,
    feedId: report.feedId,
    lineSlug: report.lineSlug,
    stops: report.stops.length,
  });

  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'api-line',
    epoch,
    ids: [report.entityId],
    dates: report.dates,
  });
  return cachedJsonResponse(request, report, 200, etagSeed);
};

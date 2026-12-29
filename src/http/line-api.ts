import {
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateLineEdge,
} from '../data/edge.js';
import {buildLazySnapshotEtagSeed, cachedJsonResponse} from './edge-http.js';

/** Parameters for {@link respondLineReportApi}. */
export interface LineReportApiOptions {
  feedOrLineId: string;
  lineSlug?: string;
  notFoundLabel: string;
}

/**
 * Resolves and evaluates a line report card for `/api/v1/line/*` routes,
 * returning standardized `503`/`404` errors or an edge-cached `200`/`304` JSON response.
 */
export async function respondLineReportApi(
  request: Request,
  options: LineReportApiOptions,
): Promise<Response> {
  const report =
    options.lineSlug === undefined
      ? await resolveOrEvaluateLineEdge(request, options.feedOrLineId)
      : await resolveOrEvaluateLineEdge(
          request,
          options.feedOrLineId,
          options.lineSlug,
        );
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
      {error: `Line '${options.notFoundLabel}' not found`},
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
}

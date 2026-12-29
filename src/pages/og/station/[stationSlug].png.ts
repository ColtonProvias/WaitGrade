import type {APIRoute} from 'astro';
import {parseStationApiParams} from '../../../core/api-param-schemas.js';
import {
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateStationEdge,
} from '../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedPngResponse,
  corsPreflightResponse,
} from '../../../http/edge-http.js';
import {
  getFallbackOgPng,
  renderStationOgPng,
} from '../../../design-system/og-png.js';

/** Marks the station OpenGraph PNG endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for station OpenGraph PNG cards. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached 1200x630 OpenGraph PNG card for a transit station hub. */
export const GET: APIRoute = async ({request, params}) => {
  const parsed = parseStationApiParams(params.stationSlug);
  if (!parsed.ok) {
    return cachedPngResponse(request, getFallbackOgPng('not-found'), 400);
  }
  const {stationSlug} = parsed;
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    const hasMeta = await hasEdgeSnapshotMeta(request);
    const kind = hasMeta ? 'not-found' : 'unavailable';
    return cachedPngResponse(
      request,
      getFallbackOgPng(kind),
      hasMeta ? 404 : 503,
    );
  }

  const png = renderStationOgPng(station);
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'og-station',
    epoch,
    ids: [station.slug],
    dates: station.sampleDates,
  });
  logEdgeEvent('og_station', {stationSlug});
  return cachedPngResponse(request, png, 200, etagSeed);
};

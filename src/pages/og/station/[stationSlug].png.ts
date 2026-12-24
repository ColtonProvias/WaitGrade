import type {APIRoute} from 'astro';
import {
  cachedPngResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  resolveOrEvaluateStationEdge,
} from '../../../data/edge.js';
import {
  renderMissingOgPng,
  renderStationOgPng,
} from '../../../design-system/og-png.js';

/** Marks the station OpenGraph PNG endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for station OpenGraph PNG cards. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached 1200x630 OpenGraph PNG card for a transit station hub. */
export const GET: APIRoute = async ({request, params}) => {
  const stationSlug = (params.stationSlug ?? '').trim().toLowerCase();
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    const hasMeta = await hasEdgeSnapshotMeta(request);
    const png = renderMissingOgPng(
      hasMeta
        ? `Station '${stationSlug}' was not found in the current schedule snapshot.`
        : 'Schedule data is temporarily unavailable.',
    );
    return cachedPngResponse(request, png, hasMeta ? 404 : 503);
  }

  const png = renderStationOgPng(station);
  logEdgeEvent('og_station', {stationSlug});
  return cachedPngResponse(request, png);
};

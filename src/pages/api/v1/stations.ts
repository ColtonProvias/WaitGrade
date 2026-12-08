import type { APIRoute } from "astro";
import { cachedJsonResponse, loadEdgeIndex, logEdgeEvent } from "../../../data/edge.js";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const index = await loadEdgeIndex(request);
  if (!index) {
    return cachedJsonResponse(request, { error: "Station index unavailable" }, 503);
  }
  logEdgeEvent("api_stations", { count: index.stations.length });
  return cachedJsonResponse(request, {
    specVersion: index.specVersion,
    generatedAt: index.generatedAt,
    stations: index.stations,
    lines: index.lines,
  });
};

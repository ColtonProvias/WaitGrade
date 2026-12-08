import type { APIRoute } from "astro";
import {
  cachedSvgResponse,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateTripEdge,
} from "../../../../data/edge.js";
import { renderBadgeSvg } from "../../../../design-system/badge.js";
import { parseBadgeQuery } from "../../custom.svg.js";

export const prerender = false;

export const GET: APIRoute = async ({ request, params, url }) => {
  const originSlug = (params.originSlug ?? "").trim().toLowerCase();
  const destSlug = (params.destSlug ?? "").trim().toLowerCase();
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    const svg = renderBadgeSvg({ wd: "—", we: "—", ...parseBadgeQuery(url) });
    return cachedSvgResponse(request, svg, 404);
  }

  const service = url.searchParams.get("service");
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const opts = parseBadgeQuery(url);
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...opts,
  });

  logEdgeEvent("badge_trip", { originSlug, destSlug, service: service ?? "combined" });
  return cachedSvgResponse(request, svg);
};

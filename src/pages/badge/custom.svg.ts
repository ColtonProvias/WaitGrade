import type {APIRoute} from 'astro';
import {normGrade} from '../../core/tiers.js';
import {logEdgeEvent} from '../../data/edge.js';
import {
  cachedSvgResponse,
  corsPreflightResponse,
} from '../../http/edge-http.js';
import {parseBadgeQuery, renderBadgeSvg} from '../../design-system/badge.js';

export {parseBadgeQuery};

/** Marks the custom SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for custom SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders a standalone WaitGrade SVG badge from explicit `wd` and `we` query params. */
export const GET: APIRoute = async ({request, url}) => {
  const sp = url.searchParams;
  const wd = normGrade(sp.get('wd') ?? 'A');
  const we = normGrade(sp.get('we') ?? 'A');
  const opts = parseBadgeQuery(url);

  const svg = renderBadgeSvg({wd, we, ...opts});
  logEdgeEvent('badge_custom', {
    wd,
    we,
    lockup: opts.lockup,
    surface: opts.surface,
  });
  return cachedSvgResponse(request, svg);
};

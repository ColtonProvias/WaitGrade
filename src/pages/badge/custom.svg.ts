import type {APIRoute} from 'astro';
import {normGrade} from '../../core/tiers.js';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  logEdgeEvent,
} from '../../data/edge.js';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeSurface,
  type BadgeWidthMode,
  renderBadgeSvg,
} from '../../design-system/badge.js';

/** Marks the custom SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for custom SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Parses WaitGrade badge rendering options from URL search parameters. */
export function parseBadgeQuery(url: URL) {
  const sp = url.searchParams;
  const lockupRaw = (sp.get('lockup') ?? 'right').toLowerCase();
  const lockup: BadgeLockup =
    lockupRaw === 'bottom' || lockupRaw === 'stack_right' ? lockupRaw : 'right';

  const sizeRaw = (sp.get('size') ?? 'compact').toLowerCase();
  const size: BadgeSize =
    sizeRaw === 'micro' || sizeRaw === 'standard' || sizeRaw === 'hero'
      ? sizeRaw
      : 'compact';

  const surface: BadgeSurface =
    (sp.get('surface') ?? 'light').toLowerCase() === 'dark' ? 'dark' : 'light';
  const condense = (sp.get('condense') ?? '1') !== '0';
  const width: BadgeWidthMode =
    (sp.get('width') ?? 'fixed').toLowerCase() === 'slim' ? 'slim' : 'fixed';
  const wdSub = sp.get('wd_sub') ?? undefined;
  const weSub = sp.get('we_sub') ?? undefined;
  return {lockup, size, surface, condense, width, wdSub, weSub};
}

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

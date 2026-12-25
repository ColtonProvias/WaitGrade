import {SPEC_VERSION} from '../core/constants.js';
import {
  CANVAS_BG,
  INK,
  OG_IMAGE_WIDTH,
  OgCanvas,
  SCOPE_FOOTER,
  SLATE_INK,
  drawFooterBar,
  drawHeaderFrame,
  drawSquareGradeTile,
  truncateToWidth,
} from './og-card-draw.js';

/** Kind of generic, non-reflecting fallback OpenGraph PNG card. */
export type FallbackOgKind = 'not-found' | 'unavailable';

const FALLBACK_SUBTITLES: Record<FallbackOgKind, string> = {
  'not-found': 'Not indexed in the current fixed-route schedule snapshot.',
  unavailable: 'Schedule data is temporarily unavailable.',
};

const fallbackCache: Partial<Record<FallbackOgKind, Uint8Array>> = {};

/**
 * Renders a crisp fallback `1200×630` PNG card when a requested corridor or station is missing.
 */
export function renderMissingOgPng(subtitle: string): Uint8Array {
  const canvas = new OgCanvas(CANVAS_BG);
  drawHeaderFrame(
    canvas,
    'FIXED-ROUTE RAIL, METRO, BRT & FERRY',
    `SPEC v${SPEC_VERSION}`,
  );
  canvas.drawText('No matching corridor or station found', 56, 200, 'b42', INK);
  canvas.drawText(
    truncateToWidth(canvas, subtitle, 'r24', OG_IMAGE_WIDTH - 112),
    56,
    252,
    'r24',
    SLATE_INK,
  );
  drawSquareGradeTile(canvas, 56, 314, 112, '—', 'b96');
  canvas.drawText('STATUS', 194, 348, 'b18', SLATE_INK);
  canvas.drawText(
    'No scheduled direct or evaluated route',
    194,
    384,
    'b26',
    INK,
  );
  canvas.drawText(
    'Search indexed corridors at waitgrade.org/explore',
    194,
    418,
    'r24',
    SLATE_INK,
  );
  drawFooterBar(canvas, SCOPE_FOOTER, 'waitgrade.org');
  return canvas.toPng();
}

/**
 * Returns a lazily memoized generic `1200×630` fallback OpenGraph PNG for the given status kind.
 */
export function getFallbackOgPng(kind: FallbackOgKind): Uint8Array {
  const cached = fallbackCache[kind];
  if (cached) {
    return cached;
  }
  const rendered = renderMissingOgPng(FALLBACK_SUBTITLES[kind]);
  fallbackCache[kind] = rendered;
  return rendered;
}

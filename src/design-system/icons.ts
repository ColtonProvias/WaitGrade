import type {ModeCode} from '../core/types.js';
import {xmlEsc} from './tokens.js';

/** Supported transit mode keys rendered by inline vector icon helpers. */
export type IconKind =
  'rail' | 'hsr' | 'metro' | 'lrt' | 'bus' | 'brt' | 'airport' | 'ferry';

/**
 * Builds inner SVG vector shapes for a transit mode icon on a 16x16 viewBox.
 *
 * @param kind Transit mode or facility identifier (e.g., "rail", "hsr", "bus").
 * @param color SVG fill/stroke color for the icon silhouette.
 * @returns An SVG fragment string containing the icon geometry.
 */
export function iconPaths(kind: string, color: string): string {
  const k = kind.toLowerCase();
  if (k === 'rail') {
    return (
      `<rect x="3" y="2" width="10" height="10" rx="2" fill="${color}"/>` +
      `<rect x="4.5" y="3.5" width="7" height="3.2" rx="0.7" fill="white" fill-opacity="0.92"/>` +
      `<circle cx="5.5" cy="9.5" r="1" fill="#E5A000"/>` +
      `<circle cx="10.5" cy="9.5" r="1" fill="#E5A000"/>` +
      `<path d="M4.5 12.2L3 14.5M11.5 12.2L13 14.5M4 13.5H12" stroke="${color}" stroke-width="1.3" stroke-linecap="round"/>`
    );
  }
  if (k === 'hsr') {
    return (
      `<path d="M2 10.5H13.5C14.6 10.5 15 9.6 14.2 8.7L11 5.3C10.4 4.7 9.6 4.5 8.8 4.5H2V10.5Z" fill="${color}"/>` +
      `<path d="M4 6.2H9.3L11.2 8.1H4V6.2Z" fill="white" fill-opacity="0.92"/>` +
      `<rect x="2" y="12" width="12.5" height="1.6" rx="0.8" fill="${color}"/>`
    );
  }
  if (k === 'metro') {
    return (
      `<path d="M3 5.5C3 3.2 5 2 8 2C11 2 13 3.2 13 5.5V11.5C13 12.3 12.3 13 11.5 13H4.5C3.7 13 3 12.3 3 11.5V5.5Z" fill="${color}"/>` +
      `<rect x="4.5" y="4.5" width="3" height="3.2" rx="0.6" fill="white" fill-opacity="0.92"/>` +
      `<rect x="8.5" y="4.5" width="3" height="3.2" rx="0.6" fill="white" fill-opacity="0.92"/>` +
      `<circle cx="5.5" cy="10.5" r="0.9" fill="#E5A000"/>` +
      `<circle cx="10.5" cy="10.5" r="0.9" fill="#E5A000"/>`
    );
  }
  if (k === 'lrt') {
    return (
      `<path d="M6.2 1.8L8 3.2L9.8 1.8" stroke="${color}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<rect x="3.5" y="3.5" width="9" height="9" rx="1.8" fill="${color}"/>` +
      `<rect x="5" y="5" width="6" height="3.2" rx="0.6" fill="white" fill-opacity="0.92"/>` +
      `<circle cx="6" cy="10.2" r="0.9" fill="#E5A000"/>` +
      `<circle cx="10" cy="10.2" r="0.9" fill="#E5A000"/>` +
      `<rect x="3" y="13.3" width="10" height="1.3" rx="0.6" fill="${color}"/>`
    );
  }
  if (k === 'bus' || k === 'brt') {
    return (
      `<rect x="2.2" y="2.5" width="11.6" height="9.5" rx="1.8" fill="${color}"/>` +
      `<rect x="3.6" y="4" width="8.8" height="3.8" rx="0.7" fill="white" fill-opacity="0.92"/>` +
      `<circle cx="5" cy="9.8" r="0.9" fill="#E5A000"/>` +
      `<circle cx="11" cy="9.8" r="0.9" fill="#E5A000"/>` +
      `<rect x="3.8" y="12" width="2" height="2" rx="0.5" fill="${color}"/>` +
      `<rect x="10.2" y="12" width="2" height="2" rx="0.5" fill="${color}"/>`
    );
  }
  if (k === 'airport') {
    return `<path d="M8 1.5L9.3 5.7L14 8.2V9.8L9.3 8.5V12.2L11.2 13.5V14.7L8 13.8L4.8 14.7V13.5L6.7 12.2V8.5L2 9.8V8.2L6.7 5.7L8 1.5Z" fill="${color}"/>`;
  }
  return (
    `<path d="M5.5 3.5H10.5L11.8 7.5H4.2L5.5 3.5Z" fill="${color}"/>` +
    `<rect x="6" y="4.8" width="4" height="1.6" rx="0.4" fill="white" fill-opacity="0.92"/>` +
    `<path d="M2 8.2H14L12.6 11.2H3.4L2 8.2Z" fill="${color}"/>` +
    `<path d="M2 13C3.5 12 4.5 14 6 13C7.5 12 8.5 14 10 13C11.5 12 12.5 14 14 13" stroke="${color}" stroke-width="1.4" stroke-linecap="round" fill="none"/>`
  );
}

/**
 * Renders a standalone inline SVG icon for a transit mode.
 *
 * @param kind Transit mode or facility identifier.
 * @param size Rendered pixel width and height of the square SVG.
 * @param color SVG fill/stroke color for the icon.
 * @returns An `<svg>` HTML string.
 */
export function modeIconSvg(
  kind: string,
  size = 12,
  color = '#FFFFFF',
): string {
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" class="svg-mode-icon" aria-hidden="true">` +
    `${iconPaths(kind, color)}</svg>`
  );
}

/**
 * Renders an inline mode pill badge with an optional track number stamp.
 *
 * @param modeCode Transit mode code (e.g., "RAIL", "BUS", "HSR").
 * @param track Optional platform or track label rendered next to the mode pill.
 * @returns An HTML string containing the mode pill and optional track stamp.
 */
export function modePillHtml(modeCode: ModeCode | string, track = ''): string {
  const mc = modeCode.toUpperCase() as ModeCode;
  const modeAttr = mc.toLowerCase();
  const icon = modeIconSvg(mc, 11, '#FFFFFF');
  const trkHtml = track
    ? `<span class="mono stamp mode-pill-track">${xmlEsc(track)}</span>`
    : '';
  return (
    `<span class="mode-pill-wrap">` +
    `<span class="mono stamp mode-pill" data-mode="${xmlEsc(modeAttr)}">` +
    `${icon}<span>${xmlEsc(mc)}</span></span>${trkHtml}</span>`
  );
}

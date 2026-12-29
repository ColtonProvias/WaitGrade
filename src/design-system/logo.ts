const W_PATH_D = 'M6.2 7.5L9.8 18L14 9.5L18.2 18L21.8 7.5';

function renderGlyphPrimitives(fg: string, datum: string): string {
  return (
    `<path class="wg-logo-w" d="${W_PATH_D}" stroke="${fg}" stroke-width="2.75" stroke-linecap="square" stroke-linejoin="miter" fill="none"/>` +
    `<rect class="wg-logo-datum" x="5.5" y="20.8" width="17" height="2.4" rx="0.5" fill="${datum}"/>`
  );
}

/**
 * Renders the decorative WaitGrade `W + Datum` brand mark SVG inside a rounded square backdrop (`aria-hidden="true"`).
 * `monoInk` forces one-color monochrome print ink (`datum = fg`).
 */
export function waitgradeLogoSvg(
  size = 32,
  opts?: {darkBg?: boolean; monoInk?: boolean},
): string {
  const darkBg = opts?.darkBg ?? true;
  const monoInk = opts?.monoInk ?? false;
  const bg = monoInk ? '#1F2937' : darkBg ? '#1F2937' : '#E5E7EB';
  const fg = monoInk ? '#FFFFFF' : darkBg ? '#FFFFFF' : '#111827';
  const datum = monoInk ? fg : darkBg ? '#F5B82E' : '#B47800';

  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" class="svg-logo" aria-hidden="true">` +
    `<rect x="0" y="0" width="28" height="28" rx="2" fill="${bg}"/>` +
    `${renderGlyphPrimitives(fg, datum)}` +
    `</svg>`
  );
}

/**
 * Renders the standalone WaitGrade `W + Datum` emblem SVG without a backdrop rectangle (`aria-hidden="true"`).
 * When `darkBg` is `true`, uses white `W` with `#F5B82E` datum; on light grounds, `#111827` `W` with `#B47800` datum.
 */
export function waitgradeGlyphSvg(size = 17, darkBg = true): string {
  const fg = darkBg ? '#FFFFFF' : '#111827';
  const datum = darkBg ? '#F5B82E' : '#B47800';
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" class="svg-logo" aria-hidden="true">` +
    `${renderGlyphPrimitives(fg, datum)}` +
    `</svg>`
  );
}

/**
 * Emits a translated and scaled SVG `<g>` containing the bare WaitGrade `W + Datum` primitives
 * for embedding inside composite SVG badges at `(x, y)` with rendered pixel size `size`.
 */
export function waitgradeGlyphInner(
  size: number,
  x: number,
  y: number,
  darkBg = true,
): string {
  const fg = darkBg ? '#FFFFFF' : '#111827';
  const datum = darkBg ? '#F5B82E' : '#B47800';
  const scale = size / 28;
  return (
    `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})">` +
    `${renderGlyphPrimitives(fg, datum)}` +
    `</g>`
  );
}

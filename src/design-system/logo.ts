/**
 * Renders the WaitGrade brand mark SVG with rounded background square.
 */
export function waitgradeLogoSvg(
  size = 32,
  opts?: {darkBg?: boolean; monoInk?: boolean},
): string {
  const darkBg = opts?.darkBg ?? true;
  const monoInk = opts?.monoInk ?? false;
  const bg = monoInk ? '#0B0D10' : darkBg ? '#0B0D10' : '#FFFFFF';
  const fg = monoInk ? '#FFFFFF' : darkBg ? '#FFFFFF' : '#0B0D10';
  const acc = monoInk ? '#FFFFFF' : '#E5A000';

  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" class="svg-logo" aria-hidden="true">` +
    `<rect x="0" y="0" width="40" height="40" rx="4" fill="${bg}"/>` +
    `<rect x="7" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<rect x="17.75" y="5" width="4.5" height="2" rx="0.5" fill="${acc}"/>` +
    `<rect x="28.5" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<polygon points="7,8 11.5,8 14.5,22.5 18.2,11 21.8,11 25.5,22.5 28.5,8 33,8 27.5,28 23.8,28 20,16.5 16.2,28 12.5,28" fill="${fg}"/>` +
    `<rect x="6" y="30.5" width="28" height="3.5" rx="1" fill="${acc}"/>` +
    `</svg>`
  );
}

/**
 * Renders the bare WaitGrade glyph SVG without a rounded badge background.
 *
 * @param size Pixel width and height of the rendered glyph SVG.
 * @param darkBg Whether the glyph sits on a dark background.
 * @returns An `<svg>` HTML string containing the glyph.
 */
export function waitgradeGlyphSvg(size = 17, darkBg = true): string {
  const fg = darkBg ? '#FFFFFF' : '#0B0D10';
  const acc = '#E5A000';

  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" ` +
    `xmlns="http://www.w3.org/2000/svg" class="svg-logo" aria-hidden="true">` +
    `<rect x="7" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<rect x="17.75" y="5" width="4.5" height="2" rx="0.5" fill="${acc}"/>` +
    `<rect x="28.5" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<polygon points="7,8 11.5,8 14.5,22.5 18.2,11 21.8,11 25.5,22.5 28.5,8 33,8 27.5,28 23.8,28 20,16.5 16.2,28 12.5,28" fill="${fg}"/>` +
    `<rect x="6" y="30.5" width="28" height="3.5" rx="1" fill="${acc}"/>` +
    `</svg>`
  );
}

/**
 * Renders the bare SVG inner glyph primitives positioned at (x, y) for embedding inside another SVG.
 */
export function waitgradeGlyphInner(
  size: number,
  x: number,
  y: number,
  darkBg = true,
): string {
  const fg = darkBg ? '#FFFFFF' : '#0B0D10';
  const acc = '#E5A000';
  const scale = size / 40;

  return (
    `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})">` +
    `<rect x="7" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<rect x="17.75" y="5" width="4.5" height="2" rx="0.5" fill="${acc}"/>` +
    `<rect x="28.5" y="5" width="4.5" height="2" rx="0.5" fill="${fg}"/>` +
    `<polygon points="7,8 11.5,8 14.5,22.5 18.2,11 21.8,11 25.5,22.5 28.5,8 33,8 27.5,28 23.8,28 20,16.5 16.2,28 12.5,28" fill="${fg}"/>` +
    `<rect x="6" y="30.5" width="28" height="3.5" rx="1" fill="${acc}"/>` +
    `</g>`
  );
}

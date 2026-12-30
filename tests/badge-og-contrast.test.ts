import {describe, expect, it} from 'vitest';
import {renderBadgeSvg} from '../src/design-system/badge-svg.js';
import {
  ACCENT_DARK,
  ACCENT_LIGHT,
  CANVAS_BG,
  CARD_BG,
  HEADER_BG,
  INK,
  SLATE_INK,
  parseHexRgb,
  type Rgb,
} from '../src/design-system/og-card-draw.js';
import {GRADE_META, GRADE_META_DARK} from '../src/design-system/tokens.js';

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance([r, g, b]: Rgb): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractColorFromAttr(svg: string, pattern: RegExp): string {
  const match = svg.match(pattern);
  if (!match?.[1]) {
    throw new Error(`Expected color match for ${pattern} in SVG:\n${svg}`);
  }
  return match[1];
}

const GRADE_KEYS = ['A', 'B', 'C', 'D', 'F', '—'] as const;
const SURFACES = ['light', 'dark'] as const;

describe('WCAG 2.2 AA contrast: grade tokens & OG card palette', () => {
  it('enforces >= 4.5:1 for light-surface GRADE_META fg/bg and softText/soft', () => {
    for (const grade of GRADE_KEYS) {
      const token = GRADE_META[grade];
      const solidRatio = contrastRatio(
        parseHexRgb(token.fg),
        parseHexRgb(token.bg),
      );
      expect(
        solidRatio,
        `GRADE_META[${grade}] fg ${token.fg} on bg ${token.bg}`,
      ).toBeGreaterThanOrEqual(4.5);

      const softRatio = contrastRatio(
        parseHexRgb(token.softText),
        parseHexRgb(token.soft),
      );
      expect(
        softRatio,
        `GRADE_META[${grade}] softText ${token.softText} on soft ${token.soft}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('enforces >= 4.5:1 for dark-surface GRADE_META_DARK fg/bg', () => {
    for (const grade of GRADE_KEYS) {
      const token = GRADE_META_DARK[grade];
      const ratio = contrastRatio(parseHexRgb(token.fg), parseHexRgb(token.bg));
      expect(
        ratio,
        `GRADE_META_DARK[${grade}] fg ${token.fg} on bg ${token.bg}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('enforces >= 4.5:1 for OG card foreground/background pairs', () => {
    const white: Rgb = [255, 255, 255];
    const headerTagInk: Rgb = [229, 231, 235];
    const pairs: ReadonlyArray<[string, Rgb, Rgb, number]> = [
      ['INK on CARD_BG', INK, CARD_BG, 4.5],
      ['SLATE_INK on CARD_BG', SLATE_INK, CARD_BG, 4.5],
      ['SLATE_INK on CANVAS_BG', SLATE_INK, CANVAS_BG, 4.5],
      ['ACCENT_LIGHT on CARD_BG', ACCENT_LIGHT, CARD_BG, 4.5],
      ['ACCENT_LIGHT on CANVAS_BG', ACCENT_LIGHT, CANVAS_BG, 4.5],
      ['white on HEADER_BG', white, HEADER_BG, 4.5],
      ['headerTagInk on HEADER_BG', headerTagInk, HEADER_BG, 4.5],
      ['ACCENT_DARK on HEADER_BG', ACCENT_DARK, HEADER_BG, 4.5],
    ];
    for (const [label, fg, bg, minRatio] of pairs) {
      expect(contrastRatio(fg, bg), label).toBeGreaterThanOrEqual(minRatio);
    }
  });
});

describe('WCAG 2.2 AA contrast: generated /badge/*.svg markup', () => {
  for (const surface of SURFACES) {
    const frameBg = surface === 'dark' ? '#101318' : '#FDFDFC';
    const metaMap = surface === 'dark' ? GRADE_META_DARK : GRADE_META;

    for (const grade of GRADE_KEYS) {
      for (const is247 of [false, true]) {
        if (grade === '—' && is247) {
          continue;
        }
        const label = is247 ? `${grade} 24/7` : grade;

        it(`checks ${label} on ${surface} surface`, () => {
          const svg = renderBadgeSvg({
            wd: grade,
            we: grade,
            wd247: is247,
            we247: is247,
            size: 'standard',
            lockup: 'right',
            surface,
            wdSub: '5.0m',
            weSub: '10.0m',
          });

          const expectedFg = metaMap[grade].fg;
          const expectedBg = metaMap[grade].bg;

          // Frame label text contrast against badge frame background
          const labelInk = extractColorFromAttr(
            svg,
            /<text[^>]*font-weight="700"[^>]*fill="(#[0-9A-Fa-f]{6})"/,
          );
          expect(
            contrastRatio(parseHexRgb(labelInk), parseHexRgb(frameBg)),
            `Badge ${label} [${surface}] labelInk ${labelInk} on ${frameBg}`,
          ).toBeGreaterThanOrEqual(4.5);

          // Badge keyline border non-text contrast against frame background (>= 3.0:1)
          const keyline = extractColorFromAttr(
            svg,
            /fill="none"\s+stroke="(#[0-9A-Fa-f]{6})"/,
          );
          expect(
            contrastRatio(parseHexRgb(keyline), parseHexRgb(frameBg)),
            `Badge ${label} [${surface}] keyline ${keyline} on ${frameBg}`,
          ).toBeGreaterThanOrEqual(3.0);

          // Tile glyph ink against tile background
          expect(
            contrastRatio(parseHexRgb(expectedFg), parseHexRgb(expectedBg)),
            `Badge ${label} [${surface}] tile fg ${expectedFg} on bg ${expectedBg}`,
          ).toBeGreaterThanOrEqual(4.5);

          // 24/7 underline bar (non-text indicator) must be rendered using tile fg color
          if (is247) {
            expect(svg).toContain(`fill="${expectedFg}"`);
          }
        });
      }
    }
  }
});

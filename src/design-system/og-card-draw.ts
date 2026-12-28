import {MINUTES_PER_DAY} from '../core/constants.js';
import {mod1440, roundTo} from '../core/headway.js';
import {gradeForHEff} from '../core/tiers.js';
import type {DistanceTier} from '../core/types.js';
import {is247Grade, underlineThicknessPx} from './grade-tile.js';
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  OgCanvas,
  type Rgb,
  parseHexRgb,
  sanitizeForFace,
} from './og-canvas.js';
import type {OgFontFaceId} from './og-font-data.js';
import {GRADE_META, baseGradeKey} from './tokens.js';

export {OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, OgCanvas, type Rgb, parseHexRgb};

/** Civic Slate primary text ink (`#111827`). */
export const INK: Rgb = [17, 24, 39];
/** Civic Slate elevated card background (`#FDFDFC`). */
export const CARD_BG: Rgb = [253, 253, 252];
/** Civic Slate outer canvas background (`#F3F4F6`). */
export const CANVAS_BG: Rgb = [243, 244, 246];
/** Civic Slate muted secondary text ink (`#4B5563`). */
export const SLATE_INK: Rgb = [75, 85, 99];
/** Civic Slate hairline border color (`#D8DCE2`). */
export const HAIRLINE: Rgb = [216, 220, 226];
/** Civic Slate header bar background (`#1F2937`). */
export const HEADER_BG: Rgb = [31, 41, 55];
/** Civic Slate light-surface accent (`#4338CA`). */
export const ACCENT_LIGHT: Rgb = [67, 56, 202];
/** Civic Slate dark-surface accent (`#A5B4FC`). */
export const ACCENT_DARK: Rgb = [165, 180, 252];

/** Shared footer caption describing scheduled fixed-route transit scope. */
export const SCOPE_FOOTER =
  'Scheduled headways from official feeds · fixed-route rail, metro, BRT & ferry';

const HATCH_BG: Rgb = [243, 244, 246];
const HATCH_LINE: Rgb = [207, 212, 220];
const RULE_INK: Rgb = [55, 65, 81];
const TICK_C_RGB: Rgb = [180, 120, 0];
const DATUM_DARK: Rgb = [245, 184, 46];

const TICK_HEIGHTS: Record<'A' | 'B' | 'C' | 'D' | 'F', number> = {
  A: 29,
  B: 25,
  C: 20,
  D: 13,
  F: 7,
};

/** Truncates text with an ellipsis to fit within `maxWidth` pixels for `faceId`. */
export function truncateToWidth(
  canvas: OgCanvas,
  text: string,
  faceId: OgFontFaceId,
  maxWidth: number,
): string {
  const clean = sanitizeForFace(text.trim(), faceId);
  if (!clean) {
    return '';
  }
  const ellipsisW = canvas.measureText('…', faceId);
  const budget = maxWidth - ellipsisW;
  let totalW = 0;
  let idx = 0;
  let firstCharEnd = 0;
  let fitEndIdx = 0;
  let exceeded = false;
  for (const ch of clean) {
    const chW = canvas.measureText(ch, faceId);
    const nextW = totalW + chW;
    const nextIdx = idx + ch.length;
    if (idx === 0) {
      firstCharEnd = nextIdx;
    }
    if (!exceeded && nextW <= budget) {
      fitEndIdx = nextIdx;
    }
    totalW = nextW;
    idx = nextIdx;
    if (totalW > maxWidth) {
      exceeded = true;
      break;
    }
  }
  if (!exceeded) {
    return clean;
  }
  return `${clean.slice(0, Math.max(fitEndIdx, firstCharEnd)).trimEnd()}…`;
}

/** Word-wraps text into at most `maxLines` lines constrained to `maxWidth` pixels. */
export function wrapLines(
  canvas: OgCanvas,
  text: string,
  faceId: OgFontFaceId,
  maxWidth: number,
  maxLines = 2,
): string[] {
  if (maxLines < 1) {
    return [];
  }
  const clean = sanitizeForFace(text.trim(), faceId);
  const spaceWidth = canvas.measureText(' ', faceId);
  const lines: string[] = [];
  const line: string[] = [];
  let width = 0;
  for (const [word] of clean.matchAll(/\S+/g)) {
    const wordWidth = canvas.measureText(word, faceId);
    if (line.length && width + spaceWidth + wordWidth > maxWidth) {
      if (lines.length + 1 >= maxLines) {
        // This word already overflows, so later words cannot affect the cut.
        line.push(word);
        lines.push(truncateToWidth(canvas, line.join(' '), faceId, maxWidth));
        return lines;
      }
      lines.push(line.join(' '));
      line.length = 0;
      width = 0;
    }
    if (wordWidth > maxWidth) {
      lines.push(truncateToWidth(canvas, word, faceId, maxWidth));
      if (lines.length >= maxLines) {
        return lines;
      }
    } else {
      width += wordWidth + (line.length ? spaceWidth : 0);
      line.push(word);
    }
  }
  if (line.length) {
    lines.push(line.join(' '));
  }
  return lines;
}

/** Draws the ADR 0014 `W + Datum` brand mark onto the canvas at `(x, y)` with size `size`. */
export function drawWDatumMark(
  canvas: OgCanvas,
  x: number,
  y: number,
  size: number,
  fg: Rgb = [255, 255, 255],
  datum: Rgb = ACCENT_DARK,
): void {
  const s = size / 28;
  const pts: Array<[number, number]> = [
    [6.2, 7.5],
    [9.8, 18],
    [14, 9.5],
    [18.2, 18],
    [21.8, 7.5],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    canvas.drawThickLine(
      x + pts[i][0] * s,
      y + pts[i][1] * s,
      x + pts[i + 1][0] * s,
      y + pts[i + 1][1] * s,
      1.38 * s,
      fg,
    );
  }
  canvas.fillRect(x + 5.5 * s, y + 20.8 * s, 17 * s, 2.4 * s, datum);
}

/** Draws a canonical `1:1` square grade tile with `1C-Underline` for 24/7 grades (zero `★`). */
export function drawSquareGradeTile(
  canvas: OgCanvas,
  x: number,
  y: number,
  size: number,
  grade: string,
  faceId: OgFontFaceId = 'b42',
): void {
  const key = baseGradeKey(grade);
  const meta = GRADE_META[key];
  const fg = parseHexRgb(meta.fg);
  const star = key !== '—' && is247Grade(grade);
  if (key === '—') {
    canvas.fillHatchedRect(x, y, size, size, HATCH_BG, HATCH_LINE, 10);
    canvas.strokeDashedRect(x, y, size, size, 2, HATCH_LINE);
  } else {
    canvas.fillRect(x, y, size, size, parseHexRgb(meta.bg));
  }
  const uH = star ? Math.max(3, Math.round(underlineThicknessPx(size))) : 0;
  const capOffset =
    faceId === 'b96' ? 32 : faceId === 'b42' ? 14 : faceId === 'b26' ? 9 : 6;
  const baseY = y + size / 2 + capOffset - (star ? Math.round(uH * 0.45) : 0);
  canvas.drawText(key, x + size / 2, baseY, faceId, fg, 'center');
  if (star) {
    const inset = Math.round(size * 0.17);
    const bottom = Math.max(3, Math.round(size * 0.08));
    canvas.fillRect(
      x + inset,
      y + size - bottom - uH,
      size - inset * 2,
      uH,
      fg,
    );
  }
}

/** Draws a 24-hour departure-tick schedule bar using ADR 0014 `29/25/20/13/7px` tick heights. */
export function drawScheduleTickBar(
  canvas: OgCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  departures: readonly number[],
  tier: DistanceTier,
): void {
  canvas.drawText(label.toUpperCase(), x, y - 6, 'b18', SLATE_INK);
  canvas.fillRect(x, y, w, h, [255, 255, 255]);
  canvas.strokeRect(x, y, w, h, 2, RULE_INK);
  const depSet = new Set<number>();
  for (const d of departures) {
    depSet.add(roundTo(mod1440(d), 2));
  }
  const deps = Array.from(depSet).sort((a, b) => a - b);
  if (deps.length === 0) {
    canvas.fillHatchedRect(
      x + 2,
      y + 2,
      w - 4,
      h - 4,
      HATCH_BG,
      HATCH_LINE,
      10,
    );
    canvas.drawText(
      'No service scheduled',
      x + w / 2,
      y + h / 2 + 6,
      'b18',
      SLATE_INK,
      'center',
    );
    return;
  }
  const baselineY = y + h - 3;
  const innerW = w - 6;
  const scale = (h - 6) / 30;
  for (let i = 0; i < deps.length; i++) {
    let effGap = MINUTES_PER_DAY;
    if (deps.length >= 2) {
      const wrapGap = MINUTES_PER_DAY - deps[deps.length - 1] + deps[0];
      effGap = i > 0 ? deps[i] - deps[i - 1] : wrapGap;
    }
    const grade = gradeForHEff(effGap, tier);
    const tickH = Math.max(4, Math.round(TICK_HEIGHTS[grade] * scale));
    const color =
      grade === 'C' ? TICK_C_RGB : parseHexRgb(GRADE_META[grade].bg);
    const tx = Math.round(x + 3 + (deps[i] / MINUTES_PER_DAY) * innerW);
    canvas.fillRect(tx, baselineY - tickH, 2, tickH, color);
  }
}

/** Draws the outer Civic Slate card frame and dark top header bar with `W + Datum` mark. */
export function drawHeaderFrame(
  canvas: OgCanvas,
  leftTag: string,
  rightTag: string,
): void {
  canvas.fillRect(28, 28, OG_IMAGE_WIDTH - 56, OG_IMAGE_HEIGHT - 56, CARD_BG);
  canvas.strokeRect(
    28,
    28,
    OG_IMAGE_WIDTH - 56,
    OG_IMAGE_HEIGHT - 56,
    2,
    HAIRLINE,
  );
  canvas.fillRect(28, 28, OG_IMAGE_WIDTH - 56, 62, HEADER_BG);
  drawWDatumMark(canvas, 50, 41, 36, [255, 255, 255], DATUM_DARK);
  canvas.drawText('WaitGrade', 98, 69, 'b26', [255, 255, 255]);
  canvas.drawText(leftTag, 248, 66, 'b18', ACCENT_DARK);
  canvas.drawText(
    rightTag,
    OG_IMAGE_WIDTH - 56,
    66,
    'b18',
    [229, 231, 235],
    'right',
  );
}

/** Draws the bottom scope and canonical URL footer bar on OG cards. */
export function drawFooterBar(
  canvas: OgCanvas,
  leftText: string,
  rightText: string,
  rightMaxWidth = 380,
): void {
  const barY = OG_IMAGE_HEIGHT - 82;
  canvas.fillRect(30, barY, OG_IMAGE_WIDTH - 60, 52, CANVAS_BG);
  canvas.fillRect(30, barY, OG_IMAGE_WIDTH - 60, 1, HAIRLINE);
  const leftMaxWidth = Math.max(420, 1088 - rightMaxWidth - 20);
  canvas.drawText(
    truncateToWidth(canvas, leftText, 'b18', leftMaxWidth),
    56,
    barY + 33,
    'b18',
    SLATE_INK,
  );
  canvas.drawText(
    truncateToWidth(canvas, rightText, 'b18', rightMaxWidth),
    OG_IMAGE_WIDTH - 56,
    barY + 33,
    'b18',
    ACCENT_LIGHT,
    'right',
  );
}

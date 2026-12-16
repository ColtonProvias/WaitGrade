import {deflateSync, inflateSync} from 'node:zlib';
import {SPEC_VERSION} from '../core/constants.js';
import {computeWeekendPeriods} from '../core/headway.js';
import {pickBestGradeRow, shouldCondenseDaily} from '../core/tiers.js';
import type {
  DistanceTier,
  ServiceTierEvaluation,
  StationHubSnapshot,
  TierWinner,
  TripSnapshot,
} from '../core/types.js';
import {
  OG_FONT_ATLAS_B64,
  OG_FONT_FACES,
  type OgFontFaceId,
  type OgGlyphMetrics,
} from './og-font-data.js';
import {GRADE_META, baseGradeKey, formatAvgWaitCue} from './tokens.js';

/** Canonical OpenGraph image width in pixels (`1200`). */
export const OG_IMAGE_WIDTH = 1200;
/** Canonical OpenGraph image height in pixels (`630`). */
export const OG_IMAGE_HEIGHT = 630;

type Rgb = readonly [number, number, number];

const INK: Rgb = [11, 13, 16];
const WHITE: Rgb = [255, 255, 255];
const CANVAS_BG: Rgb = [244, 245, 247];
const SURFACE_ALT: Rgb = [248, 250, 252];
const SLATE_INK: Rgb = [71, 85, 105];
const BORDER_SUBTLE: Rgb = [203, 213, 225];
const ACCENT_BLUE: Rgb = [0, 94, 165];
const HATCH_LINE: Rgb = [184, 194, 206];
const HATCH_BG: Rgb = [241, 245, 249];

let cachedAtlasBytes: Uint8Array | null = null;
let crcTable: Uint32Array | null = null;

function getAtlasBytes(): Uint8Array {
  if (cachedAtlasBytes) {
    return cachedAtlasBytes;
  }
  const binary = atob(OG_FONT_ATLAS_B64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const compressed = bytes.subarray(4);
  cachedAtlasBytes = new Uint8Array(inflateSync(compressed));
  return cachedAtlasBytes;
}

function getCrcTable(): Uint32Array {
  if (crcTable) {
    return crcTable;
  }
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function parseHexRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const val = Number.parseInt(full, 16);
  if (!Number.isFinite(val)) {
    return INK;
  }
  return [(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff];
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function encodeRgbPng(
  width: number,
  height: number,
  rgb: Uint8Array,
): Uint8Array {
  const stride = width * 3 + 1;
  const scanlines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOut = y * stride;
    scanlines[rowOut] = 0;
    const rowIn = y * width * 3;
    scanlines.set(rgb.subarray(rowIn, rowIn + width * 3), rowOut + 1);
  }
  const idatPayload = new Uint8Array(deflateSync(scanlines, {level: 4}));

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makeChunk('IHDR', ihdr);
  const cIdat = makeChunk('IDAT', idatPayload);
  const cIend = makeChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    sig.length + cIhdr.length + cIdat.length + cIend.length,
  );
  let off = 0;
  png.set(sig, off);
  off += sig.length;
  png.set(cIhdr, off);
  off += cIhdr.length;
  png.set(cIdat, off);
  off += cIdat.length;
  png.set(cIend, off);
  return png;
}

class Canvas {
  readonly width = OG_IMAGE_WIDTH;
  readonly height = OG_IMAGE_HEIGHT;
  readonly buf: Uint8Array;
  private readonly atlas: Uint8Array;

  constructor(bg: Rgb) {
    this.buf = new Uint8Array(this.width * this.height * 3);
    this.atlas = getAtlasBytes();
    this.fillRect(0, 0, this.width, this.height, bg);
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    if (x1 <= x0 || y1 <= y0) {
      return;
    }
    const [r, g, b] = color;
    for (let py = y0; py < y1; py++) {
      let idx = (py * this.width + x0) * 3;
      for (let px = x0; px < x1; px++) {
        this.buf[idx] = r;
        this.buf[idx + 1] = g;
        this.buf[idx + 2] = b;
        idx += 3;
      }
    }
  }

  strokeRect(
    x: number,
    y: number,
    w: number,
    h: number,
    thickness: number,
    color: Rgb,
  ): void {
    const t = Math.max(1, Math.round(thickness));
    this.fillRect(x, y, w, t, color);
    this.fillRect(x, y + h - t, w, t, color);
    this.fillRect(x, y, t, h, color);
    this.fillRect(x + w - t, y, t, h, color);
  }

  fillHatchedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    bg: Rgb,
    stripe: Rgb,
    step = 14,
  ): void {
    this.fillRect(x, y, w, h, bg);
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    const [r, g, b] = stripe;
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const mod = (px + py) % step;
        if (mod < 3) {
          const idx = (py * this.width + px) * 3;
          this.buf[idx] = r;
          this.buf[idx + 1] = g;
          this.buf[idx + 2] = b;
        }
      }
    }
  }

  private lookupGlyph(faceId: OgFontFaceId, ch: string): OgGlyphMetrics | null {
    const glyphs = OG_FONT_FACES[faceId].glyphs;
    if (glyphs[ch]) {
      return glyphs[ch];
    }
    const clean = normalizeOgText(ch);
    if (glyphs[clean]) {
      return glyphs[clean];
    }
    return glyphs['?'] ?? glyphs[' '] ?? null;
  }

  measureText(text: string, faceId: OgFontFaceId): number {
    let w = 0;
    for (const ch of text) {
      const m = this.lookupGlyph(faceId, ch);
      if (m) {
        w += m[0] / 16;
      }
    }
    return w;
  }

  drawText(
    text: string,
    x: number,
    baselineY: number,
    faceId: OgFontFaceId,
    color: Rgb,
    align: 'left' | 'center' | 'right' = 'left',
  ): void {
    const clean = sanitizeForFace(text, faceId);
    const totalW = align === 'left' ? 0 : this.measureText(clean, faceId);
    let penX =
      align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;
    const basePy = Math.round(baselineY);
    const [cr, cg, cb] = color;

    for (const ch of clean) {
      const m = this.lookupGlyph(faceId, ch);
      if (!m) {
        continue;
      }
      const [adv16, dx, dy, gw, gh, off] = m;
      if (gw > 0 && gh > 0) {
        const dstX0 = Math.round(penX) + dx;
        const dstY0 = basePy + dy;
        for (let gy = 0; gy < gh; gy++) {
          const py = dstY0 + gy;
          if (py < 0 || py >= this.height) {
            continue;
          }
          for (let gx = 0; gx < gw; gx++) {
            const px = dstX0 + gx;
            if (px < 0 || px >= this.width) {
              continue;
            }
            const pixIdx = gy * gw + gx;
            const packedByte = this.atlas[off + (pixIdx >> 1)];
            const q =
              (pixIdx & 1) === 0 ? (packedByte >> 4) & 0xf : packedByte & 0xf;
            if (q === 0) {
              continue;
            }
            const dstIdx = (py * this.width + px) * 3;
            if (q === 15) {
              this.buf[dstIdx] = cr;
              this.buf[dstIdx + 1] = cg;
              this.buf[dstIdx + 2] = cb;
            } else {
              const alpha = q / 15;
              const inv = 1 - alpha;
              this.buf[dstIdx] = Math.round(
                this.buf[dstIdx] * inv + cr * alpha,
              );
              this.buf[dstIdx + 1] = Math.round(
                this.buf[dstIdx + 1] * inv + cg * alpha,
              );
              this.buf[dstIdx + 2] = Math.round(
                this.buf[dstIdx + 2] * inv + cb * alpha,
              );
            }
          }
        }
      }
      penX += adv16 / 16;
    }
  }

  toPng(): Uint8Array {
    return encodeRgbPng(this.width, this.height, this.buf);
  }
}

function normalizeOgText(input: string): string {
  return input
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/−/g, '-')
    .replace(/\u2014/g, '—')
    .replace(/\u2013/g, '–');
}

function sanitizeForFace(text: string, faceId: OgFontFaceId): string {
  const glyphs = OG_FONT_FACES[faceId].glyphs;
  const norm = normalizeOgText(text);
  let out = '';
  for (const ch of norm) {
    if (glyphs[ch]) {
      out += ch;
      continue;
    }
    const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (stripped.length > 0 && glyphs[stripped[0]]) {
      out += stripped[0];
    } else if (glyphs['?']) {
      out += '?';
    } else {
      out += ' ';
    }
  }
  return out;
}

function truncateToWidth(
  canvas: Canvas,
  text: string,
  faceId: OgFontFaceId,
  maxWidth: number,
): string {
  const clean = sanitizeForFace(text.trim(), faceId);
  if (canvas.measureText(clean, faceId) <= maxWidth) {
    return clean;
  }
  const chars = Array.from(clean);
  while (
    chars.length > 1 &&
    canvas.measureText(`${chars.join('')}…`, faceId) > maxWidth
  ) {
    chars.pop();
  }
  return `${chars.join('').trimEnd()}…`;
}

function wrapLines(
  canvas: Canvas,
  text: string,
  faceId: OgFontFaceId,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = sanitizeForFace(text.trim(), faceId).split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = cur ? `${cur} ${word}` : word;
    if (canvas.measureText(next, faceId) <= maxWidth) {
      cur = next;
    } else if (!cur) {
      lines.push(truncateToWidth(canvas, word, faceId, maxWidth));
    } else if (lines.length + 1 >= maxLines) {
      const rem = [cur, ...words.slice(i)].join(' ');
      lines.push(truncateToWidth(canvas, rem, faceId, maxWidth));
      return lines;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur && lines.length < maxLines) {
    lines.push(cur);
  }
  return lines;
}

function drawBadgeTile(
  canvas: Canvas,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  grade: string,
  spacingText: string,
  avgWaitText: string | null,
): void {
  const base = baseGradeKey(grade);
  const meta = GRADE_META[base];
  const bg = parseHexRgb(meta.bg);
  const fg = parseHexRgb(meta.fg);

  canvas.fillRect(x, y, w, h, WHITE);
  canvas.strokeRect(x, y, w, h, 3, INK);

  const sqSize = h - 28;
  const sqX = x + 16;
  const sqY = y + 14;
  if (base === '—') {
    canvas.fillHatchedRect(sqX, sqY, sqSize, sqSize, HATCH_BG, HATCH_LINE);
  } else {
    canvas.fillRect(sqX, sqY, sqSize, sqSize, bg);
  }
  canvas.strokeRect(sqX, sqY, sqSize, sqSize, 3, INK);

  const hasStar = grade.includes('★');
  const sqCenterX = sqX + sqSize / 2;
  const sqBaseY = sqY + sqSize / 2 + 33;
  if (hasStar) {
    const baseChar = base;
    canvas.drawText(baseChar, sqCenterX - 16, sqBaseY, 'b96', fg, 'center');
    canvas.drawText('★', sqCenterX + 34, sqY + 52, 'b42', fg, 'center');
  } else {
    canvas.drawText(base, sqCenterX, sqBaseY, 'b96', fg, 'center');
  }

  const infoX = sqX + sqSize + 24;
  canvas.drawText(label.toUpperCase(), infoX, y + 42, 'b18', SLATE_INK);
  canvas.drawText(
    truncateToWidth(canvas, spacingText, 'b26', x + w - infoX - 18),
    infoX,
    y + 84,
    'b26',
    INK,
  );
  if (avgWaitText) {
    canvas.drawText(
      truncateToWidth(canvas, avgWaitText, 'r24', x + w - infoX - 18),
      infoX,
      y + 118,
      'r24',
      SLATE_INK,
    );
  }
}

function drawHeaderFrame(
  canvas: Canvas,
  leftTag: string,
  rightTag: string,
): void {
  canvas.fillRect(28, 28, OG_IMAGE_WIDTH - 56, OG_IMAGE_HEIGHT - 56, WHITE);
  canvas.strokeRect(28, 28, OG_IMAGE_WIDTH - 56, OG_IMAGE_HEIGHT - 56, 3, INK);
  canvas.fillRect(28, 28, OG_IMAGE_WIDTH - 56, 60, INK);

  canvas.drawText('WAITGRADE', 56, 67, 'b26', WHITE);
  canvas.drawText(leftTag, 224, 65, 'b18', [186, 230, 253]);
  canvas.drawText(
    rightTag,
    OG_IMAGE_WIDTH - 56,
    65,
    'b18',
    [226, 232, 240],
    'right',
  );
}

function drawFooterBar(
  canvas: Canvas,
  leftText: string,
  rightText: string,
  rightMaxWidth = 360,
): void {
  const barY = OG_IMAGE_HEIGHT - 84;
  canvas.fillRect(31, barY, OG_IMAGE_WIDTH - 62, 53, SURFACE_ALT);
  canvas.fillRect(31, barY, OG_IMAGE_WIDTH - 62, 2, BORDER_SUBTLE);
  const leftMaxWidth = Math.max(420, 1088 - rightMaxWidth - 20);
  canvas.drawText(
    truncateToWidth(canvas, leftText, 'b18', leftMaxWidth),
    56,
    barY + 34,
    'b18',
    SLATE_INK,
  );
  canvas.drawText(
    truncateToWidth(canvas, rightText, 'b18', rightMaxWidth),
    OG_IMAGE_WIDTH - 56,
    barY + 34,
    'b18',
    ACCENT_BLUE,
    'right',
  );
}

/**
 * Renders the canonical `1200×630` site-wide default OpenGraph PNG card showcasing WaitGrade's
 * 10-metro North American coverage, fixed-route scope, and `A★–F / —` WaitGrade legend strip.
 */
export function renderDefaultOgPng(): Uint8Array {
  const canvas = new Canvas(CANVAS_BG);
  drawHeaderFrame(canvas, 'FREQUENCY-FIRST TRANSIT SCORECARD', 'SPEC v0.3');

  canvas.drawText('How long do you actually wait?', 56, 166, 'b42', INK);
  canvas.drawText(
    'Scheduled headways and 24/7 rapid coverage across 10 North American metros,',
    56,
    218,
    'r24',
    SLATE_INK,
  );
  canvas.drawText(
    'Amtrak, and Shinkansen — fixed-route rail, metro, light rail, BRT & ferry.',
    56,
    252,
    'r24',
    SLATE_INK,
  );

  const tiles: Array<{grade: string; sub: string}> = (
    ['A★', 'B', 'C', 'D', 'F', '—'] as const
  ).map((grade) => ({
    grade,
    sub: GRADE_META[baseGradeKey(grade)].feel,
  }));

  const tileW = 166;
  const tileGap = 18;
  const startX = 56;
  const tileY = 304;
  const tileH = 198;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tx = startX + i * (tileW + tileGap);
    const key = baseGradeKey(t.grade);
    const meta = GRADE_META[key];
    const bg = parseHexRgb(meta.bg);
    const fg = parseHexRgb(meta.fg);

    canvas.fillRect(tx, tileY, tileW, tileH, WHITE);
    canvas.strokeRect(tx, tileY, tileW, tileH, 3, INK);

    const innerH = 132;
    if (key === '—') {
      canvas.fillHatchedRect(
        tx + 3,
        tileY + 3,
        tileW - 6,
        innerH,
        HATCH_BG,
        HATCH_LINE,
      );
    } else {
      canvas.fillRect(tx + 3, tileY + 3, tileW - 6, innerH, bg);
    }
    canvas.fillRect(tx + 3, tileY + innerH + 3, tileW - 6, 3, INK);

    if (t.grade.includes('★')) {
      canvas.drawText(
        'A',
        tx + tileW / 2 - 14,
        tileY + 102,
        'b96',
        fg,
        'center',
      );
      canvas.drawText(
        '★',
        tx + tileW / 2 + 34,
        tileY + 60,
        'b42',
        fg,
        'center',
      );
    } else {
      canvas.drawText(key, tx + tileW / 2, tileY + 102, 'b96', fg, 'center');
    }

    canvas.drawText(
      t.sub,
      tx + tileW / 2,
      tileY + innerH + 42,
      'b18',
      INK,
      'center',
    );
  }

  drawFooterBar(
    canvas,
    '10 METROS · 47 OFFICIAL GTFS FEEDS · AMTRAK & SHINKANSEN',
    'waitgrade.org',
  );
  return canvas.toPng();
}

function formatSpacingLabel(
  grade: string,
  hEff: number | null,
): {spacing: string; avgWait: string | null} {
  if (grade === '—' || hEff === null) {
    return {spacing: 'None scheduled', avgWait: null};
  }
  return {
    spacing: `Every ~${hEff.toFixed(1)}m (eff.)`,
    avgWait: formatAvgWaitCue(hEff),
  };
}

/**
 * Renders a `1200×630` OpenGraph PNG card for a specific corridor trip page, showing the
 * origin/destination corridor, distance tier, travel time, weekday/weekend grades, and average wait.
 */
export function renderTripOgPng(
  trip: TripSnapshot,
  selectedTier: ServiceTierEvaluation = trip.combined,
): Uint8Array {
  const canvas = new Canvas(CANVAS_BG);
  const isCustomTier = selectedTier.slug.toLowerCase() !== 'combined';
  const baseTierLabel = `${trip.tier.toUpperCase()} CORRIDOR · ${trip.distanceKm.toFixed(1)} KM`;
  const tierLabel = isCustomTier
    ? truncateToWidth(
        canvas,
        `${baseTierLabel} · ${selectedTier.name.toUpperCase()}`,
        'b18',
        780,
      )
    : baseTierLabel;
  drawHeaderFrame(canvas, tierLabel, `SPEC v${SPEC_VERSION}`);

  const routeText = `${trip.originName} → ${trip.destName}`;
  const titleLines = wrapLines(
    canvas,
    routeText,
    'b42',
    OG_IMAGE_WIDTH - 112,
    2,
  );
  let cursorY = 148;
  for (const line of titleLines) {
    canvas.drawText(line, 56, cursorY, 'b42', INK);
    cursorY += 50;
  }

  const fastestDur = isCustomTier
    ? (selectedTier.weekday.minDurMin ??
      selectedTier.saturday.minDurMin ??
      selectedTier.sunday.minDurMin ??
      trip.fastestDurMin)
    : trip.fastestDurMin;
  const durText =
    fastestDur !== null
      ? `~${Math.round(fastestDur)}m fastest`
      : 'Scheduled corridor';
  const ops = trip.operators.slice(0, 3).join(' · ') || 'Official schedule';
  const subText = isCustomTier
    ? `${ops} · ${selectedTier.name}${selectedTier.tagline ? ` (${selectedTier.tagline})` : ''} · ${durText}`
    : `${ops} · ${durText}`;
  canvas.drawText(
    truncateToWidth(canvas, subText, 'r24', OG_IMAGE_WIDTH - 112),
    56,
    cursorY + 4,
    'r24',
    SLATE_INK,
  );

  const sum = selectedTier.summary;
  const wdInfo = formatSpacingLabel(sum.weekdayGrade, sum.weekdayHEff);
  const weInfo = formatSpacingLabel(sum.weekendGrade, sum.weekendHEff);
  const cardY = 304;
  const cardH = 186;

  if (shouldCondenseDaily(sum.weekdayGrade, sum.weekendGrade)) {
    const satDay = computeWeekendPeriods(
      selectedTier.saturday.departuresMod1440,
      trip.tier,
    );
    const wdEve = selectedTier.weekdayPeriods?.evening;
    const eveLabel =
      wdEve && wdEve.grade !== satDay.evening.grade
        ? `WD eve ${wdEve.grade} · Sat eve ${satDay.evening.grade}`
        : `Sat eve ${satDay.evening.grade}`;
    const satInfo =
      satDay.midday.hEff !== null
        ? `Sat daytime ~${satDay.midday.hEff.toFixed(1)}m eff. · ${eveLabel}`
        : wdInfo.avgWait;
    drawBadgeTile(
      canvas,
      56,
      cardY,
      OG_IMAGE_WIDTH - 112,
      cardH,
      'Daily (Weekdays + Weekends)',
      sum.weekdayGrade,
      wdInfo.spacing,
      wdInfo.avgWait
        ? `${wdInfo.avgWait}${satInfo && satInfo !== wdInfo.avgWait ? ` · ${satInfo}` : ''}`
        : satInfo,
    );
  } else {
    const tileW = 532;
    drawBadgeTile(
      canvas,
      56,
      cardY,
      tileW,
      cardH,
      'Weekdays (WD)',
      sum.weekdayGrade,
      wdInfo.spacing,
      wdInfo.avgWait,
    );
    drawBadgeTile(
      canvas,
      56 + tileW + 24,
      cardY,
      tileW,
      cardH,
      'Weekends (WE worst day)',
      sum.weekendGrade,
      weInfo.spacing,
      weInfo.avgWait,
    );
  }

  const footerUrl = isCustomTier
    ? `waitgrade.org/trip/${trip.originSlug}/${trip.destSlug}?service=${encodeURIComponent(selectedTier.slug)}`
    : `waitgrade.org/trip/${trip.originSlug}/${trip.destSlug}`;
  drawFooterBar(
    canvas,
    `SNAPSHOTS: WD ${trip.dates.weekday} · SAT ${trip.dates.saturday} · SUN ${trip.dates.sunday}`,
    footerUrl,
    isCustomTier ? 480 : 360,
  );
  return canvas.toPng();
}

/**
 * Renders a `1200×630` OpenGraph PNG card for a station hub page showing the station name,
 * primary weekday/weekend WaitGrades, top tier breakdown, and reachable destinations count.
 */
export function renderStationOgPng(station: StationHubSnapshot): Uint8Array {
  const canvas = new Canvas(CANVAS_BG);
  drawHeaderFrame(
    canvas,
    `STATION HUB · ${station.code.toUpperCase()}`,
    `SPEC v${SPEC_VERSION}`,
  );

  const titleLines = wrapLines(
    canvas,
    station.name,
    'b42',
    OG_IMAGE_WIDTH - 112,
    2,
  );
  let cursorY = 148;
  for (const line of titleLines) {
    canvas.drawText(line, 56, cursorY, 'b42', INK);
    cursorY += 50;
  }

  canvas.drawText(
    truncateToWidth(
      canvas,
      `${station.location} · ${station.destinations.length} reachable corridors`,
      'r24',
      OG_IMAGE_WIDTH - 112,
    ),
    56,
    cursorY + 4,
    'r24',
    SLATE_INK,
  );

  const tierEntries: Array<{tier: DistanceTier; winner: TierWinner}> = (
    [
      ['Urban', station.bestByTier.Urban],
      ['Regional', station.bestByTier.Regional],
      ['Inter-City', station.bestByTier['Inter-City']],
      ['Long-Distance', station.bestByTier['Long-Distance']],
    ] as const
  )
    .filter((entry): entry is [DistanceTier, TierWinner] => entry[1] !== null)
    .map(([tier, winner]) => ({tier, winner}));

  const primary = pickBestGradeRow(tierEntries.map((e) => e.winner));
  const wdGrade = primary?.wdGrade ?? '—';
  const weGrade = primary?.weGrade ?? '—';
  const wdInfo = formatSpacingLabel(wdGrade, primary?.wdHEff ?? null);
  const weInfo = formatSpacingLabel(weGrade, primary?.weHEff ?? null);

  const tileW = 532;
  const cardY = 278;
  const cardH = 166;
  drawBadgeTile(
    canvas,
    56,
    cardY,
    tileW,
    cardH,
    primary ? `Best Weekday (${primary.route})` : 'Weekdays (WD)',
    wdGrade,
    wdInfo.spacing,
    wdInfo.avgWait,
  );
  drawBadgeTile(
    canvas,
    56 + tileW + 24,
    cardY,
    tileW,
    cardH,
    'Best Weekend (WE)',
    weGrade,
    weInfo.spacing,
    weInfo.avgWait,
  );

  const chipY = 466;
  let chipX = 56;
  const summaryChips =
    tierEntries.length >= 2
      ? tierEntries
          .slice(0, 3)
          .map(
            (t) => `${t.tier}: WD ${t.winner.wdGrade} / WE ${t.winner.weGrade}`,
          )
      : station.services.slice(0, 4).map((s) => `${s.name} (${s.mode})`);

  for (const label of summaryChips) {
    const clean = truncateToWidth(canvas, label, 'b18', 340);
    const chipW = Math.round(canvas.measureText(clean, 'b18') + 24);
    if (chipX + chipW > OG_IMAGE_WIDTH - 56) {
      break;
    }
    canvas.fillRect(chipX, chipY, chipW, 34, SURFACE_ALT);
    canvas.strokeRect(chipX, chipY, chipW, 34, 2, BORDER_SUBTLE);
    canvas.drawText(clean, chipX + 12, chipY + 23, 'b18', INK);
    chipX += chipW + 12;
  }

  drawFooterBar(
    canvas,
    `${station.services.map((s) => s.name).join(' · ') || 'Scheduled station'}`,
    `waitgrade.org/station/${station.slug}`,
  );
  return canvas.toPng();
}

/**
 * Renders a crisp fallback `1200×630` PNG card when a requested corridor or station is missing.
 */
export function renderMissingOgPng(subtitle: string): Uint8Array {
  const canvas = new Canvas(CANVAS_BG);
  drawHeaderFrame(canvas, 'FIXED-ROUTE RAIL, METRO, BRT & FERRY', 'SPEC v0.3');
  canvas.drawText('No matching corridor or station found', 56, 200, 'b42', INK);
  canvas.drawText(
    truncateToWidth(canvas, subtitle, 'r24', OG_IMAGE_WIDTH - 112),
    56,
    252,
    'r24',
    SLATE_INK,
  );
  drawBadgeTile(
    canvas,
    56,
    316,
    OG_IMAGE_WIDTH - 112,
    170,
    'Status',
    '—',
    'No scheduled direct or evaluated route',
    'Search across 10 North American metros at waitgrade.org/explore',
  );
  drawFooterBar(canvas, 'WAITGRADE SCHEDULES · SPEC v0.3', 'waitgrade.org');
  return canvas.toPng();
}

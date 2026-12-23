import {deflateSync, inflateSync} from 'node:zlib';
import {
  OG_FONT_ATLAS_B64,
  OG_FONT_FACES,
  type OgFontFaceId,
  type OgGlyphMetrics,
} from './og-font-data.js';

/** Canonical OpenGraph image width in pixels (`1200`). */
export const OG_IMAGE_WIDTH = 1200;
/** Canonical OpenGraph image height in pixels (`630`). */
export const OG_IMAGE_HEIGHT = 630;

/** 8-bit RGB color tuple `[r, g, b]`. */
export type Rgb = readonly [number, number, number];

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
  cachedAtlasBytes = new Uint8Array(inflateSync(bytes.subarray(4)));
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

/** Parses a 3- or 6-digit hex color string into an RGB tuple. */
export function parseHexRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const val = Number.parseInt(full, 16);
  if (!Number.isFinite(val)) {
    return [17, 24, 39];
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
  view.setUint32(
    8 + data.length,
    crc32(out.subarray(4, 8 + data.length)),
    false,
  );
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
    scanlines[y * stride] = 0;
    scanlines.set(
      rgb.subarray(y * width * 3, (y + 1) * width * 3),
      y * stride + 1,
    );
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makeChunk('IHDR', ihdr);
  const cIdat = makeChunk(
    'IDAT',
    new Uint8Array(deflateSync(scanlines, {level: 4})),
  );
  const cIend = makeChunk('IEND', new Uint8Array(0));
  const png = new Uint8Array(
    sig.length + cIhdr.length + cIdat.length + cIend.length,
  );
  let off = 0;
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    png.set(part, off);
    off += part.length;
  }
  return png;
}

function normalizeOgText(input: string): string {
  return input
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/−/g, '-')
    .replace(/\u2014/g, '—')
    .replace(/\u2013/g, '–');
}

/** Normalizes text and strips diacritics unsupported by the selected bitmap font face. */
export function sanitizeForFace(text: string, faceId: OgFontFaceId): string {
  const glyphs = OG_FONT_FACES[faceId].glyphs;
  let out = '';
  for (const ch of normalizeOgText(text)) {
    if (glyphs[ch]) {
      out += ch;
      continue;
    }
    const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    out +=
      stripped.length > 0 && glyphs[stripped[0]]
        ? stripped[0]
        : glyphs['?']
          ? '?'
          : ' ';
  }
  return out;
}

/** Lightweight 1200×630 RGB software rasterizer with embedded Atkinson font atlas rendering. */
export class OgCanvas {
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
    t: number,
    color: Rgb,
  ): void {
    const thick = Math.max(1, Math.round(t));
    this.fillRect(x, y, w, thick, color);
    this.fillRect(x, y + h - thick, w, thick, color);
    this.fillRect(x, y, thick, h, color);
    this.fillRect(x + w - thick, y, thick, h, color);
  }

  strokeDashedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    t: number,
    color: Rgb,
  ): void {
    const dash = 6;
    const gap = 4;
    for (let px = x; px < x + w; px += dash + gap) {
      const seg = Math.min(dash, x + w - px);
      this.fillRect(px, y, seg, t, color);
      this.fillRect(px, y + h - t, seg, t, color);
    }
    for (let py = y; py < y + h; py += dash + gap) {
      const seg = Math.min(dash, y + h - py);
      this.fillRect(x, py, t, seg, color);
      this.fillRect(x + w - t, py, t, seg, color);
    }
  }

  fillHatchedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    bg: Rgb,
    stripe: Rgb,
    step = 12,
  ): void {
    this.fillRect(x, y, w, h, bg);
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    const [r, g, b] = stripe;
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if ((px + py) % step < 3) {
          const idx = (py * this.width + px) * 3;
          this.buf[idx] = r;
          this.buf[idx + 1] = g;
          this.buf[idx + 2] = b;
        }
      }
    }
  }

  drawThickLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    halfW: number,
    color: Rgb,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1) - halfW - 1));
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1) - halfW - 1));
    const bx1 = Math.min(
      this.width - 1,
      Math.ceil(Math.max(x0, x1) + halfW + 1),
    );
    const by1 = Math.min(
      this.height - 1,
      Math.ceil(Math.max(y0, y1) + halfW + 1),
    );
    const [r, g, b] = color;
    for (let py = by0; py <= by1; py++) {
      for (let px = bx0; px <= bx1; px++) {
        const t =
          lenSq > 0
            ? Math.max(
                0,
                Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq),
              )
            : 0;
        if (Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)) <= halfW) {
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
    return (
      glyphs[ch] ??
      glyphs[normalizeOgText(ch)] ??
      glyphs['?'] ??
      glyphs[' '] ??
      null
    );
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
          const packed = this.atlas[off + (pixIdx >> 1)];
          const q = (pixIdx & 1) === 0 ? (packed >> 4) & 0xf : packed & 0xf;
          if (q === 0) {
            continue;
          }
          const idx = (py * this.width + px) * 3;
          const a = q / 15;
          const inv = 1 - a;
          this.buf[idx] = Math.round(this.buf[idx] * inv + cr * a);
          this.buf[idx + 1] = Math.round(this.buf[idx + 1] * inv + cg * a);
          this.buf[idx + 2] = Math.round(this.buf[idx + 2] * inv + cb * a);
        }
      }
      penX += adv16 / 16;
    }
  }

  toPng(): Uint8Array {
    return encodeRgbPng(this.width, this.height, this.buf);
  }
}

#!/usr/bin/env python3
"""Rasterize Atkinson Hyperlegible Next font atlases to TS bitmap data."""

import base64
import json
from pathlib import Path
import struct
import zlib

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
WOFF2_LATIN = (
    ROOT
    / "node_modules"
    / "@fontsource-variable"
    / "atkinson-hyperlegible-next"
    / "files"
    / "atkinson-hyperlegible-next-latin-wght-normal.woff2"
)
OUT_TS = ROOT / "src" / "design-system" / "og-font-data.ts"

BASE_CHARS = (
    "".join(chr(c) for c in range(32, 127))
    + "—\u2013·→←↑↓★\u00d7°≤≥…éèêëàâîïôùûçÉÈÊËÀÂÎÏÔÙÛÇñáíóú"
)
GRADE_HERO_CHARS = "ABCDF★—+-0123456789"

FACES = [
    {"id": "b96", "weight": 700, "size": 96, "chars": GRADE_HERO_CHARS},
    {"id": "b42", "weight": 700, "size": 42, "chars": BASE_CHARS},
    {"id": "b26", "weight": 700, "size": 26, "chars": BASE_CHARS},
    {"id": "r24", "weight": 400, "size": 24, "chars": BASE_CHARS},
    {"id": "b18", "weight": 700, "size": 18, "chars": BASE_CHARS},
]


def main() -> None:
    """Rasterizes font faces in Chromium and emits TS bitmap data."""
    if not WOFF2_LATIN.exists():
        raise FileNotFoundError(f"Missing WOFF2 font file: {WOFF2_LATIN}")

    woff_b64 = base64.b64encode(WOFF2_LATIN.read_bytes()).decode("ascii")
    html = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
@font-face {{
  font-family: 'AtkinsonOG';
  src: url(data:font/woff2;base64,{woff_b64}) format('woff2');
  font-weight: 100 900;
  font-style: normal;
}}
body {{ margin: 0; font-family: 'AtkinsonOG', sans-serif; }}
</style>
</head>
<body>
<canvas id="c" width="320" height="320"></canvas>
<script>
window.rasterizeFaces = async (faces) => {{
  await document.fonts.ready;
  const loaded = document.fonts.check('700 42px AtkinsonOG');
  if (!loaded) {{
    throw new Error('AtkinsonOG font failed to load in Chromium');
  }}
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d', {{ willReadFrequently: true }});
  const baselineY = 190;
  const originX = 48;
  const out = {{}};

  for (const face of faces) {{
    ctx.font = `${{face.weight}} ${{face.size}}px 'AtkinsonOG', sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const glyphs = [];
    const chars = Array.from(new Set(Array.from(face.chars)));
    for (const ch of chars) {{
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#FFFFFF';
      const adv = ctx.measureText(ch).width;
      ctx.fillText(ch, originX, baselineY);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let minX = canvas.width;
      let minY = canvas.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < canvas.height; y++) {{
        for (let x = 0; x < canvas.width; x++) {{
          const a = img[(y * canvas.width + x) * 4 + 3];
          if (a >= 8) {{
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }}
        }}
      }}
      if (maxX < minX || maxY < minY) {{
        glyphs.push({{
          ch,
          adv: Math.round(adv * 16) / 16,
          dx: 0,
          dy: 0,
          w: 0,
          h: 0,
          nibblesB64: '',
        }});
        continue;
      }}
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const total = w * h;
      const packed = new Uint8Array(Math.ceil(total / 2));
      for (let idx = 0; idx < total; idx++) {{
        const x = minX + (idx % w);
        const y = minY + Math.floor(idx / w);
        const a = img[(y * canvas.width + x) * 4 + 3];
        const q = Math.min(15, Math.round(a / 17));
        if ((idx & 1) === 0) {{
          packed[idx >> 1] = q << 4;
        }} else {{
          packed[idx >> 1] |= q;
        }}
      }}
      let binStr = '';
      for (let i = 0; i < packed.length; i++) {{
        binStr += String.fromCharCode(packed[i]);
      }}
      glyphs.push({{
        ch,
        adv: Math.round(adv * 16) / 16,
        dx: minX - originX,
        dy: minY - baselineY,
        w,
        h,
        nibblesB64: btoa(binStr),
      }});
    }}
    out[face.id] = {{
      weight: face.weight,
      size: face.size,
      glyphs,
    }};
  }}
  return out;
}};
</script>
</body>
</html>
"""

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.set_content(html)
        result = page.evaluate("window.rasterizeFaces", FACES)
        browser.close()

    blob = bytearray()
    meta_faces: dict[str, dict[str, object]] = {}
    for face_id, face_data in result.items():
        g_map: dict[str, list[int | float]] = {}
        for g in face_data["glyphs"]:
            raw = base64.b64decode(g["nibblesB64"]) if g["nibblesB64"] else b""
            off = len(blob)
            blob.extend(raw)
            g_map[g["ch"]] = [
                round(float(g["adv"]) * 16),
                int(g["dx"]),
                int(g["dy"]),
                int(g["w"]),
                int(g["h"]),
                off,
            ]
        meta_faces[face_id] = {
            "size": int(face_data["size"]),
            "weight": int(face_data["weight"]),
            "glyphs": g_map,
        }

    header = struct.pack(">I", len(blob))
    compressed = zlib.compress(bytes(blob), level=9)
    atlas_b64 = base64.b64encode(header + compressed).decode("ascii")
    meta_json = json.dumps(
        meta_faces, ensure_ascii=False, separators=(",", ":")
    )

    ts_code = (
        "// Auto-generated by scripts/build-og-font-atlas.py"
        " — do not edit manually.\n\n"
        "/** Encoded glyph metrics tuple: "
        "`[advSixteenths, dx, dy, width, height, byteOffset]`. */\n"
        "export type OgGlyphMetrics = readonly [\n"
        "  number,\n"
        "  number,\n"
        "  number,\n"
        "  number,\n"
        "  number,\n"
        "  number,\n"
        "];\n\n"
        "/** Metadata and glyph map for a single rasterized font weight "
        "and pixel size. */\n"
        "export interface OgFontFace {\n"
        "  readonly size: number;\n"
        "  readonly weight: number;\n"
        "  readonly glyphs: Readonly<Record<string, OgGlyphMetrics>>;\n"
        "}\n\n"
        "/** Supported OpenGraph font face identifiers. */\n"
        "export type OgFontFaceId = 'b96' | 'b42' | 'b26' | 'r24' | 'b18';\n\n"
        "/** Base64 payload storing a 4-byte length prefix and "
        "zlib-compressed 4-bit glyph bitmaps. */\n"
        f"export const OG_FONT_ATLAS_B64 =\n  '{atlas_b64}';\n\n"
        "/** Compact per-face glyph positioning metrics indexed by "
        "character. */\n"
        "export const OG_FONT_FACES: "
        "Readonly<Record<OgFontFaceId, OgFontFace>> = "
        f"{meta_json};\n"
    )
    OUT_TS.write_text(ts_code, encoding="utf-8")
    print(
        f"Wrote {OUT_TS.relative_to(ROOT)}: "
        f"raw={len(blob)}B, zlib_b64={len(atlas_b64)}B"
    )


if __name__ == "__main__":
    main()

import {normGrade} from '../core/tiers.js';
import {iconPaths} from './icons.js';
import {GRADE_META, baseGradeKey, fmtDur, xmlEsc} from './tokens.js';

/** Single stop input item along a horizontal line frequency strip. */
export interface TimelineStopInput {
  name: string;
  km: number;
  durMin: number;
  wdGrade: string;
  weGrade: string;
  isMajor: boolean;
  transfers?: string;
}

/** Rendering options for the horizontal line frequency strip SVG. */
export interface TimelineOptions {
  width?: number;
  lineHex?: string;
  slim?: boolean;
  uid?: string;
  condenseEqual?: boolean;
  transferStems?: Record<string, [string, string]>;
}

const ABBR: Record<string, string> = {
  'Downtown Santa Clara': 'Dtwn Santa Clara',
  'South San Francisco': 'So. SF',
  'California Avenue': 'Calif. Ave',
  'San Jose Diridon': 'SJ Diridon',
  'San Francisco': 'San Francisco',
  'Mountain View': 'Mtn. View',
  "San Francisco Int'l Airport": 'SFO Airport',
  '12th St Oakland': '12th St Oak.',
  'Blossom Hill': 'Blossom Hill',
  'Morgan Hill': 'Morgan Hill',
};

/** Renders a pure-vector horizontal line strip map SVG for major corridor stops. */
export function timelineSvg(
  stops: readonly TimelineStopInput[],
  opts?: TimelineOptions,
): string {
  const width = opts?.width ?? 1020;
  const lineHex = opts?.lineHex ?? '#005EA5';
  const slim = opts?.slim ?? false;
  const uid = (opts?.uid ?? 'tl').replace(/[^a-zA-Z0-9_-]/g, '_');
  const condenseEqual = opts?.condenseEqual ?? true;
  const transferStems = opts?.transferStems;

  const nAll = stops.length;
  let keptIndices = stops
    .map((st, idx) => (st.isMajor || idx === nAll - 1 ? idx : -1))
    .filter((i) => i !== -1);
  if (keptIndices.length === 0) {
    keptIndices = stops.map((_, i) => i);
  }

  const vis = keptIndices.map((i) => stops[i]);
  const skipped = keptIndices
    .slice(0, -1)
    .map((idx, k) => keptIndices[k + 1] - idx > 1);

  const hasStems = Boolean(
    transferStems && Object.keys(transferStems).length > 0,
  );
  const h = hasStems ? 122 : slim ? 64 : 68;
  const xl = hasStems ? 68 : 56;
  const xr = width - (hasStems ? 68 : 56);
  const n = vis.length;
  const step = n > 1 ? (xr - xl) / (n - 1) : 0;
  const y = hasStems ? 46 : 34;

  const patId = `noSvc_${uid}`;
  const defs: string[] = [
    `<pattern id="${patId}" width="5" height="5" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
      `<rect width="5" height="5" fill="#F1F5F9"/><line x1="0" y1="0" x2="0" y2="5" stroke="#CBD5E1" stroke-width="1.8"/></pattern>`,
  ];
  const parts: string[] = [];

  // 1. Segment-by-segment route line: solid consecutive, dashed skipped
  if (n > 1) {
    for (let k = 0; k < n - 1; k++) {
      const cx1 = xl + k * step;
      const cx2 = xl + (k + 1) * step;
      if (skipped[k]) {
        parts.push(
          `<line x1="${(cx1 + 6).toFixed(1)}" y1="${y}" x2="${(cx2 - 6).toFixed(1)}" y2="${y}" ` +
            `stroke="${xmlEsc(lineHex)}" stroke-width="3.5" stroke-dasharray="4.5,4.5"/>`,
        );
      } else {
        parts.push(
          `<line x1="${cx1.toFixed(1)}" y1="${y}" x2="${cx2.toFixed(1)}" y2="${y}" ` +
            `stroke="${xmlEsc(lineHex)}" stroke-width="3.5" stroke-linecap="round"/>`,
        );
      }
    }
  } else {
    parts.push(
      `<line x1="${xl - 16}" y1="${y}" x2="${xl + 40}" y2="${y}" ` +
        `stroke="${xmlEsc(lineHex)}" stroke-width="3.5" stroke-linecap="round"/>`,
    );
  }

  // 2. Grade tiles & circular nodes
  const bh = 17;
  const sans = 'Atkinson Hyperlegible Next, system-ui, sans-serif';
  const mono = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

  for (let k = 0; k < vis.length; k++) {
    const st = vis[k];
    const swd = normGrade(st.wdGrade);
    const swe = normGrade(st.weGrade);
    const cx = n > 1 ? xl + k * step : xl + 20;
    const by = y - 27;
    const cid = `tl_${uid}_${k}`;
    const isPartWeek = swd === '—' || swe === '—';

    if (condenseEqual && swd === swe && swd !== '—') {
      const bw = 52;
      const bx = cx - bw / 2;
      const meta = GRADE_META[baseGradeKey(swd)];
      defs.push(
        `<clipPath id="${cid}"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="2.5"/></clipPath>`,
      );
      parts.push(
        `<g clip-path="url(#${cid})">` +
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" fill="${meta.bg}"/>` +
          `</g>` +
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="2.5" fill="none" stroke="#0B0D10" stroke-width="1.3"/>` +
          `<text x="${cx.toFixed(1)}" y="${(by + 12).toFixed(1)}" font-family="${sans}" font-size="9" font-weight="800" fill="${meta.fg}" text-anchor="middle">` +
          `<tspan font-family="${mono}" font-size="6.1" font-weight="800" opacity="0.92">DAILY </tspan>${xmlEsc(swd)}</text>`,
      );
    } else {
      const bw = 58;
      const halfW = bw / 2;
      const bx = cx - halfW;
      const wdFill =
        swd === '—' ? `url(#${patId})` : GRADE_META[baseGradeKey(swd)].bg;
      const wdFg = swd === '—' ? '#0F172A' : GRADE_META[baseGradeKey(swd)].fg;
      const weFill =
        swe === '—' ? `url(#${patId})` : GRADE_META[baseGradeKey(swe)].bg;
      const weFg = swe === '—' ? '#0F172A' : GRADE_META[baseGradeKey(swe)].fg;

      defs.push(
        `<clipPath id="${cid}"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="2.5"/></clipPath>`,
      );
      parts.push(
        `<g clip-path="url(#${cid})">` +
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${halfW}" height="${bh}" fill="${wdFill}"/>` +
          `<rect x="${cx.toFixed(1)}" y="${by.toFixed(1)}" width="${halfW}" height="${bh}" fill="${weFill}"/>` +
          `<line x1="${cx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(by + bh).toFixed(1)}" stroke="#0B0D10" stroke-width="1"/>` +
          `</g>` +
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="2.5" fill="none" stroke="#0B0D10" stroke-width="1.3"/>` +
          `<text x="${(cx - halfW / 2).toFixed(1)}" y="${(by + 12).toFixed(1)}" font-family="${sans}" font-size="9" font-weight="800" fill="${wdFg}" text-anchor="middle">` +
          `<tspan font-family="${mono}" font-size="6.2" opacity="0.9">WD </tspan>${xmlEsc(swd)}</text>` +
          `<text x="${(cx + halfW / 2).toFixed(1)}" y="${(by + 12).toFixed(1)}" font-family="${sans}" font-size="9" font-weight="800" fill="${weFg}" text-anchor="middle">` +
          `<tspan font-family="${mono}" font-size="6.2" opacity="0.9">WE </tspan>${xmlEsc(swe)}</text>`,
      );
    }

    const rDot = k === n - 1 ? 5.5 : 4.5;
    const dotStroke = isPartWeek ? '#475569' : '#0B0D10';
    const dotDash = isPartWeek ? ' stroke-dasharray="2.5,2"' : '';
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${y}" r="${rDot}" fill="#FFFFFF" stroke="${dotStroke}" stroke-width="2.2"${dotDash}/>`,
    );

    const lbl = ABBR[st.name] ?? st.name;
    const fw =
      k === n - 1 || (transferStems && transferStems[st.name]) ? '800' : '600';
    const lblFs = hasStems ? '10.2' : '9.2';
    const lblCol = isPartWeek ? '#475569' : '#0B0D10';
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${y + 19}" font-family="${sans}" font-size="${lblFs}" font-weight="${fw}" fill="${lblCol}" text-anchor="middle">${xmlEsc(lbl)}</text>`,
    );

    if (st.durMin > 0 && !hasStems) {
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${y + 29}" font-family="${mono}" font-size="8" font-weight="600" fill="#64748B" text-anchor="middle">${xmlEsc(fmtDur(st.durMin))}</text>`,
      );
    }

    if (transferStems && transferStems[st.name]) {
      const [tKind, tLbl] = transferStems[st.name];
      parts.push(
        `<line x1="${cx.toFixed(1)}" y1="${y + 25}" x2="${cx.toFixed(1)}" y2="${y + 39}" stroke="#005EA5" stroke-width="1.6" stroke-dasharray="2.5,2"/>`,
      );
      const boxW = 104;
      const tx = cx - boxW / 2;
      const ty = y + 39;
      parts.push(
        `<rect x="${tx.toFixed(1)}" y="${ty}" width="${boxW}" height="20" rx="2.5" fill="#EFF6FF" stroke="#005EA5" stroke-width="1.2"/>` +
          `<g transform="translate(${(tx + 5).toFixed(1)}, ${ty + 4}) scale(0.75)">${iconPaths(tKind, '#0039A6')}</g>` +
          `<text x="${(tx + 21).toFixed(1)}" y="${ty + 13.5}" font-family="${mono}" font-size="8.5" font-weight="800" fill="#0039A6">${xmlEsc(tLbl)}</text>`,
      );
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" class="svg-fluid" role="img" aria-label="Line frequency strip map">` +
    `<defs>${defs.join('')}</defs>${parts.join('')}</svg>`
  );
}

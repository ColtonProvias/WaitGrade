import {mod1440, roundTo} from '../core/headway.js';
import {gradeForHEff} from '../core/tiers.js';
import type {DistanceTier} from '../core/types.js';
import {GRADE_META, fmtHhmm, xmlEsc} from './tokens.js';

/** Rendering options for the 24-hour departure schedule SVG bar. */
export interface ScheduleBarOptions {
  color?: string;
  tier?: DistanceTier;
  uid?: string;
  width?: number;
}

/** Renders a 24-hour departure tick bar SVG highlighting wait grades and overnight gaps. */
export function riderScheduleBarSvg(
  departures: readonly number[],
  opts?: ScheduleBarOptions,
): string {
  const color = opts?.color ?? '#005EA5';
  const uid = (opts?.uid ?? 'sched').replace(/[^a-zA-Z0-9_-]/g, '_');
  const w = opts?.width ?? 520;
  const h = 62;
  const pl = 10;
  const pr = 10;
  const pw = w - pl - pr;
  const xm = (m: number) => pl + (m / 1440) * pw;

  const depSet = new Set<number>();
  for (const d of departures) {
    depSet.add(roundTo(mod1440(d), 2));
  }
  const deps = Array.from(depSet).sort((a, b) => a - b);

  if (deps.length === 0) {
    const patId = `nightShade_${uid}`;
    let hrs = '';
    for (let hr = 0; hr <= 24; hr += 3) {
      const xh = xm(hr * 60);
      const anc = hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle';
      hrs += `<text x="${xh.toFixed(1)}" y="54" font-size="8.5" font-weight="700" fill="#475569" text-anchor="${anc}" class="mono">${String(hr).padStart(2, '0')}:00</text>`;
    }
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="svg-fluid" role="img" aria-label="No trains scheduled over 24 hours">` +
      `<defs><pattern id="${patId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
      `<rect width="6" height="6" fill="#F1F5F9"/><line x1="0" y1="0" x2="0" y2="6" stroke="#CBD5E1" stroke-width="2"/>` +
      `</pattern></defs>` +
      `<rect x="${pl}" y="12" width="${pw}" height="28" fill="url(#${patId})" stroke="#0B0D10" stroke-width="1.6"/>` +
      `<rect x="${w / 2 - 44}" y="19" width="88" height="14" rx="0" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>` +
      `<text x="${w / 2}" y="28.5" font-size="7.2" font-weight="700" fill="#475569" text-anchor="middle" class="mono">NO TRAINS TODAY</text>` +
      `${hrs}</svg>`
    );
  }

  interface GapInfo {
    len: number;
    start: number;
    end: number;
    endIdx: number;
    wraps: boolean;
  }
  let best: GapInfo | null = null;
  const shadeRects: Array<[number, number]> = [];
  let pillCx = xm(150);

  if (deps.length >= 2) {
    best = {
      len: 1440 - deps[deps.length - 1] + deps[0],
      start: deps[deps.length - 1],
      end: deps[0],
      endIdx: 0,
      wraps: true,
    };
    for (let i = 0; i < deps.length - 1; i++) {
      const len = deps[i + 1] - deps[i];
      if (len > best.len) {
        best = {
          len,
          start: deps[i],
          end: deps[i + 1],
          endIdx: i + 1,
          wraps: false,
        };
      }
    }

    if (best.len >= 60) {
      if (!best.wraps) {
        const rx = xm(best.start);
        const rw = xm(best.end) - rx;
        shadeRects.push([rx, rw]);
        pillCx = rx + rw / 2;
      } else {
        const r1X = xm(best.start);
        const r1W = xm(1440) - xm(best.start);
        const r2X = xm(0);
        const r2W = xm(best.end) - xm(0);
        if (r1W > 1) {
          shadeRects.push([r1X, r1W]);
        }
        if (r2W > 1) {
          shadeRects.push([r2X, r2W]);
        }
        pillCx = r2W >= r1W ? r2X + r2W / 2 : r1X + r1W / 2;
      }
    }
  } else if (deps.length === 1) {
    const r1X = xm(0);
    const r1W = xm(deps[0]) - r1X;
    const r2X = xm(deps[0]);
    const r2W = xm(1440) - r2X;
    if (r1W > 1) {
      shadeRects.push([r1X, r1W]);
    }
    if (r2W > 1) {
      shadeRects.push([r2X, r2W]);
    }
    pillCx = r2W >= r1W ? r2X + r2W / 2 : r1X + r1W / 2;
  }

  const tickY1ByGrade: Record<'A' | 'B' | 'C' | 'D' | 'F', number> = {
    A: 13,
    B: 15,
    C: 18,
    D: 21,
    F: 25,
  };

  const ticks = deps
    .map((d, i) => {
      let effGap = 1440;
      if (deps.length >= 2) {
        const prevGap =
          i > 0
            ? deps[i] - deps[i - 1]
            : 1440 - deps[deps.length - 1] + deps[0];
        const nextGap =
          i < deps.length - 1
            ? deps[i + 1] - deps[i]
            : 1440 - deps[deps.length - 1] + deps[0];
        effGap =
          best && best.len >= 60 && i === best.endIdx ? nextGap : prevGap;
      }
      const grade = opts?.tier ? gradeForHEff(effGap, opts.tier) : null;
      const tickColor =
        grade === 'C' ? '#B47800' : grade ? GRADE_META[grade].bg : color;
      const tickY1 = grade ? tickY1ByGrade[grade] : 14;
      const title = grade
        ? `${fmtHhmm(d)} · ${Math.round(effGap)}m gap (Grade ${grade})`
        : fmtHhmm(d);
      const x = xm(d).toFixed(1);
      return `<line x1="${x}" y1="${tickY1}" x2="${x}" y2="38" stroke="${xmlEsc(tickColor)}" stroke-width="2.1"><title>${xmlEsc(title)}</title></line>`;
    })
    .join('');

  const patId = `nightShade_${uid}`;
  const shadesSvg = shadeRects
    .map(
      ([rx, rw]) =>
        `<rect x="${rx.toFixed(1)}" y="12" width="${rw.toFixed(1)}" height="28" fill="url(#${patId})"/>`,
    )
    .join('');

  const pillW = 56;
  pillCx = Math.max(
    pl + pillW / 2 + 4,
    Math.min(w - pr - pillW / 2 - 4, pillCx),
  );
  const pillSvg =
    shadeRects.length > 0
      ? `<rect x="${(pillCx - pillW / 2).toFixed(1)}" y="19" width="${pillW}" height="14" rx="0" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>` +
        `<text x="${pillCx.toFixed(1)}" y="28.5" font-size="7.2" font-weight="700" fill="#475569" text-anchor="middle" class="mono">NO TRAINS</text>`
      : '';

  let hrs = '';
  for (let hr = 0; hr <= 24; hr += 3) {
    const xh = xm(hr * 60);
    const anc = hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle';
    hrs += `<text x="${xh.toFixed(1)}" y="54" font-size="8.5" font-weight="700" fill="#475569" text-anchor="${anc}" class="mono">${String(hr).padStart(2, '0')}:00</text>`;
  }

  const ariaSummary =
    deps.length === 1
      ? `24-hour departure schedule: 1 departure at ${fmtHhmm(deps[0])}`
      : `24-hour departure schedule: ${deps.length} departures from ${fmtHhmm(deps[0])} to ${fmtHhmm(deps[deps.length - 1])}`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="svg-fluid" role="img" aria-label="${xmlEsc(ariaSummary)}">` +
    `<defs><pattern id="${patId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
    `<rect width="6" height="6" fill="#F1F5F9"/><line x1="0" y1="0" x2="0" y2="6" stroke="#CBD5E1" stroke-width="2"/>` +
    `</pattern></defs>` +
    `<rect x="${pl}" y="12" width="${pw}" height="28" fill="#FFFFFF" stroke="#0B0D10" stroke-width="1.6"/>` +
    `${shadesSvg}${ticks}${pillSvg}${hrs}</svg>`
  );
}

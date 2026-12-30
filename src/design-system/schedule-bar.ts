import {MINUTES_PER_DAY} from '../core/constants.js';
import {mod1440, roundTo} from '../core/headway.js';
import {gradeForHEff} from '../core/tiers.js';
import type {DistanceTier, ModeCode} from '../core/types.js';
import {formatMinutes} from '../core/units.js';
import {
  GRADE_META,
  fmtHhmm,
  modeNounsForModes,
  transitFirstLast,
  xmlEsc,
} from './tokens.js';

/** Rendering options for the 24-hour departure schedule SVG bar. */
export interface ScheduleBarOptions {
  /** Fallback hex stroke color for departure ticks when `tier` is omitted (default `#005EA5`). */
  color?: string;
  /** Optional distance tier used to color-code and height-scale each tick by headway grade. */
  tier?: DistanceTier;
  /** Optional transit modes represented on this bar (controls empty-gap label: trains/buses/ferries/departures). */
  modes?: readonly ModeCode[];
  /** Caller-supplied suffix for `<pattern>` IDs to avoid SVG DOM collisions (default `'sched'`). */
  uid?: string;
  /** Output SVG pixel width (default `520`). */
  width?: number;
  /** Omit SVG hour `<text>` labels when a responsive HTML axis renders below the chart. */
  hideAxis?: boolean;
}

const GRADE_TICK_TOP_Y: Record<'A' | 'B' | 'C' | 'D' | 'F', number> = {
  A: 11,
  B: 15,
  C: 20,
  D: 27,
  F: 33,
};

function renderNightShadePattern(patId: string): string {
  return (
    `<defs><pattern id="${patId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
    `<rect width="6" height="6" fill="var(--wg-none-bg, #F3F4F6)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--wg-none-border, #CFD4DC)" stroke-width="2"/>` +
    `</pattern></defs>`
  );
}

function renderHourAxisLabels(xm: (m: number) => number): string {
  let hrs = '';
  for (let hr = 0; hr <= 24; hr += 3) {
    const xh = xm(hr * 60);
    const anc = hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle';
    hrs += `<text x="${xh.toFixed(1)}" y="59" font-size="11" font-weight="700" fill="var(--ink-muted, #4B5563)" text-anchor="${anc}" class="mono">${String(hr).padStart(2, '0')}:00</text>`;
  }
  return hrs;
}

const OVERNIGHT_GAP_THRESHOLD_MIN = 60;

interface ScheduleGapSpan {
  len: number;
  start: number;
  end: number;
  endIdx: number;
  wraps: boolean;
}

interface ScheduleTick {
  minute: number;
  effGap: number;
}

interface ClassifiedSchedule {
  deps: number[];
  widestGap: ScheduleGapSpan | null;
  ticks: ScheduleTick[];
}

/**
 * Normalizes departures modulo 1440 (rounded to 0.01 min, deduplicated, sorted),
 * locates the widest inter-departure gap across midnight wrap, and assigns each tick
 * its effective spacing (`nextGap` on the first departure after a gap >= 60 min).
 */
export function classifyScheduleTicks(
  departures: readonly number[],
): ClassifiedSchedule {
  const depSet = new Set<number>();
  for (const d of departures) {
    depSet.add(roundTo(mod1440(d), 2));
  }
  const deps = Array.from(depSet).sort((a, b) => a - b);
  if (deps.length === 0) {
    return {deps: [], widestGap: null, ticks: []};
  }
  if (deps.length === 1) {
    return {
      deps,
      widestGap: null,
      ticks: [{minute: deps[0], effGap: MINUTES_PER_DAY}],
    };
  }

  const wrapGap = MINUTES_PER_DAY - deps[deps.length - 1] + deps[0];
  let widestGap: ScheduleGapSpan = {
    len: wrapGap,
    start: deps[deps.length - 1],
    end: deps[0],
    endIdx: 0,
    wraps: true,
  };
  for (let i = 0; i < deps.length - 1; i++) {
    const len = deps[i + 1] - deps[i];
    if (len > widestGap.len) {
      widestGap = {
        len,
        start: deps[i],
        end: deps[i + 1],
        endIdx: i + 1,
        wraps: false,
      };
    }
  }

  const ticks: ScheduleTick[] = deps.map((minute, i) => {
    const prevGap = i > 0 ? minute - deps[i - 1] : wrapGap;
    const nextGap = i < deps.length - 1 ? deps[i + 1] - minute : wrapGap;
    const effGap =
      widestGap.len >= OVERNIGHT_GAP_THRESHOLD_MIN && i === widestGap.endIdx
        ? nextGap
        : prevGap;
    return {minute, effGap};
  });

  return {deps, widestGap, ticks};
}

/**
 * Renders a standalone responsive SVG plotting 24-hour departures along `[00:00, 24:00]`.
 * Departures are wrapped modulo 1440, rounded to 0.01m, and deduplicated; gaps >= 60 minutes
 * in the widest overnight/off-peak span render hatched `NO TRAINS`/`NO BUSES`/`NO FERRIES`/`NO DEPARTURES` shading. When `opts.tier`
 * is provided, each tick is scaled and tinted by its wait grade (with grade C darkened for
 * contrast on white). An empty departure list produces a full-day `NO ... TODAY` bar.
 */
export function riderScheduleBarSvg(
  departures: readonly number[],
  opts?: ScheduleBarOptions,
): string {
  const color = opts?.color ?? '#005EA5';
  const uid = (opts?.uid ?? 'sched').replace(/[^a-zA-Z0-9_-]/g, '_');
  const w = opts?.width ?? 520;
  const hideAxis = opts?.hideAxis ?? false;
  const nouns = modeNounsForModes(opts?.modes ?? ['rail']);
  const noGapText = `NO ${nouns.pillUpper}`;
  const noTodayText = `NO ${nouns.pillUpper} TODAY`;
  const h = hideAxis ? 46 : 68;
  const pl = 10;
  const pr = 10;
  const pw = w - pl - pr;
  const xm = (m: number) => pl + (m / MINUTES_PER_DAY) * pw;

  const {
    deps,
    widestGap: best,
    ticks: classified,
  } = classifyScheduleTicks(departures);
  const patId = `nightShade_${uid}`;
  const shadeDefs = renderNightShadePattern(patId);
  const hrs = hideAxis ? '' : renderHourAxisLabels(xm);

  if (deps.length === 0) {
    const pillW = Math.max(122, noTodayText.length * 7.4 + 18);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="svg-fluid" role="img" aria-label="No ${xmlEsc(nouns.plural)} scheduled over 24 hours">` +
      shadeDefs +
      `<rect x="${pl}" y="10" width="${pw}" height="32" fill="url(#${patId})" stroke="var(--wg-rule, #374151)" stroke-width="1.6"/>` +
      `<rect x="${(w / 2 - pillW / 2).toFixed(1)}" y="17" width="${pillW.toFixed(1)}" height="18" rx="0" fill="var(--bg-card, #FFFFFF)" stroke="var(--wg-hairline, #D8DCE2)" stroke-width="0.9"/>` +
      `<text x="${w / 2}" y="29.5" font-size="10.5" font-weight="700" fill="var(--ink-muted, #4B5563)" text-anchor="middle" class="mono">${xmlEsc(noTodayText)}</text>` +
      `${hrs}</svg>`
    );
  }

  const shadeRects: Array<[number, number]> = [];
  let pillCx = xm(150);

  if (best && best.len >= OVERNIGHT_GAP_THRESHOLD_MIN) {
    if (!best.wraps) {
      const rx = xm(best.start);
      const rw = xm(best.end) - rx;
      shadeRects.push([rx, rw]);
      pillCx = rx + rw / 2;
    } else {
      const r1X = xm(best.start);
      const r1W = xm(MINUTES_PER_DAY) - xm(best.start);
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
  } else if (deps.length === 1) {
    const r1X = xm(0);
    const r1W = xm(deps[0]) - r1X;
    const r2X = xm(deps[0]);
    const r2W = xm(MINUTES_PER_DAY) - r2X;
    if (r1W > 1) {
      shadeRects.push([r1X, r1W]);
    }
    if (r2W > 1) {
      shadeRects.push([r2X, r2W]);
    }
    pillCx = r2W >= r1W ? r2X + r2W / 2 : r1X + r1W / 2;
  }

  const ticks = classified
    .map(({minute: d, effGap}) => {
      const grade = opts?.tier ? gradeForHEff(effGap, opts.tier) : null;
      const tickColor =
        grade === 'C'
          ? 'var(--wg-c-tick, #B47800)'
          : grade
            ? `var(--wg-${grade.toLowerCase()}-bg, ${GRADE_META[grade].bg})`
            : color;
      const tickY1 = grade ? GRADE_TICK_TOP_Y[grade] : 13;
      const title = grade
        ? `${fmtHhmm(d)} · ${formatMinutes(effGap, {integer: true})} gap (Grade ${grade})`
        : fmtHhmm(d);
      const x = xm(d).toFixed(1);
      return `<line x1="${x}" y1="${tickY1}" x2="${x}" y2="40" stroke="${xmlEsc(tickColor)}" stroke-width="2.1"><title>${xmlEsc(title)}</title></line>`;
    })
    .join('');

  const shadesSvg = shadeRects
    .map(
      ([rx, rw]) =>
        `<rect x="${rx.toFixed(1)}" y="10" width="${rw.toFixed(1)}" height="32" fill="url(#${patId})"/>`,
    )
    .join('');

  const pillW = Math.max(80, noGapText.length * 7.4 + 16);
  pillCx = Math.max(
    pl + pillW / 2 + 4,
    Math.min(w - pr - pillW / 2 - 4, pillCx),
  );
  const pillSvg =
    shadeRects.length > 0
      ? `<g class="sched-gap-pill">` +
        `<rect x="${(pillCx - pillW / 2).toFixed(1)}" y="17" width="${pillW.toFixed(1)}" height="18" rx="0" fill="var(--bg-card, #FFFFFF)" stroke="var(--wg-hairline, #D8DCE2)" stroke-width="0.9"/>` +
        `<text x="${pillCx.toFixed(1)}" y="29.5" font-size="10.5" font-weight="700" fill="var(--ink-muted, #4B5563)" text-anchor="middle" class="mono">${xmlEsc(noGapText)}</text>` +
        `</g>`
      : '';

  const span = transitFirstLast(deps);
  const ariaSummary =
    deps.length === 1 || !span
      ? `24-hour departure schedule: 1 departure at ${fmtHhmm(deps[0])}`
      : `24-hour departure schedule: ${deps.length} departures from ${span[0]} to ${span[1]}`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="svg-fluid" role="img" aria-label="${xmlEsc(ariaSummary)}">` +
    shadeDefs +
    `<rect x="${pl}" y="10" width="${pw}" height="32" fill="var(--bg-card, #FFFFFF)" stroke="var(--wg-rule, #374151)" stroke-width="1.6"/>` +
    `${shadesSvg}${ticks}${pillSvg}${hrs}</svg>`
  );
}

import {getDataRoot, getSiteIndex} from '../data/local.js';
import {createLocalWasmContext} from '../data/local-wasm.js';
import {resolveStationInIndex} from '../data/edge-aliases.js';
import {
  renderGradePairHtml,
  renderGradeTileHtml,
} from '../design-system/grade-tile.js';
import {riderScheduleBarSvg} from '../design-system/schedule-bar.js';
import {transitFirstLast} from '../design-system/tokens.js';
import {TIER_ORDER, TIER_THRESHOLDS} from '../core/tiers.js';
import type {TripSnapshot} from '../core/types.js';
import {formatCutoff, formatDuration, formatMinutes} from '../core/units.js';

/** Formats positive minutes as SI duration (`18 hr`, `17 hr 30 min`); returns `'—'` for `0`. */
export function fmtHm(mins: number): string {
  return formatDuration(Math.max(0, Math.round(mins)));
}

/** Formats effective headway minutes or `'0'` when null. */
export function fmtWait(h: number | null): string {
  return h === null ? '0' : formatMinutes(h);
}

/** Renders a mini A–F grade tile using the grade-tile primitive. */
export function miniGradeTile(grade: 'A' | 'B' | 'C' | 'D' | 'F'): string {
  return renderGradeTileHtml(grade, {size: 20});
}

/** Builds the distance-tier threshold table rows for `/methodology`. */
export function buildTierRows() {
  return TIER_ORDER.map((t) => {
    const s = TIER_THRESHOLDS[t];
    const b = s.bounds;
    const dist = Number.isFinite(s.maxKm)
      ? s.minKm === 0
        ? `< ${s.maxKm} km`
        : `${s.minKm}–${s.maxKm} km`
      : `> ${s.minKm} km`;
    return {
      name: t,
      dist,
      a: formatCutoff('≤', b[0][0]),
      b: formatCutoff('≤', b[1][0]),
      c: formatCutoff('≤', b[2][0]),
      d: formatCutoff('≤', b[3][0]),
      f: formatCutoff('>', b[3][0]),
    };
  });
}

function buildEvenVsBunchedSvgs() {
  const evenDeps = Array.from({length: 70}, (_, i) => 360 + 15 * i);
  const clustDeps = [
    ...Array.from({length: 30}, (_, i) => 360 + 6 * i),
    ...Array.from({length: 6}, (_, i) => 600 + 60 * i),
    ...Array.from({length: 30}, (_, i) => 960 + 6 * i),
    ...Array.from({length: 4}, (_, i) => 1200 + 60 * i),
  ];
  const svgW = 740;
  const xPos = (m: number) => 8 + ((m - 345) / (1410 - 345)) * (svgW - 16);

  const evenTicks = evenDeps
    .map(
      (m) =>
        `<line x1="${xPos(m).toFixed(1)}" y1="4" x2="${xPos(m).toFixed(1)}" y2="24" stroke="var(--wg-b-bg)" stroke-width="2.1"/>`,
    )
    .join('');
  const clustTicks = clustDeps
    .map(
      (m) =>
        `<line x1="${xPos(m).toFixed(1)}" y1="4" x2="${xPos(m).toFixed(1)}" y2="24" stroke="var(--wg-f-bg)" stroke-width="2.1"/>`,
    )
    .join('');

  const barEvenSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="28" viewBox="0 0 ${svgW} 28" class="svg-fluid" role="img" aria-label="70 trains evenly spaced every 15 minutes from 06:00 to 23:30">` +
    `<rect x="2" y="2" width="${svgW - 4}" height="24" rx="4" fill="var(--bg-subtle)" stroke="var(--border-light)" stroke-width="1.2"/>` +
    `${evenTicks}</svg>`;

  const barClustSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="28" viewBox="0 0 ${svgW} 28" class="svg-fluid" role="img" aria-label="70 trains bunched in rush hours with 60-minute midday and late-evening gaps">` +
    `<rect x="2" y="2" width="${svgW - 4}" height="24" rx="4" fill="var(--bg-subtle)" stroke="var(--border-light)" stroke-width="1.2"/>` +
    `<rect x="${xPos(600).toFixed(1)}" y="3" width="${(xPos(960) - xPos(600)).toFixed(1)}" height="22" fill="var(--wg-f-soft)"/>` +
    `<rect x="${xPos(1200).toFixed(1)}" y="3" width="${(xPos(1380) - xPos(1200)).toFixed(1)}" height="22" fill="var(--wg-f-soft)"/>` +
    `${clustTicks}</svg>`;

  return {barEvenSvg, barClustSvg};
}

function exampleRow(
  t: TripSnapshot,
  trip: string,
  meta: string,
  wait = `${fmtWait(t.combined.summary.weekdayHEff)} / ${fmtWait(t.combined.summary.weekendHEff)}`,
  condense = false,
) {
  return {
    href: `/trip/${t.originSlug}/${t.destSlug}`,
    trip,
    meta: `${Math.round(t.distanceKm)} km · ${meta}`,
    wait,
    badge: renderGradePairHtml({
      wd: t.combined.summary.weekdayGrade,
      we: t.combined.summary.weekendGrade,
      wd247: t.combined.summary.is247Weekday,
      we247: t.combined.summary.is247Weekend,
      size: 24,
      fixedWidth: true,
      ...(condense ? {condense: true} : {}),
    }),
  };
}

/** Hour ticks displayed beneath the BART active-service schedule bar. */
export const SCHED_AXIS_HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24] as const;

/** Axis tick labels displayed beneath the 70-train even vs. bunched SVG proof. */
export const PROOF_AXIS_LABELS: ReadonlyArray<{label: string; minor: boolean}> =
  [
    ['06:00', false],
    ['09:00', true],
    ['12:00', false],
    ['15:00', true],
    ['18:00', false],
    ['21:00', true],
    ['23:30', false],
  ].map(([label, minor]) => ({label: String(label), minor: Boolean(minor)}));

/** Evaluates all live trip snapshots and SVG proofs rendered on `/methodology`. */
export async function loadMethodologyData() {
  const siteIndex = getSiteIndex();
  const wasm = await createLocalWasmContext(getDataRoot());
  const isSynthetic = process.env.WAITGRADE_SNAPSHOT_MODE === 'synthetic';
  let cachedFallback: TripSnapshot | null | undefined;
  const resolveSyntheticFallback = (): TripSnapshot | null => {
    if (!isSynthetic) {
      return null;
    }
    if (cachedFallback !== undefined) {
      return cachedFallback;
    }
    const ft = siteIndex.featuredTrips?.[0];
    if (ft) {
      const evaluated = wasm.evaluateTrip(
        siteIndex,
        ft.originSlug,
        ft.destSlug,
      );
      if (evaluated) {
        cachedFallback = evaluated;
        return evaluated;
      }
    }
    const stations = siteIndex.stations ?? [];
    for (let i = 0; i < stations.length; i++) {
      for (let j = i + 1; j < stations.length; j++) {
        const evaluated = wasm.evaluateTrip(
          siteIndex,
          stations[i].slug,
          stations[j].slug,
        );
        if (evaluated) {
          cachedFallback = evaluated;
          return evaluated;
        }
      }
    }
    cachedFallback = null;
    return null;
  };
  const requireTrip = (origin: string, dest: string): TripSnapshot => {
    const originSlug = resolveStationInIndex(siteIndex, origin)?.slug ?? origin;
    const destSlug = resolveStationInIndex(siteIndex, dest)?.slug ?? dest;
    const trip =
      wasm.evaluateTrip(siteIndex, originSlug, destSlug) ??
      resolveSyntheticFallback();
    if (!trip) {
      throw new Error(
        `Missing trip evaluation ${origin} (${originSlug}) -> ${dest} (${destSlug})`,
      );
    }
    return trip;
  };

  const dalyTrip = requireTrip('ussfo-embr', 'ussfo-daly');
  const tokyoTrip = requireTrip('chzrh-hb', 'chbrn-brn');
  const mlbrEmbr = requireTrip('ussfo-mlbr', 'ussfo-embr');
  const nypPhl = requireTrip('usnyc-nyp', 'usphl-phl');
  const mlbrPalo = requireTrip('ussfo-mlbr', 'ussjc-pao');
  const mlbrBway = requireTrip('ussfo-mlbr', 'ussfo-bway');

  const wdDaly = dalyTrip.combined.weekday;
  const satDaly = dalyTrip.combined.saturday;
  const sunDaly = dalyTrip.combined.sunday;
  const spanDaly = transitFirstLast(wdDaly.departuresMod1440) ?? [
    '05:05',
    '01:10',
  ];
  const sunSpanDaly = transitFirstLast(sunDaly.departuresMod1440) ?? [
    '08:05',
    '01:10',
  ];
  const bartSchedSvg = riderScheduleBarSvg(wdDaly.departuresMod1440, {
    color: 'var(--wg-b-bg)',
    tier: dalyTrip.tier,
    uid: 'about_bart',
    hideAxis: true,
  });

  const {barEvenSvg, barClustSvg} = buildEvenVsBunchedSvgs();
  const examples = [
    exampleRow(
      tokyoTrip,
      'Zürich HB → Bern',
      'Inter-City',
      `${formatMinutes(tokyoTrip.combined.summary.weekdayHEff ?? 26, {approx: true, integer: true})} / ${formatMinutes(tokyoTrip.combined.summary.weekendHEff ?? 27, {approx: true, integer: true})}`,
      true,
    ),
    exampleRow(dalyTrip, 'Embarcadero → Daly City', 'Urban'),
    exampleRow(mlbrEmbr, 'Millbrae → SF Embarcadero', 'Regional'),
    exampleRow(nypPhl, 'NY Moynihan → Philadelphia', 'Inter-City'),
    exampleRow(mlbrPalo, 'Millbrae → Palo Alto', 'Regional'),
    exampleRow(
      mlbrBway,
      'Millbrae → Broadway*',
      'Urban',
      `0 Weekday / ${fmtWait(mlbrBway.combined.summary.weekendHEff)} Weekend`,
    ),
  ];

  return {
    feedCount: Object.keys(siteIndex.feedMeta ?? {}).length,
    dalyTrip,
    tokyoTrip,
    mlbrBway,
    tokyoHref: `/trip/${tokyoTrip.originSlug}/${tokyoTrip.destSlug}`,
    wdDaly,
    satDaly,
    sunDaly,
    spanDaly,
    sunSpanDaly,
    bartSchedSvg,
    barEvenSvg,
    barClustSvg,
    tierRows: buildTierRows(),
    examples,
  };
}

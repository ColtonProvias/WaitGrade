import type {
  DistanceTier,
  LineStripSnapshot,
  ModeCode,
  StationDestinationRow,
  StationHubSnapshot,
} from '../core/types.js';
import {renderBadgeSvg} from './badge.js';
import {iconPaths} from './icons.js';
import {waitgradeGlyphInner} from './logo.js';
import {timelineSvg, type TimelineStopInput} from './timeline.js';
import {GRADE_META, MODE_COLORS, fmtDur, fmtKm, xmlEsc} from './tokens.js';

const TIER_LABELS: Record<DistanceTier, string> = {
  Urban: 'Urban < 20 km',
  Regional: 'Regional 20–100 km',
  'Inter-City': 'Inter-City 100–550 km',
  'Long-Distance': 'Long-Distance > 550 km',
};

/** Print Signage Studio poster template identifier. */
export type StudioTabId = '01A' | '01B' | '02' | '03' | '04';
/** Supported physical paper or signage strip format identifier. */
export type StudioPaperId =
  'a4' | 'letter' | 'a3' | 'tabloid' | 'strip-mm' | 'strip-in';

/** Physical dimensions and SVG viewBox size for a print paper format. */
export interface PaperSpec {
  id: StudioPaperId;
  label: string;
  cssWidth: string;
  cssHeight: string;
  vbW: number;
  vbH: number;
}

/** Physical print specifications keyed by StudioPaperId. */
export const PAPER_SPECS: Record<StudioPaperId, PaperSpec> = {
  a4: {
    id: 'a4',
    label: 'A4 Portrait (210 × 297 mm)',
    cssWidth: '210mm',
    cssHeight: '297mm',
    vbW: 794,
    vbH: 1123,
  },
  letter: {
    id: 'letter',
    label: 'US Letter (8.5 × 11 in)',
    cssWidth: '8.5in',
    cssHeight: '11in',
    vbW: 816,
    vbH: 1056,
  },
  a3: {
    id: 'a3',
    label: 'A3 Landscape (420 × 297 mm)',
    cssWidth: '420mm',
    cssHeight: '297mm',
    vbW: 1587,
    vbH: 1123,
  },
  tabloid: {
    id: 'tabloid',
    label: 'US Tabloid (17 × 11 in)',
    cssWidth: '17in',
    cssHeight: '11in',
    vbW: 1632,
    vbH: 1056,
  },
  'strip-mm': {
    id: 'strip-mm',
    label: 'Metric Strip (900 × 84 mm)',
    cssWidth: '900mm',
    cssHeight: '84mm',
    vbW: 1080,
    vbH: 102,
  },
  'strip-in': {
    id: 'strip-in',
    label: 'US Strip (36 × 3.25 in)',
    cssWidth: '36in',
    cssHeight: '3.25in',
    vbW: 1080,
    vbH: 98,
  },
};

/** Input configuration for generating a standalone vector Print Studio poster SVG. */
export interface PosterSvgOptions {
  tab: StudioTabId;
  paper: StudioPaperId;
  station: StationHubSnapshot;
  lineStrip?: LineStripSnapshot;
  condense: boolean;
  strip6Up?: boolean;
}

const SANS = 'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
const MONO = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

/** Computes the maximum destination rows per group section on a portrait poster. */
export function maxRowsPerPosterGroup(groupCount: number): number {
  return groupCount <= 1
    ? 14
    : groupCount === 2
      ? 6
      : Math.max(4, Math.floor(13 / groupCount));
}

/** Groups station destinations by physical platform, track, or distance tier for Tab 01B. */
export function groupDestinationsForTrackView(
  station: StationHubSnapshot,
): Array<{groupLabel: string; mode: ModeCode; rows: StationDestinationRow[]}> {
  if (station.slug === 'millbrae') {
    const caltrain = station.destinations.filter(
      (d) => d.operatorSlug === 'caltrain',
    );
    const bart = station.destinations.filter((d) => d.operatorSlug === 'bart');
    const out: Array<{
      groupLabel: string;
      mode: ModeCode;
      rows: StationDestinationRow[];
    }> = [];
    if (caltrain.length > 0) {
      out.push({
        groupLabel: 'TRACKS 1–2 · CALTRAIN PLATFORM',
        mode: 'RAIL',
        rows: caltrain,
      });
    }
    if (bart.length > 0) {
      out.push({
        groupLabel: 'TRACKS 3–5 · BART CONCOURSE',
        mode: 'METRO',
        rows: bart,
      });
    }
    return out;
  }
  if (station.slug === 'san-jose-diridon') {
    const ct = station.destinations.filter(
      (d) => d.operatorSlug === 'caltrain',
    );
    const rail = station.destinations.filter(
      (d) => d.operatorSlug === 'amtrak' || d.operatorSlug === 'ace',
    );
    const vta = station.destinations.filter((d) => d.operatorSlug === 'vta');
    const out: Array<{
      groupLabel: string;
      mode: ModeCode;
      rows: StationDestinationRow[];
    }> = [];
    if (ct.length > 0) {
      out.push({
        groupLabel: 'TRACKS 1–4 · CALTRAIN ELECTRIFIED',
        mode: 'RAIL',
        rows: ct,
      });
    }
    if (rail.length > 0) {
      out.push({
        groupLabel: 'TRACKS 5–8 · REGIONAL RAIL & AMTRAK',
        mode: 'RAIL',
        rows: rail,
      });
    }
    if (vta.length > 0) {
      out.push({
        groupLabel: 'STREET LEVEL · VTA LIGHT RAIL & RAPID',
        mode: 'LRT',
        rows: vta,
      });
    }
    return out;
  }
  if (station.slug === 'shin-osaka') {
    const hsr = station.destinations.filter((d) => d.mode === 'HSR');
    const jr = station.destinations.filter((d) => d.mode === 'RAIL');
    const metro = station.destinations.filter((d) => d.mode === 'METRO');
    const out: Array<{
      groupLabel: string;
      mode: ModeCode;
      rows: StationDestinationRow[];
    }> = [];
    if (hsr.length > 0) {
      out.push({
        groupLabel: 'TRACKS 20–27 · SHINKANSEN HIGH-SPEED',
        mode: 'HSR',
        rows: hsr,
      });
    }
    if (jr.length > 0) {
      out.push({
        groupLabel: 'TRACKS 3–10 · JR WEST CONVENTIONAL',
        mode: 'RAIL',
        rows: jr,
      });
    }
    if (metro.length > 0) {
      out.push({
        groupLabel: 'SUBWAY CONCOURSE · OSAKA METRO',
        mode: 'METRO',
        rows: metro,
      });
    }
    return out;
  }

  const tierOrder: DistanceTier[] = [
    'Urban',
    'Regional',
    'Inter-City',
    'Long-Distance',
  ];
  const groups: Array<{
    groupLabel: string;
    mode: ModeCode;
    rows: StationDestinationRow[];
  }> = [];
  for (const tier of tierOrder) {
    const rows = station.destinations.filter((d) => d.tier === tier);
    if (rows.length > 0) {
      groups.push({
        groupLabel: `${TIER_LABELS[tier].toUpperCase()} CORRIDORS`,
        mode: rows[0].mode,
        rows,
      });
    }
  }
  return groups;
}

/** Groups station destinations by transit operator for Tab 01A posters. */
export function groupDestinationsForServiceView(
  station: StationHubSnapshot,
): Array<{groupLabel: string; mode: ModeCode; rows: StationDestinationRow[]}> {
  const byOp = new Map<
    string,
    {mode: ModeCode; rows: StationDestinationRow[]}
  >();
  for (const d of station.destinations) {
    const key = d.operator;
    const entry = byOp.get(key);
    if (entry) {
      entry.rows.push(d);
    } else {
      byOp.set(key, {mode: d.mode, rows: [d]});
    }
  }
  return Array.from(byOp.entries()).map(([op, info]) => ({
    groupLabel: `${op.toUpperCase()} SERVICES`,
    mode: info.mode,
    rows: info.rows,
  }));
}

function renderSvgFooter(
  x: number,
  y: number,
  w: number,
  dateNote: string,
  uid: string,
): string {
  const grades = ['A', 'B', 'C', 'D', 'F'] as const;
  const h = 58;
  const patId = `ftrHatch_${uid}`;
  const parts: string[] = [];

  parts.push(
    `<defs><pattern id="${patId}" width="5" height="5" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
      `<rect width="5" height="5" fill="#F1F5F9"/><line x1="0" y1="0" x2="0" y2="5" stroke="#CBD5E1" stroke-width="1.8"/>` +
      `</pattern></defs>`,
  );
  parts.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#F8FAFC"/>`,
  );
  parts.push(
    `<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y}" stroke="#0B0D10" stroke-width="1.8"/>`,
  );

  let cx = x + 20;
  const cy = y + 14;
  for (const g of grades) {
    const m = GRADE_META[g];
    parts.push(
      `<rect x="${cx}" y="${cy}" width="14" height="14" rx="2" fill="${m.bg}" stroke="#0B0D10" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${cx + 7}" y="${cy + 10.5}" font-family="${SANS}" font-size="9.5" font-weight="800" fill="${m.fg}" text-anchor="middle">${g}</text>`,
    );
    parts.push(
      `<text x="${cx + 20}" y="${cy + 10.5}" font-family="${SANS}" font-size="10.5" font-weight="700" fill="#0B0D10">${xmlEsc(m.word)}</text>`,
    );
    cx += g === 'D' ? 105 : 74;
  }

  parts.push(
    `<rect x="${cx}" y="${cy}" width="14" height="14" rx="2" fill="url(#${patId})" stroke="#0B0D10" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="${cx + 7}" y="${cy + 10.5}" font-family="${SANS}" font-size="9.5" font-weight="800" fill="#0F172A" text-anchor="middle">—</text>`,
  );
  parts.push(
    `<text x="${cx + 20}" y="${cy + 10.5}" font-family="${SANS}" font-size="10.5" font-weight="700" fill="#0B0D10">No service</text>`,
  );

  parts.push(
    `<text x="${x + w - 20}" y="${cy + 10.5}" font-family="${MONO}" font-size="9.5" font-weight="700" fill="#475569" text-anchor="end">WAITGRADE.ORG · SPEC 0.1</text>`,
  );
  parts.push(
    `<text x="${x + 20}" y="${y + 44}" font-family="${SANS}" font-size="10" fill="#475569">` +
      `${xmlEsc('Grades measure typical wait convenience across the day, scaled for trip distance · WD = Weekday · WE = Weekend · DAILY = Same both' + (dateNote ? ` · ${dateNote}` : ''))}` +
      `</text>`,
  );

  return parts.join('');
}

function renderPortraitSheetSvg(
  opts: PosterSvgOptions,
  spec: PaperSpec,
  groups: Array<{
    groupLabel: string;
    mode: ModeCode;
    rows: StationDestinationRow[];
  }>,
): string {
  const {vbW: w, vbH: h} = spec;
  const headerH = 92;
  const footerH = 58;
  const dateNote = Object.entries(opts.station.sampleDates)
    .map(([k, v]) => `${k} ${v}`)
    .slice(0, 2)
    .join(' · ');

  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF"/>`);

  // Black header bar
  parts.push(
    `<rect x="0" y="0" width="${w}" height="${headerH}" fill="#0B0D10"/>`,
  );
  parts.push(
    `<rect x="0" y="${headerH - 4}" width="${w}" height="4" fill="#E5A000"/>`,
  );
  parts.push(waitgradeGlyphInner(38, 28, 25, true));
  parts.push(
    `<text x="80" y="34" font-family="${MONO}" font-size="10.5" font-weight="700" fill="#E5A000" letter-spacing="1.2">${opts.tab === '01B' ? 'WAITGRADE · PLATFORM & TRACK GUIDE' : 'WAITGRADE · STATION SERVICE GUIDE'}</text>`,
  );
  parts.push(
    `<text x="80" y="64" font-family="${SANS}" font-size="27" font-weight="800" fill="#FFFFFF">${xmlEsc(opts.station.name)}</text>`,
  );
  parts.push(
    `<text x="${w - 28}" y="58" font-family="${SANS}" font-size="11.5" font-weight="600" fill="#CBD5E1" text-anchor="end">${xmlEsc(opts.station.location)}</text>`,
  );

  let curY = headerH + 22;
  let badgeCounter = 0;

  for (const grp of groups) {
    if (curY > h - footerH - 76) {
      break;
    }
    const modeBg = MODE_COLORS[grp.mode] ?? '#334155';
    parts.push(
      `<rect x="28" y="${curY}" width="${w - 56}" height="26" rx="4" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="1"/>`,
    );
    parts.push(
      `<rect x="34" y="${curY + 4}" width="18" height="18" rx="3" fill="${modeBg}"/>`,
    );
    parts.push(
      `<g transform="translate(36.5, ${curY + 6.5}) scale(0.8)">${iconPaths(grp.mode, '#FFFFFF')}</g>`,
    );
    parts.push(
      `<text x="60" y="${curY + 17}" font-family="${MONO}" font-size="10.5" font-weight="800" fill="#0B0D10">${xmlEsc(grp.groupLabel)}</text>`,
    );
    curY += 34;

    for (const row of grp.rows.slice(0, maxRowsPerPosterGroup(groups.length))) {
      if (curY > h - footerH - 46) {
        break;
      }
      const badgeStr = renderBadgeSvg({
        wd: row.wdGrade,
        we: row.weGrade,
        size: 'standard',
        lockup: 'right',
        condense: opts.condense,
        width: 'fixed',
        uid: `p_${opts.tab}_${badgeCounter++}`,
      });
      parts.push(
        `<line x1="28" y1="${curY + 38}" x2="${w - 28}" y2="${curY + 38}" stroke="#E2E8F0" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="34" y="${curY + 17}" font-family="${SANS}" font-size="14" font-weight="800" fill="#0B0D10">${xmlEsc(row.destName)}</text>`,
      );
      const subText = `${row.operator}${row.routeLabel ? ` · ${row.routeLabel}` : ''} · ${fmtDur(row.durMin)} (${fmtKm(row.distanceKm)}, ${row.tier})`;
      parts.push(
        `<text x="34" y="${curY + 32}" font-family="${MONO}" font-size="10" fill="#475569">${xmlEsc(subText)}</text>`,
      );
      const waitText = `${row.wdHEff !== null ? `WD ~${row.wdHEff.toFixed(0)}m` : 'WD —'} · ${row.weHEff !== null ? `WE ~${row.weHEff.toFixed(0)}m` : 'WE —'}`;
      parts.push(
        `<text x="${w - 190}" y="${curY + 23}" font-family="${MONO}" font-size="10.5" font-weight="700" fill="#334155" text-anchor="end">${xmlEsc(waitText)}</text>`,
      );
      // Embed badge inline at right edge
      parts.push(
        `<g transform="translate(${w - 178}, ${curY + 5})">${badgeStr}</g>`,
      );
      curY += 42;
    }
    curY += 10;
  }

  parts.push(renderSvgFooter(0, h - footerH, w, dateNote, `ftr_${opts.tab}`));

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.cssWidth}" height="${spec.cssHeight}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${xmlEsc(opts.station.name)} WaitGrade Poster">` +
    `<title>${xmlEsc(opts.station.name)} WaitGrade Poster</title>${parts.join('')}</svg>`
  );
}

function renderLandscapeBoardSvg(
  opts: PosterSvgOptions,
  spec: PaperSpec,
): string {
  const {vbW: w, vbH: h} = spec;
  const headerH = 98;
  const footerH = 58;
  const dateNote = Object.entries(opts.station.sampleDates)
    .map(([k, v]) => `${k} ${v}`)
    .slice(0, 3)
    .join(' · ');

  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF"/>`);
  parts.push(
    `<rect x="0" y="0" width="${w}" height="${headerH}" fill="#0B0D10"/>`,
  );
  parts.push(
    `<rect x="0" y="${headerH - 4}" width="${w}" height="4" fill="#E5A000"/>`,
  );
  parts.push(waitgradeGlyphInner(42, 34, 26, true));
  parts.push(
    `<text x="92" y="36" font-family="${MONO}" font-size="12" font-weight="700" fill="#E5A000" letter-spacing="1.4">WAITGRADE · STATION-WIDE BOARD</text>`,
  );
  parts.push(
    `<text x="92" y="72" font-family="${SANS}" font-size="34" font-weight="800" fill="#FFFFFF">${xmlEsc(opts.station.name)}</text>`,
  );
  parts.push(
    `<text x="${w - 34}" y="62" font-family="${SANS}" font-size="14" font-weight="600" fill="#CBD5E1" text-anchor="end">${xmlEsc(opts.station.location)}</text>`,
  );

  // Best-by-tier cards strip
  const tiers: DistanceTier[] = [
    'Urban',
    'Regional',
    'Inter-City',
    'Long-Distance',
  ];
  const cardW = (w - 68 - 36) / 4;
  let badgeCounter = 0;

  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    const x = 34 + i * (cardW + 12);
    const y = headerH + 22;
    const win = opts.station.bestByTier[tier];
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${y}" width="${cardW.toFixed(1)}" height="74" rx="6" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.2"/>`,
    );
    parts.push(
      `<text x="${(x + 14).toFixed(1)}" y="${y + 22}" font-family="${MONO}" font-size="10.5" font-weight="800" fill="#475569">${xmlEsc(tier.toUpperCase())} (${xmlEsc(TIER_LABELS[tier])})</text>`,
    );
    if (win) {
      parts.push(
        `<text x="${(x + 14).toFixed(1)}" y="${y + 44}" font-family="${SANS}" font-size="15" font-weight="800" fill="#0B0D10">${xmlEsc(win.destination)}</text>`,
      );
      parts.push(
        `<text x="${(x + 14).toFixed(1)}" y="${y + 62}" font-family="${MONO}" font-size="10" fill="#64748B">${xmlEsc(win.route)}</text>`,
      );
      const b = renderBadgeSvg({
        wd: win.wdGrade,
        we: win.weGrade,
        size: 'compact',
        lockup: 'right',
        condense: opts.condense,
        uid: `lbest_${badgeCounter++}`,
      });
      parts.push(
        `<g transform="translate(${(x + cardW - 134).toFixed(1)}, ${y + 26})">${b}</g>`,
      );
    } else {
      parts.push(
        `<text x="${(x + 14).toFixed(1)}" y="${y + 48}" font-family="${SANS}" font-size="13" fill="#94A3B8">No scheduled destinations in tier</text>`,
      );
    }
  }

  // Two-column destination grid
  const startY = headerH + 118;
  const colW = (w - 68 - 28) / 2;
  const boardRows = opts.station.destinations.slice(0, 12);
  const half = Math.ceil(boardRows.length / 2);
  const cols = [boardRows.slice(0, half), boardRows.slice(half)];

  for (let c = 0; c < cols.length; c++) {
    const colX = 34 + c * (colW + 28);
    let ry = startY;
    for (const row of cols[c]) {
      if (ry > h - footerH - 180) {
        break;
      }
      parts.push(
        `<rect x="${colX.toFixed(1)}" y="${ry}" width="${colW.toFixed(1)}" height="54" rx="5" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.2"/>`,
      );
      parts.push(
        `<text x="${(colX + 14).toFixed(1)}" y="${ry + 23}" font-family="${SANS}" font-size="15" font-weight="800" fill="#0B0D10">${xmlEsc(row.destName)}</text>`,
      );
      const metaLine = `${row.operator} · ${fmtDur(row.durMin)} · ${fmtKm(row.distanceKm)} (${row.tier})`;
      parts.push(
        `<text x="${(colX + 14).toFixed(1)}" y="${ry + 42}" font-family="${MONO}" font-size="10.5" fill="#475569">${xmlEsc(metaLine)}</text>`,
      );
      const b = renderBadgeSvg({
        wd: row.wdGrade,
        we: row.weGrade,
        size: 'standard',
        lockup: 'right',
        condense: opts.condense,
        uid: `lrow_${badgeCounter++}`,
      });
      parts.push(
        `<g transform="translate(${(colX + colW - 158).toFixed(1)}, ${ry + 13})">${b}</g>`,
      );
      ry += 62;
    }
  }

  // Embed line timeline at bottom above footer if present
  if (opts.lineStrip && opts.lineStrip.stations.length > 1) {
    const tlStops: TimelineStopInput[] = opts.lineStrip.stations.map((s) => ({
      name: s.name,
      km: s.distKm,
      durMin: s.medDurFromStartMin,
      wdGrade: s.weekdayGrade,
      weGrade: s.weekendGrade,
      isMajor: s.isMajor,
      transfers: s.transfers,
    }));
    const tl = timelineSvg(tlStops, {
      width: w - 68,
      condenseEqual: opts.condense,
      uid: `l_tl_${opts.station.slug}`,
    });
    const tlY = h - footerH - 116;
    parts.push(
      `<rect x="34" y="${tlY - 28}" width="${w - 68}" height="106" rx="6" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="48" y="${tlY - 10}" font-family="${MONO}" font-size="10.5" font-weight="800" fill="#0B0D10">${xmlEsc(opts.lineStrip.name.toUpperCase())} · CORRIDOR TIMELINE</text>`,
    );
    parts.push(`<g transform="translate(34, ${tlY})">${tl}</g>`);
  }

  parts.push(renderSvgFooter(0, h - footerH, w, dateNote, 'l_ftr'));

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.cssWidth}" height="${spec.cssHeight}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${xmlEsc(opts.station.name)} Station Board">` +
    `<title>${xmlEsc(opts.station.name)} Station Board</title>${parts.join('')}</svg>`
  );
}

function renderSlimStripSvg(opts: PosterSvgOptions, spec: PaperSpec): string {
  const {vbW: w, vbH: h} = spec;
  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF"/>`);

  const tlStops: TimelineStopInput[] =
    opts.lineStrip && opts.lineStrip.stations.length > 0
      ? opts.lineStrip.stations.map((s) => ({
          name: s.name,
          km: s.distKm,
          durMin: s.medDurFromStartMin,
          wdGrade: s.weekdayGrade,
          weGrade: s.weekendGrade,
          isMajor: s.isMajor,
          transfers: s.transfers,
        }))
      : opts.station.destinations.slice(0, 8).map((d, i) => ({
          name: d.destName,
          km: d.distanceKm,
          durMin: d.durMin ?? (i + 1) * 8,
          wdGrade: d.wdGrade,
          weGrade: d.weGrade,
          isMajor: true,
        }));

  const tl = timelineSvg(tlStops, {
    width: w - 280,
    slim: true,
    condenseEqual: opts.condense,
    uid: 'slim_tl',
  });

  if (opts.strip6Up && (opts.paper === 'a4' || opts.paper === 'letter')) {
    const stripH = Math.floor((h - 80) / 6);
    for (let idx = 0; idx < 6; idx++) {
      const sy = 40 + idx * stripH;
      const stripTl = timelineSvg(tlStops, {
        width: w - 220,
        slim: true,
        condenseEqual: opts.condense,
        uid: `strip6_${idx}`,
      });
      parts.push(
        `<rect x="24" y="${sy + 4}" width="${w - 48}" height="${stripH - 12}" fill="#FFFFFF" stroke="#94A3B8" stroke-dasharray="4,4" stroke-width="0.9"/>`,
      );
      parts.push(
        `<rect x="24" y="${sy + 4}" width="170" height="${stripH - 12}" fill="#0B0D10"/>`,
      );
      parts.push(waitgradeGlyphInner(20, 34, sy + 14, true));
      parts.push(
        `<text x="62" y="${sy + 26}" font-family="${MONO}" font-size="8.5" font-weight="800" fill="#E5A000">CORRIDOR STRIP</text>`,
      );
      parts.push(
        `<text x="62" y="${sy + 42}" font-family="${SANS}" font-size="11.5" font-weight="800" fill="#FFFFFF">${xmlEsc(opts.station.name)}</text>`,
      );
      parts.push(
        `<g transform="translate(196, ${sy + Math.max(4, Math.floor((stripH - 76) / 2))})">${stripTl}</g>`,
      );
    }
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.cssWidth}" height="${spec.cssHeight}" viewBox="0 0 ${w} ${h}" role="img" aria-label="WaitGrade 6-Up Platform Strips">` +
      `<title>WaitGrade 6-Up Platform Strips</title>${parts.join('')}</svg>`
    );
  }

  parts.push(`<rect x="0" y="0" width="265" height="${h}" fill="#0B0D10"/>`);
  parts.push(`<rect x="265" y="0" width="4" height="${h}" fill="#E5A000"/>`);
  parts.push(waitgradeGlyphInner(30, 18, 22, true));
  parts.push(
    `<text x="58" y="34" font-family="${MONO}" font-size="9.5" font-weight="800" fill="#E5A000">WAITGRADE CORRIDOR STRIP</text>`,
  );
  parts.push(
    `<text x="58" y="56" font-family="${SANS}" font-size="17" font-weight="800" fill="#FFFFFF">${xmlEsc(opts.lineStrip ? opts.lineStrip.agencyName : opts.station.name)}</text>`,
  );
  parts.push(
    `<text x="58" y="75" font-family="${MONO}" font-size="9.5" fill="#CBD5E1">${xmlEsc(opts.lineStrip ? opts.lineStrip.name.slice(0, 28) : opts.station.location.slice(0, 28))}</text>`,
  );
  parts.push(
    `<g transform="translate(274, ${Math.max(4, Math.floor((h - 64) / 2))})">${tl}</g>`,
  );

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.cssWidth}" height="${spec.cssHeight}" viewBox="0 0 ${w} ${h}" role="img" aria-label="WaitGrade Slim Corridor Strip">` +
    `<title>WaitGrade Slim Corridor Strip</title>${parts.join('')}</svg>`
  );
}

function renderDarkLedSvg(opts: PosterSvgOptions, spec: PaperSpec): string {
  const {vbW: w, vbH: h} = spec;
  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF"/>`);

  // Dark PID panel
  const px = 34;
  const py = 36;
  const pw = w - 68;
  parts.push(
    `<rect x="${px}" y="${py}" width="${pw}" height="520" rx="8" fill="#0B0D10"/>`,
  );
  parts.push(waitgradeGlyphInner(34, px + 24, py + 22, true));
  parts.push(
    `<text x="${px + 72}" y="${py + 34}" font-family="${MONO}" font-size="10.5" font-weight="800" fill="#E5A000" letter-spacing="1.2">DARK OLED / LED CONCOURSE DISPLAY</text>`,
  );
  parts.push(
    `<text x="${px + 72}" y="${py + 56}" font-family="${SANS}" font-size="20" font-weight="800" fill="#FFFFFF">${xmlEsc(opts.station.name)} Departures</text>`,
  );

  let ry = py + 84;
  let badgeCounter = 0;
  for (const row of opts.station.destinations.slice(0, 6)) {
    parts.push(
      `<line x1="${px + 24}" y1="${ry + 56}" x2="${px + pw - 24}" y2="${ry + 56}" stroke="#1E293B" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${px + 24}" y="${ry + 25}" font-family="${SANS}" font-size="16" font-weight="800" fill="#FFFFFF">${xmlEsc(row.destName)}</text>`,
    );
    parts.push(
      `<text x="${px + 24}" y="${ry + 44}" font-family="${MONO}" font-size="11" fill="#94A3B8">${xmlEsc(`${row.operator} · ${fmtDur(row.durMin)} · ${fmtKm(row.distanceKm)}`)}</text>`,
    );
    const darkBadge = renderBadgeSvg({
      wd: row.wdGrade,
      we: row.weGrade,
      size: 'standard',
      lockup: 'right',
      surface: 'dark',
      condense: opts.condense,
      uid: `d_led_${badgeCounter++}`,
    });
    parts.push(
      `<g transform="translate(${px + pw - 168}, ${ry + 14})">${darkBadge}</g>`,
    );
    ry += 68;
  }

  // Agency brand color drop-ins
  const sy = py + 556;
  parts.push(
    `<text x="${px}" y="${sy}" font-family="${SANS}" font-size="16" font-weight="800" fill="#0B0D10">Agency Brand-Color Interoperability Swatches</text>`,
  );
  const swatches: Array<{bg: string; label: string; wd: string; we: string}> = [
    {bg: '#C41E22', label: 'TTC / Red Line Sign', wd: 'A', we: 'B'},
    {bg: '#007A3D', label: 'Metro Green Header', wd: 'B', we: 'C'},
    {bg: '#E5A000', label: 'Amber Express Banner', wd: 'A', we: 'A'},
    {bg: '#005EA5', label: 'Regional Blue Wayfinding', wd: 'C', we: 'D'},
  ];
  const swW = (pw - 36) / 2;
  for (let i = 0; i < swatches.length; i++) {
    const sw = swatches[i];
    const sx = px + (i % 2) * (swW + 36);
    const rowY = sy + 22 + Math.floor(i / 2) * 96;
    parts.push(
      `<rect x="${sx}" y="${rowY}" width="${swW}" height="78" rx="6" fill="${sw.bg}"/>`,
    );
    parts.push(
      `<text x="${sx + 18}" y="${rowY + 36}" font-family="${SANS}" font-size="14" font-weight="800" fill="${sw.bg === '#E5A000' ? '#0B0D10' : '#FFFFFF'}">${xmlEsc(sw.label)}</text>`,
    );
    parts.push(
      `<text x="${sx + 18}" y="${rowY + 56}" font-family="${MONO}" font-size="10.5" fill="${sw.bg === '#E5A000' ? '#1E293B' : '#E2E8F0'}">Isolated with 1.5px keyline</text>`,
    );
    const b = renderBadgeSvg({
      wd: sw.wd,
      we: sw.we,
      size: 'compact',
      lockup: 'right',
      condense: opts.condense,
      uid: `sw_${i}`,
    });
    parts.push(
      `<g transform="translate(${sx + swW - 140}, ${rowY + 28})">${b}</g>`,
    );
  }

  parts.push(
    renderSvgFooter(0, h - 58, w, 'LED & Agency Brand Surface Test', 'd_ftr'),
  );

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.cssWidth}" height="${spec.cssHeight}" viewBox="0 0 ${w} ${h}" role="img" aria-label="WaitGrade Dark LED and Brand Interop">` +
    `<title>WaitGrade Dark LED and Brand Interop</title>${parts.join('')}</svg>`
  );
}

/** Renders a standalone vector SVG print poster for the requested Studio template and paper size. */
export function renderPosterSvg(opts: PosterSvgOptions): string {
  const spec = PAPER_SPECS[opts.paper];
  if (opts.tab === '01A') {
    return renderPortraitSheetSvg(
      opts,
      spec,
      groupDestinationsForServiceView(opts.station),
    );
  }
  if (opts.tab === '01B') {
    return renderPortraitSheetSvg(
      opts,
      spec,
      groupDestinationsForTrackView(opts.station),
    );
  }
  if (opts.tab === '02') {
    return renderLandscapeBoardSvg(opts, spec);
  }
  if (opts.tab === '03') {
    return renderSlimStripSvg(opts, spec);
  }
  return renderDarkLedSvg(opts, spec);
}

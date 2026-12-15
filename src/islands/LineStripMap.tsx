import {Fragment} from 'preact';
import {useMemo, useState} from 'preact/hooks';
import {INTERPRETATION_BOUNDARY_SENTENCE} from '../core/civic.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {buildLineStopsCsv, triggerFileDownload} from '../core/export.js';
import {
  type LineViewFilter,
  selectVisibleLineStops,
} from '../core/scorecard.js';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {
  CivicSubmissionLink,
  DisplayGrade,
  LineReportSnapshot,
  LineStopGradeRow,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {
  GRADE_META,
  baseGradeKey,
  formatAvgWaitCue,
} from '../design-system/tokens.js';
import {ShareEmbedDrawer} from './ShareEmbedDrawer.tsx';

/** Props for rendering a branded line bullet or pill badge inside Astro routes. */
export interface LineMarkBadgeProps {
  /** Short route code or name rendered inside the badge. */
  readonly shortName: string;
  /** Hex background color for the line mark. */
  readonly color: string;
  /** Optional contrasting foreground hex color (defaults to white). */
  readonly textColor?: string;
}

/**
 * Renders a branded transit line bullet or pill with custom color CSS variables.
 */
export function LineMarkBadge({
  shortName,
  color,
  textColor,
}: LineMarkBadgeProps) {
  const isBullet = isBulletShortName(shortName);
  return (
    <span
      class={isBullet ? 'line-bullet' : 'line-pill'}
      style={
        {
          '--line-color': color,
          '--line-text-color': textColor ?? '#fff',
        } as Record<string, string>
      }
    >
      {shortName}
    </span>
  );
}

/** Props for the interactive line strip-map and stop-by-stop frequency island. */
export interface LineStripMapProps {
  /** Precomputed line report snapshot loaded from `v1/lines/<feedId>/<lineSlug>.json`. */
  readonly report: LineReportSnapshot;
  /** Slugs of stops on this line that have dedicated indexed `/station/*` pages. */
  readonly indexedStopSlugs: readonly string[];
  /** Optional validated public-comment and independent advocacy links for Zone 3. */
  readonly civicLinks?: readonly CivicSubmissionLink[];
}

type DayDisplayMode = 'wd-we' | 'wd-sat-sun';

interface RenderedStopItem {
  readonly stop: LineStopGradeRow;
  readonly skipBefore: number;
}

function fmtEff(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return '—';
  }
  return `~${hEff.toFixed(1)}m`;
}

function fmtEffUnit(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return '—';
  }
  return `~${hEff.toFixed(1)}m eff.`;
}

function fmtEffParen(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return '';
  }
  return ` (~${hEff.toFixed(1)}m)`;
}

function fmtDayEffCue(
  prefix: 'WD' | 'WE',
  hEff: number | null,
  noServiceLabel: string,
): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return noServiceLabel;
  }
  const cue = formatAvgWaitCue(hEff);
  return `${prefix} ~${hEff.toFixed(1)}m eff.${cue ? ` (${cue})` : ''}`;
}

function wrapStopLabelLines(name: string, hasAsterisk: boolean): string[] {
  const base = name.trim();
  const full = hasAsterisk && !base.endsWith('*') ? `${base}*` : base;
  if (full.length <= 14) {
    return [full];
  }

  let bestIdx = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 1; i < full.length - 1; i++) {
    const ch = full[i];
    if (ch !== ' ' && ch !== '/' && ch !== '-') {
      continue;
    }
    const splitAfter = ch === ' ' ? i : i + 1;
    const left = full.slice(0, splitAfter).trimEnd();
    const right = full.slice(ch === ' ' ? i + 1 : splitAfter).trimStart();
    if (!left || !right) {
      continue;
    }
    const score = Math.max(left.length, right.length);
    if (score < bestScore) {
      bestScore = score;
      bestIdx = splitAfter;
    }
  }

  if (bestIdx <= 0) {
    return [full];
  }

  const left = full.slice(0, bestIdx).trimEnd();
  const right = full.slice(bestIdx).trimStart();
  return right ? [left, right] : [full];
}

function gradeDataAttr(grade: string): string {
  const base = baseGradeKey(grade);
  return base === '—' ? 'none' : base.toLowerCase();
}

function svgGradeStyle(
  grade: DisplayGrade,
  hatchId: string,
): {fill: string; fg: string} {
  const base = baseGradeKey(grade);
  if (base === '—') {
    return {fill: `url(#${hatchId})`, fg: '#0F172A'};
  }
  return {fill: GRADE_META[base].bg, fg: GRADE_META[base].fg};
}

function renderStopTriadBadges(stop: LineStopGradeRow) {
  const cells: Array<{label: string; grade: DisplayGrade}> = [
    {label: 'WD', grade: stop.wdGrade},
    {label: 'SA', grade: stop.satGrade},
    {label: 'SU', grade: stop.sunGrade},
  ];
  return (
    <span
      class="stamp line-triad-stamp"
      role="img"
      aria-label={`Weekday ${stop.wdGrade}, Saturday ${stop.satGrade}, Sunday ${stop.sunGrade}`}
    >
      {cells.map((cell) => (
        <span
          key={cell.label}
          class="line-triad-cell"
          data-grade={gradeDataAttr(cell.grade)}
        >
          <span class="mono line-triad-kicker">{cell.label}</span>
          <span class="line-triad-grade">{cell.grade}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * Interactive line-level report card pairing a desktop horizontal SVG strip map
 * and universal vertical stop spine over one shared visible-stop model.
 */
export function LineStripMap({
  report,
  indexedStopSlugs,
  civicLinks,
}: LineStripMapProps) {
  const [branchId, setBranchId] = useState<string>('ALL');
  const [viewFilter, setViewFilter] = useState<LineViewFilter>(() =>
    report.stops.length > 8 ? 'key' : 'all',
  );
  const [dayMode, setDayMode] = useState<DayDisplayMode>('wd-we');
  const [hasInteracted, setHasInteracted] = useState(false);

  const indexedSet = useMemo(
    () => new Set(indexedStopSlugs),
    [indexedStopSlugs],
  );

  const activeDirection = useMemo(
    () =>
      branchId === 'ALL'
        ? undefined
        : report.directions.find((d) => d.id === branchId),
    [branchId, report.directions],
  );
  const activeBranchSlugs = activeDirection?.stopSlugs;

  const allStops = useMemo(
    () => selectVisibleLineStops(report.stops, 'all', activeBranchSlugs),
    [report.stops, activeBranchSlugs],
  );
  const keyStops = useMemo(
    () => selectVisibleLineStops(report.stops, 'key', activeBranchSlugs),
    [report.stops, activeBranchSlugs],
  );
  const partWeekStops = useMemo(
    () => selectVisibleLineStops(report.stops, 'part-week', activeBranchSlugs),
    [report.stops, activeBranchSlugs],
  );

  const visibleStops: RenderedStopItem[] = useMemo(() => {
    const raw =
      viewFilter === 'all'
        ? allStops
        : viewFilter === 'part-week'
          ? partWeekStops
          : keyStops;
    return raw.map((item, pos) => ({
      stop: item.stop,
      skipBefore:
        item.skipCountBefore > 0
          ? item.skipCountBefore
          : pos > 0
            ? (item.stop.skipBefore ?? 0)
            : 0,
    }));
  }, [viewFilter, allStops, keyStops, partWeekStops]);

  const handleExportCsv = () => {
    const csv = buildLineStopsCsv(report, SITE_ORIGIN);
    triggerFileDownload(
      csv,
      `waitgrade-${report.feedId}-${report.lineSlug}-stops.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const hubsBadgeHtml = renderBadgeHtml({
    wd: report.hubsWdGrade,
    we: report.hubsWeGrade,
    size: 'compact',
    lockup: 'none',
    condense: shouldCondenseDaily(report.hubsWdGrade, report.hubsWeGrade),
    width: 'fixed',
  });

  const floorBadgeHtml = renderBadgeHtml({
    wd: report.floorWdGrade,
    we: report.floorWeGrade,
    size: 'compact',
    lockup: 'none',
    condense: shouldCondenseDaily(report.floorWdGrade, report.floorWeGrade),
    width: 'fixed',
  });

  const hatchId = `line_hatch_${report.feedId}_${report.lineSlug}`.replace(
    /[^a-zA-Z0-9_-]/g,
    '_',
  );
  const nStops = visibleStops.length;
  const svgW = Math.max(960, nStops * 132);
  const svgH = 174;
  const padX = nStops <= 2 ? 180 : 80;
  const trackY = 92;
  const nodeX = (idx: number): number => {
    if (nStops <= 1) {
      return svgW / 2;
    }
    return padX + (idx * (svgW - 2 * padX)) / (nStops - 1);
  };

  const firstVisible = visibleStops[0]?.stop.stopName ?? '';
  const lastVisible =
    visibleStops[visibleStops.length - 1]?.stop.stopName ?? '';
  const spineOrderLabel = activeDirection
    ? `${activeDirection.label} · ${firstVisible} to ${lastVisible}`
    : firstVisible && lastVisible && firstVisible !== lastVisible
      ? `Ordered along corridor · ${firstVisible} to ${lastVisible}`
      : `Ordered corridor stops (${nStops})`;

  const lineFullTitle =
    report.longName &&
    report.longName.toLowerCase() !== report.shortName.toLowerCase()
      ? `${report.name} ${report.shortName} (${report.longName})`
      : `${report.name} ${report.shortName}`;

  const attribution = `${report.name} GTFS Static (WD ${report.dates.weekday}, Sat ${report.dates.saturday}, Sun ${report.dates.sunday})`;
  const boundarySentence = INTERPRETATION_BOUNDARY_SENTENCE.replace(
    'riders—not',
    'riders, not',
  );
  const lineTestimony = `Per WaitGrade Spec v${SPEC_VERSION} (${attribution}), ${lineFullTitle} (${report.tier} tier, 50% route distance ${report.tierDistanceKm.toFixed(1)} km) records Major Hubs (75th pct) WD ${report.hubsWdGrade}${fmtEffParen(report.hubsWdHEff)} / WE ${report.hubsWeGrade}${fmtEffParen(report.hubsWeHEff)} and All-Stops Floor (10th pct across ${report.regularStopCount} regular stops) WD ${report.floorWdGrade}${fmtEffParen(report.floorWdHEff)} / WE ${report.floorWeGrade}${fmtEffParen(report.floorWeHEff)}. ${boundarySentence} Source: ${SITE_ORIGIN}/line/${report.feedId}/${report.lineSlug}`;

  const dailyExclCount = report.excludedStopCount;
  const zeroWdOnlyExclCount = report.stops.filter(
    (s) =>
      s.excludedFromWdFloor &&
      !s.excludedFromFloor &&
      s.wdTripsDirA === 0 &&
      s.wdTripsDirB === 0,
  ).length;
  const lt5WdOnlyExclCount = report.stops.filter(
    (s) =>
      s.excludedFromWdFloor &&
      !s.excludedFromFloor &&
      (s.wdTripsDirA > 0 || s.wdTripsDirB > 0),
  ).length;
  const exclParts: string[] = [];
  if (dailyExclCount > 0) {
    exclParts.push(
      `${dailyExclCount} ${dailyExclCount === 1 ? 'stop' : 'stops'} (<5% daily trips)`,
    );
  }
  if (lt5WdOnlyExclCount > 0) {
    exclParts.push(
      `${lt5WdOnlyExclCount} ${lt5WdOnlyExclCount === 1 ? 'stop' : 'stops'} (<5% WD trips)`,
    );
  }
  if (zeroWdOnlyExclCount > 0) {
    exclParts.push(
      `${zeroWdOnlyExclCount} ${zeroWdOnlyExclCount === 1 ? 'stop' : 'stops'} (no WD service)`,
    );
  }
  const exclRuleSuffix =
    exclParts.length === 0
      ? ' All stops graded individually along the route.'
      : dailyExclCount > 0
        ? ` ${exclParts.join(' + ')} excluded from floor and shown individually on map.`
        : ` ${exclParts.join(' + ')} excluded from weekday floor and shown individually on map.`;

  const liveAnnouncement = hasInteracted
    ? `Showing ${visibleStops.length} of ${allStops.length} stops in ${dayMode === 'wd-we' ? 'Weekday and Weekend' : 'Weekday, Saturday, and Sunday'} view.`
    : '';

  return (
    <div class="line-report-stack">
      <div class="line-report-actions no-print">
        <button
          type="button"
          class="agency-action-btn"
          onClick={handleExportCsv}
        >
          Export Line CSV
        </button>
        <button
          type="button"
          class="agency-action-btn"
          onClick={() => window.print()}
        >
          Print Brief
        </button>
        <button type="button" data-open-share="true" class="agency-action-btn">
          Use This Evidence
        </button>
      </div>

      <section
        class="grid-3col line-zones-grid"
        aria-label="Line frequency summary"
      >
        <div class="web-card agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">MAJOR HUBS (75TH PCT)</div>
          <div class="agency-kpi-badge-wrap">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: hubsBadgeHtml}}
            />
          </div>
          <p class="agency-kpi-sub">
            {fmtDayEffCue('WD', report.hubsWdHEff, 'No weekday service (—)')} ·{' '}
            {fmtDayEffCue('WE', report.hubsWeHEff, 'No weekend service (—)')}
            {report.hubsLabel ? ` (${report.hubsLabel})` : ''}
          </p>
        </div>

        <div class="web-card agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">ALL-STOPS FLOOR (10TH PCT)</div>
          <div class="agency-kpi-badge-wrap">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: floorBadgeHtml}}
            />
          </div>
          <p class="agency-kpi-sub">
            {fmtDayEffCue('WD', report.floorWdHEff, 'No weekday service (—)')} ·{' '}
            {fmtDayEffCue('WE', report.floorWeHEff, 'No weekend service (—)')} (
            {report.floorStopName ? `${report.floorStopName} · ` : ''}
            {report.regularStopCount} regular
            {report.excludedStopCount > 0
              ? ` · ${report.excludedStopCount} <5% excl.`
              : ''}
            )
          </p>
        </div>

        <div class="web-card agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">HOW THIS LINE IS GRADED</div>
          <p class="line-rule-copy">
            Terminals use the main direction; mid-line stops use whichever
            direction runs less often.{exclRuleSuffix}
          </p>
        </div>
      </section>

      <section
        class="web-card line-controls-bar no-print"
        aria-label="Stop visibility and day mode controls"
      >
        <div class="line-controls-left">
          <div
            class="line-view-chips"
            role="group"
            aria-label="Filter stops along line"
          >
            <button
              type="button"
              class={`agency-chip${viewFilter === 'all' ? ' is-active' : ''}`}
              aria-pressed={viewFilter === 'all'}
              onClick={() => {
                setHasInteracted(true);
                setViewFilter('all');
              }}
            >
              All stops ({allStops.length})
            </button>
            {allStops.length > 8 && (
              <button
                type="button"
                class={`agency-chip${viewFilter === 'key' ? ' is-active' : ''}`}
                aria-pressed={viewFilter === 'key'}
                onClick={() => {
                  setHasInteracted(true);
                  setViewFilter('key');
                }}
              >
                Key hubs &amp; exceptions ({keyStops.length})
              </button>
            )}
            {partWeekStops.length > 0 && (
              <button
                type="button"
                class={`agency-chip${viewFilter === 'part-week' ? ' is-active' : ''}`}
                aria-pressed={viewFilter === 'part-week'}
                onClick={() => {
                  setHasInteracted(true);
                  setViewFilter('part-week');
                }}
              >
                Part-week only ({partWeekStops.length})
              </button>
            )}
          </div>

          {report.directions.length > 1 && (
            <div class="line-branch-wrap">
              <label for="line-direction-select" class="sr-only">
                Route direction or branch
              </label>
              <select
                id="line-direction-select"
                class="explore-sort-select"
                value={branchId}
                onChange={(e) => {
                  setHasInteracted(true);
                  setBranchId((e.currentTarget as HTMLSelectElement).value);
                }}
              >
                <option value="ALL">Both directions</option>
                {report.directions.map((dir) => (
                  <option key={dir.id} value={dir.id}>
                    {dir.label} ({dir.stopSlugs.length} stops)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div
          class="line-day-switch"
          role="group"
          aria-label="Schedule day display"
        >
          <button
            type="button"
            class={`loc-day-btn${dayMode === 'wd-we' ? ' is-active' : ''}`}
            aria-pressed={dayMode === 'wd-we'}
            onClick={() => {
              setHasInteracted(true);
              setDayMode('wd-we');
            }}
          >
            WD | WE
          </button>
          <button
            type="button"
            class={`loc-day-btn${dayMode === 'wd-sat-sun' ? ' is-active' : ''}`}
            aria-pressed={dayMode === 'wd-sat-sun'}
            onClick={() => {
              setHasInteracted(true);
              setDayMode('wd-sat-sun');
            }}
          >
            WD | Sat | Sun
          </button>
        </div>
      </section>

      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {visibleStops.length === 0 ? (
        <div class="web-card agencies-empty">
          <p class="agencies-empty-title">No stops matched this view filter.</p>
          <p class="agencies-empty-copy">
            Switch back to all stops to inspect the complete stop sequence.
          </p>
          <button
            type="button"
            class="agency-reset-btn"
            onClick={() => {
              setHasInteracted(true);
              setViewFilter('all');
              setBranchId('ALL');
            }}
          >
            Show all stops
          </button>
        </div>
      ) : (
        <>
          <section
            class="web-card line-strip-card"
            aria-label="Horizontal corridor strip map"
          >
            <div class="line-strip-head">
              <span class="line-strip-title">Corridor Strip Map</span>
              <span class="line-strip-legend">
                <span>— Consecutive stops</span>
                <span>- - Skipped local stops</span>
                <span class="line-legend-item">
                  <span class="line-legend-ring" aria-hidden="true" />
                  Solid ring: all-week
                </span>
                <span class="line-legend-item">
                  <span class="line-legend-ring is-dashed" aria-hidden="true" />
                  Dashed ring: part-week (—)
                </span>
                <span>* &lt;5% trips (excl. from floor)</span>
              </span>
            </div>

            <div class="line-strip-scroll">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox={`0 0 ${svgW} ${svgH}`}
                class="svg-fluid line-strip-svg"
                role="img"
                aria-label={`Horizontal strip map for ${report.shortName} showing ${nStops} stops from ${firstVisible} to ${lastVisible}`}
              >
                <defs>
                  <pattern
                    id={hatchId}
                    width="6"
                    height="6"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="6" height="6" fill="#F1F5F9" />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke="#CBD5E1"
                      stroke-width="2"
                    />
                  </pattern>
                </defs>

                {visibleStops.map((item, idx) => {
                  if (idx === 0) {
                    return null;
                  }
                  const x1 = nodeX(idx - 1);
                  const x2 = nodeX(idx);
                  const midX = (x1 + x2) / 2;
                  if (item.skipBefore > 0) {
                    return (
                      <g key={`seg-${idx}`}>
                        <line
                          x1={x1}
                          y1={trackY}
                          x2={x2}
                          y2={trackY}
                          stroke={report.color}
                          stroke-width="3"
                          stroke-dasharray="4.5 4.5"
                        />
                        <rect
                          x={midX - 24}
                          y={trackY - 22}
                          width="48"
                          height="16"
                          rx="2"
                          fill="#FFFFFF"
                          stroke="#CBD5E1"
                          stroke-width="1"
                        />
                        <text
                          x={midX}
                          y={trackY - 10.5}
                          text-anchor="middle"
                          font-size="9.5"
                          font-weight="700"
                          fill="#475569"
                          class="mono"
                        >
                          skip {item.skipBefore}
                        </text>
                      </g>
                    );
                  }
                  return (
                    <line
                      key={`seg-${idx}`}
                      x1={x1}
                      y1={trackY}
                      x2={x2}
                      y2={trackY}
                      stroke={report.color}
                      stroke-width="3.5"
                    />
                  );
                })}

                {visibleStops.map((item, idx) => {
                  const {stop} = item;
                  const cx = nodeX(idx);
                  const isDashedNode =
                    stop.isPartWeek ||
                    stop.excludedFromFloor ||
                    stop.excludedFromWdFloor;
                  const labelLines = wrapStopLabelLines(
                    stop.stopName,
                    stop.excludedFromFloor || stop.excludedFromWdFloor,
                  );
                  const subNote = stop.isPartWeek
                    ? 'part-week'
                    : stop.isFloorStop
                      ? '10th pct floor'
                      : stop.isMajorHub
                        ? '75th pct hub'
                        : '';
                  const subNoteY =
                    labelLines.length > 1 ? trackY + 53 : trackY + 39;

                  const condensed =
                    dayMode === 'wd-we' &&
                    shouldCondenseDaily(stop.wdGrade, stop.weGrade);
                  const wdStyle = svgGradeStyle(stop.wdGrade, hatchId);
                  const weStyle = svgGradeStyle(stop.weGrade, hatchId);
                  const satStyle = svgGradeStyle(stop.satGrade, hatchId);
                  const sunStyle = svgGradeStyle(stop.sunGrade, hatchId);

                  return (
                    <g key={stop.stopSlug}>
                      {dayMode === 'wd-we' ? (
                        condensed ? (
                          <g>
                            <rect
                              x={cx - 34}
                              y="24"
                              width="68"
                              height="21"
                              rx="3"
                              fill={wdStyle.fill}
                              stroke="#0B0D10"
                              stroke-width="1.4"
                            />
                            <text
                              x={cx}
                              y="38"
                              text-anchor="middle"
                              font-size="9.5"
                              font-weight="800"
                              fill={wdStyle.fg}
                            >
                              DAILY {stop.wdGrade}
                            </text>
                          </g>
                        ) : (
                          <g>
                            <rect
                              x={cx - 38}
                              y="24"
                              width="38"
                              height="21"
                              rx="3"
                              fill={wdStyle.fill}
                              stroke="#0B0D10"
                              stroke-width="1.4"
                            />
                            <rect
                              x={cx}
                              y="24"
                              width="38"
                              height="21"
                              rx="3"
                              fill={weStyle.fill}
                              stroke="#0B0D10"
                              stroke-width="1.4"
                            />
                            <text
                              x={cx - 19}
                              y="38"
                              text-anchor="middle"
                              font-size="9.5"
                              font-weight="800"
                              fill={wdStyle.fg}
                            >
                              WD {stop.wdGrade}
                            </text>
                            <text
                              x={cx + 19}
                              y="38"
                              text-anchor="middle"
                              font-size="9.5"
                              font-weight="800"
                              fill={weStyle.fg}
                            >
                              WE {stop.weGrade}
                            </text>
                          </g>
                        )
                      ) : (
                        <g>
                          <rect
                            x={cx - 45}
                            y="24"
                            width="30"
                            height="21"
                            rx="3"
                            fill={wdStyle.fill}
                            stroke="#0B0D10"
                            stroke-width="1.4"
                          />
                          <rect
                            x={cx - 15}
                            y="24"
                            width="30"
                            height="21"
                            rx="3"
                            fill={satStyle.fill}
                            stroke="#0B0D10"
                            stroke-width="1.4"
                          />
                          <rect
                            x={cx + 15}
                            y="24"
                            width="30"
                            height="21"
                            rx="3"
                            fill={sunStyle.fill}
                            stroke="#0B0D10"
                            stroke-width="1.4"
                          />
                          <text
                            x={cx - 30}
                            y="38"
                            text-anchor="middle"
                            font-size="9.5"
                            font-weight="800"
                            fill={wdStyle.fg}
                          >
                            W {stop.wdGrade}
                          </text>
                          <text
                            x={cx}
                            y="38"
                            text-anchor="middle"
                            font-size="9.5"
                            font-weight="800"
                            fill={satStyle.fg}
                          >
                            Sa {stop.satGrade}
                          </text>
                          <text
                            x={cx + 30}
                            y="38"
                            text-anchor="middle"
                            font-size="9.5"
                            font-weight="800"
                            fill={sunStyle.fg}
                          >
                            Su {stop.sunGrade}
                          </text>
                        </g>
                      )}

                      <circle
                        cx={cx}
                        cy={trackY}
                        r="7.5"
                        fill="#FFFFFF"
                        stroke={isDashedNode ? '#475569' : '#0B0D10'}
                        stroke-width={isDashedNode ? '2' : '2.5'}
                        stroke-dasharray={isDashedNode ? '2.5 2' : undefined}
                      />

                      <text
                        x={cx}
                        y={trackY + 24}
                        text-anchor="middle"
                        font-size="11"
                        font-weight="800"
                        fill="#0B0D10"
                      >
                        {labelLines.map((line, lineIdx) => (
                          <tspan
                            key={lineIdx}
                            x={cx}
                            dy={lineIdx === 0 ? undefined : '13'}
                          >
                            {line}
                          </tspan>
                        ))}
                      </text>
                      {subNote && (
                        <text
                          x={cx}
                          y={subNoteY}
                          text-anchor="middle"
                          font-size="9.5"
                          font-weight="600"
                          fill="#475569"
                        >
                          {subNote}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          <div class="line-mobile-legend" aria-label="Stop marker legend">
            <span class="line-legend-title">Map legend:</span>
            <span class="line-legend-item">
              <span class="line-legend-ring" aria-hidden="true" />
              Solid ring: all-week
            </span>
            <span class="line-legend-item">
              <span class="line-legend-ring is-dashed" aria-hidden="true" />
              Dashed ring: part-week / &lt;5% trips
            </span>
            <span>- - Skipped local stops</span>
            <span>* &lt;5% trips</span>
          </div>

          <section
            class="web-card line-spine-card"
            aria-label="Ordered stop-by-stop convenience list"
          >
            <div class="sb-branch-bar line-spine-head">
              <span class="sb-branch-label">
                <span aria-hidden="true">↓</span> {spineOrderLabel}
              </span>
              <div class="line-col-desktop line-spine-cols">
                <span class="mono line-col-eff">WD EFF.</span>
                <span class="mono line-col-eff">
                  {dayMode === 'wd-we' ? 'WE EFF.' : 'SAT / SUN EFF.'}
                </span>
                <span class="mono line-col-grade">WAITGRADE</span>
              </div>
            </div>

            {visibleStops.map((item, idx) => {
              const {stop, skipBefore} = item;
              const isOnly = visibleStops.length === 1 && skipBefore === 0;
              const isFirst = idx === 0 && skipBefore === 0;
              const isLast = idx === visibleStops.length - 1;
              const railClass = isOnly
                ? 'line-rail is-only'
                : isFirst
                  ? 'line-rail is-first'
                  : isLast
                    ? 'line-rail is-last'
                    : 'line-rail';
              const isDashedDot =
                stop.isPartWeek ||
                stop.excludedFromFloor ||
                stop.excludedFromWdFloor;
              const hasStationPage = indexedSet.has(stop.stopSlug);
              const wdTripsText =
                stop.wdTripsDirA === stop.wdTripsDirB
                  ? `WD ${stop.wdTripsDirA} ${stop.wdTripsDirA === 1 ? 'trip' : 'trips'}/dir`
                  : `WD A ${stop.wdTripsDirA} / B ${stop.wdTripsDirB} trips`;
              const dirLabel =
                stop.directionRule === 'primary'
                  ? 'Main dir'
                  : 'Lower-frequency dir';

              const badgeHtml =
                dayMode === 'wd-we'
                  ? renderBadgeHtml({
                      wd: stop.wdGrade,
                      we: stop.weGrade,
                      size: 'compact',
                      lockup: 'none',
                      condense: shouldCondenseDaily(stop.wdGrade, stop.weGrade),
                      width: 'fixed',
                    })
                  : '';

              const rowClass = [
                'line-table-row',
                hasStationPage ? '' : 'is-static',
                stop.isFloorStop ? 'is-floor-row' : '',
                stop.isPartWeek || stop.excludedFromFloor
                  ? 'is-partweek-row'
                  : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <Fragment key={stop.stopSlug}>
                  {skipBefore > 0 && (
                    <div class="line-skip-row">
                      <span
                        class="line-rail is-skip"
                        style={
                          {'--line-color': report.color} as Record<
                            string,
                            string
                          >
                        }
                      />
                      <span class="line-skip-note">
                        ··· Skips {skipBefore} intermediate{' '}
                        {skipBefore === 1 ? 'stop' : 'stops'}
                      </span>
                    </div>
                  )}

                  <div class={rowClass}>
                    <div class="sb-row-left">
                      <span
                        class={railClass}
                        style={
                          {'--line-color': report.color} as Record<
                            string,
                            string
                          >
                        }
                      >
                        <span
                          class={`line-rail-dot${isDashedDot ? ' is-partweek' : ''}`}
                        />
                      </span>

                      <div class="island-flex-min0 sb-row-content">
                        <div class="line-stop-title-row">
                          {hasStationPage ? (
                            <a
                              href={`/station/${encodeURIComponent(stop.stopSlug)}`}
                              class="line-stop-link"
                            >
                              {stop.stopName}
                              {'\u00A0→'}
                            </a>
                          ) : (
                            <span class="line-stop-name">{stop.stopName}</span>
                          )}

                          {stop.isTerminus && (
                            <span class="line-stop-pill is-terminus">
                              Terminus ·{' '}
                              {stop.directionRule === 'primary'
                                ? 'main dir'
                                : 'lower-frequency dir'}
                            </span>
                          )}
                          {stop.isMajorHub && (
                            <span class="line-stop-pill is-hub">
                              Major Hub (75th pct)
                            </span>
                          )}
                          {stop.isFloorStop && (
                            <span class="line-stop-pill is-floor">
                              All-Stops Floor (10th pct)
                            </span>
                          )}
                          {stop.wdGrade === '—' && stop.weGrade !== '—' ? (
                            <span class="line-stop-pill is-partweek">
                              Weekends only (No WD)
                            </span>
                          ) : (
                            stop.isPartWeek && (
                              <span class="line-stop-pill is-partweek">
                                Part-week
                              </span>
                            )
                          )}
                          {stop.excludedFromFloor ? (
                            <span class="line-stop-pill is-excl">
                              &lt;5% trips · excl. from floor
                            </span>
                          ) : (
                            stop.excludedFromWdFloor && (
                              <span class="line-stop-pill is-excl">
                                {stop.wdTripsDirA === 0 &&
                                stop.wdTripsDirB === 0
                                  ? 'No weekday service · excl. from WD floor'
                                  : '<5% WD · excl. from WD floor'}
                              </span>
                            )
                          )}
                          {stop.isWeekendCliff && stop.wdGrade !== '—' && (
                            <span class="line-stop-pill is-cliff">
                              Weekend Cliff
                            </span>
                          )}
                        </div>

                        <div class="line-stop-sub mono">
                          {wdTripsText} · {dirLabel} · WE {stop.weTrips}{' '}
                          {stop.weTrips === 1 ? 'trip' : 'trips'}/dir
                          <span class="line-meta-mobile">
                            {' '}
                            · WD {fmtEffUnit(stop.wdHEff)} ·{' '}
                            {dayMode === 'wd-we'
                              ? `WE ${fmtEffUnit(stop.weHEff)}`
                              : `Sat ${fmtEffUnit(stop.satHEff)} · Sun ${fmtEffUnit(stop.sunHEff)}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div class="sb-row-right">
                      <div class="line-col-desktop">
                        <span class="mono line-cell-eff">
                          WD {fmtEffUnit(stop.wdHEff)}
                        </span>
                        <span class="mono line-cell-eff">
                          {dayMode === 'wd-we'
                            ? `WE ${fmtEffUnit(stop.weHEff)}`
                            : `Sat ${fmtEff(stop.satHEff)} / Sun ${fmtEff(stop.sunHEff)}${stop.satHEff !== null || stop.sunHEff !== null ? ' eff.' : ''}`}
                        </span>
                      </div>
                      <div class="island-shrink-0">
                        {dayMode === 'wd-we' ? (
                          <span dangerouslySetInnerHTML={{__html: badgeHtml}} />
                        ) : (
                          renderStopTriadBadges(stop)
                        )}
                      </div>
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </section>
        </>
      )}

      <p class="agency-report-footnote">
        WaitGrade line methodology (Spec §2): corridor tiering uses 50% of total
        route length; <strong>Major Hubs</strong> evaluates the 75th-percentile
        regular stop and <strong>All-Stops Floor</strong> evaluates the
        10th-percentile regular stop (— ranks below F). Flag or event stops
        served by &lt; 5% of daily trips are excluded from Floor rollups and
        displayed with dashed markers. {INTERPRETATION_BOUNDARY_SENTENCE}
      </p>

      <ShareEmbedDrawer
        title={lineFullTitle}
        pagePath={`/line/${report.feedId}/${report.lineSlug}`}
        jsonApiPath={`/api/v1/agency/${report.feedId}`}
        wdGrade={report.hubsWdGrade}
        weGrade={report.hubsWeGrade}
        wdSub={
          report.hubsWdHEff !== null
            ? `${report.hubsWdHEff.toFixed(1)}m`
            : undefined
        }
        weSub={
          report.hubsWeHEff !== null
            ? `${report.hubsWeHEff.toFixed(1)}m`
            : undefined
        }
        attribution={attribution}
        testimonyCitation={lineTestimony}
        onExportCsv={handleExportCsv}
        civicLinks={civicLinks}
        defaultOpen={false}
      />
    </div>
  );
}

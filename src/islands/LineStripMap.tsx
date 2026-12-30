import {Fragment} from 'preact';
import './LineStripMap.css';
import './LineStopList.css';
import {useMemo, useState} from 'preact/hooks';
import {INTERPRETATION_BOUNDARY_SENTENCE} from '../core/civic.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {canonicalStationHref} from '../core/entity-links.js';
import {buildLineStopsCsv} from '../core/export.js';
import {triggerFileDownload} from './file-download.js';
import {
  type LineViewFilter,
  selectVisibleLineStops,
} from '../core/scorecard.js';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {
  CivicSubmissionLink,
  LineReportSnapshot,
  LineStopGradeRow,
} from '../core/types.js';
import {formatMinutes} from '../core/units.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {fmtDayEffCue, fmtEffParen, fmtEffUnit} from './line-strip-copy.js';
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
  /** Line report snapshot evaluated lazily from the feed's schedule shard via WASM. */
  readonly report: LineReportSnapshot;
  /** Slugs of stops on this line that have dedicated indexed `/station/*` pages. */
  readonly indexedStopSlugs: readonly string[];
  /** Optional validated public-comment and independent advocacy links for Zone 3. */
  readonly civicLinks?: readonly CivicSubmissionLink[];
}

interface RenderedStopItem {
  readonly stop: LineStopGradeRow;
  readonly skipBefore: number;
}

/**
 * Interactive line-level report card presenting a vertical stop spine over one
 * shared visible-stop model.
 */
export function LineStripMap({
  report,
  indexedStopSlugs,
  civicLinks,
}: LineStripMapProps) {
  const [branchId, setBranchId] = useState<string>('ALL');
  const [viewFilter, setViewFilter] = useState<LineViewFilter>('all');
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

  const mkPair = (wd: string, we: string, wd247?: boolean, we247?: boolean) =>
    renderGradePairHtml({
      wd,
      we,
      wd247,
      we247,
      size: 30,
      condense: shouldCondenseDaily(wd, we, wd247, we247),
    });
  const hubsBadgeHtml = mkPair(
    report.hubsWdGrade,
    report.hubsWeGrade,
    report.hubsWd247,
    report.hubsWe247,
  );
  const floorBadgeHtml = mkPair(
    report.floorWdGrade,
    report.floorWeGrade,
    report.floorWd247,
    report.floorWe247,
  );

  const nStops = visibleStops.length;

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

  const attribution = `${report.name} GTFS Static (Weekday ${report.dates.weekday}, Sat ${report.dates.saturday}, Sun ${report.dates.sunday})`;
  const boundarySentence = INTERPRETATION_BOUNDARY_SENTENCE.replace(
    'riders—not',
    'riders, not',
  );
  const lineTestimony = `Per WaitGrade Spec v${SPEC_VERSION} (${attribution}), ${lineFullTitle} (${report.tier} tier, 50% route distance ${report.tierDistanceKm.toFixed(1)} km) records Major Hubs (75th pct) Weekday ${report.hubsWdGrade}${fmtEffParen(report.hubsWdHEff)} / Weekend ${report.hubsWeGrade}${fmtEffParen(report.hubsWeHEff)} and All-Stops Floor (10th pct across ${report.regularStopCount} regular stops) Weekday ${report.floorWdGrade}${fmtEffParen(report.floorWdHEff)} / Weekend ${report.floorWeGrade}${fmtEffParen(report.floorWeHEff)}. ${boundarySentence} Source: ${SITE_ORIGIN}/line/${report.entityId}`;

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
      `${lt5WdOnlyExclCount} ${lt5WdOnlyExclCount === 1 ? 'stop' : 'stops'} (<5% weekday trips)`,
    );
  }
  if (zeroWdOnlyExclCount > 0) {
    exclParts.push(
      `${zeroWdOnlyExclCount} ${zeroWdOnlyExclCount === 1 ? 'stop' : 'stops'} (no weekday service)`,
    );
  }
  const exclRuleSuffix =
    exclParts.length === 0
      ? ' All stops graded individually along the route.'
      : dailyExclCount > 0
        ? ` ${exclParts.join(' + ')} excluded from floor and shown individually on map.`
        : ` ${exclParts.join(' + ')} excluded from weekday floor and shown individually on map.`;

  const liveAnnouncement = hasInteracted
    ? `Showing ${visibleStops.length} of ${allStops.length} stops.`
    : '';

  return (
    <div class="line-report-stack">
      <div class="line-report-actions no-print">
        <button
          type="button"
          class="btn btn-outline btn-sm"
          onClick={handleExportCsv}
        >
          CSV
        </button>
      </div>

      <section
        class="grid-3col line-zones-grid"
        aria-label="Line frequency summary"
      >
        <div class="agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">MAJOR HUBS (75TH PCT)</div>
          <div class="agency-kpi-badge-wrap">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: hubsBadgeHtml}}
            />
          </div>
          <p class="agency-kpi-sub">
            {fmtDayEffCue(
              'Weekday',
              report.hubsWdHEff,
              'No weekday service (—)',
            )}{' '}
            ·{' '}
            {fmtDayEffCue(
              'Weekend',
              report.hubsWeHEff,
              'No weekend service (—)',
            )}
            {report.hubsLabel ? ` (${report.hubsLabel})` : ''}
          </p>
        </div>

        <div class="agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">ALL-STOPS FLOOR (10TH PCT)</div>
          <div class="agency-kpi-badge-wrap">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: floorBadgeHtml}}
            />
          </div>
          <p class="agency-kpi-sub">
            {fmtDayEffCue(
              'Weekday',
              report.floorWdHEff,
              'No weekday service (—)',
            )}{' '}
            ·{' '}
            {fmtDayEffCue(
              'Weekend',
              report.floorWeHEff,
              'No weekend service (—)',
            )}{' '}
            ({report.floorStopName ? `${report.floorStopName} · ` : ''}
            {report.regularStopCount} regular
            {report.excludedStopCount > 0
              ? ` · ${report.excludedStopCount} <5% excl.`
              : ''}
            )
          </p>
        </div>

        <div class="agency-kpi-card line-zone-card">
          <div class="agency-kpi-label">HOW THIS LINE IS GRADED</div>
          <p class="line-rule-copy">
            Terminals use the main direction; mid-line stops use whichever
            direction runs less often.{exclRuleSuffix}
          </p>
        </div>
      </section>

      <section
        class="line-controls-bar no-print"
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
      </section>

      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {visibleStops.length === 0 ? (
        <div class="agencies-empty">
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
          <div class="line-stop-legend" aria-label="Stop marker legend">
            <span class="line-legend-title">Stop legend:</span>
            <span class="line-legend-item">
              <span class="line-legend-ring" aria-hidden="true" />
              Solid ring: all-week
            </span>
            <span class="line-legend-item">
              <span class="line-legend-ring is-dashed" aria-hidden="true" />
              Dashed ring: part-week / &lt;5% trips
            </span>
            <span>- - Skipped local stops</span>
            <span>* &lt;5% trips (excl. from floor)</span>
          </div>

          <section
            class="line-spine-card"
            aria-label="Ordered stop-by-stop convenience list"
          >
            <div class="sb-branch-bar line-spine-head">
              <span class="sb-branch-label">
                <span aria-hidden="true">↓</span> {spineOrderLabel}
              </span>
              <div class="line-col-desktop line-spine-cols">
                <span class="mono line-col-eff">Weekday effective</span>
                <span class="mono line-col-eff">Weekend effective</span>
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
                  ? `Weekday ${stop.wdTripsDirA} ${stop.wdTripsDirA === 1 ? 'trip' : 'trips'}/dir`
                  : `Weekday A ${stop.wdTripsDirA} / B ${stop.wdTripsDirB} trips`;
              const dirLabel =
                stop.directionRule === 'primary'
                  ? 'Main dir'
                  : 'Lower-frequency dir';

              const badgeHtml = renderGradePairHtml({
                wd: stop.wdGrade,
                we: stop.weGrade,
                wd247: stop.wd247,
                we247: stop.we247,
                size: 24,
                condense: shouldCondenseDaily(
                  stop.wdGrade,
                  stop.weGrade,
                  stop.wd247,
                  stop.we247,
                ),
              });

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
                              href={canonicalStationHref(stop.stopSlug)}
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
                              Weekends only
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
                                  ? 'No weekday service · excl. from weekday floor'
                                  : '<5% weekday · excl. from weekday floor'}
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
                          {wdTripsText} · {dirLabel} · Weekend {stop.weTrips}{' '}
                          {stop.weTrips === 1 ? 'trip' : 'trips'}/dir
                          <span class="line-meta-mobile">
                            {' '}
                            · Weekday {fmtEffUnit(stop.wdHEff)} ·{' '}
                            {`Weekend ${fmtEffUnit(stop.weHEff)}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div class="sb-row-right">
                      <div class="line-col-desktop">
                        <span class="mono line-cell-eff">
                          Weekday {fmtEffUnit(stop.wdHEff)}
                        </span>
                        <span class="mono line-cell-eff">
                          Weekend {fmtEffUnit(stop.weHEff)}
                        </span>
                      </div>
                      <div class="island-shrink-0">
                        <span dangerouslySetInnerHTML={{__html: badgeHtml}} />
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
        pagePath={`/line/${report.entityId}`}
        jsonApiPath={`/api/v1/agency/${report.agencyEntityId}`}
        wdGrade={report.hubsWdGrade}
        weGrade={report.hubsWeGrade}
        wdSub={
          report.hubsWdHEff !== null
            ? formatMinutes(report.hubsWdHEff)
            : undefined
        }
        weSub={
          report.hubsWeHEff !== null
            ? formatMinutes(report.hubsWeHEff)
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

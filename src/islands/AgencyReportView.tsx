import {useMemo, useState} from 'preact/hooks';
import {INTERPRETATION_BOUNDARY_SENTENCE} from '../core/civic.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {buildAgencyLinesCsv, triggerFileDownload} from '../core/export.js';
import {
  type AgencyLineFilter,
  type AgencyLineSort,
  filterAgencyLines,
  rankGradeWithDash,
  sortAgencyLines,
} from '../core/scorecard.js';
import {isWeekendCliff, shouldCondenseDaily} from '../core/tiers.js';
import type {
  AgencyCoverageSummary,
  AgencyLineSummary,
  AgencyReportSnapshot,
  CivicSubmissionLink,
  GradeDistribution,
} from '../core/types.js';
import {DataExportBar} from '../components/ui/DataExportBar.tsx';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {formatAvgWaitCue} from '../design-system/tokens.js';
import {ShareEmbedDrawer} from './ShareEmbedDrawer.tsx';
import './AgencyReportView.css';

/** Props for the interactive agency frequency and equity report card island. */
export interface AgencyReportViewProps {
  /** Precomputed agency report card snapshot loaded from `v1/agencies/<feedId>.json`. */
  readonly report: AgencyReportSnapshot;
  /** Optional included/excluded coverage summary from `v1/agencies.json`. */
  readonly coverage?: AgencyCoverageSummary;
  /** Optional official agency website URL. */
  readonly websiteUrl?: string;
  /** Optional official agency developer portal URL. */
  readonly agencyUrl?: string;
  /** Optional schedule data terms or license URL. */
  readonly termsUrl?: string;
  /** Optional human-readable license name. */
  readonly licenseName?: string;
  /** Optional agency attribution text. */
  readonly attributionText?: string;
  /** Optional mandatory agency legal disclaimer. */
  readonly requiredDisclaimer?: string;
  /** Optional validated public-comment and independent advocacy links for Zone 3. */
  readonly civicLinks?: readonly CivicSubmissionLink[];
}

const GRADE_BUCKETS: ReadonlyArray<{
  key: keyof GradeDistribution;
  attr: string;
  label: string;
}> = [
  {key: 'A', attr: 'a', label: 'A'},
  {key: 'B', attr: 'b', label: 'B'},
  {key: 'C', attr: 'c', label: 'C'},
  {key: 'D', attr: 'd', label: 'D'},
  {key: 'F', attr: 'f', label: 'F'},
  {key: 'dash', attr: 'none', label: '—'},
];

const SORT_LABELS: Readonly<Record<AgencyLineSort, string>> = {
  'worst-floor': 'Worst All-Stops Floor',
  'equity-spread': 'Equity Spread (High to Low)',
  'weekend-cliff': 'Largest Weekend Drop',
  'best-hubs': 'Best Major Hubs',
  'line-order': 'Route Order',
};

function fmtEff(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return '—';
  }
  return `~${hEff.toFixed(1)}m`;
}

function fmtEffParen(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return '';
  }
  return ` (~${hEff.toFixed(1)}m)`;
}

function fmtEffWithAvgWait(
  hEff: number | null,
  noServiceLabel = 'No service (—)',
): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return noServiceLabel;
  }
  const avg = formatAvgWaitCue(hEff);
  return `~${hEff.toFixed(1)}m eff.${avg ? ` (${avg})` : ''}`;
}

function summarizeDistribution(dist: GradeDistribution) {
  const total = dist.A + dist.B + dist.C + dist.D + dist.F + dist.dash;
  const items = GRADE_BUCKETS.map((b) => ({
    ...b,
    count: dist[b.key],
  }));
  const srParts = items
    .filter((item) => item.count > 0)
    .map((item) =>
      item.label === '—'
        ? `${item.count} ungraded`
        : `${item.count} Grade ${item.label}`,
    );
  return {
    total,
    barItems: items.filter((item) => item.count > 0),
    legendItems: items.filter((item) => item.count > 0 || item.key === 'dash'),
    srSummary:
      srParts.length > 0 ? srParts.join(', ') : 'No stations evaluated',
  };
}

function lineDisplayTitle(line: AgencyLineSummary): string {
  const short = line.shortName.trim();
  const long = line.longName?.trim();
  if (!long || long.toLowerCase() === short.toLowerCase()) {
    return short;
  }
  if (isBulletShortName(short) || short.length <= 4) {
    return long;
  }
  return `${short} · ${long}`;
}

function renderLineMark(line: AgencyLineSummary) {
  const bullet = isBulletShortName(line.shortName);
  const cls = bullet ? 'line-bullet' : 'line-pill';
  return (
    <span
      class={cls}
      style={
        {
          '--line-color': line.color,
          '--line-text-color': line.textColor ?? '#fff',
        } as Record<string, string>
      }
    >
      {line.shortName}
    </span>
  );
}

function buildLineFlags(line: AgencyLineSummary): Array<{
  tone: 'cliff' | 'spread' | 'partweek' | 'neutral';
  text: string;
}> {
  const flags: Array<{
    tone: 'cliff' | 'spread' | 'partweek' | 'neutral';
    text: string;
  }> = [];

  if (line.isWeekendCliff) {
    const hubsCliff = isWeekendCliff(line.hubsWdGrade, line.hubsWeGrade);
    const label = hubsCliff
      ? `Weekend Cliff · WD ${line.hubsWdGrade} → WE ${line.hubsWeGrade}`
      : `Weekend Cliff · Floor WD ${line.floorWdGrade} → WE ${line.floorWeGrade}`;
    flags.push({tone: 'cliff', text: label});
  }

  if (line.equitySpread >= 2) {
    const wdGap =
      rankGradeWithDash(line.hubsWdGrade) -
      rankGradeWithDash(line.floorWdGrade);
    const weGap =
      rankGradeWithDash(line.hubsWeGrade) -
      rankGradeWithDash(line.floorWeGrade);
    const label =
      wdGap >= weGap
        ? `Equity Spread · Hubs ${line.hubsWdGrade} → Floor ${line.floorWdGrade}`
        : `Equity Spread · WE Hubs ${line.hubsWeGrade} → Floor ${line.floorWeGrade}`;
    flags.push({tone: 'spread', text: label});
  }

  if (line.isPartWeek) {
    const label =
      line.hubsWdGrade === '—' && line.hubsWeGrade !== '—'
        ? 'Weekends only (No WD)'
        : line.hubsWeGrade === '—' || line.floorWeGrade === '—'
          ? 'Part-week (No WE)'
          : line.partWeekStopCount > 0
            ? `Part-week (${line.partWeekStopCount} ${line.partWeekStopCount === 1 ? 'stop' : 'stops'})`
            : 'Part-week coverage';
    flags.push({tone: 'partweek', text: label});
  }

  if (flags.length === 0) {
    if (
      shouldCondenseDaily(line.hubsWdGrade, line.hubsWeGrade) &&
      shouldCondenseDaily(line.floorWdGrade, line.floorWeGrade)
    ) {
      flags.push({
        tone: 'neutral',
        text: `Consistent all-week schedule (${line.hubsWdGrade} hubs / ${line.floorWdGrade} floor)`,
      });
    } else if (line.peakMiddaySkew !== null && line.peakMiddaySkew >= 1.5) {
      flags.push({
        tone: 'neutral',
        text: `Midday spacing ${line.peakMiddaySkew.toFixed(1)}× peak`,
      });
    } else {
      flags.push({
        tone: 'neutral',
        text: 'Balanced stop-level frequency',
      });
    }
  }

  return flags;
}

/**
 * Interactive agency frequency report card displaying system KPIs, weekday grade
 * distribution, filterable/sortable line equity table, mobile cards, and evidence drawer.
 */
export function AgencyReportView({
  report,
  coverage,
  websiteUrl,
  agencyUrl,
  termsUrl,
  licenseName,
  attributionText,
  requiredDisclaimer,
  civicLinks,
}: AgencyReportViewProps) {
  const [filter, setFilter] = useState<AgencyLineFilter>('all');
  const [sortBy, setSortBy] = useState<AgencyLineSort>('worst-floor');
  const [hasInteracted, setHasInteracted] = useState(false);

  const cliffCount = useMemo(
    () => report.lines.filter((l) => l.isWeekendCliff).length,
    [report.lines],
  );
  const spreadCount = useMemo(
    () => report.lines.filter((l) => l.equitySpread >= 2).length,
    [report.lines],
  );

  const visibleLines = useMemo(() => {
    const filtered = filterAgencyLines(report.lines, filter);
    return sortAgencyLines(filtered, sortBy);
  }, [report.lines, filter, sortBy]);

  const distSummary = useMemo(
    () => summarizeDistribution(report.stationDistribution),
    [report.stationDistribution],
  );

  const handleExportCsv = () => {
    const csv = buildAgencyLinesCsv(report, SITE_ORIGIN, visibleLines);
    triggerFileDownload(
      csv,
      `waitgrade-${report.feedId}-lines.csv`,
      'text/csv;charset=utf-8',
    );
  };

  const resetFilters = () => {
    setHasInteracted(true);
    setFilter('all');
    setSortBy('worst-floor');
  };

  const medianHubsBadge = renderGradePairHtml({
    wd: report.medianHubsWdGrade,
    we: report.medianHubsWeGrade,
    size: 30,
    condense: false,
  });

  const medianFloorBadge = renderGradePairHtml({
    wd: report.medianFloorWdGrade,
    we: report.medianFloorWeGrade,
    size: 30,
    condense: false,
  });

  const exploreHref =
    report.region === 'national'
      ? `/explore?agency=${encodeURIComponent(report.feedId)}`
      : `/explore?region=${encodeURIComponent(report.region)}&agency=${encodeURIComponent(report.feedId)}`;

  const lineWord = report.lineCount === 1 ? 'line' : 'lines';
  const attribution = `${report.name} GTFS Static (WD ${report.dates.weekday}, Sat ${report.dates.saturday}, Sun ${report.dates.sunday})`;
  const boundarySentence = INTERPRETATION_BOUNDARY_SENTENCE.replace(
    'riders—not',
    'riders, not',
  );
  const agencyTestimony = `Per WaitGrade Spec v${SPEC_VERSION} (${attribution}), ${report.name} (${report.agencyName}) spans ${report.lineCount} evaluated ${lineWord} across ${report.stationCount.toLocaleString()} stations: median Major Hubs (75th pct) WD ${report.medianHubsWdGrade}${fmtEffParen(report.medianHubsWdHEff)} / WE ${report.medianHubsWeGrade}${fmtEffParen(report.medianHubsWeHEff)}, median All-Stops Floor (10th pct) WD ${report.medianFloorWdGrade}${fmtEffParen(report.medianFloorWdHEff)} / WE ${report.medianFloorWeGrade}${fmtEffParen(report.medianFloorWeHEff)}, with ${report.weekendCliffCount} of ${report.lineCount} ${lineWord} showing a Weekend Cliff and ${report.equitySpreadCount} showing ≥ 2-grade Hubs-Floor equity spread. ${boundarySentence} Source: ${SITE_ORIGIN}/agency/${report.entityId}`;

  const liveAnnouncement = hasInteracted
    ? `Showing ${visibleLines.length} of ${report.lines.length} ${report.lines.length === 1 ? 'line' : 'lines'} sorted by ${SORT_LABELS[sortBy]}.`
    : '';

  const evaluatedCount = Math.max(
    0,
    distSummary.total - report.stationDistribution.dash,
  );
  const dashPct =
    distSummary.total > 0
      ? Math.round((report.stationDistribution.dash / distSummary.total) * 100)
      : 0;

  return (
    <div class="wg-stack wg-stack--lg">
      {distSummary.total > 0 && (
        <section
          class="wg-panel wg-panel--compact wg-stack wg-stack--sm"
          aria-label="System weekday station grade distribution"
        >
          <div class="ag-dist-head">
            <span class="wg-kicker">
              SYSTEM WEEKDAY STATION DISTRIBUTION (
              {report.stationCount.toLocaleString()}{' '}
              {report.stationCount === 1 ? 'STATION' : 'STATIONS'})
            </span>
            <span class="ag-note">
              {evaluatedCount}/{distSummary.total} evaluated ({dashPct}% — no
              service) · Share of stations by weekday grade · — marks stations
              with no weekday service
            </span>
          </div>

          <div class="agency-grade-wrap">
            <span class="sr-only">
              System weekday station grade distribution for {report.name}:{' '}
              {distSummary.srSummary}.
            </span>
            <div class="agency-grade-bar" aria-hidden="true">
              {distSummary.barItems.map((item) => (
                <span
                  key={item.key}
                  class="agency-grade-seg"
                  data-grade-seg={item.attr}
                  style={
                    {
                      '--seg-weight': String(item.count),
                    } as Record<string, string>
                  }
                />
              ))}
            </div>
            <div class="mono agency-grade-legend" aria-hidden="true">
              {distSummary.legendItems.map((item) => (
                <span key={item.key} class="agency-grade-legend-item">
                  <span class="agency-grade-dot" data-grade-seg={item.attr} />
                  <span>
                    {item.label} {item.count}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <p class="ag-note">
            A Great · B Good · C Solid · D Limited · F Infrequent · — No service
            (below F) · Urban C ≤10m / Regional C ≤20m eff. (~2× avg wait)
          </p>
        </section>
      )}

      <section class="ag-kpi-grid" aria-label="Agency summary metrics">
        <div class="wg-panel wg-panel--compact wg-stack wg-stack--sm">
          <div class="wg-kicker">LINES EVALUATED</div>
          <div class="ag-kpi-main">
            <strong class="mono ag-kpi-num">{report.lineCount}</strong>
            <span class="ag-kpi-unit">
              {report.stationCount.toLocaleString()}{' '}
              {report.stationCount === 1 ? 'station' : 'stations'}
            </span>
          </div>
          <p class="ag-note">Distance tiers based on half route length</p>
        </div>

        <div class="wg-panel wg-panel--compact wg-stack wg-stack--sm">
          <div class="wg-kicker">MEDIAN HUBS / FLOOR</div>
          <div class="ag-kpi-badges">
            <div class="ag-kpi-badge-pair">
              <span class="ag-kpi-badge-tag">Hubs</span>
              <span
                class="ag-shrink"
                dangerouslySetInnerHTML={{__html: medianHubsBadge}}
              />
            </div>
            <div class="ag-kpi-badge-pair">
              <span class="ag-kpi-badge-tag">Floor</span>
              <span
                class="ag-shrink"
                dangerouslySetInnerHTML={{__html: medianFloorBadge}}
              />
            </div>
          </div>
          <p class="ag-note">
            Hubs WD {fmtEffWithAvgWait(report.medianHubsWdHEff)} vs Floor WD{' '}
            {fmtEffWithAvgWait(report.medianFloorWdHEff)}
          </p>
        </div>

        <div class="wg-panel wg-panel--compact wg-stack wg-stack--sm">
          <div class="wg-kicker">WEEKEND CLIFF LINES</div>
          <div class="ag-kpi-main">
            <strong class="mono ag-kpi-num">
              {report.weekendCliffCount} of {report.lineCount}
            </strong>
            <span class="ag-freshness-tag">≥ 2 grade drop or WE —</span>
          </div>
          <p class="ag-note">
            {report.equitySpreadCount}{' '}
            {report.equitySpreadCount === 1
              ? 'line also shows'
              : 'lines also show'}{' '}
            ≥ 2-grade gap between major hubs and local stops
          </p>
        </div>
      </section>

      <section
        class="wg-panel wg-panel--compact ag-filter-bar no-print"
        aria-label="Filter and sort agency lines"
      >
        <SegmentedControl
          ariaLabel="Filter lines by equity or weekend status"
          className="ag-seg-wrap"
          value={filter}
          options={[
            {value: 'all', label: 'All lines', count: report.lines.length},
            {
              value: 'weekend-cliffs',
              label: 'Weekend Cliffs',
              count: cliffCount,
            },
            {
              value: 'equity-spread',
              label: 'Equity Spread ≥ 2',
              count: spreadCount,
            },
          ]}
          onChange={(next) => {
            setHasInteracted(true);
            setFilter(next as AgencyLineFilter);
          }}
        />

        <div class="ag-sort-wrap">
          <label for="agency-line-sort" class="wg-field-label ag-sort-label">
            SORT LINES BY
          </label>
          <select
            id="agency-line-sort"
            class="select select-bordered select-sm ag-select"
            value={sortBy}
            onChange={(e) => {
              setHasInteracted(true);
              setSortBy(
                (e.currentTarget as HTMLSelectElement).value as AgencyLineSort,
              );
            }}
          >
            <option value="worst-floor">Worst All-Stops Floor</option>
            <option value="equity-spread">Equity Spread (High → Low)</option>
            <option value="weekend-cliff">Largest Weekend Drop</option>
            <option value="best-hubs">Best Major Hubs</option>
            <option value="line-order">Route Order</option>
          </select>
        </div>
      </section>

      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {visibleLines.length === 0 ? (
        <div class="wg-panel ag-empty">
          <p class="ag-empty-title">No lines matched this filter.</p>
          <p class="wg-muted">
            Reset filters to view all {report.lines.length} evaluated {lineWord}{' '}
            on {report.name}.
          </p>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            onClick={resetFilters}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          <div class="wg-panel ag-table-wrap">
            <table class="data-table ag-table">
              <caption class="sr-only">
                Evaluated transit lines for {report.name} ({report.agencyName})
              </caption>
              <thead>
                <tr class="data-table-head-row">
                  <th scope="col">LINE &amp; TIER</th>
                  <th scope="col">MAJOR HUBS (75TH PCT)</th>
                  <th scope="col">ALL-STOPS FLOOR (10TH PCT)</th>
                  <th scope="col">EQUITY &amp; WEEKEND FLAGS</th>
                </tr>
              </thead>
              <tbody>
                {visibleLines.map((line) => {
                  const title = lineDisplayTitle(line);
                  const lineHref = `/line/${encodeURIComponent(line.entityId)}`;
                  const pair = (wd: string, we: string) =>
                    renderGradePairHtml({
                      wd,
                      we,
                      size: 24,
                      condense: shouldCondenseDaily(wd, we),
                      fixedWidth: true,
                    });
                  const hubsBadge = pair(line.hubsWdGrade, line.hubsWeGrade);
                  const floorBadge = pair(line.floorWdGrade, line.floorWeGrade);
                  const flags = buildLineFlags(line);
                  return (
                    <tr key={line.lineSlug} class="data-table-row">
                      <td class="agency-td-line">
                        <div class="agency-line-cell">
                          {renderLineMark(line)}
                          <div class="agency-line-meta">
                            <a href={lineHref} class="agency-line-title">
                              {title}
                              {'\u00A0→'}
                            </a>
                            <div class="agency-line-sub">
                              {line.tier} · {line.routeLengthKm.toFixed(1)} km ·{' '}
                              {line.stopCount}{' '}
                              {line.stopCount === 1 ? 'stop' : 'stops'}
                              {line.excludedStopCount > 0
                                ? ` · ${line.excludedStopCount} <5% excl.`
                                : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td class="agency-td-metric">
                        <div class="agency-metric-stack">
                          <span dangerouslySetInnerHTML={{__html: hubsBadge}} />
                          <span class="mono agency-metric-sub">
                            WD {fmtEff(line.hubsWdHEff)} · WE{' '}
                            {fmtEff(line.hubsWeHEff)}
                          </span>
                        </div>
                      </td>
                      <td class="agency-td-metric">
                        <div class="agency-metric-stack">
                          <span
                            dangerouslySetInnerHTML={{__html: floorBadge}}
                          />
                          <span class="agency-metric-sub">
                            Floor: {line.floorStopName || 'All regular stops'} (
                            <span class="mono">
                              WD {fmtEff(line.floorWdHEff)}
                            </span>
                            )
                          </span>
                        </div>
                      </td>
                      <td class="agency-td-flags">
                        <div class="agency-flags-list">
                          {flags.map((flag, idx) => (
                            <span
                              key={idx}
                              class={`agency-flag-pill is-${flag.tone}`}
                            >
                              {flag.text}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div class="ag-mobile-list">
            {visibleLines.map((line) => {
              const title = lineDisplayTitle(line);
              const lineHref = `/line/${encodeURIComponent(line.entityId)}`;
              const pair = (wd: string, we: string) =>
                renderGradePairHtml({
                  wd,
                  we,
                  size: 24,
                  condense: shouldCondenseDaily(wd, we),
                  fixedWidth: true,
                });
              const hubsBadge = pair(line.hubsWdGrade, line.hubsWeGrade);
              const floorBadge = pair(line.floorWdGrade, line.floorWeGrade);
              const flags = buildLineFlags(line);
              return (
                <article
                  key={line.lineSlug}
                  class="wg-panel wg-panel--compact wg-stack wg-stack--sm"
                >
                  <div class="ag-mobile-line-head">
                    {renderLineMark(line)}
                    <div class="ag-mobile-line-meta">
                      <a href={lineHref} class="link ag-mobile-line-title">
                        {title}
                        {'\u00A0→'}
                      </a>
                      <div class="ag-note">
                        {line.tier} · {line.routeLengthKm.toFixed(1)} km ·{' '}
                        {line.stopCount}{' '}
                        {line.stopCount === 1 ? 'stop' : 'stops'}
                        {line.excludedStopCount > 0
                          ? ` · ${line.excludedStopCount} <5% excl.`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div class="ag-mobile-metrics">
                    <div class="ag-mobile-metric-col">
                      <div class="wg-kicker">MAJOR HUBS (75TH)</div>
                      <span dangerouslySetInnerHTML={{__html: hubsBadge}} />
                      <div class="mono ag-note">
                        WD {fmtEff(line.hubsWdHEff)} / WE{' '}
                        {fmtEff(line.hubsWeHEff)}
                      </div>
                    </div>

                    <div class="ag-mobile-metric-col">
                      <div class="wg-kicker">ALL-STOPS FLOOR (10TH)</div>
                      <span dangerouslySetInnerHTML={{__html: floorBadge}} />
                      <div class="ag-note">
                        {line.floorStopName || 'All regular stops'} (
                        <span class="mono">WD {fmtEff(line.floorWdHEff)}</span>)
                      </div>
                    </div>
                  </div>

                  <div class="ag-flags-list">
                    {flags.map((flag, idx) => (
                      <span
                        key={idx}
                        class={`agency-flag-pill is-${flag.tone}`}
                      >
                        {flag.text}
                      </span>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      <p class="ag-footnote">
        WaitGrade line methodology (Spec §2): <strong>Major Hubs</strong>{' '}
        evaluates the 75th-percentile regular stop and{' '}
        <strong>All-Stops Floor</strong> evaluates the 10th-percentile regular
        stop (sorted worst-first; — ranks below F). Flag or event stops served
        by &lt; 5% of daily trips are excluded from the Floor and graded
        individually on each line strip map. {INTERPRETATION_BOUNDARY_SENTENCE}
      </p>

      <DataExportBar
        items={[{format: 'csv', label: 'CSV', onClick: handleExportCsv}]}
      />

      <ShareEmbedDrawer
        title={`${report.name} (${report.agencyName})`}
        pagePath={`/agency/${report.entityId}`}
        jsonApiPath={`/api/v1/agency/${report.entityId}`}
        wdGrade={report.medianHubsWdGrade}
        weGrade={report.medianHubsWeGrade}
        wdSub={
          report.medianHubsWdHEff !== null
            ? `${report.medianHubsWdHEff.toFixed(1)}m`
            : undefined
        }
        weSub={
          report.medianHubsWeHEff !== null
            ? `${report.medianHubsWeHEff.toFixed(1)}m`
            : undefined
        }
        attribution={attribution}
        testimonyCitation={agencyTestimony}
        onExportCsv={handleExportCsv}
        civicLinks={civicLinks}
        defaultOpen={false}
      />

      <section
        class="wg-panel wg-panel--compact wg-stack wg-stack--sm no-print"
        aria-label="Agency coverage and data provenance"
      >
        <div class="ag-sources-links">
          <a href={exploreHref} class="btn btn-outline btn-sm">
            Explore {report.stationCount.toLocaleString()}{' '}
            {report.stationCount === 1 ? 'station' : 'stations'}{' '}
            <span aria-hidden="true">→</span>
          </a>
          <a href="/agencies" class="link">
            All supported agencies <span aria-hidden="true">→</span>
          </a>
          {websiteUrl && (
            <a
              href={websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="link"
            >
              Agency website <span aria-hidden="true">↗</span>
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {agencyUrl && (
            <a
              href={agencyUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="link"
            >
              Developer portal <span aria-hidden="true">↗</span>
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {termsUrl && (
            <a
              href={termsUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="link"
            >
              {licenseName || 'Feed terms'} <span aria-hidden="true">↗</span>
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </div>
        {coverage && (
          <p class="sources-copy">
            <strong>Included:</strong> {coverage.includedSummary}{' '}
            <strong>Excluded:</strong> {coverage.excludedSummary}
          </p>
        )}
        {attributionText && <p class="sources-copy">{attributionText}</p>}
        {requiredDisclaimer && (
          <p class="sources-disclaimer">{requiredDisclaimer}</p>
        )}
      </section>
    </div>
  );
}

import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {DataExportBar} from '../components/ui/DataExportBar.tsx';
import {INTERPRETATION_BOUNDARY_SENTENCE} from '../core/civic.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {canonicalLineHref} from '../core/entity-links.js';
import {buildAgencyLinesCsv, triggerFileDownload} from '../core/export.js';
import {rankGradeWithDash} from '../core/scorecard.js';
import {isWeekendCliff, shouldCondenseDaily} from '../core/tiers.js';
import type {
  AgencyCoverageSummary,
  AgencyLineSummary,
  AgencyReportSnapshot,
  CivicSubmissionLink,
  FeedLicense,
  GradeDistribution,
} from '../core/types.js';
import {
  renderGradePairHtml,
  renderGradeTileHtml,
} from '../design-system/grade-tile.js';
import {modePillHtml} from '../design-system/icons.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {formatAvgWaitCue} from '../design-system/tokens.js';
import {
  type AgencyStationRow,
  AgencyStationsTab,
} from './AgencyStationsTab.tsx';
import {ShareEmbedDrawer} from './ShareEmbedDrawer.tsx';
import './AgencyReportView.css';
import './AgencyPrint.css';

/** Props for the interactive agency frequency and equity report card island. */
export interface AgencyReportViewProps {
  /** Precomputed agency report card snapshot loaded from `v1/agencies/<feedId>.json`. */
  readonly report: AgencyReportSnapshot;
  /** Indexed stations served by this agency for the Stations tab. */
  readonly stations?: readonly AgencyStationRow[];
  /** Optional included/excluded coverage summary from `v1/agencies.json`. */
  readonly coverage?: AgencyCoverageSummary;
  /** Optional official agency website URL. */
  readonly websiteUrl?: string;
  /** Optional official agency developer portal URL. */
  readonly agencyUrl?: string;
  /** Optional structured license metadata. */
  readonly license?: FeedLicense;
  /** Optional schedule data terms or license URL. */
  readonly termsUrl?: string;
  /** Optional human-readable license name. */
  readonly licenseName?: string;
  /** Optional structured agency attribution string. */
  readonly attribution?: string;
  /** Optional agency attribution text. */
  readonly attributionText?: string;
  /** Optional mandatory agency legal disclaimer. */
  readonly requiredDisclaimer?: string;
  /** Optional validated public-comment and independent advocacy links for Zone 3. */
  readonly civicLinks?: readonly CivicSubmissionLink[];
}

type AgencyTab = 'lines' | 'stations';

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
function compareLexical(a: string, b: string) {
  return a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});
}
function fmtEff(h: number | null) {
  return h !== null && Number.isFinite(h) ? `~${h.toFixed(1)}m` : '—';
}
function fmtEffParen(h: number | null) {
  return h !== null && Number.isFinite(h) ? ` (~${h.toFixed(1)}m)` : '';
}
function fmtEffWithAvgWait(h: number | null, fallback = 'No service (—)') {
  if (h === null || !Number.isFinite(h)) {
    return fallback;
  }
  const avg = formatAvgWaitCue(h);
  return `~${h.toFixed(1)}m eff.${avg ? ` (${avg})` : ''}`;
}

function summarizeDistribution(dist: GradeDistribution) {
  const total = dist.A + dist.B + dist.C + dist.D + dist.F + dist.dash;
  const items = GRADE_BUCKETS.map((b) => ({...b, count: dist[b.key]}));
  const srParts = items
    .filter((i) => i.count > 0)
    .map((i) =>
      i.label === '—' ? `${i.count} ungraded` : `${i.count} Grade ${i.label}`,
    );
  return {
    total,
    barItems: items.filter((i) => i.count > 0),
    legendItems: items.filter((i) => i.count > 0 || i.key === 'dash'),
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
  tone: 'cliff' | 'spread' | 'partweek';
  text: string;
}> {
  const flags: Array<{
    tone: 'cliff' | 'spread' | 'partweek';
    text: string;
  }> = [];

  if (line.isWeekendCliff) {
    const hubsCliff = isWeekendCliff(line.hubsWdGrade, line.hubsWeGrade);
    flags.push({
      tone: 'cliff',
      text: hubsCliff
        ? `Weekend Cliff · ${line.hubsWdGrade}→${line.hubsWeGrade}`
        : `Weekend Cliff · Floor ${line.floorWdGrade}→${line.floorWeGrade}`,
    });
  }
  if (line.equitySpread >= 2) {
    const wdGap =
      rankGradeWithDash(line.hubsWdGrade) -
      rankGradeWithDash(line.floorWdGrade);
    const weGap =
      rankGradeWithDash(line.hubsWeGrade) -
      rankGradeWithDash(line.floorWeGrade);
    flags.push({
      tone: 'spread',
      text:
        wdGap >= weGap
          ? `Equity Spread · ${line.hubsWdGrade}→${line.floorWdGrade}`
          : `WE Spread · ${line.hubsWeGrade}→${line.floorWeGrade}`,
    });
  }
  if (line.isPartWeek) {
    flags.push({
      tone: 'partweek',
      text:
        line.hubsWdGrade === '—' && line.hubsWeGrade !== '—'
          ? 'Weekends only'
          : line.hubsWeGrade === '—' || line.floorWeGrade === '—'
            ? 'No WE service'
            : `Part-week (${line.partWeekStopCount})`,
    });
  }
  return flags;
}

/**
 * Interactive agency overview leading with Lines / Stations tabs, mode-grouped
 * lexical line tables, collapsed KPI summary disclosure, and NYC-friendly print layout.
 */
export function AgencyReportView({
  report,
  stations = [],
  coverage,
  websiteUrl,
  agencyUrl,
  license,
  termsUrl,
  licenseName,
  attribution: agencyAttribution,
  attributionText,
  requiredDisclaimer,
  civicLinks,
}: AgencyReportViewProps) {
  const [activeTab, setActiveTab] = useState<AgencyTab>('lines');
  const kpiDetailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const onBeforePrint = () => kpiDetailsRef.current?.setAttribute('open', '');
    window.addEventListener('beforeprint', onBeforePrint);
    return () => window.removeEventListener('beforeprint', onBeforePrint);
  }, []);

  const linesByMode = useMemo(() => {
    const map = new Map<string, AgencyLineSummary[]>();
    for (const line of report.lines) {
      const mode = line.mode.toUpperCase();
      const bucket = map.get(mode) ?? [];
      bucket.push(line);
      map.set(mode, bucket);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => compareLexical(a, b))
      .map(([mode, list]) => ({
        mode,
        lines: [...list].sort(
          (a, b) =>
            compareLexical(a.shortName, b.shortName) ||
            compareLexical(a.longName ?? '', b.longName ?? ''),
        ),
      }));
  }, [report.lines]);

  const distSummary = useMemo(
    () => summarizeDistribution(report.stationDistribution),
    [report.stationDistribution],
  );

  const handleExportCsv = () => {
    const csv = buildAgencyLinesCsv(report, SITE_ORIGIN, report.lines);
    triggerFileDownload(
      csv,
      `waitgrade-${report.feedId}-lines.csv`,
      'text/csv;charset=utf-8',
    );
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

  const evaluatedCount = Math.max(
    0,
    distSummary.total - report.stationDistribution.dash,
  );
  const dashPct =
    distSummary.total > 0
      ? Math.round((report.stationDistribution.dash / distSummary.total) * 100)
      : 0;

  return (
    <div class="wg-stack wg-stack--lg ag-root">
      <div class="ag-tabs-bar no-print" role="tablist" aria-label="Agency view">
        <button
          id="ag-tab-lines"
          type="button"
          role="tab"
          aria-selected={activeTab === 'lines'}
          aria-controls="ag-panel-lines"
          class={`ag-tab-btn${activeTab === 'lines' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('lines')}
        >
          Lines <span class="ag-tab-count">{report.lines.length}</span>
        </button>
        <button
          id="ag-tab-stations"
          type="button"
          role="tab"
          aria-selected={activeTab === 'stations'}
          aria-controls="ag-panel-stations"
          class={`ag-tab-btn${activeTab === 'stations' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('stations')}
        >
          Stations <span class="ag-tab-count">{stations.length}</span>
        </button>
      </div>

      <section
        id="ag-panel-lines"
        role="tabpanel"
        aria-labelledby="ag-tab-lines"
        hidden={activeTab !== 'lines'}
        class="ag-tab-panel ag-lines-panel wg-stack wg-stack--lg"
      >
        {linesByMode.length === 0 ? (
          <div class="ag-empty">
            <p class="ag-empty-title">No evaluated lines available.</p>
          </div>
        ) : (
          linesByMode.map(({mode, lines}) => (
            <section
              key={mode}
              class="ag-mode-section wg-stack wg-stack--sm"
              aria-label={`${mode} lines`}
            >
              <div class="ag-mode-section-head">
                <span dangerouslySetInnerHTML={{__html: modePillHtml(mode)}} />
                <span class="mono ag-mode-count">
                  {lines.length} {lines.length === 1 ? 'line' : 'lines'}
                </span>
              </div>

              <div class="ag-table-wrap">
                <table class="data-table ag-table">
                  <caption class="sr-only">
                    {mode} lines for {report.name} ({report.agencyName})
                  </caption>
                  <thead>
                    <tr class="data-table-head-row">
                      <th scope="col">Line</th>
                      <th scope="col">Major Hubs</th>
                      <th scope="col">All-Stops Floor</th>
                      <th scope="col">Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const title = lineDisplayTitle(line);
                      const lineHref = canonicalLineHref(line.entityId);
                      const pair = (wd: string, we: string) =>
                        renderGradePairHtml({
                          wd,
                          we,
                          size: 24,
                          condense: shouldCondenseDaily(wd, we),
                          fixedWidth: true,
                        });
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
                                  {line.tier} · {line.routeLengthKm.toFixed(1)}{' '}
                                  km · {line.stopCount}{' '}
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
                              <span
                                dangerouslySetInnerHTML={{
                                  __html: pair(
                                    line.hubsWdGrade,
                                    line.hubsWeGrade,
                                  ),
                                }}
                              />
                              <span class="mono agency-metric-sub">
                                WD {fmtEff(line.hubsWdHEff)} · WE{' '}
                                {fmtEff(line.hubsWeHEff)}
                              </span>
                            </div>
                          </td>
                          <td class="agency-td-metric">
                            <div class="agency-metric-stack">
                              <span
                                dangerouslySetInnerHTML={{
                                  __html: pair(
                                    line.floorWdGrade,
                                    line.floorWeGrade,
                                  ),
                                }}
                              />
                              <span class="agency-metric-sub">
                                {line.floorStopName || 'Regular stops'} (
                                <span class="mono">
                                  WD {fmtEff(line.floorWdHEff)}
                                </span>
                                )
                              </span>
                            </div>
                          </td>
                          <td class="agency-td-flags">
                            {flags.length > 0 ? (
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
                            ) : (
                              <span class="ag-note">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div class="ag-mobile-list wg-mcard-list">
                {lines.map((line) => {
                  const title = lineDisplayTitle(line);
                  const lineHref = canonicalLineHref(line.entityId);
                  const pair = (wd: string, we: string) =>
                    renderGradePairHtml({
                      wd,
                      we,
                      size: 20,
                      condense: shouldCondenseDaily(wd, we),
                      fixedWidth: true,
                    });
                  const flags = buildLineFlags(line);
                  return (
                    <article key={line.lineSlug} class="wg-mcard">
                      <div class="wg-mcard-head">
                        <div class="ag-mobile-line-head">
                          {renderLineMark(line)}
                          <div class="wg-mcard-title">
                            <a href={lineHref}>{title}</a>
                            <div class="wg-mcard-meta">
                              {line.tier} · {line.stopCount}{' '}
                              {line.stopCount === 1 ? 'stop' : 'stops'}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div class="wg-mcard-stats ag-mcard-grades">
                        <span class="ag-mcard-grade-pair">
                          <span class="wg-stat-vf-label">Hubs</span>
                          <span
                            dangerouslySetInnerHTML={{
                              __html: pair(line.hubsWdGrade, line.hubsWeGrade),
                            }}
                          />
                        </span>
                        <span class="ag-mcard-grade-pair">
                          <span class="wg-stat-vf-label">Floor</span>
                          <span
                            dangerouslySetInnerHTML={{
                              __html: pair(
                                line.floorWdGrade,
                                line.floorWeGrade,
                              ),
                            }}
                          />
                        </span>
                      </div>
                      {flags.length > 0 && (
                        <div class="ag-flags-list ag-flags-top">
                          {flags.map((flag, idx) => (
                            <span
                              key={idx}
                              class={`agency-flag-pill is-${flag.tone}`}
                            >
                              {flag.text}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </section>

      <section
        id="ag-panel-stations"
        role="tabpanel"
        aria-labelledby="ag-tab-stations"
        hidden={activeTab !== 'stations'}
        class="ag-tab-panel"
      >
        <AgencyStationsTab agencyName={report.name} stations={stations} />
      </section>

      <details ref={kpiDetailsRef} class="ag-kpi-disclosure">
        <summary class="ag-kpi-summary">
          System summary &amp; grade distribution
        </summary>
        <div class="ag-kpi-body wg-stack wg-stack--md">
          {distSummary.total > 0 && (
            <section
              class="ag-dist-block wg-stack wg-stack--sm"
              aria-label="System weekday station grade distribution"
            >
              <div class="ag-dist-head">
                <span class="wg-kicker">
                  SYSTEM WEEKDAY STATION DISTRIBUTION (
                  {report.stationCount.toLocaleString()}{' '}
                  {report.stationCount === 1 ? 'STATION' : 'STATIONS'})
                </span>
                <span class="ag-note">
                  {evaluatedCount}/{distSummary.total} evaluated ({dashPct}% —
                  no service)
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
                        {'--seg-weight': String(item.count)} as Record<
                          string,
                          string
                        >
                      }
                    />
                  ))}
                </div>
                <div class="mono agency-grade-legend">
                  {distSummary.legendItems.map((item) => (
                    <span key={item.key} class="agency-grade-legend-item">
                      <span
                        class="ag-legend-tile"
                        dangerouslySetInnerHTML={{
                          __html: renderGradeTileHtml(item.label, {size: 20}),
                        }}
                      />
                      <span>{item.count.toLocaleString()}</span>
                    </span>
                  ))}
                </div>
              </div>
              <p class="ag-note">
                A Great · B Good · C Solid · D Limited · F Infrequent · — No
                service (below F) · Urban C ≤10m / Regional C ≤20m eff. (~2× avg
                wait)
              </p>
            </section>
          )}

          <div class="ag-kpi-grid" aria-label="Agency summary metrics">
            <div class="ag-kpi-item wg-stack wg-stack--sm">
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

            <div class="ag-kpi-item wg-stack wg-stack--sm">
              <div class="wg-kicker">WEEKEND CLIFF LINES</div>
              <div class="ag-kpi-main">
                <strong class="mono ag-kpi-num">
                  {report.weekendCliffCount} of {report.lineCount}
                </strong>
                <span class="ag-freshness-tag">≥ 2 grade drop or WE —</span>
              </div>
              <p class="ag-note">
                Lines dropping sharply from weekday to weekend service
              </p>
            </div>

            <div class="ag-kpi-item wg-stack wg-stack--sm">
              <div class="wg-kicker">EQUITY SPREAD LINES</div>
              <div class="ag-kpi-main">
                <strong class="mono ag-kpi-num">
                  {report.equitySpreadCount} of {report.lineCount}
                </strong>
                <span class="ag-freshness-tag">≥ 2 grade gap</span>
              </div>
              <p class="ag-note">
                Lines with ≥ 2-grade gap between major hubs and local stops
              </p>
            </div>
          </div>
        </div>
      </details>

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

      <footer
        class="ag-scope-footer wg-stack wg-stack--sm"
        aria-label="Agency coverage and data provenance"
      >
        <div class="ag-sources-links no-print">
          <a href={exploreHref} class="btn btn-outline btn-sm">
            Explore {report.stationCount.toLocaleString()}{' '}
            {report.stationCount === 1 ? 'station' : 'stations'}{' '}
            <span aria-hidden="true">→</span>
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
          {(license?.url ?? termsUrl) && (
            <a
              href={license?.url ?? termsUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="link"
            >
              {license?.name ?? (licenseName || 'Feed terms')}{' '}
              <span aria-hidden="true">↗</span>
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </div>
        <p class="ag-footnote">
          <strong>Major Hubs</strong> evaluates the 75th-percentile regular
          stop; <strong>All-Stops Floor</strong> evaluates the 10th-percentile
          regular stop (— ranks below F). {INTERPRETATION_BOUNDARY_SENTENCE}
        </p>
        {coverage && (
          <p class="sources-copy">
            <strong>Included:</strong> {coverage.includedSummary}{' '}
            <strong>Excluded:</strong> {coverage.excludedSummary}
          </p>
        )}
        {(agencyAttribution ?? attributionText) && (
          <p class="sources-copy">{agencyAttribution ?? attributionText}</p>
        )}
        {requiredDisclaimer && (
          <p class="sources-disclaimer">{requiredDisclaimer}</p>
        )}
      </footer>
    </div>
  );
}

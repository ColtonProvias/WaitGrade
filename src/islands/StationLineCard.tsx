import './StationBoard.css';
import './StationLineGroups.css';
import {DisclosureChevron} from '../components/ui/DisclosureChevron.tsx';
import {shouldCondenseDaily} from '../core/tiers.js';
import {formatStationRowTransferCue} from '../core/transfer-display.js';
import type {StationDestinationRow, StationServiceLine} from '../core/types.js';
import {
  formatDistanceKm,
  formatDuration,
  formatEffectiveSpacing,
} from '../core/units.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {isBulletShortName} from '../design-system/service-lines.js';

/** Group of ordered destination rows along one service line direction branch. */
export interface ResolvedBranch {
  /** Human-readable branch terminal/direction label. */
  readonly directionLabel: string;
  /** Optional relative position to the current station when explicit branch ordering exists. */
  readonly position?: 'before' | 'after';
  /** Destination rows along this branch matching active search/service filters. */
  readonly rows: StationDestinationRow[];
}

/** Aggregated service line view model ready to render as an expandable station board card. */
export interface ResolvedServiceLine {
  /** Canonical line styling and metadata from the station snapshot. */
  readonly line: StationServiceLine;
  /** Ordered direction branches serving destinations from this hub. */
  readonly branches: ResolvedBranch[];
  /** Count of unique reachable destinations across `branches`. */
  readonly uniqueStopCount: number;
  /** Highest-frequency corridor row representative of the line, or `null` if none. */
  readonly bestRow: StationDestinationRow | null;
}

/** Props for an individual service line card on the station board. */
export interface StationLineCardProps {
  /** Resolved line and branches to display. */
  readonly item: ResolvedServiceLine;
  /** Origin station display name. */
  readonly stationName: string;
  /** Origin station short display code, if available. */
  readonly stationCode?: string;
  /** Origin station canonical slug. */
  readonly stationSlug: string;
  /** Set of destination station slugs that have dedicated `/trip/...` pages indexed. */
  readonly indexedSet: ReadonlySet<string>;
  /** Whether the branch stop list is currently expanded. */
  readonly isOpen: boolean;
  /** Whether the user can collapse/expand the card header manually. */
  readonly canCollapse: boolean;
  /** Callback invoked when toggling an expandable card header. */
  readonly onToggleOpen: () => void;
  /** Optional canonical `/line/<uuid>` href rendered as a sibling link beside the toggle button. */
  readonly lineHref?: string;
}

/** Plain-English headway and average-wait copy for desktop cells and mobile metadata. */
export interface WaitDisplay {
  /** Primary headway line shown in the desktop Frequency column. */
  readonly primary: string;
  /** Optional secondary average-wait cue shown below `primary` on desktop. */
  readonly secondary: string | null;
  /** Single-line copy rendered in the mobile metadata row. */
  readonly inline: string;
}

function buildWaitDisplay(prefix: string, hEff: number): WaitDisplay {
  const text = `${prefix}${formatEffectiveSpacing(hEff, 'short') ?? '—'}`;
  return {
    primary: text,
    secondary: null,
    inline: text,
  };
}

/** Formats destination effective spacing into plain-English SI-unit labels. */
export function formatWaitDisplay(row: StationDestinationRow): WaitDisplay {
  if (row.wdGrade === '—' && row.weGrade === '—') {
    return {primary: 'No service', secondary: null, inline: 'No service'};
  }
  if (row.wdGrade === '—') {
    return row.weHEff === null
      ? {primary: 'Weekends only', secondary: null, inline: 'Weekends only'}
      : buildWaitDisplay('Weekends · ', row.weHEff);
  }
  if (row.weGrade === '—') {
    return row.wdHEff === null
      ? {primary: 'Weekdays only', secondary: null, inline: 'Weekdays only'}
      : buildWaitDisplay('Weekdays · ', row.wdHEff);
  }
  if (row.wdHEff === null) {
    return {primary: '—', secondary: null, inline: '—'};
  }
  return buildWaitDisplay('', row.wdHEff);
}

/**
 * Renders a branded transit line bullet (`<= 2` chars) or rectangular pill badge.
 * Uses CSS custom properties `--line-color` and `--line-text-color` compliant with TSX style rules.
 */
export function renderLineBadge(line: StationServiceLine, small = false) {
  const bullet = isBulletShortName(line.shortName);
  const badgeClass = bullet
    ? `line-bullet${small ? ' line-bullet--sm' : ''}`
    : `line-pill${small ? ' line-pill--sm' : ''}`;
  return (
    <span
      class={badgeClass}
      style={
        {
          '--line-color': line.color,
          '--line-text-color': line.textColor ?? '#FFFFFF',
        } as Record<string, string>
      }
    >
      {line.shortName}
    </span>
  );
}

/**
 * Expandable card rendering a single transit line, its headline WaitGrade badge,
 * current-station rail diagram node, and inbound/outbound destination stop rows.
 */
export function StationLineCard({
  item: {line, branches, uniqueStopCount, bestRow},
  stationName,
  stationSlug,
  indexedSet,
  isOpen,
  canCollapse,
  onToggleOpen,
  lineHref,
}: StationLineCardProps) {
  const bullet = isBulletShortName(line.shortName);
  const heading = bullet
    ? line.longName || `${line.operator} ${line.shortName}`
    : line.longName && line.longName !== line.shortName
      ? `${line.shortName} · ${line.longName}`
      : line.shortName;
  const dirSummary = branches
    .map((b) => b.directionLabel)
    .slice(0, 2)
    .join(' ↔ ');

  const hasPos = branches.some((b) => b.position !== undefined);
  const beforeBranches = hasPos
    ? branches.filter((b) => b.position === 'before')
    : branches.length >= 2
      ? [branches[0]]
      : [];
  const afterBranches = hasPos
    ? branches.filter((b) => b.position !== 'before')
    : branches.length >= 2
      ? branches.slice(1)
      : branches;

  const currentRailClass =
    beforeBranches.length === 0 && afterBranches.length === 0
      ? 'line-rail is-only'
      : beforeBranches.length === 0
        ? 'line-rail is-first'
        : afterBranches.length === 0
          ? 'line-rail is-last'
          : 'line-rail';

  const renderBranchBlock = (
    branch: ResolvedBranch,
    isBefore: boolean,
    isFirstBefore: boolean,
    isLastAfter: boolean,
  ) => {
    const displayRows = isBefore ? [...branch.rows].reverse() : branch.rows;
    return (
      <div
        key={`${line.id}__${isBefore ? 'b' : 'a'}__${branch.directionLabel}`}
      >
        {displayRows.map((row, rIdx) => {
          const tripKey = `${stationSlug}/${row.destSlug}`;
          const hasTripPage =
            indexedSet.has(row.destSlug) && row.destSlug !== stationSlug;
          const rideShort =
            row.durMin !== null ? `~${formatDuration(row.durMin)}` : '—';
          const waitDisplay = formatWaitDisplay(row);
          const transferCue = formatStationRowTransferCue(row);
          const railClass = isBefore
            ? isFirstBefore && rIdx === 0
              ? 'line-rail is-first'
              : 'line-rail'
            : isLastAfter && rIdx === displayRows.length - 1
              ? 'line-rail is-last'
              : 'line-rail';

          const inner = (
            <div class={`line-table-row${hasTripPage ? '' : ' is-static'}`}>
              <div class="sb-row-left">
                <span
                  class={railClass}
                  style={{'--line-color': line.color} as Record<string, string>}
                >
                  <span class="line-rail-dot" />
                </span>
                <div class="island-flex-min0 sb-row-content">
                  <div class="sb-row-title-line">
                    <span class="sb-row-dest">
                      {row.destName}
                      {hasTripPage && (
                        <span class="sb-row-arrow" aria-hidden="true">
                          {'\u00A0→'}
                        </span>
                      )}
                    </span>
                    {!hasTripPage && (
                      <span
                        class="sb-summary-tag"
                        title="Direct headway summary from this station; full route page with transfers and time-of-day periods is not listed."
                        aria-label="Summary only: direct headway preview without dedicated route page"
                      >
                        Summary only
                      </span>
                    )}
                    {transferCue && (
                      <span class="mono sb-xfer-pill" title={transferCue.title}>
                        {transferCue.label}
                      </span>
                    )}
                  </div>
                  <div class="sb-row-sub">
                    {row.tier} · {formatDistanceKm(row.distanceKm)}
                    <span class="line-meta-mobile">
                      {' '}
                      · {rideShort} · {waitDisplay.inline}
                    </span>
                  </div>
                </div>
              </div>

              <div class="sb-row-right">
                <span class="sb-cell-ride">{rideShort}</span>
                <span class="sb-cell-wait">
                  <span class="sb-wait-primary">{waitDisplay.primary}</span>
                  {waitDisplay.secondary && (
                    <span class="sb-wait-sub">{waitDisplay.secondary}</span>
                  )}
                </span>
                <div
                  class="sb-cell-grade island-shrink-0"
                  dangerouslySetInnerHTML={{
                    __html: renderGradePairHtml({
                      wd: row.wdGrade,
                      we: row.weGrade,
                      wd247: row.wd247,
                      we247: row.we247,
                      size: 20,
                      condense: shouldCondenseDaily(
                        row.wdGrade,
                        row.weGrade,
                        row.wd247,
                        row.we247,
                      ),
                      fixedWidth: true,
                    }),
                  }}
                />
              </div>
            </div>
          );

          return hasTripPage ? (
            <a
              key={`${line.id}__${branch.directionLabel}__${row.destSlug}`}
              href={`/trip/${tripKey}`}
              class="island-row-link"
            >
              {inner}
            </a>
          ) : (
            <div key={`${line.id}__${branch.directionLabel}__${row.destSlug}`}>
              {inner}
            </div>
          );
        })}
      </div>
    );
  };

  const panelId = `sb-line-panel-${line.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const headContent = (
    <>
      <span class="sb-line-head-left">
        <span class="sb-line-badge-col">{renderLineBadge(line)}</span>
        <span class="sb-line-head-meta">
          <span class="sb-line-title">{heading}</span>
          <span class="sb-line-sub">
            {uniqueStopCount} {uniqueStopCount === 1 ? 'stop' : 'stops'}
            {dirSummary ? ` · ${dirSummary}` : ''}
          </span>
        </span>
      </span>

      <span class="sb-line-head-right">
        {bestRow && (
          <span
            dangerouslySetInnerHTML={{
              __html: renderGradePairHtml({
                wd: bestRow.wdGrade,
                we: bestRow.weGrade,
                wd247: bestRow.wd247,
                we247: bestRow.we247,
                size: 24,
                condense: shouldCondenseDaily(
                  bestRow.wdGrade,
                  bestRow.weGrade,
                  bestRow.wd247,
                  bestRow.we247,
                ),
                fixedWidth: true,
              }),
            }}
          />
        )}
        {canCollapse && <DisclosureChevron open={isOpen} />}
      </span>
    </>
  );

  return (
    <section class="sb-card">
      <div class="sb-line-head-row">
        {canCollapse ? (
          <h3 class="sb-line-heading sb-line-heading--flex">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={onToggleOpen}
              class="sb-line-head-btn is-collapsible"
            >
              {headContent}
            </button>
          </h3>
        ) : (
          <h3 class="sb-line-heading sb-line-heading--flex sb-line-head-static">
            {headContent}
          </h3>
        )}
        {lineHref && (
          <a
            href={lineHref}
            class="sb-line-ext-link"
            aria-label={`View ${heading} line page`}
          >
            Line <span aria-hidden="true">→</span>
          </a>
        )}
      </div>

      {isOpen && (
        <div id={panelId} class="sb-branches-wrap">
          <div class="sb-stops-head">
            <span class="sb-col-dest">Destination</span>
            <span class="sb-col-ride">Ride</span>
            <span class="sb-col-wait">Frequency</span>
            <span class="sb-col-grade">WaitGrade</span>
          </div>

          {beforeBranches.map((br, bIdx) =>
            renderBranchBlock(br, true, bIdx === 0, false),
          )}

          <div class="sb-current-row">
            <div class="sb-row-left">
              <span
                class={currentRailClass}
                style={{'--line-color': line.color} as Record<string, string>}
              >
                <span class="sb-current-dot" />
              </span>
              <div class="island-flex-min0 sb-row-content">
                <div class="sb-row-title-line">
                  <span class="sb-current-name">{stationName}</span>
                  <span class="sb-current-badge">THIS STATION</span>
                </div>
              </div>
            </div>
          </div>

          {afterBranches.map((br, bIdx) =>
            renderBranchBlock(
              br,
              false,
              false,
              bIdx === afterBranches.length - 1,
            ),
          )}
        </div>
      )}
    </section>
  );
}

import {shouldCondenseDaily} from '../core/tiers.js';
import type {StationDestinationRow, StationServiceLine} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {fmtDur, fmtKm, formatAvgWaitCue} from '../design-system/tokens.js';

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
}

function formatWaitShort(row: StationDestinationRow): string {
  if (row.wdGrade === '—') {
    if (row.weHEff === null) {
      return 'Wknd only';
    }
    const cue = formatAvgWaitCue(row.weHEff);
    return `Wknd every ~${Math.round(row.weHEff)}m${cue ? ` (${cue})` : ''}`;
  }
  if (row.weGrade === '—') {
    if (row.wdHEff === null) {
      return 'WD only';
    }
    const cue = formatAvgWaitCue(row.wdHEff);
    return `WD every ~${Math.round(row.wdHEff)}m${cue ? ` (${cue})` : ''}`;
  }
  if (row.wdHEff === null) {
    return '—';
  }
  const cue = formatAvgWaitCue(row.wdHEff);
  return `every ~${Math.round(row.wdHEff)}m${cue ? ` (${cue})` : ''}`;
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
  stationCode,
  stationSlug,
  indexedSet,
  isOpen,
  canCollapse,
  onToggleOpen,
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
    showHeaderCols: boolean,
    isFirstBefore: boolean,
    isLastAfter: boolean,
  ) => {
    const displayRows = isBefore ? [...branch.rows].reverse() : branch.rows;
    return (
      <div
        key={`${line.id}__${isBefore ? 'b' : 'a'}__${branch.directionLabel}`}
      >
        <div class={`sb-branch-bar${isBefore ? ' sb-branch-bar--before' : ''}`}>
          <span class="sb-branch-label">
            {isBefore ? (
              <>
                <span aria-hidden="true">←</span> Toward {branch.directionLabel}
              </>
            ) : (
              <>
                <span aria-hidden="true">→</span> Toward {branch.directionLabel}
              </>
            )}{' '}
            · {displayRows.length} {displayRows.length === 1 ? 'stop' : 'stops'}
          </span>
          {showHeaderCols && (
            <div class="line-col-desktop sb-branch-cols">
              <span class="mono sb-col-ride">RIDE</span>
              <span class="mono sb-col-wait">EFF. SPACING</span>
              <span class="mono sb-col-grade">WAITGRADE</span>
            </div>
          )}
        </div>

        {displayRows.map((row, rIdx) => {
          const tripKey = `${stationSlug}/${row.destSlug}`;
          const hasTripPage =
            indexedSet.has(row.destSlug) && row.destSlug !== stationSlug;
          const rideShort =
            row.durMin !== null ? `~${fmtDur(row.durMin)}` : '—';
          const waitShort = formatWaitShort(row);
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
                    <span class="sb-row-dest">{row.destName}</span>
                    {hasTripPage && (
                      <span class="sb-row-arrow" aria-hidden="true">
                        →
                      </span>
                    )}
                    {!hasTripPage && (
                      <span
                        class="sb-summary-tag"
                        title="Direct headway summary from this station; full corridor page with transfers and time-of-day periods is not pre-indexed."
                        aria-label="Summary only: direct headway preview without dedicated corridor page"
                      >
                        Summary only
                      </span>
                    )}
                    {row.directWdGrade && row.directWdGrade !== row.wdGrade && (
                      <span
                        class="mono sb-xfer-pill"
                        title={`This row grade includes timed transfers; direct single-seat service alone scores ${row.directWdGrade}.`}
                      >
                        With transfer · direct {row.directWdGrade}
                      </span>
                    )}
                  </div>
                  <div class="sb-row-sub">
                    {row.tier} · {fmtKm(row.distanceKm)}
                    <span class="line-meta-mobile">
                      {' '}
                      · {rideShort} · {waitShort}
                    </span>
                  </div>
                </div>
              </div>

              <div class="sb-row-right">
                <div class="line-col-desktop">
                  <span class="mono sb-cell-ride">{rideShort}</span>
                  <span class="mono sb-cell-wait">{waitShort}</span>
                </div>
                <div
                  class="island-shrink-0"
                  dangerouslySetInnerHTML={{
                    __html: renderBadgeHtml({
                      wd: row.wdGrade,
                      we: row.weGrade,
                      size: 'compact',
                      lockup: 'none',
                      condense: shouldCondenseDaily(row.wdGrade, row.weGrade),
                      width: 'fixed',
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
        {renderLineBadge(line)}
        <span class="island-flex-min0 sb-line-head-meta">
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
              __html: renderBadgeHtml({
                wd: bestRow.wdGrade,
                we: bestRow.weGrade,
                size: 'compact',
                lockup: 'none',
                condense: shouldCondenseDaily(bestRow.wdGrade, bestRow.weGrade),
                width: 'fixed',
              }),
            }}
          />
        )}
        {canCollapse && (
          <span class="mono sb-line-caret" aria-hidden="true">
            {isOpen ? '▾' : '▸'}
          </span>
        )}
      </span>
    </>
  );

  return (
    <section class="web-card sb-card">
      {canCollapse ? (
        <h3 class="sb-line-heading">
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
        <h3 class="sb-line-heading sb-line-head-static">{headContent}</h3>
      )}

      {isOpen && (
        <div id={panelId} class="sb-branches-wrap">
          {beforeBranches.map((br, bIdx) =>
            renderBranchBlock(br, true, bIdx === 0, bIdx === 0, false),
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
            {stationCode && (
              <span class="station-code-pill sb-current-code">
                {stationCode}
              </span>
            )}
          </div>

          {afterBranches.map((br, bIdx) =>
            renderBranchBlock(
              br,
              false,
              beforeBranches.length === 0 && bIdx === 0,
              false,
              bIdx === afterBranches.length - 1,
            ),
          )}
        </div>
      )}
    </section>
  );
}

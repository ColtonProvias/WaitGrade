import {useEffect, useMemo, useState} from 'preact/hooks';
import {buildCsv, triggerFileDownload} from '../core/export.js';
import {computeReachableFeeds, scoreStationSearch} from '../core/search.js';
import {
  compareGradePairs,
  pickBestGradeRow,
  shouldCondenseDaily,
} from '../core/tiers.js';
import type {
  SiteIndex,
  StationDestinationRow,
  StationHubSnapshot,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {fmtDur, fmtKm} from '../design-system/tokens.js';
import {loadClientSiteIndex} from './client-index.js';
import {
  type ResolvedBranch,
  type ResolvedServiceLine,
  StationLineCard,
  renderLineBadge,
} from './StationLineCard.tsx';

const AUTO_SHOW_ALL_THRESHOLD = 30;
const INITIAL_COLLAPSED_COUNT = 20;

type SortMode = 'default' | 'grade' | 'duration' | 'alpha';
type ViewMode = 'lines' | 'list';

/** Props for the interactive station departure and destination board. */
export interface StationBoardProps {
  station: StationHubSnapshot;
  indexedStationSlugs: readonly string[];
  stationFeeds?: readonly string[];
  feedGraph?: Readonly<Record<string, readonly string[]>>;
}

function downloadStationCsv(
  stationSlug: string,
  rows: readonly StationDestinationRow[],
) {
  const csv = buildCsv(
    [
      'Destination',
      'Code',
      'Operator',
      'Tier',
      'Distance_km',
      'Ride_min',
      'WD_Grade',
      'WD_HEff_min',
      'WE_Grade',
      'WE_HEff_min',
    ],
    rows.map((row) => [
      row.destName,
      row.destSlug.toUpperCase(),
      row.operator,
      row.tier,
      row.distanceKm.toFixed(1),
      row.durMin !== null ? Math.round(row.durMin) : '',
      row.wdGrade,
      row.wdHEff !== null ? row.wdHEff.toFixed(1) : '',
      row.weGrade,
      row.weHEff !== null ? row.weHEff.toFixed(1) : '',
    ]),
  );
  triggerFileDownload(
    csv,
    `waitgrade-${stationSlug}-destinations.csv`,
    'text/csv;charset=utf-8',
  );
}

/**
 * Interactive filterable board displaying departures by service line or flat destination list.
 */
export function StationBoard({
  station,
  indexedStationSlugs,
  stationFeeds,
  feedGraph,
}: StationBoardProps) {
  const allServiceLines = station.serviceLines ?? [];
  const hasServiceLines = allServiceLines.length > 0;

  const [search, setSearch] = useState('');
  const [activeService, setActiveService] = useState('ALL');
  const [viewMode, setViewMode] = useState<ViewMode>(
    hasServiceLines ? 'lines' : 'list',
  );
  const [activeLineId, setActiveLineId] = useState('ALL');
  const [openLines, setOpenLines] = useState<Record<string, boolean>>(() =>
    allServiceLines.length === 1 ? {[allServiceLines[0].id]: true} : {},
  );
  const [sortBy, setSortBy] = useState<SortMode>('default');
  const [expanded, setExpanded] = useState(false);
  const [allStations, setAllStations] = useState<SiteIndex['stations']>([]);
  const [loadingNetwork, setLoadingNetwork] = useState(false);

  const indexedSet = useMemo(
    () => new Set(indexedStationSlugs),
    [indexedStationSlugs],
  );
  const q = search.trim().toLowerCase();

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      q.length < 2 ||
      allStations.length > 0
    ) {
      return;
    }
    let active = true;
    setLoadingNetwork(true);
    loadClientSiteIndex().then((payload) => {
      if (active) {
        const list = payload?.stations ?? [];
        if (list.length > 0) {
          setAllStations(list);
        }
        setLoadingNetwork(false);
      }
    });
    return () => {
      active = false;
    };
  }, [q, allStations.length]);

  const destByKey = useMemo(() => {
    const map = new Map<string, StationDestinationRow>();
    for (const row of station.destinations) {
      map.set(`${row.operatorSlug.toLowerCase()}::${row.destSlug}`, row);
    }
    return map;
  }, [station.destinations]);

  const countsByService = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of station.destinations) {
      const key = row.operatorSlug.toLowerCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [station.destinations]);

  const filtered = useMemo(() => {
    return station.destinations.filter((row) => {
      if (activeService !== 'ALL') {
        if (row.operatorSlug.toLowerCase() !== activeService.toLowerCase()) {
          return false;
        }
      }
      if (!q) {
        return true;
      }
      return (
        row.destName.toLowerCase().includes(q) ||
        row.operator.toLowerCase().includes(q) ||
        (row.routeLabel ?? '').toLowerCase().includes(q)
      );
    });
  }, [station.destinations, activeService, q]);

  const sorted = useMemo(() => {
    if (sortBy === 'default') {
      return filtered;
    }
    const copy = [...filtered];
    if (sortBy === 'grade') {
      copy.sort(
        (a, b) =>
          compareGradePairs(a, b) || (a.durMin ?? 9999) - (b.durMin ?? 9999),
      );
    } else if (sortBy === 'duration') {
      copy.sort(
        (a, b) =>
          (a.durMin ?? 9999) - (b.durMin ?? 9999) ||
          a.distanceKm - b.distanceKm ||
          a.destName.localeCompare(b.destName),
      );
    } else if (sortBy === 'alpha') {
      copy.sort((a, b) => a.destName.localeCompare(b.destName));
    }
    return copy;
  }, [filtered, sortBy]);

  const showAll =
    expanded || q.length > 0 || sorted.length <= AUTO_SHOW_ALL_THRESHOLD;
  const visibleRows = showAll
    ? sorted
    : sorted.slice(0, INITIAL_COLLAPSED_COUNT);
  const hiddenCount = sorted.length - visibleRows.length;

  const operatorFilteredLines = useMemo(() => {
    return allServiceLines.filter(
      (l) =>
        activeService === 'ALL' ||
        l.operatorSlug.toLowerCase() === activeService.toLowerCase(),
    );
  }, [allServiceLines, activeService]);

  const searchedLines: ResolvedServiceLine[] = useMemo(() => {
    const out: ResolvedServiceLine[] = [];
    for (const line of operatorFilteredLines) {
      const opKey = line.operatorSlug.toLowerCase();
      const lineMetaMatch =
        !!q &&
        (line.shortName.toLowerCase().includes(q) ||
          (line.longName ?? '').toLowerCase().includes(q) ||
          line.operator.toLowerCase().includes(q));

      const branches: ResolvedBranch[] = [];
      const uniqueSlugs = new Set<string>();
      const allRowsInLine: StationDestinationRow[] = [];

      for (const br of line.branches) {
        const matchedBrRows: StationDestinationRow[] = [];
        const branchMetaMatch =
          !!q && br.directionLabel.toLowerCase().includes(q);

        for (const slug of br.destSlugs) {
          const row = destByKey.get(`${opKey}::${slug}`);
          if (!row) {
            continue;
          }
          if (
            !q ||
            lineMetaMatch ||
            branchMetaMatch ||
            row.destName.toLowerCase().includes(q) ||
            row.operator.toLowerCase().includes(q) ||
            (row.routeLabel ?? '').toLowerCase().includes(q)
          ) {
            matchedBrRows.push(row);
          }
        }

        if (matchedBrRows.length > 0) {
          branches.push({
            directionLabel: br.directionLabel,
            ...(br.position ? {position: br.position} : {}),
            rows: matchedBrRows,
          });
          for (const r of matchedBrRows) {
            uniqueSlugs.add(r.destSlug);
            allRowsInLine.push(r);
          }
        }
      }

      if (branches.length === 0) {
        continue;
      }

      const operating = allRowsInLine.filter((r) => r.wdGrade !== '—');
      const bestRow = pickBestGradeRow(
        operating.length > 0 ? operating : allRowsInLine,
      );

      out.push({
        line,
        branches,
        uniqueStopCount: uniqueSlugs.size,
        bestRow,
      });
    }
    return out;
  }, [operatorFilteredLines, destByKey, q]);

  const visibleLines = useMemo(() => {
    if (activeLineId === 'ALL') {
      return searchedLines;
    }
    const picked = searchedLines.filter(
      (item) => item.line.id === activeLineId,
    );
    return picked.length > 0 ? picked : searchedLines;
  }, [searchedLines, activeLineId]);

  const totalUniqueStopsInLines = useMemo(() => {
    const s = new Set<string>();
    for (const item of visibleLines) {
      for (const b of item.branches) {
        for (const r of b.rows) {
          s.add(`${r.operatorSlug}:${r.destSlug}`);
        }
      }
    }
    return s.size;
  }, [visibleLines]);

  const feedSet = useMemo(() => {
    const base =
      stationFeeds && stationFeeds.length > 0
        ? stationFeeds
        : station.services.map((s) => s.slug);
    if (activeService !== 'ALL') {
      return new Set(base.map((f) => f.toLowerCase()));
    }
    return computeReachableFeeds(base, feedGraph, 4);
  }, [stationFeeds, station.services, feedGraph, activeService]);

  const otherMatches = useMemo(() => {
    if (q.length < 2 || allStations.length === 0) {
      return [];
    }
    const shownSlugs = new Set(filtered.map((f) => f.destSlug));
    return allStations
      .filter((st) => {
        if (st.slug === station.slug || shownSlugs.has(st.slug)) {
          return false;
        }
        const stFeeds = st.feeds ?? [];
        if (
          stFeeds.length > 0 &&
          !stFeeds.some((f) => feedSet.has(f.toLowerCase()))
        ) {
          return false;
        }
        if (
          activeService !== 'ALL' &&
          !stFeeds.some((f) => f.toLowerCase() === activeService.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .map((st) => ({st, score: scoreStationSearch(st, search)}))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.st.name.localeCompare(b.st.name))
      .slice(0, 8)
      .map((item) => item.st);
  }, [q, search, allStations, filtered, station.slug, feedSet, activeService]);

  const waitWord = (g: string) => {
    if (g === '—') {
      return '0 trains';
    }
    const clean = g.replace('★', '');
    if (clean === 'A') {
      return 'Just show up';
    }
    if (clean === 'B') {
      return 'Short wait';
    }
    if (clean === 'C') {
      return 'Dependable';
    }
    if (clean === 'D') {
      return 'Check times';
    }
    return 'Plan ahead';
  };

  const allVisibleExpanded =
    visibleLines.length > 0 &&
    visibleLines.every((item) => Boolean(openLines[item.line.id]));

  const toggleAllVisibleLines = () => {
    const nextOpen = !allVisibleExpanded;
    const nextState: Record<string, boolean> = {...openLines};
    for (const item of visibleLines) {
      nextState[item.line.id] = nextOpen;
    }
    setOpenLines(nextState);
  };

  return (
    <div class="island-stack island-stack--sm">
      {/* Filter, View Mode & Sort Controls */}
      <div class="sb-controls">
        <div class="sb-search-row">
          <input
            type="search"
            aria-label={`Filter destinations from ${station.name}`}
            placeholder="Filter destinations, lines, or search any reachable station..."
            value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
            class="sb-search-input"
          />

          {hasServiceLines && (
            <div
              role="group"
              aria-label="Destination view mode"
              class="sb-view-toggle"
            >
              {(
                [
                  {id: 'lines' as const, label: 'By line'},
                  {id: 'list' as const, label: 'All stops'},
                ] as const
              ).map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setViewMode(tab.id)}
                    class={`sb-view-btn${active ? ' is-active' : ''}`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'list' && (
            <select
              aria-label="Sort destinations"
              value={sortBy}
              onChange={(e) =>
                setSortBy((e.target as HTMLSelectElement).value as SortMode)
              }
              class="sb-sort-select"
            >
              <option value="default">Sort: Key hubs</option>
              <option value="grade">Sort: Best grade</option>
              <option value="duration">Sort: Shortest ride</option>
              <option value="alpha">Sort: A–Z</option>
            </select>
          )}
        </div>

        {/* Multi-operator filter pills */}
        {station.services.length > 1 && (
          <div
            role="group"
            aria-label="Filter by transit operator"
            class="sb-pill-row"
          >
            <button
              type="button"
              aria-pressed={activeService === 'ALL'}
              onClick={() => {
                setActiveService('ALL');
                setActiveLineId('ALL');
              }}
              class={`sb-filter-pill${activeService === 'ALL' ? ' is-active' : ''}`}
            >
              All services ({station.destinations.length})
            </button>
            {station.services.map((svc) => {
              const active = activeService === svc.slug;
              const count = countsByService.get(svc.slug.toLowerCase()) ?? 0;
              return (
                <button
                  key={svc.slug}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setActiveService(svc.slug);
                    setActiveLineId('ALL');
                  }}
                  class={`sb-filter-pill${active ? ' is-active' : ''}`}
                >
                  {svc.name} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Quick Line Switcher Strip */}
        {viewMode === 'lines' && operatorFilteredLines.length >= 2 && (
          <div
            role="group"
            aria-label="Filter by transit line"
            class="sb-pill-row sb-pill-row--lines"
          >
            <button
              type="button"
              aria-pressed={activeLineId === 'ALL'}
              onClick={() => setActiveLineId('ALL')}
              class={`sb-line-filter-pill${activeLineId === 'ALL' ? ' is-active' : ''}`}
            >
              All lines ({operatorFilteredLines.length})
            </button>
            {operatorFilteredLines.map((line) => {
              const selected = activeLineId === line.id;
              return (
                <button
                  key={line.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${line.shortName}${line.longName ? ` ${line.longName}` : ''}`}
                  onClick={() => {
                    if (selected) {
                      setActiveLineId('ALL');
                    } else {
                      setActiveLineId(line.id);
                      setOpenLines((prev) => ({...prev, [line.id]: true}));
                    }
                  }}
                  class={`sb-line-badge-btn${isBulletShortName(line.shortName) ? ' sb-line-badge-btn--bullet' : ''}${selected ? ' is-selected' : ''}`}
                >
                  {renderLineBadge(line, true)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ==================== VIEW 1: BY SERVICE / LINE ==================== */}
      {viewMode === 'lines' && (
        <>
          {visibleLines.length > 0 && (
            <div class="sb-summary-bar">
              <span>
                {visibleLines.length}{' '}
                {visibleLines.length === 1 ? 'service' : 'services'} ·{' '}
                {totalUniqueStopsInLines} reachable{' '}
                {totalUniqueStopsInLines === 1 ? 'destination' : 'destinations'}
              </span>
              <div class="sb-summary-actions">
                {visibleLines.length > 1 &&
                  activeLineId === 'ALL' &&
                  q.length === 0 && (
                    <button
                      type="button"
                      onClick={toggleAllVisibleLines}
                      class="sb-text-btn"
                    >
                      {allVisibleExpanded ? 'Collapse all' : 'Expand all'}
                    </button>
                  )}
                {sorted.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadStationCsv(station.slug, sorted)}
                    class="sb-text-btn"
                  >
                    Export CSV
                  </button>
                )}
              </div>
            </div>
          )}

          {visibleLines.length === 0 ? (
            <div class="web-card sb-empty-box">
              {loadingNetwork
                ? 'Searching network stations...'
                : otherMatches.length > 0
                  ? `No direct line destination matches "${search.trim()}" — select a reachable station below.`
                  : 'No matching destinations found.'}
            </div>
          ) : (
            <div class="island-stack island-stack--sm">
              {visibleLines.map((item) => {
                const {line} = item;
                const isOpen =
                  Boolean(openLines[line.id]) ||
                  allServiceLines.length === 1 ||
                  activeLineId === line.id ||
                  q.length > 0;
                const canCollapse =
                  allServiceLines.length > 1 &&
                  activeLineId === 'ALL' &&
                  q.length === 0;
                return (
                  <StationLineCard
                    key={line.id}
                    item={item}
                    stationName={station.name}
                    stationCode={station.code}
                    stationSlug={station.slug}
                    indexedSet={indexedSet}
                    isOpen={isOpen}
                    canCollapse={canCollapse}
                    onToggleOpen={() =>
                      setOpenLines((prev) => ({
                        ...prev,
                        [line.id]: !prev[line.id],
                      }))
                    }
                  />
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ==================== VIEW 2: ALL STOPS FLAT LIST ==================== */}
      {viewMode === 'list' && (
        <>
          {sorted.length > 0 && (
            <div class="sb-summary-bar">
              <span>
                {showAll
                  ? `Showing all ${sorted.length} reachable destinations`
                  : `Showing top ${visibleRows.length} of ${sorted.length} reachable destinations`}
              </span>
              <div class="sb-summary-actions">
                {expanded &&
                  sorted.length > AUTO_SHOW_ALL_THRESHOLD &&
                  q.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setExpanded(false)}
                      class="sb-text-btn"
                    >
                      Show top {INITIAL_COLLAPSED_COUNT}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => downloadStationCsv(station.slug, sorted)}
                  class="sb-text-btn"
                >
                  Export CSV
                </button>
              </div>
            </div>
          )}

          <div class="web-card sb-card">
            {visibleRows.length === 0 ? (
              <div class="sb-empty-box">
                {loadingNetwork
                  ? 'Searching network stations...'
                  : otherMatches.length > 0
                    ? `No direct destination matches "${search.trim()}" — select a reachable station below.`
                    : 'No matching destinations found.'}
              </div>
            ) : (
              visibleRows.map((row, idx) => {
                const tripKey = `${station.slug}/${row.destSlug}`;
                const hasTripPage =
                  indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
                const condenses = shouldCondenseDaily(row.wdGrade, row.weGrade);
                const wdStr =
                  row.wdHEff === null
                    ? '0 weekday trains'
                    : `every ~${Math.round(row.wdHEff)}m eff. weekday`;
                const metaLine = `${row.operator} · ${row.tier} · ${fmtKm(row.distanceKm)} · ${row.durMin ? `~${fmtDur(row.durMin)} ride · ` : ''}${row.wdGrade === '—' ? `Weekends only (every ~${Math.round(row.weHEff ?? 0)}m eff.)` : row.weGrade === '—' ? 'Weekdays only (0 weekend trains)' : `${wdStr} · ${waitWord(row.wdGrade)}`}`;

                const content = (
                  <div
                    class={`sb-flat-row${idx === 0 ? ' is-first' : ''}${hasTripPage ? '' : ' is-static'}`}
                  >
                    <div class="island-min0">
                      <div class="sb-flat-title-line">
                        <span class="sb-flat-dest">{row.destName}</span>
                        {hasTripPage && (
                          <span class="sb-flat-arrow" aria-hidden="true">
                            →
                          </span>
                        )}
                        {!hasTripPage && (
                          <span class="sb-summary-tag">Summary only</span>
                        )}
                        {row.directWdGrade &&
                          row.directWdGrade !== row.wdGrade && (
                            <span class="mono sb-xfer-pill sb-xfer-pill--list">
                              Timed transfer (Direct {row.directWdGrade})
                            </span>
                          )}
                      </div>
                      <div class="sb-flat-sub">{metaLine}</div>
                    </div>
                    <div
                      class="island-shrink-0"
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: row.wdGrade,
                          we: row.weGrade,
                          size: 'compact',
                          lockup: 'none',
                          condense: condenses,
                          width: 'fixed',
                        }),
                      }}
                    />
                  </div>
                );

                return hasTripPage ? (
                  <a
                    key={`${row.destSlug}-${row.operatorSlug}`}
                    href={`/trip/${tripKey}`}
                    class="island-row-link"
                  >
                    {content}
                  </a>
                ) : (
                  <div key={`${row.destSlug}-${row.operatorSlug}`}>
                    {content}
                  </div>
                );
              })
            )}

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(true)}
                class="sb-expand-btn"
              >
                Show all {sorted.length} reachable destinations (+{hiddenCount}{' '}
                more)
              </button>
            )}
          </div>
        </>
      )}

      {/* On-demand network destination lookup when searching */}
      {otherMatches.length > 0 && (
        <div class="web-card sb-card">
          <div class="sb-other-head">
            OTHER REACHABLE STATIONS FROM {station.name.toUpperCase()}
          </div>
          {otherMatches.map((other, idx) => (
            <a
              key={other.slug}
              href={`/trip/${station.slug}/${other.slug}`}
              class={`sb-other-row${idx === 0 ? ' is-first' : ''}`}
            >
              <div class="island-min0">
                <div class="sb-other-name">{other.name}</div>
                <div class="sb-other-meta">
                  {other.services.join(' · ')} · {other.location}
                </div>
              </div>
              <span class="sb-other-cta">Check grade →</span>
            </a>
          ))}
        </div>
      )}

      <div class="sb-legend-row">
        <span aria-hidden="true">★</span> 24/7 coverage ·{' '}
        <span class="mono">WD</span> Weekday · <span class="mono">WE</span>{' '}
        Weekend (lower of Sat/Sun) · <span class="mono">eff.</span> effective
        wait spacing · <span class="mono">—</span> No service
      </div>
    </div>
  );
}

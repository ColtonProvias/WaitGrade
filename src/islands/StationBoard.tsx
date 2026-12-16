import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {buildStationBoardCsv, triggerFileDownload} from '../core/export.js';
import {computeReachableFeeds, scoreStationSearch} from '../core/search.js';
import {
  compareGradePairs,
  pickBestGradeRow,
  shouldCondenseDaily,
} from '../core/tiers.js';
import type {
  ClientSiteStation,
  StationDestinationRow,
  StationHubSnapshot,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {
  GRADE_META,
  baseGradeKey,
  fmtDur,
  fmtKm,
  formatAvgWaitCue,
  modeNounsForModes,
} from '../design-system/tokens.js';
import {
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadRegionSearchStations,
} from './client-index.js';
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
  station: StationHubSnapshot,
  rows: readonly StationDestinationRow[],
) {
  const csv = buildStationBoardCsv(station, rows, station.slug);
  triggerFileDownload(
    csv,
    `waitgrade-${station.slug}-destinations.csv`,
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
  const [allStations, setAllStations] = useState<ClientSiteStation[]>([]);
  const [indexStatus, setIndexStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [indexAttempt, setIndexAttempt] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const allLinesBtnRef = useRef<HTMLButtonElement>(null);
  const listCardRef = useRef<HTMLDivElement>(null);
  const showTopBtnRef = useRef<HTMLButtonElement>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<'show-more' | 'show-less' | null>(null);

  const indexedSet = useMemo(
    () => new Set(indexedStationSlugs),
    [indexedStationSlugs],
  );
  const q = search.trim().toLowerCase();
  const shouldLoadNetwork = q.length >= 2;

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !shouldLoadNetwork ||
      allStations.length > 0
    ) {
      return;
    }
    let active = true;
    setIndexStatus('loading');
    const baseFeeds =
      stationFeeds && stationFeeds.length > 0
        ? stationFeeds
        : station.services.map((s) => s.slug);

    void (async () => {
      const payload = await loadClientSiteIndex();
      if (!active) {
        return;
      }
      if (!payload || payload.stations.length === 0) {
        setIndexStatus('error');
        return;
      }

      const reachable = computeReachableFeeds(
        baseFeeds,
        payload.feedGraph ?? feedGraph,
        4,
      );
      const targetRegions = new Set<string>();
      let needsAllShards = false;
      for (const fid of reachable) {
        if (fid === 'amtrak' || fid === 'via-rail') {
          needsAllShards = true;
          break;
        }
        const metaRegion = payload.feedMeta?.[fid]?.region;
        if (metaRegion && payload.regions[metaRegion]) {
          targetRegions.add(metaRegion);
        } else if (metaRegion !== 'japan') {
          needsAllShards = true;
          break;
        }
      }

      let shardStations: ClientSiteStation[] | null = null;
      if (needsAllShards || targetRegions.size === 0) {
        shardStations = await loadAllRegionSearchStations();
      } else {
        const lists = await Promise.all(
          Array.from(targetRegions).map((reg) => loadRegionSearchStations(reg)),
        );
        if (lists.every((list) => list !== null)) {
          const bySlug = new Map<string, ClientSiteStation>();
          for (const st of payload.stations) {
            bySlug.set(st.slug, st);
          }
          for (const list of lists) {
            if (!list) {
              continue;
            }
            for (const st of list) {
              bySlug.set(st.slug, st);
            }
          }
          shardStations = Array.from(bySlug.values());
        }
      }

      if (!active) {
        return;
      }
      if (shardStations && shardStations.length > 0) {
        setAllStations(shardStations);
        setIndexStatus('loaded');
      } else {
        setIndexStatus('error');
      }
    })();

    return () => {
      active = false;
    };
  }, [
    shouldLoadNetwork,
    indexAttempt,
    allStations.length,
    stationFeeds,
    station.services,
    feedGraph,
  ]);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || viewMode !== 'list') {
      return;
    }
    pendingFocusRef.current = null;
    if (pending === 'show-more') {
      const links = listCardRef.current?.querySelectorAll('a.island-row-link');
      const revealed = links?.[INITIAL_COLLAPSED_COUNT] as
        HTMLElement | undefined;
      (revealed ?? showTopBtnRef.current ?? searchInputRef.current)?.focus();
    } else if (pending === 'show-less') {
      (expandBtnRef.current ?? searchInputRef.current)?.focus();
    }
  }, [expanded, viewMode]);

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
    return searchedLines.filter((item) => item.line.id === activeLineId);
  }, [searchedLines, activeLineId]);

  const visibleLineRows = useMemo(() => {
    const seen = new Set<string>();
    const rows: StationDestinationRow[] = [];
    for (const item of visibleLines) {
      for (const b of item.branches) {
        for (const r of b.rows) {
          const key = `${r.operatorSlug}:${r.destSlug}`;
          if (!seen.has(key)) {
            seen.add(key);
            rows.push(r);
          }
        }
      }
    }
    return rows;
  }, [visibleLines]);

  const totalUniqueStopsInLines = visibleLineRows.length;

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

  const waitWord = (g: string, plural = 'departures') => {
    if (g === '—') {
      return `0 ${plural}`;
    }
    return GRADE_META[baseGradeKey(g)].feel;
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

  const selectedLineObj = allServiceLines.find((l) => l.id === activeLineId);
  const liveStatus = hasInteracted
    ? viewMode === 'lines'
      ? `Showing ${visibleLines.length} ${visibleLines.length === 1 ? 'service' : 'services'} and ${totalUniqueStopsInLines} ${totalUniqueStopsInLines === 1 ? 'destination' : 'destinations'}.`
      : `Showing ${visibleRows.length} of ${sorted.length} reachable destinations.`
    : '';

  return (
    <section
      aria-labelledby="sb-board-heading"
      class="island-stack island-stack--sm"
    >
      <h2 id="sb-board-heading" class="sr-only">
        Departures and destinations
      </h2>
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Filter, View Mode & Sort Controls */}
      <div class="sb-controls">
        <div class="sb-search-row">
          <input
            ref={searchInputRef}
            type="search"
            aria-label={`Filter destinations from ${station.name}`}
            placeholder="Filter destinations, lines, or search any reachable station..."
            value={search}
            onInput={(e) => {
              setHasInteracted(true);
              setSearch((e.target as HTMLInputElement).value);
            }}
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
                    onClick={() => {
                      setHasInteracted(true);
                      setViewMode(tab.id);
                    }}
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
              onChange={(e) => {
                setHasInteracted(true);
                setSortBy((e.target as HTMLSelectElement).value as SortMode);
              }}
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
                setHasInteracted(true);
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
                    setHasInteracted(true);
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
              ref={allLinesBtnRef}
              type="button"
              aria-pressed={activeLineId === 'ALL'}
              onClick={() => {
                setHasInteracted(true);
                setActiveLineId('ALL');
              }}
              class={`sb-line-filter-pill${activeLineId === 'ALL' ? ' is-active' : ''}`}
            >
              All lines ({operatorFilteredLines.length})
            </button>
            {operatorFilteredLines.map((line) => {
              const selected = activeLineId === line.id;
              const hasLineWord = /\bline\b/i.test(line.shortName);
              const lineFilterLabel = `Filter by ${line.shortName}${hasLineWord ? '' : ' line'}${line.longName && line.longName !== line.shortName ? ` (${line.longName})` : ''}`;
              return (
                <button
                  key={line.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={lineFilterLabel}
                  onClick={() => {
                    setHasInteracted(true);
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

      {shouldLoadNetwork && indexStatus === 'error' && (
        <div role="alert" class="index-load-error">
          <span>
            Unable to load additional network stations right now. Direct
            departures above remain available.
          </span>
          <button
            type="button"
            onClick={() => setIndexAttempt((n) => n + 1)}
            class="index-retry-btn"
          >
            Retry
          </button>
        </div>
      )}

      {/* Promoted cross-network matches when searching */}
      {otherMatches.length > 0 && (
        <div class="web-card sb-card sb-other-prominent">
          <h2 class="sb-other-head">
            OTHER REACHABLE STATIONS FROM {station.name.toUpperCase()}
          </h2>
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
              <span class="sb-other-cta">
                Check grade <span aria-hidden="true">→</span>
              </span>
            </a>
          ))}
        </div>
      )}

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
                {visibleLineRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadStationCsv(station, visibleLineRows)}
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
              {activeLineId !== 'ALL' ? (
                <div class="sb-empty-line-wrap">
                  <p>
                    No matching stops on{' '}
                    <strong>{selectedLineObj?.shortName ?? 'this line'}</strong>
                    {q ? ` for "${search.trim()}"` : ''}.
                    {searchedLines.length > 0
                      ? ` ${searchedLines.length} other ${searchedLines.length === 1 ? 'line has' : 'lines have'} matches.`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      (
                        allLinesBtnRef.current ?? searchInputRef.current
                      )?.focus();
                      setHasInteracted(true);
                      setActiveLineId('ALL');
                    }}
                    class="sb-clear-line-btn"
                  >
                    Clear line filter
                  </button>
                </div>
              ) : indexStatus === 'loading' ? (
                'Searching network stations...'
              ) : otherMatches.length > 0 ? (
                `No direct line destination matches "${search.trim()}" — select a reachable station above.`
              ) : (
                'No matching destinations found in current fixed-route rail, metro, light rail, BRT, or ferry feeds.'
              )}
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
                      ref={showTopBtnRef}
                      type="button"
                      onClick={() => {
                        setHasInteracted(true);
                        pendingFocusRef.current = 'show-less';
                        setExpanded(false);
                      }}
                      class="sb-text-btn"
                    >
                      Show top {INITIAL_COLLAPSED_COUNT}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => downloadStationCsv(station, sorted)}
                  class="sb-text-btn"
                >
                  Export CSV
                </button>
              </div>
            </div>
          )}

          <div ref={listCardRef} class="web-card sb-card">
            {visibleRows.length === 0 ? (
              <div class="sb-empty-box">
                {indexStatus === 'loading'
                  ? 'Searching network stations...'
                  : otherMatches.length > 0
                    ? `No direct destination matches "${search.trim()}" — select a reachable station above.`
                    : 'No matching destinations found in current fixed-route rail, metro, light rail, BRT, or ferry feeds.'}
              </div>
            ) : (
              visibleRows.map((row, idx) => {
                const tripKey = `${station.slug}/${row.destSlug}`;
                const hasTripPage =
                  indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
                const condenses = shouldCondenseDaily(row.wdGrade, row.weGrade);
                const rowNouns = modeNounsForModes([row.mode]);
                const wdCue = formatAvgWaitCue(row.wdHEff);
                const weCue = formatAvgWaitCue(row.weHEff);
                const wdStr =
                  row.wdHEff === null
                    ? `0 weekday ${rowNouns.plural}`
                    : `every ~${Math.round(row.wdHEff)}m eff.${wdCue ? ` (${wdCue})` : ''} weekday`;
                const metaLine = `${row.operator} · ${row.tier} · ${fmtKm(row.distanceKm)} · ${row.durMin ? `~${fmtDur(row.durMin)} ride · ` : ''}${row.wdGrade === '—' ? `Weekends only (every ~${Math.round(row.weHEff ?? 0)}m eff.${weCue ? ` (${weCue})` : ''})` : row.weGrade === '—' ? `Weekdays only (0 weekend ${rowNouns.plural})` : `${wdStr} · ${waitWord(row.wdGrade, rowNouns.plural)}`}`;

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
                          <span
                            class="sb-summary-tag"
                            title="Direct headway summary from this station; full corridor page with transfers and time-of-day periods is not pre-indexed."
                            aria-label="Summary only: direct headway preview without dedicated corridor page"
                          >
                            Summary only
                          </span>
                        )}
                        {row.directWdGrade &&
                          row.directWdGrade !== row.wdGrade && (
                            <span
                              class="mono sb-xfer-pill sb-xfer-pill--list"
                              title={`This row grade includes timed transfers; direct single-seat service alone scores ${row.directWdGrade}.`}
                            >
                              With transfer · direct {row.directWdGrade}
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
                ref={expandBtnRef}
                type="button"
                onClick={() => {
                  setHasInteracted(true);
                  pendingFocusRef.current = 'show-more';
                  setExpanded(true);
                }}
                class="sb-expand-btn"
              >
                Show all {sorted.length} reachable destinations (+{hiddenCount}{' '}
                more)
              </button>
            )}
          </div>
        </>
      )}

      <div class="sb-legend-row">
        ★ 24/7 coverage · <span class="mono">WD</span> Weekday ·{' '}
        <span class="mono">WE</span> Weekend (lower of Sat/Sun) ·{' '}
        <span class="mono">eff.</span> effective wait spacing (~2× avg wait) ·{' '}
        <span class="mono">—</span> No service · Grades scale by distance tier
        (Urban vs. Regional)
        {station.destinations.some((d) => !indexedSet.has(d.destSlug))
          ? ' · Summary only = quick preview'
          : ''}
      </div>
    </section>
  );
}

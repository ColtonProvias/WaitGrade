import {useEffect, useMemo, useState} from 'preact/hooks';
import {
  FRESHNESS_TIER_DEFINITIONS,
  type FreshnessTier,
  computeFeedFreshness,
} from '../core/agency-freshness.js';
import type {
  AgenciesDirectoryData,
  AgencyDirectoryEntry,
} from '../core/types.js';
import {FilterCheckboxDropdown} from '../components/ui/FilterCheckboxDropdown.tsx';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import {
  SortableTable,
  type SortState,
  type SortableColumn,
} from '../components/ui/SortableTable.tsx';
import {modePillHtml} from '../design-system/icons.js';
import {stationMatchesModeFilter} from './mode-filter.js';
import './AgenciesDirectory.css';

/** Props for the interactive supported transit agencies directory island. */
export interface AgenciesDirectoryProps {
  data: AgenciesDirectoryData;
  initialNowMs?: number;
  activeFeedIds?: readonly string[];
}

const MODE_OPTIONS = [
  {id: 'ALL', label: 'All modes'},
  {id: 'METRO', label: 'Metro'},
  {id: 'RAIL', label: 'Rail'},
  {id: 'LRT', label: 'Light Rail'},
  {id: 'BRT', label: 'BRT'},
  {id: 'FERRY', label: 'Ferry'},
] as const;

const MOBILE_SORT_OPTIONS: ReadonlyArray<{
  col: AgencySortKey;
  dir: 'asc' | 'desc';
  label: string;
}> = [
  {col: 'name', dir: 'asc', label: 'Name (A–Z)'},
  {col: 'stations', dir: 'desc', label: 'Stations (most)'},
  {col: 'routes', dir: 'desc', label: 'Routes (most)'},
  {col: 'runs', dir: 'desc', label: 'Weekday runs (most)'},
  {col: 'freshness', dir: 'desc', label: 'Freshness (freshest)'},
  {col: 'freshness', dir: 'asc', label: 'Freshness (stalest)'},
];

type AgencySortKey = 'name' | 'stations' | 'routes' | 'runs' | 'freshness';

const FRESHNESS_RANK: Record<FreshnessTier, number> = {
  fresh: 3,
  aging: 2,
  stale: 1,
};

function matchesSearch(
  feed: AgencyDirectoryEntry,
  regionLabel: string,
  qLow: string,
): boolean {
  if (!qLow) {
    return true;
  }
  const haystack = [
    feed.id,
    feed.name,
    feed.agencyName,
    regionLabel,
    ...feed.modes,
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(qLow);
}

/**
 * Filterable, sortable directory table of WaitGrade's official GTFS transit agency feeds.
 */
export function AgenciesDirectory({
  data,
  initialNowMs,
  activeFeedIds,
}: AgenciesDirectoryProps) {
  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(
    () => new Set(),
  );
  const [modeFilter, setModeFilter] = useState<string>('ALL');
  const [query, setQuery] = useState<string>('');
  const [sort, setSort] = useState<SortState>({col: 'name', dir: 'asc'});
  const [urlHydrated, setUrlHydrated] = useState<boolean>(false);
  const [referenceNowMs, setReferenceNowMs] = useState<number>(() => {
    if (initialNowMs !== undefined && Number.isFinite(initialNowMs)) {
      return initialNowMs;
    }
    const parsed = Date.parse(data.generatedAt);
    return Number.isFinite(parsed) ? parsed : Date.now();
  });

  const activeFeedSet = useMemo(
    () => new Set(activeFeedIds ?? []),
    [activeFeedIds],
  );

  const activeRegions = useMemo(
    () => data.regions.filter((r) => r.feedCount > 0),
    [data.regions],
  );

  const regionLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of data.regions) {
      map.set(r.id, r.label);
    }
    return map;
  }, [data.regions]);

  useEffect(() => {
    if (initialNowMs === undefined || !Number.isFinite(initialNowMs)) {
      setReferenceNowMs(Date.now());
    }
    if (typeof window === 'undefined') {
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    const rParam = sp.get('region')?.trim().toLowerCase();
    const mParam = sp.get('mode')?.trim().toUpperCase();
    const qParam = sp.get('q') ?? '';
    if (rParam && rParam !== 'all') {
      const valid = rParam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => activeRegions.some((r) => r.id === s));
      if (valid.length > 0) {
        setSelectedRegions(new Set(valid));
      }
    }
    if (
      mParam &&
      (mParam === 'ALL' || MODE_OPTIONS.some((m) => m.id === mParam))
    ) {
      setModeFilter(mParam);
    }
    if (qParam.trim()) {
      setQuery(qParam);
    }
    setUrlHydrated(true);
  }, [activeRegions, initialNowMs]);

  useEffect(() => {
    if (!urlHydrated || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (selectedRegions.size > 0) {
      params.set('region', Array.from(selectedRegions).join(','));
    } else {
      params.delete('region');
    }
    if (modeFilter !== 'ALL') {
      params.set('mode', modeFilter);
    } else {
      params.delete('mode');
    }
    if (query.trim()) {
      params.set('q', query.trim());
    } else {
      params.delete('q');
    }
    window.history.replaceState(null, '', url.toString());
  }, [urlHydrated, selectedRegions, modeFilter, query]);

  const qLow = query.trim().toLowerCase();

  const sortedFeeds = useMemo(() => {
    const filtered = data.feeds.filter((feed) => {
      if (selectedRegions.size > 0 && !selectedRegions.has(feed.region)) {
        return false;
      }
      if (
        modeFilter !== 'ALL' &&
        !stationMatchesModeFilter(feed.modes, modeFilter)
      ) {
        return false;
      }
      return matchesSearch(
        feed,
        regionLabelById.get(feed.region) ?? feed.region,
        qLow,
      );
    });

    const mul = sort.dir === 'asc' ? 1 : -1;
    const col = sort.col as AgencySortKey;
    return filtered.slice().sort((a, b) => {
      if (col === 'stations') {
        return (
          (a.stationCount - b.stationCount) * mul ||
          a.name.localeCompare(b.name)
        );
      }
      if (col === 'routes') {
        return (
          (a.routeCount - b.routeCount) * mul || a.name.localeCompare(b.name)
        );
      }
      if (col === 'runs') {
        return (
          (a.weekdayTripCount - b.weekdayTripCount) * mul ||
          a.name.localeCompare(b.name)
        );
      }
      if (col === 'freshness') {
        const fa = FRESHNESS_RANK[computeFeedFreshness(a, referenceNowMs).tier];
        const fb = FRESHNESS_RANK[computeFeedFreshness(b, referenceNowMs).tier];
        return (fa - fb) * mul || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name) * mul;
    });
  }, [
    data.feeds,
    selectedRegions,
    modeFilter,
    qLow,
    regionLabelById,
    sort,
    referenceNowMs,
  ]);

  const hasActiveFilter =
    selectedRegions.size > 0 || modeFilter !== 'ALL' || qLow.length > 0;

  const resetFilters = () => {
    setSelectedRegions(new Set());
    setModeFilter('ALL');
    setQuery('');
  };

  const columns: ReadonlyArray<SortableColumn<AgencyDirectoryEntry>> = [
    {
      key: 'name',
      label: 'Agency',
      sortable: true,
      defaultDir: 'asc',
      renderCell: (feed) => (
        <div class="agd-cell-agency">
          <a
            href={`/agency/${encodeURIComponent(feed.entityId)}`}
            class="agd-agency-link"
          >
            {feed.name}
          </a>
          <div class="agd-cell-sub">
            {regionLabelById.get(feed.region) ?? feed.region}
            {activeFeedSet.has(feed.id) && (
              <>
                {' · '}
                <a href={`/changes?agency=${feed.id}`} class="agd-sub-link">
                  Updated
                </a>
              </>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'modes',
      label: 'Modes',
      sortable: false,
      renderCell: (feed) => (
        <span class="agd-mode-list">
          {feed.modes.map((m) => (
            <span key={m} dangerouslySetInnerHTML={{__html: modePillHtml(m)}} />
          ))}
        </span>
      ),
    },
    {
      key: 'stations',
      label: 'Stations',
      align: 'right',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono',
      renderCell: (feed) => feed.stationCount.toLocaleString(),
    },
    {
      key: 'routes',
      label: 'Routes',
      align: 'right',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono',
      renderCell: (feed) => feed.routeCount.toLocaleString(),
    },
    {
      key: 'runs',
      label: 'Weekday runs',
      align: 'right',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono',
      renderCell: (feed) => feed.weekdayTripCount.toLocaleString(),
    },
    {
      key: 'freshness',
      label: 'Freshness',
      sortable: true,
      defaultDir: 'desc',
      renderCell: (feed) => {
        const freshness = computeFeedFreshness(feed, referenceNowMs);
        return (
          <div class="agd-freshness-cell">
            <span class="agd-tag" data-freshness={freshness.tier}>
              {freshness.label}
            </span>
            <span class="agd-freshness-detail">{freshness.detail}</span>
          </div>
        );
      },
    },
  ];

  return (
    <div class="wg-stack wg-stack--md">
      <div class="agd-toolbar">
        <div class="agd-toolbar-left">
          <input
            id="agencies-search-input"
            type="search"
            aria-label="Search agency or region"
            class="input input-bordered input-sm agd-search-input"
            value={query}
            placeholder="Search agency or region..."
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <FilterCheckboxDropdown
            label="Region"
            selected={selectedRegions}
            options={activeRegions.map((r) => ({
              value: r.id,
              label: r.label,
              count: r.feedCount,
            }))}
            onChange={(next) => setSelectedRegions(next)}
          />
          <SegmentedControl
            ariaLabel="Service mode"
            className="agd-seg-wrap"
            value={modeFilter}
            options={MODE_OPTIONS.map((opt) => ({
              value: opt.id,
              label: opt.label,
            }))}
            onChange={(next) => setModeFilter(next)}
          />
        </div>
        <div class="agd-toolbar-right">
          <span role="status" aria-live="polite" class="mono agd-status-text">
            {sortedFeeds.length} of {data.feeds.length} agencies
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              class="btn btn-outline btn-sm"
              onClick={resetFilters}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {sortedFeeds.length === 0 ? (
        <div class="agd-empty">
          <p class="agd-empty-title">
            No transit agencies matched these filters.
          </p>
          <p class="agd-empty-copy">
            Try clearing the search query or switching back to all modes and
            regions.
          </p>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            onClick={resetFilters}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          <div class="agd-desktop-only">
            <SortableTable
              rows={sortedFeeds}
              columns={columns}
              getRowKey={(feed) => feed.id}
              sort={sort}
              onSortChange={setSort}
              caption="Supported transit agencies"
            />
          </div>

          <div class="agd-mobile-sort">
            <label for="agencies-mobile-sort" class="agd-mobile-sort-label">
              Sort
            </label>
            <select
              id="agencies-mobile-sort"
              class="explore-sort-select agd-mobile-sort-select"
              value={`${sort.col}:${sort.dir}`}
              onChange={(e) => {
                const selected = MOBILE_SORT_OPTIONS.find(
                  (opt) => `${opt.col}:${opt.dir}` === e.currentTarget.value,
                );
                if (selected) {
                  setSort({col: selected.col, dir: selected.dir});
                }
              }}
            >
              {MOBILE_SORT_OPTIONS.map((opt) => {
                const val = `${opt.col}:${opt.dir}`;
                return (
                  <option key={val} value={val}>
                    {opt.label}
                  </option>
                );
              })}
            </select>
          </div>

          <div class="wg-mcard-list agd-mobile-only">
            {sortedFeeds.map((feed) => {
              const freshness = computeFeedFreshness(feed, referenceNowMs);
              return (
                <div key={feed.id} class="wg-mcard">
                  <div class="wg-mcard-head">
                    <div class="wg-mcard-title">
                      <a href={`/agency/${encodeURIComponent(feed.entityId)}`}>
                        {feed.name}
                      </a>
                      <div class="wg-mcard-meta">
                        {regionLabelById.get(feed.region) ?? feed.region}
                        {activeFeedSet.has(feed.id) && (
                          <>
                            {' · '}
                            <a
                              href={`/changes?agency=${feed.id}`}
                              class="agd-sub-link"
                            >
                              Updated
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                    <span class="agd-tag" data-freshness={freshness.tier}>
                      {freshness.label}
                    </span>
                  </div>
                  <div class="agd-mode-list">
                    {feed.modes.map((m) => (
                      <span
                        key={m}
                        dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                      />
                    ))}
                  </div>
                  <div class="agd-freshness-detail">{freshness.detail}</div>
                  <div class="wg-mcard-stats">
                    <span class="wg-stat-vf">
                      <span class="wg-stat-vf-value">
                        {feed.stationCount.toLocaleString()}
                      </span>
                      <span class="wg-stat-vf-label">Stations</span>
                    </span>
                    <span class="wg-stat-vf">
                      <span class="wg-stat-vf-value">
                        {feed.routeCount.toLocaleString()}
                      </span>
                      <span class="wg-stat-vf-label">Routes</span>
                    </span>
                    <span class="wg-stat-vf">
                      <span class="wg-stat-vf-value">
                        {feed.weekdayTripCount.toLocaleString()}
                      </span>
                      <span class="wg-stat-vf-label">Weekday runs</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <section
        class="agd-freshness-key"
        aria-labelledby="agencies-freshness-key-heading"
      >
        <h2
          id="agencies-freshness-key-heading"
          class="agd-freshness-key-heading"
        >
          Schedule freshness
        </h2>
        <dl class="agd-freshness-key-list">
          {FRESHNESS_TIER_DEFINITIONS.map((def) => (
            <div key={def.tier} class="agd-freshness-key-item">
              <dt class="agd-freshness-key-term">
                <span class="agd-tag" data-freshness={def.tier}>
                  {def.label}
                </span>
              </dt>
              <dd class="agd-freshness-key-desc">{def.summary}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

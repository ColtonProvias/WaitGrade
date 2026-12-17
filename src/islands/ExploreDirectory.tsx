import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {REGIONS} from '../core/constants.js';
import {buildStationDirectoryCsv, triggerFileDownload} from '../core/export.js';
import {normalizeSearchText, scoreStationSearch} from '../core/search.js';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {
  ClientRegionShardMeta,
  FeedMetaEntry,
  RegionId,
  SiteIndex,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {fmtDur, modeNounsForModes} from '../design-system/tokens.js';
import {
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadRegionSearchStations,
} from './client-index.js';
import {
  MODE_FILTER_OPTIONS,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from './mode-filter.js';

/** Props for the interactive station & corridor directory island. */
export interface ExploreDirectoryProps {
  index: SiteIndex;
  totalStationCount?: number;
}

type ExploreSortMode = 'trips' | 'destinations' | 'alpha';

const DEFAULT_BUSIEST_LIMIT = 10;
const SEARCH_PAGE_SIZE = 24;

function mergeExploreStations(
  base: SiteIndex['stations'],
  incoming: SiteIndex['stations'],
): SiteIndex['stations'] {
  const bySlug = new Map<string, SiteIndex['stations'][number]>();
  for (const st of base) {
    bySlug.set(st.slug, st);
  }
  for (const st of incoming) {
    bySlug.set(st.slug, st);
  }
  return Array.from(bySlug.values());
}

function agencySlug(name: string): string {
  return normalizeSearchText(name).replace(/\s+/g, '-');
}

function normalizeAgencyFilter(
  raw: string,
  feedMeta?: Record<string, FeedMetaEntry>,
): string {
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === 'all') {
    return 'ALL';
  }
  if (feedMeta?.[clean]) {
    return clean;
  }
  const slug = agencySlug(clean);
  if (feedMeta) {
    for (const [fid, meta] of Object.entries(feedMeta)) {
      if (agencySlug(meta.name) === slug) {
        return fid;
      }
    }
  }
  return slug;
}

function downloadDirectoryCsv(stations: SiteIndex['stations']) {
  const csv = buildStationDirectoryCsv(stations);
  triggerFileDownload(csv, 'waitgrade-stations.csv', 'text/csv;charset=utf-8');
}

/**
 * Filterable directory showing the 10 busiest hubs by default and full search across indexed stations.
 */
export function ExploreDirectory({
  index,
  totalStationCount,
}: ExploreDirectoryProps) {
  const [liveIndex, setLiveIndex] = useState<SiteIndex>(index);
  const [regionMeta, setRegionMeta] = useState<
    Partial<Record<RegionId, ClientRegionShardMeta>>
  >({});
  const [liveTotalCount, setLiveTotalCount] = useState<number>(
    totalStationCount ?? index.stations.length,
  );
  const [bootstrapLoaded, setBootstrapLoaded] = useState(false);
  const [loadedRegions, setLoadedRegions] = useState<string[]>([]);
  const [allShardsLoaded, setAllShardsLoaded] = useState(false);
  const [failedShardAttempt, setFailedShardAttempt] = useState(-1);
  const [urlHydrated, setUrlHydrated] = useState(false);
  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [indexAttempt, setIndexAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [regionFilter, setRegionFilter] = useState('ALL');
  const [agencyFilter, setAgencyFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<ExploreSortMode>('trips');
  const [browseLimit, setBrowseLimit] = useState(DEFAULT_BUSIEST_LIMIT);
  const [visibleCount, setVisibleCount] = useState(SEARCH_PAGE_SIZE);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);

  const stationGridRef = useRef<HTMLDivElement>(null);
  const pendingRevealStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    const rParam = sp.get('region')?.trim().toLowerCase();
    const aParam = sp.get('agency')?.trim().toLowerCase();
    const mParam = sp.get('mode')?.trim().toUpperCase();
    const qParam = sp.get('q') ?? '';
    const sParam = sp.get('sort')?.trim().toLowerCase();

    if (rParam && (rParam === 'all' || REGIONS.some((r) => r.id === rParam))) {
      setRegionFilter(rParam === 'all' ? 'ALL' : rParam);
    }
    if (aParam && aParam !== 'all') {
      setAgencyFilter(normalizeAgencyFilter(aParam, liveIndex.feedMeta));
    }
    if (mParam && mParam !== 'ALL') {
      setModeFilter(normalizeModeFilterKey(mParam));
    }
    if (qParam) {
      setQuery(qParam);
    }
    if (sParam === 'trips' || sParam === 'destinations' || sParam === 'alpha') {
      setSortBy(sParam);
    }
    setUrlHydrated(true);
  }, []);

  useEffect(() => {
    let active = true;
    setIndexLoading(true);
    setIndexError(false);
    loadClientSiteIndex().then((payload) => {
      if (!active) {
        return;
      }
      if (payload?.stations?.length) {
        setLiveIndex((prev) => ({
          generatedAt: payload.generatedAt,
          specVersion: payload.specVersion,
          feedMeta: payload.feedMeta ?? prev.feedMeta,
          curatedMeta: payload.curatedMeta ?? prev.curatedMeta,
          feedGraph: payload.feedGraph ?? prev.feedGraph,
          stations: mergeExploreStations(prev.stations, payload.stations),
          featuredTrips:
            payload.featuredTrips.length > 0
              ? payload.featuredTrips
              : prev.featuredTrips,
        }));
        setRegionMeta(payload.regions ?? {});
        if (payload.totalStationCount > 0) {
          setLiveTotalCount(payload.totalStationCount);
        }
        setBootstrapLoaded(true);
        setIndexError(false);
      } else {
        setIndexError(true);
      }
      setIndexLoading(false);
    });
    return () => {
      active = false;
    };
  }, [indexAttempt]);

  const rawAgencyRegion =
    agencyFilter !== 'ALL'
      ? liveIndex.feedMeta?.[agencyFilter]?.region
      : undefined;
  const agencyRegion =
    rawAgencyRegion && rawAgencyRegion !== 'national'
      ? rawAgencyRegion
      : undefined;

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !urlHydrated ||
      !bootstrapLoaded ||
      failedShardAttempt === indexAttempt
    ) {
      return;
    }

    const qLen = query.trim().length;
    const regionNeedsLoad =
      regionFilter !== 'ALL' && !loadedRegions.includes(regionFilter);
    const agencyRegionNeedsLoad =
      regionFilter === 'ALL' &&
      agencyRegion !== undefined &&
      !loadedRegions.includes(agencyRegion);
    const needsAllShards =
      regionFilter === 'ALL' &&
      !allShardsLoaded &&
      (qLen >= 2 ||
        modeFilter !== 'ALL' ||
        (agencyFilter !== 'ALL' && !agencyRegion) ||
        (browseLimit > DEFAULT_BUSIEST_LIMIT &&
          browseLimit > liveIndex.stations.length &&
          liveIndex.stations.length < liveTotalCount));

    if (!regionNeedsLoad && !agencyRegionNeedsLoad && !needsAllShards) {
      return;
    }

    let active = true;
    setIndexLoading(true);
    setIndexError(false);

    if (needsAllShards) {
      loadAllRegionSearchStations().then((stations) => {
        if (!active) {
          return;
        }
        if (stations) {
          setLiveIndex((prev) => ({
            ...prev,
            stations: mergeExploreStations(prev.stations, stations),
          }));
          setAllShardsLoaded(true);
          setLoadedRegions(Object.keys(regionMeta));
          setIndexError(false);
        } else {
          setFailedShardAttempt(indexAttempt);
          setIndexError(true);
        }
        setIndexLoading(false);
      });
    } else {
      const targetRegion = regionNeedsLoad ? regionFilter : agencyRegion;
      if (!targetRegion) {
        setIndexLoading(false);
        return;
      }
      loadRegionSearchStations(targetRegion).then((stations) => {
        if (!active) {
          return;
        }
        if (stations) {
          setLiveIndex((prev) => ({
            ...prev,
            stations: mergeExploreStations(prev.stations, stations),
          }));
          setLoadedRegions((prev) =>
            prev.includes(targetRegion) ? prev : [...prev, targetRegion],
          );
          setIndexError(false);
        } else {
          setFailedShardAttempt(indexAttempt);
          setIndexError(true);
        }
        setIndexLoading(false);
      });
    }

    return () => {
      active = false;
    };
  }, [
    urlHydrated,
    bootstrapLoaded,
    regionFilter,
    query,
    modeFilter,
    agencyFilter,
    agencyRegion,
    browseLimit,
    liveIndex.stations.length,
    liveTotalCount,
    loadedRegions,
    allShardsLoaded,
    regionMeta,
    indexAttempt,
    failedShardAttempt,
  ]);

  useEffect(() => {
    if (!urlHydrated || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (regionFilter !== 'ALL') {
      params.set('region', regionFilter);
    } else {
      params.delete('region');
    }
    if (agencyFilter !== 'ALL') {
      params.set('agency', agencyFilter);
    } else {
      params.delete('agency');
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
    if (sortBy !== 'trips') {
      params.set('sort', sortBy);
    } else {
      params.delete('sort');
    }
    window.history.replaceState(null, '', url.toString());
  }, [urlHydrated, regionFilter, agencyFilter, modeFilter, query, sortBy]);

  const q = query.trim();

  const matchesRegion = (r?: string) => {
    if (regionFilter === 'ALL') {
      return true;
    }
    return r === regionFilter;
  };

  const modeTabs = useMemo(() => {
    const modeSet = new Set<string>();
    for (const st of liveIndex.stations) {
      if (regionFilter !== 'ALL' && st.region !== regionFilter) {
        continue;
      }
      for (const m of st.modes) {
        modeSet.add(normalizeModeFilterKey(m));
      }
    }
    if (liveIndex.feedMeta) {
      for (const meta of Object.values(liveIndex.feedMeta)) {
        if (!meta.mode) {
          continue;
        }
        if (regionFilter !== 'ALL' && meta.region !== regionFilter) {
          continue;
        }
        modeSet.add(normalizeModeFilterKey(meta.mode));
      }
    }
    const ordered: Array<{id: string; label: string}> = [
      {id: 'ALL', label: 'All modes'},
    ];
    for (const opt of MODE_FILTER_OPTIONS.slice(1)) {
      if (modeSet.has(opt.id)) {
        ordered.push({id: opt.id, label: opt.label});
      }
    }
    return ordered;
  }, [liveIndex.stations, liveIndex.feedMeta, regionFilter]);

  const agencyOptions = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const st of liveIndex.stations) {
      if (regionFilter !== 'ALL' && st.region !== regionFilter) {
        continue;
      }
      if (!stationMatchesModeFilter(st.modes, modeFilter)) {
        continue;
      }
      const feedIds = (st.feeds ?? []).filter((fid) => fid !== 'curated');
      if (feedIds.length > 0 && liveIndex.feedMeta) {
        for (const fid of feedIds) {
          const meta = liveIndex.feedMeta[fid];
          if (meta && !bySlug.has(fid)) {
            bySlug.set(fid, meta.name);
          }
        }
      } else {
        for (const svc of st.services) {
          const key = agencySlug(svc);
          if (key && !bySlug.has(key)) {
            bySlug.set(key, svc);
          }
        }
      }
    }
    if (liveIndex.feedMeta) {
      for (const [fid, meta] of Object.entries(liveIndex.feedMeta)) {
        if (regionFilter !== 'ALL' && meta.region !== regionFilter) {
          continue;
        }
        if (
          modeFilter !== 'ALL' &&
          (!meta.mode || !stationMatchesModeFilter([meta.mode], modeFilter))
        ) {
          continue;
        }
        if (!bySlug.has(fid)) {
          bySlug.set(fid, meta.name);
        }
      }
    }
    return Array.from(bySlug.entries())
      .map(([slug, label]) => ({slug, label}))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [liveIndex.stations, liveIndex.feedMeta, regionFilter, modeFilter]);

  const fullIndexLoaded =
    bootstrapLoaded &&
    (regionFilter !== 'ALL'
      ? loadedRegions.includes(regionFilter)
      : modeFilter === 'ALL' && agencyFilter === 'ALL'
        ? true
        : allShardsLoaded ||
          Boolean(agencyRegion && loadedRegions.includes(agencyRegion)));

  useEffect(() => {
    if (
      urlHydrated &&
      fullIndexLoaded &&
      modeFilter !== 'ALL' &&
      !modeTabs.some((tab) => tab.id === modeFilter)
    ) {
      setModeFilter('ALL');
    }
  }, [urlHydrated, fullIndexLoaded, modeFilter, modeTabs]);

  useEffect(() => {
    if (!urlHydrated || !fullIndexLoaded || agencyFilter === 'ALL') {
      return;
    }
    const canonical = normalizeAgencyFilter(agencyFilter, liveIndex.feedMeta);
    if (canonical !== agencyFilter) {
      setAgencyFilter(canonical);
      return;
    }
    if (!agencyOptions.some((ag) => ag.slug === agencyFilter)) {
      setAgencyFilter('ALL');
    }
  }, [
    urlHydrated,
    fullIndexLoaded,
    liveIndex.feedMeta,
    agencyFilter,
    agencyOptions,
  ]);

  const filteredStations = useMemo(() => {
    const activeFeedName =
      agencyFilter !== 'ALL'
        ? liveIndex.feedMeta?.[agencyFilter]?.name
        : undefined;
    const scored = liveIndex.stations
      .filter((st) => {
        if (regionFilter !== 'ALL' && st.region !== regionFilter) {
          return false;
        }
        if (!stationMatchesModeFilter(st.modes, modeFilter)) {
          return false;
        }
        if (agencyFilter !== 'ALL') {
          const hasFeed = Boolean(st.feeds?.includes(agencyFilter));
          const hasService = st.services.some(
            (svc) =>
              agencySlug(svc) === agencyFilter ||
              (activeFeedName ? svc === activeFeedName : false),
          );
          if (!hasFeed && !hasService) {
            return false;
          }
        }
        return true;
      })
      .map((st) => ({
        st,
        score: q ? scoreStationSearch(st, q) : 1,
      }))
      .filter((entry) => entry.score > 0);

    scored.sort((a, b) => {
      if (q && sortBy === 'trips' && b.score !== a.score) {
        return b.score - a.score;
      }
      if (sortBy === 'alpha') {
        return a.st.name.localeCompare(b.st.name);
      }
      if (sortBy === 'destinations') {
        return (
          b.st.destinationCount - a.st.destinationCount ||
          (b.st.weekdayTrips ?? 0) - (a.st.weekdayTrips ?? 0) ||
          (b.st.weekendTrips ?? 0) - (a.st.weekendTrips ?? 0) ||
          a.st.name.localeCompare(b.st.name)
        );
      }
      return (
        (b.st.weekdayTrips ?? 0) - (a.st.weekdayTrips ?? 0) ||
        (b.st.weekendTrips ?? 0) - (a.st.weekendTrips ?? 0) ||
        Number(Boolean(b.st.isFeatured)) - Number(Boolean(a.st.isFeatured)) ||
        b.score - a.score ||
        a.st.name.localeCompare(b.st.name)
      );
    });

    return scored.map((entry) => entry.st);
  }, [
    liveIndex.stations,
    liveIndex.feedMeta,
    q,
    modeFilter,
    regionFilter,
    agencyFilter,
    sortBy,
  ]);

  const topCities = useMemo(() => {
    const byCity = new Map<
      string,
      {city: string; citySlug: string; count: number; trips: number}
    >();
    for (const st of liveIndex.stations) {
      if (regionFilter !== 'ALL' && st.region !== regionFilter) {
        continue;
      }
      if (!st.citySlug || !st.city) {
        continue;
      }
      const existing = byCity.get(st.citySlug);
      if (existing) {
        existing.count += 1;
        existing.trips += st.weekdayTrips ?? 0;
      } else {
        byCity.set(st.citySlug, {
          city: st.city,
          citySlug: st.citySlug,
          count: 1,
          trips: st.weekdayTrips ?? 0,
        });
      }
    }
    return Array.from(byCity.values())
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.trips - a.trips ||
          a.city.localeCompare(b.city),
      )
      .slice(0, 10);
  }, [liveIndex.stations, regionFilter]);

  const filteredTrips = useMemo(() => {
    const activeFeedName =
      agencyFilter !== 'ALL'
        ? liveIndex.feedMeta?.[agencyFilter]?.name
        : undefined;
    const inRegion = liveIndex.featuredTrips.filter((t) => {
      if (!matchesRegion(t.region)) {
        return false;
      }
      if (
        agencyFilter !== 'ALL' &&
        !t.operators.some(
          (op) =>
            agencySlug(op) === agencyFilter ||
            (activeFeedName ? op === activeFeedName : false),
        )
      ) {
        return false;
      }
      return true;
    });
    const qLow = q.toLowerCase();
    if (!qLow) {
      const tiered = inRegion.filter((t) => t.hasTiers);
      return (tiered.length > 0 ? tiered : inRegion).slice(0, 6);
    }
    return inRegion
      .filter(
        (t) =>
          t.originName.toLowerCase().includes(qLow) ||
          t.destName.toLowerCase().includes(qLow) ||
          t.originCode.toLowerCase().includes(qLow) ||
          t.destCode.toLowerCase().includes(qLow) ||
          t.operators.some((o) => o.toLowerCase().includes(qLow)),
      )
      .slice(0, 8);
  }, [
    liveIndex.featuredTrips,
    liveIndex.feedMeta,
    q,
    regionFilter,
    agencyFilter,
  ]);

  const regionTabs = useMemo(() => {
    const activeRegions = new Set<string>(Object.keys(regionMeta));
    for (const s of liveIndex.stations) {
      if (s.region) {
        activeRegions.add(s.region);
      }
    }
    return [
      {id: 'ALL', label: 'All Regions'},
      ...REGIONS.filter((r) => activeRegions.has(r.id)).map((r) => ({
        id: r.id,
        label: r.label,
      })),
    ];
  }, [liveIndex.stations, regionMeta]);

  const isSearching = q.length > 0 || agencyFilter !== 'ALL';
  const activeLimit = isSearching ? visibleCount : browseLimit;
  const shownStations = filteredStations.slice(0, activeLimit);

  useEffect(() => {
    const revealStart = pendingRevealStartRef.current;
    if (revealStart === null) {
      return;
    }
    pendingRevealStartRef.current = null;
    const cards = stationGridRef.current?.querySelectorAll(
      'a.explore-station-card',
    );
    const target = cards?.[revealStart] as HTMLElement | undefined;
    target?.focus();
  }, [shownStations.length]);

  const activeRegionTotal =
    regionFilter !== 'ALL'
      ? regionMeta[regionFilter as RegionId]?.stationCount
      : undefined;
  const poolTotal =
    modeFilter === 'ALL' && agencyFilter === 'ALL' && !q
      ? regionFilter === 'ALL'
        ? Math.max(
            totalStationCount ?? 0,
            liveTotalCount,
            liveIndex.stations.length,
          )
        : Math.max(activeRegionTotal ?? 0, filteredStations.length)
      : filteredStations.length;

  const activeSecondaryCount =
    (modeFilter !== 'ALL' ? 1 : 0) +
    (agencyFilter !== 'ALL' ? 1 : 0) +
    (sortBy !== 'trips' ? 1 : 0);

  const liveStatus = hasInteracted
    ? `Showing ${shownStations.length} of ${filteredStations.length.toLocaleString()} matching stations.`
    : '';

  return (
    <div class="island-stack">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Search, Region, Agency & Mode Filters */}
      <div class="web-card explore-filter-card">
        <div
          class="explore-tab-row explore-region-rail"
          role="group"
          aria-label="Filter by region"
        >
          {regionTabs.map((reg) => {
            const active = regionFilter === reg.id;
            return (
              <button
                key={reg.id}
                type="button"
                aria-pressed={active}
                data-region={reg.id}
                onClick={() => {
                  setHasInteracted(true);
                  setRegionFilter(reg.id);
                  setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                  setVisibleCount(SEARCH_PAGE_SIZE);
                }}
                class={`explore-region-btn${active ? ' is-active' : ''}`}
              >
                {reg.label}
              </button>
            );
          })}
        </div>

        <div class="explore-search-row">
          <input
            type="search"
            aria-label="Search stations, codes, cities, or transit agencies"
            placeholder="Search station name, code (e.g. USSFO-MLBR, JPKYO-KYO), city, or agency..."
            value={query}
            onInput={(e) => {
              setHasInteracted(true);
              setQuery((e.target as HTMLInputElement).value);
              setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
              setVisibleCount(SEARCH_PAGE_SIZE);
            }}
            class="explore-search-input"
          />

          <button
            type="button"
            aria-expanded={mobileFiltersOpen}
            aria-controls="explore-secondary-filters"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            class="explore-mobile-filter-toggle"
          >
            <span>
              Filters &amp; sort
              {activeSecondaryCount > 0 ? ` (${activeSecondaryCount})` : ''}
            </span>
            <span aria-hidden="true">{mobileFiltersOpen ? '▴' : '▾'}</span>
          </button>

          <div
            id="explore-secondary-filters"
            class={`explore-secondary-filters${mobileFiltersOpen ? ' is-open' : ''}`}
          >
            <select
              aria-label="Filter by agency"
              value={agencyFilter}
              onChange={(e) => {
                setHasInteracted(true);
                setAgencyFilter((e.currentTarget as HTMLSelectElement).value);
                setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                setVisibleCount(SEARCH_PAGE_SIZE);
              }}
              class="explore-sort-select"
            >
              <option value="ALL">All agencies</option>
              {agencyFilter !== 'ALL' &&
                !agencyOptions.some((ag) => ag.slug === agencyFilter) && (
                  <option value={agencyFilter}>
                    {liveIndex.feedMeta?.[agencyFilter]?.name ?? agencyFilter}
                  </option>
                )}
              {agencyOptions.map((ag) => (
                <option key={ag.slug} value={ag.slug}>
                  {ag.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort stations"
              value={sortBy}
              onChange={(e) => {
                setHasInteracted(true);
                setSortBy(
                  (e.currentTarget as HTMLSelectElement)
                    .value as ExploreSortMode,
                );
                setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                setVisibleCount(SEARCH_PAGE_SIZE);
              }}
              class="explore-sort-select"
            >
              <option value="trips">Sort: Busiest</option>
              <option value="destinations">Sort: Most destinations</option>
              <option value="alpha">Sort: A–Z</option>
            </select>
            <div
              class="explore-tab-row explore-mode-rail"
              role="group"
              aria-label="Filter by mode"
            >
              {modeTabs.map((tab) => {
                const active = modeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setHasInteracted(true);
                      setModeFilter(tab.id);
                      setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                      setVisibleCount(SEARCH_PAGE_SIZE);
                    }}
                    class={`explore-mode-btn${active ? ' is-active' : ''}`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {indexError && (
        <div role="alert" class="index-load-error">
          <span>
            Unable to load the full station index. Busiest regional stations
            remain available below.
          </span>
          <button
            type="button"
            disabled={indexLoading}
            onClick={() => setIndexAttempt((n) => n + 1)}
            class="index-retry-btn"
          >
            {indexLoading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      {/* Browse by City Quick Links */}
      {topCities.length > 0 && (
        <nav class="explore-city-strip" aria-label="Browse by city">
          <span class="explore-city-kicker">Browse by city:</span>
          {topCities.map((c) => (
            <a
              key={c.citySlug}
              href={`/location/${c.citySlug}`}
              class="explore-city-chip"
            >
              {c.city} ({c.count})
            </a>
          ))}
        </nav>
      )}

      {/* Stations Grid */}
      <section aria-labelledby="explore-stations-heading">
        <div class="explore-section-head">
          <h2 id="explore-stations-heading" class="explore-section-title">
            {isSearching
              ? `MATCHING STATIONS (${filteredStations.length.toLocaleString()})`
              : `BUSIEST STATIONS (TOP ${shownStations.length} OF ${poolTotal.toLocaleString()})`}
            {!isSearching && (
              <span class="explore-count-note">
                {' '}
                — search above or filter by region &amp; agency
              </span>
            )}
          </h2>
          {filteredStations.length > 0 && (
            <button
              type="button"
              onClick={() => downloadDirectoryCsv(filteredStations)}
              class="sb-text-btn"
            >
              Export CSV
            </button>
          )}
        </div>
        {shownStations.length === 0 ? (
          <div class="empty-state">
            <p>No stations match {query ? `"${query}"` : 'these filters'}.</p>
            <p class="empty-state-note">
              WaitGrade covers fixed-route rail, metro, light rail, BRT, and
              ferry across 10 North American metros, Amtrak, and Shinkansen
              (excluding local buses).{' '}
              <a href="/agencies" class="link">
                See supported agencies &amp; feeds
              </a>
            </p>
          </div>
        ) : (
          <div ref={stationGridRef} class="grid-3col">
            {shownStations.map((st) => {
              const multiService = st.services.length >= 2;
              const nouns = modeNounsForModes(st.modes);
              const hasGrades = Boolean(st.wdGrade && st.weGrade);
              const weekendTrips = st.weekendTrips ?? 0;
              return (
                <a
                  key={st.slug}
                  href={`/station/${st.slug}`}
                  class={`web-card explore-station-card${multiService ? ' is-multi-service' : ''}`}
                >
                  <div>
                    <div class="explore-station-top">
                      <div class="explore-station-name">{st.name}</div>
                      {hasGrades && st.wdGrade && st.weGrade ? (
                        <span
                          class="island-shrink-0"
                          dangerouslySetInnerHTML={{
                            __html: renderBadgeHtml({
                              wd: st.wdGrade,
                              we: st.weGrade,
                              size: 'micro',
                              lockup: 'none',
                              condense: shouldCondenseDaily(
                                st.wdGrade,
                                st.weGrade,
                              ),
                              width: 'slim',
                            }),
                          }}
                        />
                      ) : (
                        <span class="explore-station-code">{st.code}</span>
                      )}
                    </div>
                    <div class="explore-station-loc">
                      {st.city}
                      {multiService ? ` · ${st.services.join(' · ')}` : ''}
                    </div>
                  </div>
                  <div class="explore-station-foot">
                    <div class="explore-station-modes">
                      {st.modes.map((m) => (
                        <span
                          key={m}
                          dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                        />
                      ))}
                      {st.sourceKind === 'curated-estimate' && (
                        <span class="explore-curated-tag">Curated</span>
                      )}
                    </div>
                    <span class="explore-station-trips">
                      {st.weekdayTrips > 0
                        ? `${st.weekdayTrips.toLocaleString()} WD ${nouns.plural}`
                        : weekendTrips > 0
                          ? `Weekends only · ${weekendTrips.toLocaleString()} WE ${weekendTrips === 1 ? nouns.singular : nouns.plural}`
                          : `${st.destinationCount} ${st.destinationCount === 1 ? 'corridor' : 'corridors'}`}{' '}
                      <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </a>
              );
            })}
          </div>
        )}
        {Math.max(poolTotal, filteredStations.length) > activeLimit && (
          <div class="explore-more-row">
            <button
              type="button"
              onClick={() => {
                setHasInteracted(true);
                const prevLimit = activeLimit;
                const totalAvailable = Math.max(
                  poolTotal,
                  filteredStations.length,
                );
                const nextLimit = prevLimit + SEARCH_PAGE_SIZE;
                if (nextLimit >= totalAvailable) {
                  pendingRevealStartRef.current = prevLimit;
                }
                if (isSearching) {
                  setVisibleCount((n) => n + SEARCH_PAGE_SIZE);
                } else {
                  setBrowseLimit((n) => n + SEARCH_PAGE_SIZE);
                }
              }}
              class="explore-more-btn"
            >
              Load +
              {Math.min(
                SEARCH_PAGE_SIZE,
                Math.max(poolTotal, filteredStations.length) - activeLimit,
              )}{' '}
              more (
              {(
                Math.max(poolTotal, filteredStations.length) - activeLimit
              ).toLocaleString()}{' '}
              remaining)
            </button>
          </div>
        )}
      </section>

      {/* Featured Corridors */}
      {filteredTrips.length > 0 && (
        <section aria-labelledby="explore-corridors-heading">
          <h2 id="explore-corridors-heading" class="explore-section-title">
            {q || regionFilter !== 'ALL' || agencyFilter !== 'ALL'
              ? 'FEATURED CORRIDORS IN VIEW'
              : 'FEATURED CORRIDORS'}
          </h2>
          <div class="grid-2col explore-trips-grid">
            {filteredTrips.map((t) => (
              <a
                key={t.tripSlug}
                href={`/trip/${t.tripSlug}`}
                class="web-card explore-trip-card"
              >
                <div class="island-min0">
                  <div class="explore-trip-name">
                    {t.originName} → {t.destName}
                  </div>
                  <div class="explore-trip-meta">
                    {t.operators.join(' · ')} · {t.tier} (
                    {Math.round(t.distanceKm)} km)
                    {t.fastestDurMin ? ` · ~${fmtDur(t.fastestDurMin)}` : ''}
                    {t.hasTiers ? ' · Options available' : ''}
                  </div>
                </div>
                <div
                  dangerouslySetInnerHTML={{
                    __html: renderBadgeHtml({
                      wd: t.wdGrade,
                      we: t.weGrade,
                      size: 'compact',
                      lockup: 'right',
                      condense: true,
                    }),
                  }}
                />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

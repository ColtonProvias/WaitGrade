import {useEffect, useMemo, useState} from 'preact/hooks';
import {computeFeedFreshness} from '../core/agency-freshness.js';
import type {
  AgenciesDirectoryData,
  AgencyDirectoryEntry,
  GradeDistribution,
} from '../core/types.js';
import {DisclosureChevron} from '../components/ui/DisclosureChevron.tsx';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import {modePillHtml} from '../design-system/icons.js';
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

function summarizeGradeDistribution(dist: GradeDistribution): {
  total: number;
  srSummary: string;
  items: Array<{
    key: keyof GradeDistribution;
    attr: string;
    label: string;
    count: number;
    pct: number;
  }>;
} {
  const total = dist.A + dist.B + dist.C + dist.D + dist.F + dist.dash;
  const items = GRADE_BUCKETS.map((b) => ({
    ...b,
    count: dist[b.key],
    pct: total > 0 ? Math.round((dist[b.key] / total) * 100) : 0,
  })).filter((item) => item.count > 0);
  const srParts = items.map((item) =>
    item.label === '—'
      ? `${item.count} ungraded`
      : `${item.count} Grade ${item.label}`,
  );
  return {
    total,
    srSummary: srParts.length > 0 ? srParts.join(', ') : 'No graded stations',
    items,
  };
}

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
    feed.operatorGroup ?? '',
    regionLabel,
    feed.coverage.includedSummary,
    feed.coverage.excludedSummary,
    ...feed.modes,
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(qLow);
}

/**
 * Interactive metro, mode, and keyword filterable directory of WaitGrade's
 * official GTFS transit agency feeds.
 */
export function AgenciesDirectory({
  data,
  initialNowMs,
  activeFeedIds,
}: AgenciesDirectoryProps) {
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [modeFilter, setModeFilter] = useState<string>('ALL');
  const [query, setQuery] = useState<string>('');
  const [urlHydrated, setUrlHydrated] = useState<boolean>(false);
  const [referenceNowMs, setReferenceNowMs] = useState<number>(() => {
    if (initialNowMs !== undefined && Number.isFinite(initialNowMs)) {
      return initialNowMs;
    }
    const parsed = Date.parse(data.generatedAt);
    return Number.isFinite(parsed) ? Math.min(Date.now(), parsed) : Date.now();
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
    setReferenceNowMs(Date.now());
    if (typeof window === 'undefined') {
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    const rParam = sp.get('region')?.trim().toLowerCase();
    const mParam = sp.get('mode')?.trim().toUpperCase();
    const qParam = sp.get('q') ?? '';

    if (
      rParam &&
      (rParam === 'all' || activeRegions.some((r) => r.id === rParam))
    ) {
      setRegionFilter(rParam === 'all' ? 'ALL' : rParam);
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
  }, [activeRegions]);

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
  }, [urlHydrated, regionFilter, modeFilter, query]);

  const qLow = query.trim().toLowerCase();

  const filteredFeeds = useMemo(
    () =>
      data.feeds.filter((feed) => {
        if (regionFilter !== 'ALL' && feed.region !== regionFilter) {
          return false;
        }
        if (
          modeFilter !== 'ALL' &&
          !feed.modes.includes(
            modeFilter as AgencyDirectoryEntry['modes'][number],
          )
        ) {
          return false;
        }
        return matchesSearch(
          feed,
          regionLabelById.get(feed.region) ?? feed.region,
          qLow,
        );
      }),
    [data.feeds, regionFilter, modeFilter, qLow, regionLabelById],
  );

  const visibleRegionGroups = useMemo(() => {
    const byRegion = new Map<string, AgencyDirectoryEntry[]>();
    for (const feed of filteredFeeds) {
      const list = byRegion.get(feed.region);
      if (list) {
        list.push(feed);
      } else {
        byRegion.set(feed.region, [feed]);
      }
    }
    return activeRegions
      .map((region) => ({
        region,
        feeds: byRegion.get(region.id) ?? [],
      }))
      .filter((group) => group.feeds.length > 0);
  }, [filteredFeeds, activeRegions]);

  const hasActiveFilter =
    regionFilter !== 'ALL' || modeFilter !== 'ALL' || qLow.length > 0;

  const resetFilters = () => {
    setRegionFilter('ALL');
    setModeFilter('ALL');
    setQuery('');
  };

  return (
    <div class="wg-stack wg-stack--lg">
      <section
        class="wg-panel wg-panel--compact wg-stack"
        aria-label="Filter supported transit agencies"
      >
        <div class="wg-stack wg-stack--sm">
          <span class="wg-field-label" id="agencies-metro-label">
            Metro or network
          </span>
          <SegmentedControl
            ariaLabel="Metro or network"
            className="agd-seg-wrap"
            value={regionFilter}
            options={[
              {value: 'ALL', label: 'All metros', count: data.feeds.length},
              ...activeRegions.map((reg) => ({
                value: reg.id,
                label: reg.label,
                count: reg.feedCount,
              })),
            ]}
            onChange={(next) => setRegionFilter(next)}
          />
        </div>

        <div class="agd-filter-split">
          <div class="wg-stack wg-stack--sm">
            <span class="wg-field-label" id="agencies-mode-label">
              Service mode
            </span>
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

          <div class="wg-stack wg-stack--sm">
            <label for="agencies-search-input" class="wg-field-label">
              Search agency, line, or exclusion
            </label>
            <div class="agd-search-box">
              <input
                id="agencies-search-input"
                type="search"
                class="input input-bordered input-sm"
                value={query}
                placeholder="e.g. MBTA, BART, Caltrain, LIRR, Silver Line..."
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  class="btn btn-ghost btn-sm agd-clear-btn"
                  aria-label="Clear agency search"
                  onClick={() => setQuery('')}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        <div class="agd-status-row">
          <p role="status" aria-live="polite" class="agd-status-text">
            Showing <strong>{filteredFeeds.length}</strong> of{' '}
            {data.feeds.length} official GTFS feeds across{' '}
            {visibleRegionGroups.length}{' '}
            {visibleRegionGroups.length === 1 ? 'region' : 'regions'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              class="btn btn-outline btn-sm"
              onClick={resetFilters}
            >
              Reset filters
            </button>
          )}
        </div>
      </section>

      {filteredFeeds.length === 0 ? (
        <div class="wg-panel agd-empty">
          <p class="agd-empty-title">
            No official GTFS feeds matched these filters.
          </p>
          <p class="agd-empty-copy">
            Try clearing the keyword query or switching back to all modes and
            metros.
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
        <div class="wg-stack wg-stack--lg">
          {visibleRegionGroups.map(({region, feeds}) => (
            <section
              key={region.id}
              id={`region-${region.id}`}
              class="wg-stack wg-stack--sm"
              aria-labelledby={`heading-region-${region.id}`}
            >
              <div class="agd-region-head">
                <h2 id={`heading-region-${region.id}`} class="agd-region-title">
                  {region.label}
                </h2>
                <span class="mono agd-region-meta">
                  {hasActiveFilter ? (
                    <>
                      {feeds.length} of {region.feedCount}{' '}
                      {region.feedCount === 1 ? 'feed' : 'feeds'}
                    </>
                  ) : (
                    <>
                      {feeds.length} {feeds.length === 1 ? 'feed' : 'feeds'} ·{' '}
                      {region.stationCount.toLocaleString()}{' '}
                      {region.stationCount === 1 ? 'station' : 'stations'}
                    </>
                  )}
                </span>
              </div>

              <div class="wg-stack wg-stack--sm">
                {feeds.map((feed) => {
                  const freshness = computeFeedFreshness(feed, referenceNowMs);
                  const grades = summarizeGradeDistribution(
                    feed.gradeDistribution,
                  );
                  const isSupp = feed.feedKind === 'gtfs-static-supplemented';
                  return (
                    <article
                      key={feed.id}
                      id={feed.id}
                      class="wg-panel wg-panel--compact wg-stack wg-stack--sm"
                    >
                      <div class="agd-card-head">
                        <div class="agd-identity">
                          <div class="agd-title-line">
                            <h3 class="agd-name">{feed.name}</h3>
                            {feed.operatorGroup && (
                              <span class="agd-tag">{feed.operatorGroup}</span>
                            )}
                          </div>
                          <div class="agd-region-meta">{feed.agencyName}</div>
                        </div>

                        <div class="agd-badges">
                          <span class="agd-mode-list">
                            {feed.modes.map((m) => (
                              <span
                                key={m}
                                dangerouslySetInnerHTML={{
                                  __html: modePillHtml(m),
                                }}
                              />
                            ))}
                          </span>
                          <span
                            class={`provenance-pill${isSupp ? ' provenance-pill--gtfs' : ''}`}
                          >
                            {isSupp ? 'Supplemented GTFS' : 'Official GTFS'}
                          </span>
                          {feed.hostProvider && (
                            <span class="station-code-pill">
                              Via {feed.hostProvider}
                            </span>
                          )}
                        </div>
                      </div>

                      <div class="agd-meta-row">
                        <span class="agd-tag" data-freshness={freshness.tier}>
                          {freshness.label}
                        </span>
                        <span>{freshness.detail}</span>
                        <span class="mono">
                          WD {feed.repDates.weekday} · Sat{' '}
                          {feed.repDates.saturday} · Sun {feed.repDates.sunday}
                          {feed.calendarEndDate
                            ? ` · Cal ends ${feed.calendarEndDate}`
                            : ''}
                        </span>
                      </div>

                      <div class="agd-coverage">
                        <div class="agd-coverage-col">
                          <span class="agd-coverage-label agd-coverage-label--inc">
                            Included
                          </span>
                          <p class="agd-coverage-text">
                            {feed.coverage.includedSummary}
                          </p>
                        </div>
                        <div class="agd-coverage-col">
                          <span class="agd-coverage-label agd-coverage-label--exc">
                            Excluded
                          </span>
                          <p class="agd-coverage-text">
                            {feed.coverage.excludedSummary}
                          </p>
                        </div>
                      </div>

                      <div class="agd-metrics">
                        <div class="mono agd-stats-line">
                          <span>
                            <strong>
                              {feed.stationCount.toLocaleString()}
                            </strong>{' '}
                            {feed.stationCount === 1 ? 'station' : 'stations'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            <strong>{feed.routeCount}</strong>{' '}
                            {feed.routeCount === 1 ? 'route' : 'routes'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            <strong>
                              {feed.weekdayTripCount.toLocaleString()}
                            </strong>{' '}
                            {feed.weekdayTripCount === 1
                              ? 'weekday run'
                              : 'weekday runs'}
                          </span>
                          {feed.featuredCorridorCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                <strong>{feed.featuredCorridorCount}</strong>{' '}
                                featured{' '}
                                {feed.featuredCorridorCount === 1
                                  ? 'route'
                                  : 'routes'}
                              </span>
                            </>
                          )}
                        </div>

                        {grades.total > 0 && (
                          <div class="agency-grade-wrap">
                            <span class="sr-only">
                              Weekday station grade distribution for {feed.name}
                              : {grades.srSummary}.
                            </span>
                            <div class="agency-grade-bar" aria-hidden="true">
                              {grades.items.map((item) => (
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
                            <div
                              class="mono agency-grade-legend"
                              aria-hidden="true"
                            >
                              {grades.items.map((item) => (
                                <span
                                  key={item.key}
                                  class="agency-grade-legend-item"
                                >
                                  <span
                                    class="agency-grade-dot"
                                    data-grade-seg={item.attr}
                                  />
                                  <span>
                                    {item.label} {item.count}
                                  </span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div class="agd-actions">
                        <a
                          href={
                            feed.region === 'national'
                              ? `/explore?agency=${feed.id}`
                              : `/explore?region=${feed.region}&agency=${feed.id}`
                          }
                          class="btn btn-primary btn-sm"
                        >
                          Explore {feed.stationCount.toLocaleString()}{' '}
                          {feed.stationCount === 1 ? 'station' : 'stations'}{' '}
                          <span aria-hidden="true">→</span>
                        </a>
                        <div class="agd-links">
                          <a
                            href={`/agency/${encodeURIComponent(feed.entityId)}`}
                            class="link"
                          >
                            View overview <span aria-hidden="true">→</span>
                          </a>
                          {feed.websiteUrl && (
                            <a
                              href={feed.websiteUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="link"
                            >
                              Agency website <span aria-hidden="true">↗</span>
                              <span class="sr-only"> (opens in a new tab)</span>
                            </a>
                          )}
                          <a
                            href={feed.agencyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="link"
                          >
                            Developer portal <span aria-hidden="true">↗</span>
                            <span class="sr-only"> (opens in a new tab)</span>
                          </a>
                          <a
                            href={feed.termsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="link"
                          >
                            {feed.licenseName} <span aria-hidden="true">↗</span>
                            <span class="sr-only"> (opens in a new tab)</span>
                          </a>
                          {feed.sourceUrl && (
                            <a
                              href={feed.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="link"
                            >
                              Raw GTFS feed <span aria-hidden="true">↗</span>
                              <span class="sr-only"> (opens in a new tab)</span>
                            </a>
                          )}
                          {activeFeedSet.has(feed.id) && (
                            <a href={`/changes?agency=${feed.id}`} class="link">
                              Updated this week{' '}
                              <span aria-hidden="true">→</span>
                            </a>
                          )}
                        </div>
                      </div>

                      <details class="details-disclosure agd-drawer">
                        <summary class="agd-drawer-summary">
                          <span>Attribution &amp; agency disclaimer</span>
                          <DisclosureChevron />
                        </summary>
                        <div class="agd-drawer-body">
                          <p class="wg-muted">{feed.attributionText}</p>
                          {feed.requiredDisclaimer && (
                            <p class="wg-muted">{feed.requiredDisclaimer}</p>
                          )}
                        </div>
                      </details>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

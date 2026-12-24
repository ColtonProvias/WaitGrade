import {useEffect, useRef, useState} from 'preact/hooks';
import type {StationsSortMode} from '../core/stations-search.js';
import type {ClientSiteStation} from '../core/types.js';
import {searchStationsApi} from './client-index.js';

/** Options controlling bounded `/api/v1/stations` queries and pagination on `/explore`. */
export interface UseExploreStationsOptions {
  readonly urlHydrated: boolean;
  readonly regionFilter: string;
  readonly agencyFilter: string;
  readonly modeFilter: string;
  readonly query: string;
  readonly sortBy: StationsSortMode;
  readonly sortDir: 'asc' | 'desc';
  readonly initialLimit: number;
  readonly pageSize: number;
  readonly retryAttempt: number;
}

/** Bounded remote page state returned by `useExploreStations`. */
export interface RemoteExplorePage {
  readonly key: string;
  readonly stations: readonly ClientSiteStation[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

function appendUniqueStations(
  prev: readonly ClientSiteStation[],
  incoming: readonly ClientSiteStation[],
): ClientSiteStation[] {
  const seen = new Set(prev.map((s) => s.slug));
  const merged = [...prev];
  for (const st of incoming) {
    if (!seen.has(st.slug)) {
      seen.add(st.slug);
      merged.push(st);
    }
  }
  return merged;
}

/**
 * Fetches paginated, filtered, and sorted station results from `GET /api/v1/stations`
 * on demand (leaving the initial 10-hub default view zero-fetch and SSR-identical).
 */
export function useExploreStations({
  urlHydrated,
  regionFilter,
  agencyFilter,
  modeFilter,
  query,
  sortBy,
  sortDir,
  initialLimit,
  pageSize,
  retryAttempt,
}: UseExploreStationsOptions) {
  const [remotePage, setRemotePage] = useState<RemoteExplorePage | null>(null);
  const [remoteRequested, setRemoteRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [apiError, setApiError] = useState(false);

  const loadMoreControllerRef = useRef<AbortController | null>(null);

  const isDefaultBrowse =
    regionFilter === 'ALL' &&
    agencyFilter === 'ALL' &&
    modeFilter === 'ALL' &&
    !query &&
    sortBy === 'trips' &&
    sortDir === 'desc';

  const queryKey = JSON.stringify([
    regionFilter,
    agencyFilter,
    modeFilter,
    query,
    sortBy,
    sortDir,
  ]);
  const needsRemote = !isDefaultBrowse || remoteRequested;

  useEffect(() => {
    if (isDefaultBrowse && !remoteRequested) {
      setRemotePage(null);
      setApiError(false);
      setLoading(false);
    }
  }, [isDefaultBrowse, remoteRequested]);

  useEffect(() => {
    if (typeof window === 'undefined' || !urlHydrated || !needsRemote) {
      return;
    }
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;
    setLoadingMore(false);

    const controller = new AbortController();
    const requestLimit = Math.min(
      100,
      isDefaultBrowse ? initialLimit + pageSize : initialLimit,
    );
    const delayMs = query.length > 0 ? 120 : 0;

    setLoading(true);
    setApiError(false);

    const timer = window.setTimeout(() => {
      void searchStationsApi(
        {
          region: regionFilter !== 'ALL' ? regionFilter : undefined,
          agency: agencyFilter !== 'ALL' ? agencyFilter : undefined,
          mode: modeFilter !== 'ALL' ? modeFilter : undefined,
          q: query || undefined,
          sort: sortBy,
          dir: sortDir,
          limit: requestLimit,
        },
        {signal: controller.signal},
      ).then((res) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoading(false);
        if (!res) {
          setApiError(true);
          return;
        }
        setApiError(false);
        setRemotePage({
          key: queryKey,
          stations: res.stations,
          total: res.total,
          hasMore: res.hasMore,
          nextCursor: res.nextCursor,
        });
      });
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    urlHydrated,
    needsRemote,
    isDefaultBrowse,
    queryKey,
    regionFilter,
    agencyFilter,
    modeFilter,
    query,
    sortBy,
    sortDir,
    initialLimit,
    pageSize,
    retryAttempt,
  ]);

  const loadMore = () => {
    if (typeof window === 'undefined') {
      return;
    }
    if (!needsRemote) {
      setRemoteRequested(true);
      return;
    }
    if (
      !remotePage ||
      remotePage.key !== queryKey ||
      !remotePage.hasMore ||
      !remotePage.nextCursor ||
      loadingMore
    ) {
      return;
    }
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setLoadingMore(true);

    void searchStationsApi(
      {
        region: regionFilter !== 'ALL' ? regionFilter : undefined,
        agency: agencyFilter !== 'ALL' ? agencyFilter : undefined,
        mode: modeFilter !== 'ALL' ? modeFilter : undefined,
        q: query || undefined,
        sort: sortBy,
        dir: sortDir,
        limit: pageSize,
        cursor: remotePage.nextCursor,
      },
      {signal: controller.signal},
    ).then((res) => {
      if (controller.signal.aborted) {
        return;
      }
      setLoadingMore(false);
      if (!res) {
        setApiError(true);
        return;
      }
      setApiError(false);
      setRemotePage((prev) => {
        if (!prev || prev.key !== queryKey) {
          return prev;
        }
        const stations = appendUniqueStations(prev.stations, res.stations);
        return {
          key: queryKey,
          stations,
          total: res.total,
          hasMore: res.hasMore && stations.length < res.total,
          nextCursor: res.nextCursor,
        };
      });
    });
  };

  const resetPagination = () => {
    setRemoteRequested(false);
  };

  const activeRemote =
    remotePage && remotePage.key === queryKey ? remotePage : null;

  return {
    activeRemote,
    loading,
    loadingMore,
    apiError,
    loadMore,
    resetPagination,
  };
}

import {afterEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from './constants.js';
import type {ChangelogData} from './types.js';
import {
  MAX_WATCHLIST_ITEMS,
  WATCHLIST_STORAGE_KEY,
  WATCHLIST_UPDATED_EVENT,
  matchWatchlistChanges,
  type WatchlistItemInput,
} from './watchlist.js';
import {
  clearWatchlist,
  isPinned,
  loadWatchlist,
  removeWatchlistItem,
  syncHasPinsAttribute,
  toggleWatchlistItem,
} from '../islands/watchlist-storage.js';

interface MockStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function installBrowserStubs(storageImpl?: MockStorage): {
  attrs: Map<string, string>;
  events: string[];
  rawStore: Map<string, string>;
} {
  const rawStore = new Map<string, string>();
  const attrs = new Map<string, string>();
  const events: string[] = [];

  const storage: MockStorage = storageImpl ?? {
    getItem: (k) => rawStore.get(k) ?? null,
    setItem: (k, v) => {
      rawStore.set(k, v);
    },
    removeItem: (k) => {
      rawStore.delete(k);
    },
  };

  vi.stubGlobal('window', {
    localStorage: storage,
    dispatchEvent: (ev: Event) => {
      events.push(ev.type);
      return true;
    },
  });
  vi.stubGlobal('document', {
    documentElement: {
      setAttribute: (name: string, value: string) => {
        attrs.set(name, value);
      },
      removeAttribute: (name: string) => {
        attrs.delete(name);
      },
      getAttribute: (name: string) => attrs.get(name) ?? null,
    },
  });

  return {attrs, events, rawStore};
}

function makeItem(
  idx: number,
  overrides: Partial<WatchlistItemInput> = {},
): WatchlistItemInput {
  return {
    id: `trip:orig-${idx}__dest-${idx}`,
    kind: 'trip',
    title: `Origin ${idx} → Dest ${idx}`,
    subtitle: 'BART',
    href: `/trip/orig-${idx}/dest-${idx}`,
    wdGrade: 'B',
    weGrade: 'C',
    condenseDaily: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('watchlist localStorage store', () => {
  it('handles SSR environments without window or document safely', () => {
    expect(loadWatchlist()).toEqual([]);
    expect(isPinned('trip:ussfo-embr__usoak-12th')).toBe(false);
    expect(() => syncHasPinsAttribute()).not.toThrow();

    const res = toggleWatchlistItem(makeItem(1));
    expect(res.status).toBe('storage-unavailable');
    expect(res.pinned).toBe(false);
    expect(res.items).toEqual([]);
    expect(removeWatchlistItem('trip:x')).toEqual([]);
    expect(clearWatchlist()).toEqual([]);
  });

  it('toggles, deduplicates, strips walk fields, syncs data-has-pins, and enforces the 12-item cap', () => {
    const {attrs, events, rawStore} = installBrowserStubs();

    // Unknown walk fields passed via untyped input must never persist
    const dirtyInput = {
      ...makeItem(1),
      walkMin: 6,
      walkTime: '6 min walk',
      walkMinutes: 6,
    } as unknown as WatchlistItemInput;
    const firstPin = toggleWatchlistItem(dirtyInput);
    expect(firstPin.status).toBe('pinned');
    expect(firstPin.pinned).toBe(true);
    expect(firstPin.items).toHaveLength(1);
    expect(isPinned(makeItem(1).id)).toBe(true);
    expect(attrs.get('data-has-pins')).toBe('1');
    expect(events).toEqual([WATCHLIST_UPDATED_EVENT]);

    const serialized = rawStore.get(WATCHLIST_STORAGE_KEY) ?? '';
    expect(serialized).not.toContain('walkMin');
    expect(serialized).not.toContain('walkTime');
    expect(serialized).not.toContain('walkMinutes');

    // Near pins force condenseDaily: false and never synthesize DAILY
    const nearPin = toggleWatchlistItem({
      id: 'near:94110',
      kind: 'near',
      title: '94110 · Mission District',
      subtitle: 'Near Me · Best of 4 stops ≤ 0.5 mi',
      href: '/near?q=94110',
      wdGrade: 'B',
      weGrade: 'B',
      condenseDaily: true,
    });
    expect(nearPin.status).toBe('pinned');
    expect(nearPin.items[1]?.condenseDaily).toBe(false);

    // Fill remaining slots up to MAX_WATCHLIST_ITEMS (12)
    for (let i = 3; i <= MAX_WATCHLIST_ITEMS; i++) {
      const r = toggleWatchlistItem(makeItem(i));
      expect(r.status).toBe('pinned');
    }
    expect(loadWatchlist()).toHaveLength(12);

    // 13th item hits the 12-item cap without evicting existing items
    const overflow = toggleWatchlistItem(makeItem(13));
    expect(overflow.status).toBe('cap-reached');
    expect(overflow.pinned).toBe(false);
    expect(overflow.items).toHaveLength(12);
    expect(overflow.message).toContain('12 items max');
    expect(isPinned(makeItem(13).id)).toBe(false);

    // Toggling an already pinned item unpins even when at cap
    const unpin = toggleWatchlistItem(makeItem(3));
    expect(unpin.status).toBe('unpinned');
    expect(unpin.pinned).toBe(false);
    expect(unpin.items).toHaveLength(11);
    expect(isPinned(makeItem(3).id)).toBe(false);

    // Remove and clear reset data-has-pins cleanly
    const afterRemove = removeWatchlistItem('near:94110');
    expect(afterRemove).toHaveLength(10);
    expect(attrs.get('data-has-pins')).toBe('1');

    const afterClear = clearWatchlist();
    expect(afterClear).toEqual([]);
    expect(loadWatchlist()).toEqual([]);
    expect(attrs.has('data-has-pins')).toBe(false);
    expect(rawStore.has(WATCHLIST_STORAGE_KEY)).toBe(false);
  });

  it('degrades to no-op when localStorage access or writes throw', () => {
    const blockedGet: MockStorage = {
      getItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
      setItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
      removeItem: () => {
        throw new Error('SecurityError: storage blocked');
      },
    };
    const {attrs, events} = installBrowserStubs(blockedGet);

    expect(loadWatchlist()).toEqual([]);
    expect(isPinned('trip:a__b')).toBe(false);
    syncHasPinsAttribute();
    expect(attrs.has('data-has-pins')).toBe(false);

    const res = toggleWatchlistItem(makeItem(1));
    expect(res.status).toBe('storage-unavailable');
    expect(res.pinned).toBe(false);
    expect(res.items).toEqual([]);
    expect(events).toEqual([]);

    // Also test getter throwing on window.localStorage itself
    const throwingWindow: Record<string, unknown> = {
      dispatchEvent: () => true,
    };
    Object.defineProperty(throwingWindow, 'localStorage', {
      get: () => {
        throw new Error('Access denied');
      },
    });
    vi.stubGlobal('window', throwingWindow);
    expect(loadWatchlist()).toEqual([]);
    expect(toggleWatchlistItem(makeItem(2)).status).toBe('storage-unavailable');

    // Also test QuotaExceededError on setItem after empty read
    installBrowserStubs({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    });
    const quotaFail = toggleWatchlistItem(makeItem(4));
    expect(quotaFail.status).toBe('storage-unavailable');
    expect(quotaFail.pinned).toBe(false);
  });

  it('tolerates malformed JSON, unsafe hrefs, duplicate IDs, and walk keys in stored JSON', () => {
    const {rawStore} = installBrowserStubs();

    rawStore.set(WATCHLIST_STORAGE_KEY, '{not-valid-json');
    expect(loadWatchlist()).toEqual([]);

    rawStore.set(WATCHLIST_STORAGE_KEY, JSON.stringify({not: 'an-array'}));
    expect(loadWatchlist()).toEqual([]);

    rawStore.set(
      WATCHLIST_STORAGE_KEY,
      JSON.stringify([
        null,
        {id: '', kind: 'trip', title: 'Empty', href: '/trip/a/b'},
        {
          id: 'trip:evil',
          kind: 'trip',
          title: 'Unsafe',
          href: '//evil.example/phish',
          wdGrade: 'A',
          weGrade: 'A',
        },
        {
          id: 'station:ussfo-16th',
          kind: 'station',
          title: '16th St Mission',
          subtitle: 'San Francisco · BART',
          href: '/station/ussfo-16th',
          wdGrade: 'B',
          weGrade: 'C',
          walkMin: 99,
          pinnedAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'station:ussfo-16th',
          kind: 'station',
          title: 'Duplicate ignored',
          subtitle: 'Duplicate',
          href: '/station/ussfo-16th',
          wdGrade: 'F',
          weGrade: 'F',
          pinnedAt: '2026-12-11T00:00:00Z',
        },
      ]),
    );

    const loaded = loadWatchlist();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toEqual({
      id: 'station:ussfo-16th',
      kind: 'station',
      title: '16th St Mission',
      subtitle: 'San Francisco · BART',
      href: '/station/ussfo-16th',
      wdGrade: 'B',
      weGrade: 'C',
      pinnedAt: '2026-12-10T00:00:00Z',
    });
    expect(
      (loaded[0] as unknown as Record<string, unknown>).walkMin,
    ).toBeUndefined();
  });

  it('matches trip and station items against /api/v1/changes and omits synthetic pills on near pins', () => {
    const changelog: ChangelogData = {
      schemaVersion: 1,
      specVersion: SPEC_VERSION,
      lastCheckedAt: '2026-12-15T06:00:00.000Z',
      lastChangedAt: '2026-12-15T05:00:00.000Z',
      feedsCheckedCount: 47,
      quietUpdatesCount: 0,
      windowDays: 7,
      summary: {
        upgrades: 1,
        downgrades: 1,
        headwayShifts: 0,
        coverageChanges: 0,
        feedRefreshes: 1,
        feedErrors: 0,
        activeFeedIds: ['bart', 'ttc'],
      },
      days: [
        {
          date: '2026-12-15',
          updatedAt: '2026-12-15T05:00:00.000Z',
          triggers: ['gtfs-refresh'],
          totals: {
            upgrades: 1,
            downgrades: 1,
            headwayShifts: 0,
            corridorChanges: 2,
            stationChanges: 2,
            coverageChanges: 0,
            feedRefreshes: 0,
            feedErrors: 0,
            quietUpdates: 0,
          },
          corridorChanges: [
            {
              id: 'corridor:ussfo-embr__usoak-12th:we',
              tier: 1,
              kind: 'grade-down',
              tripKey: 'ussfo-embr__usoak-12th',
              tripSlug: 'ussfo-embr/usoak-12th',
              originName: 'SF Embarcadero',
              destName: '12th St Oakland',
              distanceTier: 'Urban',
              region: 'bay-area',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'we',
              driverDay: 'sunday',
              before: 'C',
              after: 'F',
              prevHEff: 9.5,
              nextHEff: 16.0,
              deltaHEff: 6.5,
              trigger: 'gtfs-refresh',
              date: '2026-12-15',
            },
            {
              id: 'corridor:ussfo-mlbr__ussfo-embr:wd',
              tier: 1,
              kind: 'grade-up',
              tripKey: 'ussfo-mlbr__ussfo-embr',
              tripSlug: 'ussfo-mlbr/ussfo-embr',
              originName: 'Millbrae',
              destName: 'SF Embarcadero',
              distanceTier: 'Regional',
              region: 'bay-area',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'B',
              after: 'A',
              prevHEff: 16.2,
              nextHEff: 13.8,
              deltaHEff: -2.4,
              trigger: 'gtfs-refresh',
              date: '2026-12-15',
            },
          ],
          stationChanges: [
            {
              id: 'station-added:CATOR-TT12955',
              tier: 3,
              kind: 'station-added',
              code: 'CATOR-TT12955',
              slug: 'cator-tt12955',
              name: 'Coxwell Ave',
              city: 'Toronto, ON',
              region: 'toronto',
              feedIds: ['ttc'],
              services: ['TTC'],
              modes: ['LRT'],
              trigger: 'gtfs-refresh',
              date: '2026-12-15',
            },
          ],
          lineChanges: [],
          feedRefreshes: [],
        },
      ],
      recentHighlights: [],
      recentChangedSlugs: {
        stations: {
          'ussfo-mlbr': {dir: 'down', date: '2026-12-15'},
          'cator-tt12955': {dir: 'changed', date: '2026-12-15'},
        },
        trips: {
          'ussfo-embr__usoak-12th': {dir: 'down', date: '2026-12-15'},
          'ussfo-mlbr__ussfo-embr': {dir: 'up', date: '2026-12-15'},
        },
      },
    };

    const items = [
      {
        id: 'trip:ussfo-embr__usoak-12th',
        kind: 'trip' as const,
        title: 'Embarcadero → 12th St Oakland',
        subtitle: 'BART',
        href: '/trip/ussfo-embr/usoak-12th',
        wdGrade: 'C' as const,
        weGrade: 'F' as const,
        pinnedAt: '2026-12-14T00:00:00Z',
      },
      {
        id: 'trip:ussfo-mlbr__ussfo-embr',
        kind: 'trip' as const,
        title: 'Millbrae → Embarcadero',
        subtitle: 'BART',
        href: '/trip/ussfo-mlbr/ussfo-embr?service=combined',
        wdGrade: 'A' as const,
        weGrade: 'B' as const,
        pinnedAt: '2026-12-14T00:00:00Z',
      },
      {
        id: 'station:ussfo-mlbr',
        kind: 'station' as const,
        title: 'Millbrae',
        subtitle: 'Millbrae · BART & Caltrain',
        href: '/station/ussfo-mlbr',
        wdGrade: 'B' as const,
        weGrade: 'C' as const,
        pinnedAt: '2026-12-14T00:00:00Z',
      },
      {
        id: 'station:cator-tt12955',
        kind: 'station' as const,
        title: 'Coxwell Ave',
        subtitle: 'Toronto · TTC',
        href: '/station/cator-tt12955',
        wdGrade: 'B' as const,
        weGrade: 'B' as const,
        pinnedAt: '2026-12-14T00:00:00Z',
      },
      {
        id: 'near:94110',
        kind: 'near' as const,
        title: '94110 · Mission District',
        subtitle: 'Near Me · Best of 4 stops ≤ 0.5 mi',
        href: '/near?q=94110',
        wdGrade: 'B' as const,
        weGrade: 'C' as const,
        condenseDaily: false,
        changeKey: 'ussfo-embr__usoak-12th',
        pinnedAt: '2026-12-14T00:00:00Z',
      },
    ];

    const hints = matchWatchlistChanges(items, changelog);
    expect(hints['trip:ussfo-embr__usoak-12th']).toMatchObject({
      dir: 'down',
      period: 'we',
      label: 'Weekend Grade ↓ this week',
    });
    expect(hints['trip:ussfo-mlbr__ussfo-embr']).toMatchObject({
      dir: 'up',
      period: 'wd',
      label: 'Weekday Grade ↑ this week',
    });
    expect(hints['station:ussfo-mlbr']).toMatchObject({
      dir: 'down',
      label: 'Grade ↓ this week',
    });
    expect(hints['station:cator-tt12955']).toMatchObject({
      dir: 'changed',
      label: 'Updated this week',
    });
    expect(hints['near:94110']).toBeUndefined();
    expect(matchWatchlistChanges(items, null)).toEqual({});
  });
});

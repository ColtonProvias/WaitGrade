import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {ChangelogData} from '../core/types.js';
import {
  WATCHLIST_STORAGE_KEY,
  WATCHLIST_UPDATED_EVENT,
  type WatchlistChangeHint,
  type WatchlistItem,
  clearWatchlist,
  loadWatchlist,
  matchWatchlistChanges,
  removeWatchlistItem,
  syncHasPinsAttribute,
} from '../core/watchlist.js';
import {renderBadgeHtml} from '../design-system/badge.js';

const CHANGES_CACHE_STORAGE_KEY = 'wg_changes_cache_v1';

function readCachedChangeHints(): Record<string, WatchlistChangeHint> {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage?.getItem(CHANGES_CACHE_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const clean: Record<string, WatchlistChangeHint> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        continue;
      }
      const rec = v as Record<string, unknown>;
      if (
        (rec.dir === 'up' || rec.dir === 'down' || rec.dir === 'changed') &&
        typeof rec.label === 'string' &&
        typeof rec.date === 'string' &&
        typeof rec.href === 'string'
      ) {
        clean[k] = {
          dir: rec.dir,
          label: rec.label,
          date: rec.date,
          href: rec.href,
          ...(rec.period === 'wd' || rec.period === 'we'
            ? {period: rec.period}
            : {}),
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeCachedChangeHints(
  hints: Readonly<Record<string, WatchlistChangeHint>>,
): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const storage = window.localStorage;
    if (!storage) {
      return;
    }
    if (Object.keys(hints).length === 0) {
      storage.removeItem(CHANGES_CACHE_STORAGE_KEY);
    } else {
      storage.setItem(CHANGES_CACHE_STORAGE_KEY, JSON.stringify(hints));
    }
  } catch {
    // Blocked storage or quota errors degrade silently without impacting pins.
  }
}

function announceWatchlistStatus(message: string): void {
  if (typeof document === 'undefined') {
    return;
  }
  const external = document.getElementById('watchlist-live-status');
  if (external) {
    external.textContent = message;
  }
}

type PendingFocusTarget =
  | {readonly kind: 'remove'; readonly id: string}
  | {readonly kind: 'edit'}
  | {readonly kind: 'lookup'};

/**
 * Zero-CLS saved places strip displayed below the Home lookup card whenever the
 * visitor has pinned trips, stations, or nearby areas in `wg_watchlist_v1`.
 */
export function WatchlistStrip() {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [editing, setEditing] = useState(false);
  const [changelog, setChangelog] = useState<ChangelogData | null>(null);
  const [cachedHints, setCachedHints] = useState<
    Record<string, WatchlistChangeHint>
  >({});
  const [liveStatus, setLiveStatus] = useState('');
  const changesRequestedRef = useRef(false);
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const removeBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);

  useLayoutEffect(() => {
    const pre = document.getElementById('wg-watchlist-prepaint');
    if (pre) {
      pre.remove();
    }
    const initial = loadWatchlist();
    setItems(initial);
    syncHasPinsAttribute(initial);
    setCachedHints(readCachedChangeHints());
    if (initial.length === 0) {
      setEditing(false);
    }
  }, []);

  useEffect(() => {
    const refresh = () => {
      const next = loadWatchlist();
      setItems(next);
      syncHasPinsAttribute(next);
      if (next.length === 0) {
        setEditing(false);
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === WATCHLIST_STORAGE_KEY) {
        refresh();
      }
    };

    window.addEventListener(WATCHLIST_UPDATED_EVENT, refresh);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) {
      return;
    }
    pendingFocusRef.current = null;
    if (pending.kind === 'lookup') {
      const lookupInput = document.getElementById('lookup-origin');
      if (lookupInput instanceof HTMLElement) {
        lookupInput.focus();
      }
      return;
    }
    if (pending.kind === 'remove') {
      const target = removeBtnRefs.current.get(pending.id);
      if (target) {
        target.focus();
        return;
      }
    }
    editBtnRef.current?.focus();
  }, [items, editing]);

  const hasTrackableItems = items.some(
    (item) => item.kind === 'trip' || item.kind === 'station',
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !hasTrackableItems ||
      changesRequestedRef.current
    ) {
      return;
    }
    changesRequestedRef.current = true;
    let active = true;
    fetch('/api/v1/changes')
      .then((res) => (res.ok ? (res.json() as Promise<ChangelogData>) : null))
      .then((data) => {
        if (active && data && typeof data === 'object') {
          setChangelog(data);
        }
      })
      .catch(() => {
        // Offline or unreachable changelog fails silently; cached pins remain usable.
      });
    return () => {
      active = false;
    };
  }, [hasTrackableItems]);

  const changeHints = useMemo(() => {
    if (!changelog) {
      return cachedHints;
    }
    return matchWatchlistChanges(items, changelog);
  }, [items, changelog, cachedHints]);

  useEffect(() => {
    if (!changelog) {
      return;
    }
    writeCachedChangeHints(matchWatchlistChanges(items, changelog));
  }, [items, changelog]);

  if (items.length === 0) {
    return null;
  }

  const handleRemove = (id: string, title: string, idx: number) => {
    const next = removeWatchlistItem(id);
    setItems(next);
    syncHasPinsAttribute(next);
    if (next.length === 0) {
      setEditing(false);
      writeCachedChangeHints({});
      pendingFocusRef.current = {kind: 'lookup'};
    } else {
      const nextTarget = next[idx] ?? next[next.length - 1];
      pendingFocusRef.current = nextTarget
        ? {kind: 'remove', id: nextTarget.id}
        : {kind: 'edit'};
    }
    const msg = `Removed ${title} from Saved Places.`;
    setLiveStatus(msg);
    announceWatchlistStatus(msg);
  };

  const handleClearAll = () => {
    const next = clearWatchlist();
    setItems(next);
    syncHasPinsAttribute(next);
    setEditing(false);
    writeCachedChangeHints({});
    pendingFocusRef.current = {kind: 'lookup'};
    const msg = 'Cleared all saved places.';
    setLiveStatus(msg);
    announceWatchlistStatus(msg);
  };

  return (
    <section class="watchlist-strip" aria-labelledby="watchlist-heading">
      <div class="web-card watchlist-card">
        <div class="watchlist-head">
          <h2 id="watchlist-heading" class="watchlist-title">
            Saved places ({items.length})
          </h2>
          <div class="watchlist-head-actions">
            <button
              ref={editBtnRef}
              type="button"
              onClick={() => setEditing((v) => !v)}
              class="watchlist-edit-btn"
            >
              {editing ? 'Done' : 'Edit'}
            </button>
            {editing && (
              <button
                type="button"
                onClick={handleClearAll}
                class="watchlist-clear-btn"
              >
                Clear all
              </button>
            )}
          </div>
        </div>

        <div class="watchlist-grid">
          {items.map((item, idx) => {
            const condense =
              item.kind === 'near'
                ? false
                : (item.condenseDaily ??
                  shouldCondenseDaily(item.wdGrade, item.weGrade));
            const badgeHtml = renderBadgeHtml({
              wd: item.wdGrade,
              we: item.weGrade,
              size: 'compact',
              lockup: 'none',
              condense,
              width: 'slim',
            });
            const hint = changeHints[item.id];

            if (editing) {
              return (
                <div key={item.id} class="watchlist-item watchlist-item-edit">
                  <div class="watchlist-item-main">
                    <div class="watchlist-item-title">{item.title}</div>
                    {item.subtitle && (
                      <div class="watchlist-item-meta">
                        <span class="watchlist-item-sub">{item.subtitle}</span>
                      </div>
                    )}
                  </div>
                  <button
                    ref={(el) => {
                      if (el) {
                        removeBtnRefs.current.set(item.id, el);
                      } else {
                        removeBtnRefs.current.delete(item.id);
                      }
                    }}
                    type="button"
                    aria-label={`Remove ${item.title} from saved places`}
                    onClick={() => handleRemove(item.id, item.title, idx)}
                    class="watchlist-remove-btn"
                  >
                    Remove
                  </button>
                </div>
              );
            }

            return (
              <a
                key={item.id}
                href={item.href}
                class="watchlist-item watchlist-item-link"
              >
                <div class="watchlist-item-main">
                  <div class="watchlist-item-title">{item.title}</div>
                  {(item.subtitle || hint) && (
                    <div class="watchlist-item-meta">
                      {item.subtitle && (
                        <span class="watchlist-item-sub">{item.subtitle}</span>
                      )}
                      {hint && (
                        <span
                          class={`change-pill watchlist-change-pill is-${hint.dir}`}
                        >
                          {hint.label}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <span
                  class="watchlist-item-badge"
                  dangerouslySetInnerHTML={{__html: badgeHtml}}
                />
              </a>
            );
          })}
        </div>

        <div class="sr-only" aria-live="polite" aria-atomic="true">
          {liveStatus}
        </div>
      </div>
    </section>
  );
}

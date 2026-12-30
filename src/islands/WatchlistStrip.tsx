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
  matchWatchlistChanges,
} from '../core/watchlist.js';
import {
  clearWatchlist,
  loadWatchlist,
  removeWatchlistItem,
  syncHasPinsAttribute,
} from './watchlist-storage.js';
import './TripLookup.css';
import {renderGradePairHtml} from '../design-system/grade-tile.js';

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
      const r = v as Record<string, unknown>;
      const validDir =
        r.dir === 'up' || r.dir === 'down' || r.dir === 'changed';
      if (
        validDir &&
        typeof r.label === 'string' &&
        typeof r.date === 'string' &&
        typeof r.href === 'string'
      ) {
        clean[k] = {
          dir: r.dir as WatchlistChangeHint['dir'],
          label: r.label,
          date: r.date,
          href: r.href,
          ...(r.period === 'wd' || r.period === 'we' ? {period: r.period} : {}),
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
    if (Object.keys(hints).length === 0) {
      window.localStorage?.removeItem(CHANGES_CACHE_STORAGE_KEY);
    } else {
      window.localStorage?.setItem(
        CHANGES_CACHE_STORAGE_KEY,
        JSON.stringify(hints),
      );
    }
  } catch {
    // Blocked storage or quota errors degrade silently without impacting pins.
  }
}

function announceWatchlistStatus(message: string): void {
  const el =
    typeof document !== 'undefined'
      ? document.getElementById('watchlist-live-status')
      : null;
  if (el) {
    el.textContent = message;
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

  const hasTrackableItems = items.some((item) => item.kind !== 'near');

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

  const changeHints = useMemo(
    () => (changelog ? matchWatchlistChanges(items, changelog) : cachedHints),
    [items, changelog, cachedHints],
  );

  useEffect(() => {
    if (changelog) {
      writeCachedChangeHints(changeHints);
    }
  }, [changelog, changeHints]);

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
      <div class="watchlist-card">
        <div class="watchlist-head">
          <h2 id="watchlist-heading" class="watchlist-title">
            Saved places ({items.length})
          </h2>
          <div class="watchlist-head-actions">
            <button
              ref={editBtnRef}
              type="button"
              onClick={() => setEditing((v) => !v)}
              class="btn btn-ghost btn-xs watchlist-edit-btn"
            >
              {editing ? 'Done' : 'Edit'}
            </button>
            {editing && (
              <button
                type="button"
                onClick={handleClearAll}
                class="btn btn-ghost btn-xs watchlist-clear-btn"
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
                  shouldCondenseDaily(
                    item.wdGrade,
                    item.weGrade,
                    item.wd247,
                    item.we247,
                  ));
            const badgeHtml = renderGradePairHtml({
              wd: item.wdGrade,
              we: item.weGrade,
              wd247: item.wd247,
              we247: item.we247,
              size: 24,
              condense,
              fixedWidth: true,
            });
            const hint = changeHints[item.id];

            const itemMain = (
              <div class="watchlist-item-main">
                <div class="watchlist-item-title">{item.title}</div>
                {(item.subtitle || (!editing && hint)) && (
                  <div class="watchlist-item-meta">
                    {item.subtitle && (
                      <span class="watchlist-item-sub">{item.subtitle}</span>
                    )}
                    {!editing && hint && (
                      <span
                        class={`change-pill watchlist-change-pill is-${hint.dir}`}
                      >
                        {hint.label}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );

            if (editing) {
              return (
                <div key={item.id} class="watchlist-item watchlist-item-edit">
                  {itemMain}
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
                    class="btn btn-outline btn-xs watchlist-remove-btn"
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
                {itemMain}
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

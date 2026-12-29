import {
  MAX_WATCHLIST_ITEMS,
  WATCHLIST_STORAGE_KEY,
  WATCHLIST_UPDATED_EVENT,
  normalizeWatchlistItem,
  type ToggleWatchlistResult,
  type WatchlistItem,
  type WatchlistItemInput,
} from '../core/watchlist.js';

function readWatchlistStorage(): {ok: boolean; items: WatchlistItem[]} {
  if (typeof window === 'undefined') {
    return {ok: false, items: []};
  }
  try {
    const storage = window.localStorage;
    if (!storage) {
      return {ok: false, items: []};
    }
    const raw = storage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) {
      return {ok: true, items: []};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return {ok: true, items: []};
    }
    const seen = new Set<string>();
    const items: WatchlistItem[] = [];
    for (const entry of parsed) {
      const normalized = normalizeWatchlistItem(entry);
      if (!normalized || seen.has(normalized.id)) {
        continue;
      }
      seen.add(normalized.id);
      items.push(normalized);
      if (items.length >= MAX_WATCHLIST_ITEMS) {
        break;
      }
    }
    return {ok: true, items};
  } catch {
    return {ok: false, items: []};
  }
}

function writeWatchlistStorage(items: readonly WatchlistItem[]): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const storage = window.localStorage;
    if (!storage) {
      return false;
    }
    if (items.length === 0) {
      storage.removeItem(WATCHLIST_STORAGE_KEY);
    } else {
      storage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(items));
    }
    return true;
  } catch {
    return false;
  }
}

function emitWatchlistUpdated(items: readonly WatchlistItem[]): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (typeof CustomEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(WATCHLIST_UPDATED_EVENT, {detail: {items}}),
      );
    } else if (typeof Event === 'function') {
      window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
    }
  } catch {
    // Ignore environments that disallow synthetic DOM event dispatch.
  }
}

/**
 * Synchronizes `data-has-pins="1"` on `document.documentElement` so CSS can reveal
 * or collapse the zero-CLS watchlist container without layout shift.
 */
export function syncHasPinsAttribute(items?: readonly WatchlistItem[]): void {
  if (typeof document === 'undefined') {
    return;
  }
  try {
    const root = document.documentElement;
    if (!root) {
      return;
    }
    const list = items ?? loadWatchlist();
    if (list.length > 0) {
      root.setAttribute('data-has-pins', '1');
    } else {
      root.removeAttribute('data-has-pins');
    }
  } catch {
    // Ignore restricted DOM environments.
  }
}

/**
 * Loads all validated watchlist items from `localStorage`, returning `[]` during
 * SSR, when storage is blocked, or when persisted data is malformed.
 */
export function loadWatchlist(): WatchlistItem[] {
  return readWatchlistStorage().items;
}

/** Returns `true` when an entry with `id` is currently saved in the watchlist. */
export function isPinned(id: string): boolean {
  const clean = id.trim();
  if (!clean) {
    return false;
  }
  return loadWatchlist().some((item) => item.id === clean);
}

/**
 * Adds or removes a place in the local watchlist, enforcing the 12-item cap,
 * stripping any extraneous fields, syncing `data-has-pins`, and broadcasting
 * `waitgrade:watchlist-updated`. Fails safely when `localStorage` is blocked.
 */
export function toggleWatchlistItem(
  item: WatchlistItemInput,
): ToggleWatchlistResult {
  const normalized = normalizeWatchlistItem({
    ...item,
    pinnedAt: item.pinnedAt ?? new Date().toISOString(),
  });
  const state = readWatchlistStorage();
  if (!state.ok) {
    return {
      status: 'storage-unavailable',
      pinned: false,
      items: [],
      message:
        'Browser storage is unavailable — pins cannot be saved on this device.',
    };
  }
  if (!normalized) {
    return {
      status: 'storage-unavailable',
      pinned: false,
      items: state.items,
      message: 'Unable to save this place in browser storage.',
    };
  }

  const existingIdx = state.items.findIndex(
    (entry) => entry.id === normalized.id,
  );
  if (existingIdx >= 0) {
    const next = state.items.filter((entry) => entry.id !== normalized.id);
    if (!writeWatchlistStorage(next)) {
      return {
        status: 'storage-unavailable',
        pinned: true,
        items: state.items,
        message:
          'Browser storage is unavailable — pins cannot be updated on this device.',
      };
    }
    syncHasPinsAttribute(next);
    emitWatchlistUpdated(next);
    return {
      status: 'unpinned',
      pinned: false,
      items: next,
      message: `Removed ${normalized.title} from Saved Places.`,
    };
  }

  if (state.items.length >= MAX_WATCHLIST_ITEMS) {
    return {
      status: 'cap-reached',
      pinned: false,
      items: state.items,
      message: `Saved Places is full (${MAX_WATCHLIST_ITEMS} items max). Remove one to pin another.`,
    };
  }

  const next = [...state.items, normalized];
  if (!writeWatchlistStorage(next)) {
    return {
      status: 'storage-unavailable',
      pinned: false,
      items: state.items,
      message:
        'Browser storage is unavailable — pins cannot be saved on this device.',
    };
  }
  syncHasPinsAttribute(next);
  emitWatchlistUpdated(next);
  return {
    status: 'pinned',
    pinned: true,
    items: next,
    message: `Pinned ${normalized.title} to Saved Places.`,
  };
}

/**
 * Removes a single item by `id` from the watchlist, syncing `data-has-pins`
 * and emitting `waitgrade:watchlist-updated`.
 */
export function removeWatchlistItem(id: string): WatchlistItem[] {
  const clean = id.trim();
  const state = readWatchlistStorage();
  if (!state.ok) {
    return [];
  }
  if (!clean) {
    return state.items;
  }
  const next = state.items.filter((entry) => entry.id !== clean);
  if (next.length === state.items.length) {
    return state.items;
  }
  if (!writeWatchlistStorage(next)) {
    return state.items;
  }
  syncHasPinsAttribute(next);
  emitWatchlistUpdated(next);
  return next;
}

/**
 * Clears all saved watchlist items from `localStorage`, resets `data-has-pins`,
 * and broadcasts `waitgrade:watchlist-updated`.
 */
export function clearWatchlist(): WatchlistItem[] {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.removeItem(WATCHLIST_STORAGE_KEY);
    } catch {
      // Ignore blocked storage errors while still clearing DOM attribute below.
    }
  }
  syncHasPinsAttribute([]);
  emitWatchlistUpdated([]);
  return [];
}

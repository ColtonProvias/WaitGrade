import {normGrade} from './tiers.js';
import type {DisplayGrade} from './types.js';

/** `localStorage` key storing pinned WaitGrade places on the user's device. */
export const WATCHLIST_STORAGE_KEY = 'wg_watchlist_v1';

/** Custom DOM event dispatched on `window` whenever the local watchlist changes. */
export const WATCHLIST_UPDATED_EVENT = 'waitgrade:watchlist-updated';

/** Maximum number of pinned places permitted in the local watchlist. */
export const MAX_WATCHLIST_ITEMS = 12;

/** Supported place categories stored in the device-local watchlist. */
export type WatchlistKind = 'trip' | 'station' | 'near';

/** Single pinned trip, station, or nearby-area entry persisted in `localStorage`. */
export interface WatchlistItem {
  readonly id: string;
  readonly kind: WatchlistKind;
  readonly title: string;
  readonly subtitle: string;
  readonly href: string;
  readonly wdGrade: DisplayGrade;
  readonly weGrade: DisplayGrade;
  readonly condenseDaily?: boolean;
  readonly changeKey?: string;
  readonly pinnedAt: string;
}

/** Input payload accepted by {@link toggleWatchlistItem} (`pinnedAt` defaults to now). */
export type WatchlistItemInput = Omit<WatchlistItem, 'pinnedAt'> & {
  readonly pinnedAt?: string;
};

/** Outcome status returned by {@link toggleWatchlistItem}. */
export type ToggleWatchlistStatus =
  'pinned' | 'unpinned' | 'cap-reached' | 'storage-unavailable';

/** Result returned after attempting to toggle a watchlist pin. */
export interface ToggleWatchlistResult {
  readonly status: ToggleWatchlistStatus;
  readonly pinned: boolean;
  readonly items: WatchlistItem[];
  readonly message: string;
}

const MAX_TEXT_LENGTH = 240;

function isValidWatchlistKind(value: unknown): value is WatchlistKind {
  return value === 'trip' || value === 'station' || value === 'near';
}

function isSafeInternalHref(href: unknown): href is string {
  if (typeof href !== 'string') {
    return false;
  }
  const trimmed = href.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 512 &&
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//')
  );
}

function sanitizeOptionalKey(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 && trimmed.length <= 240 ? trimmed : undefined;
}

/**
 * Normalizes and strictly allowlists watchlist item fields so unknown keys
 * (such as walk times) are never persisted or returned.
 */
function normalizeWatchlistItem(raw: unknown): WatchlistItem | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !isValidWatchlistKind(rec.kind)) {
    return null;
  }
  const id = rec.id.trim();
  if (!id || id.length > MAX_TEXT_LENGTH) {
    return null;
  }
  if (typeof rec.title !== 'string') {
    return null;
  }
  const title = rec.title.trim();
  if (!title || title.length > MAX_TEXT_LENGTH) {
    return null;
  }
  if (!isSafeInternalHref(rec.href)) {
    return null;
  }
  const subtitle =
    typeof rec.subtitle === 'string'
      ? rec.subtitle.trim().slice(0, MAX_TEXT_LENGTH)
      : '';
  const wdGrade = normGrade(
    typeof rec.wdGrade === 'string' ? rec.wdGrade : undefined,
  );
  const weGrade = normGrade(
    typeof rec.weGrade === 'string' ? rec.weGrade : undefined,
  );
  const changeKey = sanitizeOptionalKey(rec.changeKey);
  const pinnedAt =
    typeof rec.pinnedAt === 'string' && rec.pinnedAt.trim()
      ? rec.pinnedAt.trim().slice(0, 64)
      : new Date().toISOString();

  const condenseDaily =
    rec.kind === 'near'
      ? false
      : typeof rec.condenseDaily === 'boolean'
        ? rec.condenseDaily
        : undefined;

  return {
    id,
    kind: rec.kind,
    title,
    subtitle,
    href: rec.href.trim(),
    wdGrade,
    weGrade,
    ...(condenseDaily !== undefined ? {condenseDaily} : {}),
    ...(changeKey !== undefined ? {changeKey} : {}),
    pinnedAt,
  };
}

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

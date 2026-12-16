import {useEffect, useRef, useState} from 'preact/hooks';
import {
  WATCHLIST_STORAGE_KEY,
  WATCHLIST_UPDATED_EVENT,
  type WatchlistItemInput,
  isPinned,
  toggleWatchlistItem,
} from '../core/watchlist.js';

/** Live status update emitted when a pin action succeeds, fails, or hits the cap. */
export interface PinStatusUpdate {
  readonly message: string;
  readonly isError: boolean;
}

/** Props for the interactive place-pinning toggle button. */
export interface PinPlaceButtonProps {
  /** Watchlist entry payload saved when the place is pinned. */
  readonly item: WatchlistItemInput;
  /** Label shown when unpinned (default `'Pin'`). */
  readonly label?: string;
  /** Label shown when pinned (default `'Pinned ✓'`). */
  readonly pinnedLabel?: string;
  /** Optional extra CSS classes applied to the button element. */
  readonly className?: string;
  /** Render visible cap/storage-blocked feedback below the button (default `true`). */
  readonly inlineStatus?: boolean;
  /** Optional callback notified whenever pin status changes. */
  readonly onStatusChange?: (status: PinStatusUpdate | null) => void;
}

/**
 * Interactive Pin / Pinned button backed by the device-local `wg_watchlist_v1`
 * store with polite live announcements for cap and blocked-storage states.
 */
export function PinPlaceButton({
  item,
  label = 'Pin',
  pinnedLabel = 'Pinned ✓',
  className = '',
  inlineStatus = true,
  onStatusChange,
}: PinPlaceButtonProps) {
  const [pinned, setPinned] = useState(false);
  const [status, setStatus] = useState<PinStatusUpdate | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setPinned(isPinned(item.id));
  }, [item.id]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const syncFromStore = () => {
      setPinned(isPinned(item.id));
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === WATCHLIST_STORAGE_KEY) {
        syncFromStore();
      }
    };
    window.addEventListener(WATCHLIST_UPDATED_EVENT, syncFromStore);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, syncFromStore);
      window.removeEventListener('storage', handleStorage);
    };
  }, [item.id]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = () => {
    const res = toggleWatchlistItem(item);
    setPinned(res.pinned);
    const isError =
      res.status === 'cap-reached' || res.status === 'storage-unavailable';
    const nextStatus: PinStatusUpdate = {message: res.message, isError};
    setStatus(nextStatus);
    onStatusChange?.(nextStatus);

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        setStatus(null);
        onStatusChange?.(null);
      },
      isError ? 4500 : 2200,
    );
  };

  const btnCls = ['pin-btn', pinned ? 'is-pinned' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <div class="pin-wrap">
      <button
        type="button"
        aria-pressed={pinned}
        onClick={handleClick}
        class={btnCls}
      >
        {pinned ? pinnedLabel : label}
      </button>
      {inlineStatus && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          class={status?.isError ? 'pin-status-note' : 'sr-only'}
        >
          {status?.message ?? ''}
        </div>
      )}
    </div>
  );
}

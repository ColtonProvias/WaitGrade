import {useEffect, useRef, useState} from 'preact/hooks';
import {
  WATCHLIST_STORAGE_KEY,
  WATCHLIST_UPDATED_EVENT,
  type WatchlistItemInput,
} from '../core/watchlist.js';
import {isPinned, toggleWatchlistItem} from './watchlist-storage.js';

/** Live status update emitted when a pin action succeeds, fails, or hits the cap. */
export interface PinStatusUpdate {
  readonly message: string;
  readonly isError: boolean;
}

/** Props for the interactive place-pinning toggle button. */
export interface PinPlaceButtonProps {
  /** Watchlist entry payload saved when the place is pinned. */
  readonly item: WatchlistItemInput;
  /** Label shown when unpinned (default `'Save'`). */
  readonly label?: string;
  /** Label shown when pinned (default `'Saved'`). */
  readonly pinnedLabel?: string;
  /** Optional extra CSS classes applied to the button element. */
  readonly className?: string;
  /** Render visible cap/storage-blocked feedback below the button (default `true`). */
  readonly inlineStatus?: boolean;
  /** Render a borderless, transparent star-icon-only button (no visible text or outline). */
  readonly iconOnly?: boolean;
  /** Optional callback notified whenever pin status changes. */
  readonly onStatusChange?: (status: PinStatusUpdate | null) => void;
}

/**
 * Interactive Save / Saved star button backed by the device-local `wg_watchlist_v1`
 * store with polite live announcements for cap and blocked-storage states.
 */
export function PinPlaceButton({
  item,
  label = 'Save',
  pinnedLabel = 'Saved',
  className = '',
  inlineStatus = true,
  iconOnly = false,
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

  const btnCls = [
    'btn',
    iconOnly ? 'btn-ghost' : 'btn-outline',
    'btn-sm',
    'pin-btn',
    iconOnly ? 'pin-btn--icon' : '',
    pinned ? 'is-pinned' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const iconSize = iconOnly ? '20' : '14';

  return (
    <div class={iconOnly ? 'pin-wrap pin-wrap--icon' : 'pin-wrap'}>
      <button
        type="button"
        aria-pressed={pinned}
        aria-label={iconOnly ? (pinned ? pinnedLabel : label) : undefined}
        title={
          iconOnly
            ? pinned
              ? 'Remove from saved places'
              : 'Save place'
            : undefined
        }
        onClick={handleClick}
        class={btnCls}
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill={pinned ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
        <span class={iconOnly ? 'sr-only' : undefined}>
          {pinned ? pinnedLabel : label}
        </span>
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

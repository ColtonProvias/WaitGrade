import {useEffect, useRef, useState} from 'preact/hooks';
import {SITE_ORIGIN} from '../core/constants.js';
import type {WatchlistItemInput} from '../core/watchlist.js';
import {PinPlaceButton, type PinStatusUpdate} from './PinPlaceButton.tsx';
import {useClipboardFeedback} from './use-clipboard.js';

/** Props for the 1-row quick action strip (`Pin`, `Share`, `Save PNG`). */
export interface QuickActionsBarProps {
  /** Watchlist entry payload passed to the Pin button. */
  readonly item: WatchlistItemInput;
  /** Title passed to the browser's native Web Share sheet. */
  readonly shareTitle: string;
  /** Canonical path (with optional query) shared via Web Share or clipboard. */
  readonly sharePath: string;
  /** Share-card PNG URL downloaded by the `Save PNG` link. */
  readonly pngUrl: string;
  /** Optional label override for the Pin button (default `'Pin'`). */
  readonly pinLabel?: string;
  /** Optional pinned label override for the Pin button (default `'Pinned ✓'`). */
  readonly pinnedLabel?: string;
  /** Optional suggested filename for the downloaded PNG card. */
  readonly pngDownloadName?: string;
}

/**
 * Single-row quick utility strip (`Pin`, `Share`, `Save PNG`) for trip and
 * station headers, keeping mobile targets `>= 44px` on one horizontal row.
 */
export function QuickActionsBar({
  item,
  shareTitle,
  sharePath,
  pngUrl,
  pinLabel = 'Pin',
  pinnedLabel = 'Pinned ✓',
  pngDownloadName,
}: QuickActionsBarProps) {
  const [pinStatus, setPinStatus] = useState<PinStatusUpdate | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const {copied, copyError, copyText} = useClipboardFeedback(
    'Clipboard unavailable — use Use This Evidence below to copy.',
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleShare = async () => {
    const shareUrl = sharePath.startsWith('http')
      ? sharePath
      : `${SITE_ORIGIN}${sharePath}`;

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({title: shareTitle, url: shareUrl});
        setPinStatus(null);
        setShareNotice('Shared link.');
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setShareNotice(null);
        }, 2000);
        return;
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'name' in err &&
          err.name === 'AbortError'
        ) {
          return;
        }
      }
    }

    setPinStatus(null);
    setShareNotice(null);
    await copyText('quick-share', shareUrl);
  };

  const activeStatus: PinStatusUpdate | null = copyError
    ? {message: copyError, isError: true}
    : copied === 'quick-share'
      ? {message: 'Link copied to clipboard.', isError: false}
      : shareNotice
        ? {message: shareNotice, isError: false}
        : pinStatus;

  const showVisibleStatus = Boolean(activeStatus?.isError);

  return (
    <div class="trip-quick-actions-wrap no-print">
      <div class="trip-quick-actions">
        <PinPlaceButton
          item={item}
          label={pinLabel}
          pinnedLabel={pinnedLabel}
          inlineStatus={false}
          onStatusChange={(next) => {
            setShareNotice(null);
            setPinStatus(next);
          }}
        />
        <button
          type="button"
          onClick={() => {
            void handleShare();
          }}
          class="quick-action-btn"
        >
          {copied === 'quick-share' ? 'Copied ✓' : 'Share'}
        </button>
        <a
          href={pngUrl}
          download={pngDownloadName ?? ''}
          class="quick-action-btn"
        >
          Save PNG
        </a>
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        class={
          showVisibleStatus
            ? `quick-action-status${activeStatus?.isError ? '' : ' is-ok'}`
            : 'sr-only'
        }
      >
        {activeStatus?.message ?? ''}
      </div>
    </div>
  );
}

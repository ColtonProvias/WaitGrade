import {useState} from 'preact/hooks';
import type {WatchlistItemInput} from '../core/watchlist.js';
import {PinPlaceButton, type PinStatusUpdate} from './PinPlaceButton.tsx';

/** Props for the compact header save action bar. */
export interface QuickActionsBarProps {
  /** Watchlist entry payload passed to the Save button. */
  readonly item: WatchlistItemInput;
  /** Retained for caller compatibility; sharing now lives inside the Share/Cite drawer. */
  readonly shareTitle?: string;
  /** Retained for caller compatibility; sharing now lives inside the Share/Cite drawer. */
  readonly sharePath?: string;
  /** Retained for caller compatibility; PNG download now lives inside the Share/Cite drawer. */
  readonly pngUrl?: string;
  /** Optional label override for the Save button (default `'Save'`). */
  readonly pinLabel?: string;
  /** Optional saved label override for the Save button (default `'Saved'`). */
  readonly pinnedLabel?: string;
  /** Retained for caller compatibility; PNG download now lives inside the Share/Cite drawer. */
  readonly pngDownloadName?: string;
}

/**
 * Compact header utility bar rendering a single `Save` star button top-right
 * (keeping mobile targets `>= 44px`). Secondary share/export/print actions live
 * inside the collapsed `ShareEmbedDrawer`.
 */
export function QuickActionsBar({
  item,
  pinLabel = 'Save',
  pinnedLabel = 'Saved',
}: QuickActionsBarProps) {
  const [pinStatus, setPinStatus] = useState<PinStatusUpdate | null>(null);
  const showVisibleStatus = Boolean(pinStatus?.isError);

  return (
    <div class="trip-quick-actions-wrap no-print">
      <div class="trip-quick-actions">
        <PinPlaceButton
          item={item}
          label={pinLabel}
          pinnedLabel={pinnedLabel}
          inlineStatus={false}
          iconOnly={true}
          onStatusChange={setPinStatus}
        />
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        class={showVisibleStatus ? 'quick-action-status' : 'sr-only'}
      >
        {pinStatus?.message ?? ''}
      </div>
    </div>
  );
}

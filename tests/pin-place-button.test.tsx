// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the PinPlaceButton island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {
  WATCHLIST_STORAGE_KEY,
  type WatchlistItemInput,
} from '../src/core/watchlist.js';
import {toggleWatchlistItem} from '../src/islands/watchlist-storage.js';
import {PinPlaceButton} from '../src/islands/PinPlaceButton.js';

const ITEM: WatchlistItemInput = {
  id: 'station:usnyc-tsq',
  kind: 'station',
  title: 'Times Sq',
  subtitle: 'New York',
  href: '/station/usnyc-tsq',
  wdGrade: 'A',
  weGrade: 'B',
};

function storedIds(): string[] {
  const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Array<{id: string}>).map((i) => i.id) : [];
}

describe('PinPlaceButton', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
  });

  it('pins and unpins a place, updating the label, aria-pressed, status, and storage', async () => {
    const user = userEvent.setup();
    render(<PinPlaceButton item={ITEM} />);
    const button = screen.getByRole('button', {name: 'Save'});
    expect(button.getAttribute('aria-pressed')).toBe('false');

    await user.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.textContent).toBe('Saved');
    expect(screen.getByRole('status').textContent).toBe(
      'Pinned Times Sq to Saved Places.',
    );
    expect(storedIds()).toEqual(['station:usnyc-tsq']);

    await user.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.textContent).toBe('Save');
    expect(screen.getByRole('status').textContent).toBe(
      'Removed Times Sq from Saved Places.',
    );
    expect(storedIds()).toEqual([]);
  });

  it('starts pinned when the place is already in the watchlist', () => {
    toggleWatchlistItem(ITEM);
    render(<PinPlaceButton item={ITEM} />);
    const button = screen.getByRole('button', {name: 'Saved'});
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('uses the label as the accessible name in icon-only mode', () => {
    render(<PinPlaceButton item={ITEM} iconOnly />);
    const button = screen.getByRole('button', {name: 'Save'});
    expect(button.getAttribute('title')).toBe('Save place');
  });
});

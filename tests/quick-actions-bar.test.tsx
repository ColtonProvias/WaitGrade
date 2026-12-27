// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the QuickActionsBar island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {WatchlistItemInput} from '../src/core/watchlist.js';
import {QuickActionsBar} from '../src/islands/QuickActionsBar.js';

const ITEM: WatchlistItemInput = {
  id: 'trip:embarcadero-millbrae',
  kind: 'trip',
  title: 'Embarcadero to Millbrae',
  subtitle: 'BART',
  href: '/trip/embarcadero/millbrae',
  wdGrade: 'A',
  weGrade: 'B',
};

describe('QuickActionsBar', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('uses the custom labels on its icon-only button', async () => {
    const user = userEvent.setup();
    render(
      <QuickActionsBar
        item={ITEM}
        pinLabel="Save trip"
        pinnedLabel="Saved trip"
      />,
    );
    await user.click(screen.getByRole('button', {name: 'Save trip'}));
    expect(screen.getByRole('button', {name: 'Saved trip'})).toBeTruthy();
  });

  it('labels its icon-only button Save by default', () => {
    render(<QuickActionsBar item={ITEM} />);
    expect(screen.getByRole('button', {name: 'Save'})).toBeTruthy();
  });

  it('announces a successful save to screen readers only', async () => {
    const user = userEvent.setup();
    render(<QuickActionsBar item={ITEM} />);
    await user.click(screen.getByRole('button', {name: 'Save'}));
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0].textContent).toBe(
      'Pinned Embarcadero to Millbrae to Saved Places.',
    );
    // happy-dom doesn't load stylesheets, so the class stands in for visibility:
    // `sr-only` is hidden, `quick-action-status` is visible.
    expect(statuses[0].className).toBe('sr-only');
  });

  it('shows the status visibly when the save fails', async () => {
    const user = userEvent.setup();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    render(<QuickActionsBar item={ITEM} />);
    await user.click(screen.getByRole('button', {name: 'Save'}));
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(
      'Browser storage is unavailable — pins cannot be saved on this device.',
    );
    expect(status.className).toBe('quick-action-status');
    expect(screen.getByRole('button', {name: 'Save'})).toBeTruthy();
  });
});

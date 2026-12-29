// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the WatchlistStrip (Saved places) island.
 */

import {act, cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {WatchlistItemInput, WatchlistKind} from '../src/core/watchlist.js';
import {
  loadWatchlist,
  toggleWatchlistItem,
} from '../src/islands/watchlist-storage.js';
import {WatchlistStrip} from '../src/islands/WatchlistStrip.js';

function makeItem(
  id: string,
  kind: WatchlistKind,
  title: string,
  subtitle: string,
  href: string,
): WatchlistItemInput {
  return {id, kind, title, subtitle, href, wdGrade: 'A', weGrade: 'B'};
}

const EMBARCADERO = makeItem(
  'station:embarcadero',
  'station',
  'Embarcadero',
  'San Francisco',
  '/station/embarcadero',
);
const MILLBRAE = makeItem(
  'station:millbrae',
  'station',
  'Millbrae',
  'San Mateo County',
  '/station/millbrae',
);
const NEAR_MISSION = makeItem(
  'near:mission',
  'near',
  'Near Mission District',
  'San Francisco',
  '/near?q=mission',
);

/** The strip's own region, named by its "Saved places (N)" heading. */
function strip(): HTMLElement {
  return screen.getByRole('region', {name: /Saved places/});
}

describe('WatchlistStrip', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    // An unavailable changelog fails silently, so no network is touched.
    fetchMock = vi.fn(() => Promise.resolve(new Response('', {status: 503})));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders nothing when no places are saved', () => {
    const {container} = render(<WatchlistStrip />);
    expect(container.innerHTML).toBe('');
  });

  it('lists saved places as links to their pages', () => {
    toggleWatchlistItem(EMBARCADERO);
    toggleWatchlistItem(MILLBRAE);
    render(<WatchlistStrip />);
    expect(
      screen.getByRole('heading', {name: 'Saved places (2)'}),
    ).toBeTruthy();
    const link = within(strip()).getByRole('link', {name: /Embarcadero/});
    expect(link.getAttribute('href')).toBe('/station/embarcadero');
    expect(within(link).getByText('San Francisco')).toBeTruthy();
  });

  it('swaps the links for Remove buttons and shows Clear all in edit mode', async () => {
    const user = userEvent.setup();
    toggleWatchlistItem(EMBARCADERO);
    render(<WatchlistStrip />);
    await user.click(screen.getByRole('button', {name: 'Edit'}));
    expect(screen.getByRole('button', {name: 'Done'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Clear all'})).toBeTruthy();
    expect(within(strip()).queryByRole('link')).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Remove Embarcadero from saved places',
      }),
    ).toBeTruthy();
  });

  it('removes a place, announces it, and moves focus to the next Remove button', async () => {
    const user = userEvent.setup();
    toggleWatchlistItem(EMBARCADERO);
    toggleWatchlistItem(MILLBRAE);
    render(<WatchlistStrip />);
    await user.click(screen.getByRole('button', {name: 'Edit'}));
    await user.click(
      screen.getByRole('button', {
        name: 'Remove Embarcadero from saved places',
      }),
    );
    expect(
      screen.getByRole('heading', {name: 'Saved places (1)'}),
    ).toBeTruthy();
    expect(loadWatchlist().map((i) => i.id)).toEqual(['station:millbrae']);
    expect(
      within(strip()).getByText('Removed Embarcadero from Saved Places.'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', {name: 'Remove Millbrae from saved places'}),
    );
  });

  it('hides the strip and moves focus to the trip lookup after removing the last place', async () => {
    const user = userEvent.setup();
    render(<input id="lookup-origin" aria-label="Origin" />);
    toggleWatchlistItem(EMBARCADERO);
    render(<WatchlistStrip />);
    await user.click(screen.getByRole('button', {name: 'Edit'}));
    await user.click(
      screen.getByRole('button', {
        name: 'Remove Embarcadero from saved places',
      }),
    );
    expect(screen.queryByRole('heading', {name: /Saved places/})).toBeNull();
    expect(document.activeElement?.id).toBe('lookup-origin');
  });

  it('clears every place and hides the strip with Clear all', async () => {
    const user = userEvent.setup();
    toggleWatchlistItem(EMBARCADERO);
    toggleWatchlistItem(MILLBRAE);
    render(<WatchlistStrip />);
    await user.click(screen.getByRole('button', {name: 'Edit'}));
    await user.click(screen.getByRole('button', {name: 'Clear all'}));
    expect(screen.queryByRole('heading', {name: /Saved places/})).toBeNull();
    expect(loadWatchlist()).toHaveLength(0);
  });

  it('picks up a place saved elsewhere on the page', () => {
    toggleWatchlistItem(EMBARCADERO);
    render(<WatchlistStrip />);
    act(() => {
      toggleWatchlistItem(MILLBRAE);
    });
    expect(
      screen.getByRole('heading', {name: 'Saved places (2)'}),
    ).toBeTruthy();
  });

  it('requests changes once, and only when a saved place can change', () => {
    toggleWatchlistItem(NEAR_MISSION);
    render(<WatchlistStrip />);
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => {
      toggleWatchlistItem(EMBARCADERO);
    });
    act(() => {
      toggleWatchlistItem(MILLBRAE);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/changes');
  });
});

// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the TripTierView island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type * as clientIndexModule from '../src/islands/client-index.js';
import {
  TripTierView,
  type TripTierViewProps,
} from '../src/islands/TripTierView.js';
import {
  VISUAL_LOOKUP_STATIONS,
  VISUAL_LOOKUP_TRIPS,
  VISUAL_SITE_INDEX,
  VISUAL_TRIPS,
} from './visual/fixtures.js';

// The trip lookup on the page loads search data through client-index.js;
// mocking it keeps the tests offline without stubbing a global.
vi.mock('../src/islands/client-index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof clientIndexModule>()),
  loadClientSiteIndex: vi.fn(() => Promise.resolve(null)),
  loadGeoIndex: vi.fn(() => Promise.resolve(null)),
  loadGeoPlaces: vi.fn(() => Promise.resolve(null)),
  loadRegionSearchStations: vi.fn(() => Promise.resolve([])),
  searchStationsApi: vi.fn(() => Promise.resolve(null)),
}));

/** Tokyo to Shin-Osaka: Combined A/A, Nozomi A/A, Hikari B/B, Kodama C/C. */
const TOKAIDO = VISUAL_TRIPS['jptyo-tyo__jposa-sos'];

function renderTrip(props: Partial<TripTierViewProps> = {}) {
  return render(
    <TripTierView
      trip={TOKAIDO}
      stations={VISUAL_LOOKUP_STATIONS}
      trips={VISUAL_LOOKUP_TRIPS}
      feedGraph={VISUAL_SITE_INDEX.feedGraph}
      feedMeta={VISUAL_SITE_INDEX.feedMeta}
      {...props}
    />,
  );
}

/** A tier button, named by its visible text, which starts with the tier name. */
function tierButton(name: string): HTMLElement {
  return screen.getByRole('button', {name: new RegExp(`^${name}`)});
}

function pressedTier(): string {
  const names = ['Combined', 'Nozomi', 'Hikari', 'Kodama'];
  return names
    .filter((n) => tierButton(n).getAttribute('aria-pressed') === 'true')
    .join(',');
}

/** The weekday and weekend tiles' grades, as the page marks them. */
function dayTileGrades(): string[] {
  return [...document.querySelectorAll('.trip-day-tile')].map(
    (tile) => tile.getAttribute('data-grade') ?? '',
  );
}

describe('TripTierView', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/trip/jptyo-tyo/jposa-sos');
  });
  afterEach(() => {
    cleanup();
  });

  it('starts on the Combined route option', () => {
    renderTrip();

    expect(pressedTier()).toBe('Combined');
    expect(dayTileGrades()).toEqual(['a', 'a']);
  });

  it('selects the initialService tier, ignoring case', () => {
    renderTrip({initialService: 'KODAMA'});

    expect(pressedTier()).toBe('Kodama');
    expect(dayTileGrades()).toEqual(['c', 'c']);
  });

  it('falls back to Combined for an unknown initialService', () => {
    renderTrip({initialService: 'bullet'});

    expect(pressedTier()).toBe('Combined');
  });

  it('selects the tier named by ?service= on load', () => {
    window.history.replaceState(
      null,
      '',
      '/trip/jptyo-tyo/jposa-sos?service=Hikari',
    );

    renderTrip();

    expect(pressedTier()).toBe('Hikari');
    expect(dayTileGrades()).toEqual(['b', 'b']);
  });

  it('shows the selected tier and its grades', async () => {
    const user = userEvent.setup();
    renderTrip();

    await user.click(tierButton('Kodama'));

    expect(pressedTier()).toBe('Kodama');
    expect(dayTileGrades()).toEqual(['c', 'c']);
  });

  it('announces the selected tier', async () => {
    const user = userEvent.setup();
    renderTrip();

    await user.click(tierButton('Kodama'));

    expect(screen.getByText('Showing Kodama route option.')).toBeTruthy();
  });

  it('writes the selected tier to the URL', async () => {
    const user = userEvent.setup();
    renderTrip();

    await user.click(tierButton('Kodama'));

    expect(window.location.search).toBe('?service=kodama');
  });

  it('removes the tier from the URL when going back to Combined', async () => {
    const user = userEvent.setup();
    renderTrip();
    await user.click(tierButton('Kodama'));

    await user.click(tierButton('Combined'));

    expect(window.location.search).toBe('');
  });

  it('opens the grade calculation dialog from the hero grades', async () => {
    const user = userEvent.setup();
    renderTrip();

    await user.click(
      screen.getByRole('button', {
        description: 'Click grades for calculation math',
      }),
    );

    expect(
      screen.getByRole('dialog', {name: 'How this grade is calculated'}),
    ).toBeTruthy();
  });

  it('labels the collapsed breakdown accurately and shows all 7 period cards when opened', async () => {
    const user = userEvent.setup();
    renderTrip();

    const summary = screen.getByText('All time-of-day windows');
    expect(screen.queryByText('All 6 time-of-day windows')).toBeNull();

    await user.click(summary);

    const labels = [...document.querySelectorAll('.trip-period-label')].map(
      (el) => el.textContent?.trim(),
    );
    expect(labels).toEqual([
      'AM Peak',
      'Midday',
      'PM Peak',
      'Evening',
      'Morning',
      'Daytime',
      'Evening',
    ]);
  });

  it('links non-curated operator attribution to /agency/<fid> when agencyEntityIds omits the feed', () => {
    renderTrip({
      trip: {...TOKAIDO, sourceKind: 'gtfs'},
      agencyEntityIds: {},
    });

    const link = screen.getByRole('link', {name: 'JR Central'});
    expect(link.getAttribute('href')).toBe('/agency/tokaido-shinkansen');
  });

  it('links non-curated operator attribution to /agency/<entityId> when resolved', () => {
    renderTrip({
      trip: {...TOKAIDO, sourceKind: 'gtfs'},
      agencyEntityIds: {'tokaido-shinkansen': 'ag-jr-central'},
    });

    const link = screen.getByRole('link', {name: 'JR Central'});
    expect(link.getAttribute('href')).toBe('/agency/ag-jr-central');
  });

  it('links curated operator attribution to /agencies#curated-benchmarks', () => {
    renderTrip({
      trip: {...TOKAIDO, sourceKind: 'curated-estimate'},
      agencyEntityIds: {'tokaido-shinkansen': 'ag-jr-central'},
    });

    const link = screen.getByRole('link', {name: 'JR Central'});
    expect(link.getAttribute('href')).toBe('/agencies#curated-benchmarks');
  });
});

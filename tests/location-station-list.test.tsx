// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the LocationStationList island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type * as exportModule from '../src/core/export.js';
import {triggerFileDownload} from '../src/core/export.js';
import type {ModeCode, SiteIndex} from '../src/core/types.js';
import {LocationStationList} from '../src/islands/LocationStationList.js';

vi.mock('../src/core/export.js', async (importOriginal) => ({
  ...(await importOriginal<typeof exportModule>()),
  triggerFileDownload: vi.fn(),
}));

type Station = SiteIndex['stations'][number];

function makeStation(
  slug: string,
  name: string,
  modes: ModeCode[],
  services: string[],
  weekdayTrips: number,
  weekendTrips: number,
): Station {
  return {
    code: slug,
    slug,
    name,
    city: 'Oakland',
    citySlug: 'oakland',
    location: 'Oakland, CA',
    services,
    modes,
    destinationCount: 3,
    weekdayTrips,
    weekendTrips,
  };
}

const STATIONS: Station[] = [
  makeStation('lake-merritt', 'Lake Merritt', ['METRO'], ['BART'], 300, 250),
  makeStation('fruitvale', 'Fruitvale', ['METRO'], ['BART'], 300, 200),
  makeStation(
    'coliseum',
    'Oakland Coliseum',
    ['RAIL'],
    ['Capitol Corridor'],
    50,
    50,
  ),
  makeStation(
    'jack-london',
    'Jack London',
    ['RAIL'],
    ['Amtrak', 'Capitol Corridor'],
    50,
    50,
  ),
];

/** Slugs of the station cards, in display order. */
function cardSlugs(): string[] {
  return screen
    .getAllByRole('link')
    .map((a) => a.getAttribute('href') ?? '')
    .filter((href) => href.startsWith('/station/'))
    .map((href) => href.slice('/station/'.length));
}

function liveStatus(): string {
  return document.querySelector('[aria-live="polite"]')?.textContent ?? '';
}

describe('LocationStationList', () => {
  afterEach(() => {
    cleanup();
    vi.mocked(triggerFileDownload).mockClear();
  });

  it('orders stations by weekday trips, then weekend trips, then name', () => {
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    // Weekend trips break the weekday tie (Lake Merritt before Fruitvale,
    // against alphabetical order); names break the full tie.
    expect(cardSlugs()).toEqual([
      'lake-merritt',
      'fruitvale',
      'jack-london',
      'coliseum',
    ]);
    expect(liveStatus()).toBe('');
  });

  it('filters by search, announces the count, and clears back to the full list', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
    const search = screen.getByRole('searchbox', {
      name: 'Search stations in Oakland',
    });
    await user.type(search, 'fruit');
    expect(cardSlugs()).toEqual(['fruitvale']);
    expect(liveStatus()).toBe('Showing 1 of 1 stations in Oakland.');

    await user.click(screen.getByRole('button', {name: 'Clear'}));
    expect(cardSlugs()).toHaveLength(4);
    expect(document.activeElement).toBe(search);
    expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
  });

  it('shows the empty state when nothing matches the search', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    await user.type(
      screen.getByRole('searchbox', {name: 'Search stations in Oakland'}),
      'zzz',
    );
    expect(cardSlugs()).toEqual([]);
    expect(
      screen.getByText('No stations in Oakland match "zzz".'),
    ).toBeTruthy();
  });

  it('narrows the stations and the agency list by mode', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    const modes = screen.getByRole('group', {name: 'Filter by mode'});
    await user.click(within(modes).getByRole('button', {name: 'Rail'}));
    expect(cardSlugs()).toEqual(['jack-london', 'coliseum']);
    const agencies = within(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
    )
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(agencies).toEqual(['All agencies', 'Amtrak', 'Capitol Corridor']);
  });

  it('filters by agency', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    const agency = screen.getByRole('combobox', {name: 'Filter by agency'});
    await user.selectOptions(agency, 'Capitol Corridor');
    expect(cardSlugs()).toEqual(['jack-london', 'coliseum']);
    await user.selectOptions(agency, 'Amtrak');
    expect(cardSlugs()).toEqual(['jack-london']);
  });

  it('reveals 24 more stations at a time', async () => {
    const user = userEvent.setup();
    const many = Array.from({length: 60}, (_, i) =>
      makeStation(`stop-${i}`, `Stop ${i}`, ['METRO'], ['BART'], 1000 - i, 0),
    );
    render(<LocationStationList city="Oakland" stations={many} />);
    expect(cardSlugs()).toHaveLength(24);

    await user.click(
      screen.getByRole('button', {name: '+24 more (36 remaining)'}),
    );
    expect(cardSlugs()).toHaveLength(48);

    await user.click(screen.getByRole('button', {name: 'Show 12 remaining'}));
    expect(cardSlugs()).toHaveLength(60);
    expect(screen.queryByRole('button', {name: /remaining/})).toBeNull();
  });

  it('exports the filtered stations as a CSV named for the city', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={STATIONS} />);
    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
      'Amtrak',
    );
    await user.click(screen.getByRole('button', {name: 'CSV'}));
    const [csv, filename, mime] = vi.mocked(triggerFileDownload).mock.calls[0];
    expect(filename).toBe('waitgrade-oakland-stations.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
    expect(csv).toContain('Jack London');
    expect(csv).not.toContain('Fruitvale');
  });
});

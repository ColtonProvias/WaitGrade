// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the AgencyStationsTab island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it} from 'vitest';
import {
  type AgencyStationRow,
  AgencyStationsTab,
} from '../src/islands/AgencyStationsTab.js';

/** Builds `count` stations: two in Oakland, the rest numbered stops in Berkeley. */
function makeStations(count: number): AgencyStationRow[] {
  const rows: AgencyStationRow[] = Array.from({length: count - 2}, (_, i) => ({
    slug: `stop-${String(i).padStart(2, '0')}`,
    name: `Stop ${String(i).padStart(2, '0')}`,
    city: 'Berkeley',
    destinationCount: i,
    wdGrade: 'B',
    weGrade: 'C',
  }));
  rows.push(
    {
      slug: 'oakland-central',
      name: 'Oakland Central',
      city: 'Oakland',
      destinationCount: 5,
      wdGrade: 'A',
      weGrade: 'B',
    },
    {
      slug: 'fruitvale',
      name: 'Fruitvale',
      city: 'Oakland',
      destinationCount: 4,
      wdGrade: 'A',
      weGrade: 'B',
    },
  );
  return rows;
}

/** Station names in table order (the mobile card list repeats them). */
function tableStationNames(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('link')
    .map((link) => link.textContent ?? '');
}

describe('AgencyStationsTab', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the empty state when the agency lists no stations', () => {
    render(<AgencyStationsTab agencyName="BART" stations={[]} />);
    expect(screen.getByText('No stations listed.')).toBeTruthy();
  });

  it('shows the filter only for 20 or more stations', () => {
    render(<AgencyStationsTab agencyName="BART" stations={makeStations(19)} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    cleanup();
    render(<AgencyStationsTab agencyName="BART" stations={makeStations(20)} />);
    expect(
      screen.getByRole('searchbox', {name: 'Filter BART stations'}),
    ).toBeTruthy();
  });

  it('filters by station name or city, and reports when nothing matches', async () => {
    const user = userEvent.setup();
    render(<AgencyStationsTab agencyName="BART" stations={makeStations(20)} />);
    const filter = screen.getByRole('searchbox', {
      name: 'Filter BART stations',
    });

    await user.type(filter, 'oakland');
    // "Oakland Central" matches by name, "Fruitvale" by its city.
    expect(tableStationNames()).toEqual(['Fruitvale', 'Oakland Central']);

    await user.clear(filter);
    await user.type(filter, 'zzz');
    expect(
      within(screen.getByRole('table')).getByText(/No stations matched/)
        .textContent,
    ).toContain('zzz');
  });

  it('reverses the order when the Station header is clicked', async () => {
    const user = userEvent.setup();
    render(<AgencyStationsTab agencyName="BART" stations={makeStations(20)} />);
    const header = screen.getByRole('columnheader', {name: /Station/});
    expect(header.getAttribute('aria-sort')).toBe('ascending');
    expect(tableStationNames()[0]).toBe('Fruitvale');

    await user.click(within(header).getByRole('button'));
    expect(header.getAttribute('aria-sort')).toBe('descending');
    expect(tableStationNames()[0]).toBe('Stop 17');
  });
});

// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the ExploreStationTable island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {SortState} from '../src/components/ui/SortableTable.tsx';
import type {FeedMetaEntry, SiteIndex} from '../src/core/types.js';
import {
  type ExploreStationTableProps,
  ExploreStationTable,
  gradeSortRank,
} from '../src/islands/ExploreStationTable.js';

type ExploreStation = SiteIndex['stations'][number];

function makeStation(overrides: Partial<ExploreStation>): ExploreStation {
  return {
    code: 'X',
    slug: 'station',
    name: 'Station',
    city: 'Oakland',
    citySlug: 'oakland',
    location: 'Oakland, CA',
    services: [],
    modes: ['RAIL'],
    destinationCount: 3,
    weekdayTrips: 100,
    ...overrides,
  };
}

function makeFeedMeta(name: string): FeedMetaEntry {
  return {
    name,
    dates: {
      weekday: '2026-12-14',
      saturday: '2026-12-19',
      sunday: '2026-12-20',
    },
    stopCount: 10,
    tripCount: 100,
  };
}

const SORT: SortState = {col: 'alpha', dir: 'asc'};

function renderTable(overrides: Partial<ExploreStationTableProps> = {}) {
  const props: ExploreStationTableProps = {
    stations: [],
    sort: SORT,
    onSortChange: vi.fn(),
    ...overrides,
  };
  render(<ExploreStationTable {...props} />);
  return props;
}

/** Body rows of the desktop table (the mobile card list repeats each station). */
function tableRows(): HTMLElement[] {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1);
}

/** The Agency cell (second column) of a table row. */
function agencyCell(row: HTMLElement): HTMLElement {
  return within(row).getAllByRole('cell')[1];
}

describe('gradeSortRank', () => {
  it('ranks A through F by their first letter, and anything else as 0', () => {
    expect(['A', 'B', 'C', 'D', 'F'].map(gradeSortRank)).toEqual([
      5, 4, 3, 2, 1,
    ]);
    expect(gradeSortRank('A★')).toBe(5);
    expect(gradeSortRank(' b')).toBe(4);
    expect(gradeSortRank('—')).toBe(0);
    expect(gradeSortRank(null)).toBe(0);
    expect(gradeSortRank(undefined)).toBe(0);
  });
});

describe('ExploreStationTable', () => {
  afterEach(() => {
    cleanup();
  });

  it('labels agencies from feed metadata, linking only those with a known agency id', () => {
    renderTable({
      stations: [makeStation({feeds: ['bart', 'caltrain', 'curated']})],
      feedMeta: {
        bart: makeFeedMeta('BART'),
        caltrain: makeFeedMeta('Caltrain'),
      },
      agencyEntityIds: {bart: 'agency-bart'},
    });
    const [row] = tableRows();
    expect(
      within(row).getByRole('link', {name: 'BART'}).getAttribute('href'),
    ).toBe('/agency/agency-bart');
    expect(within(row).getByText('Caltrain')).toBeTruthy();
    expect(within(row).queryByRole('link', {name: 'Caltrain'})).toBeNull();
    expect(within(row).queryByText(/curated/i)).toBeNull();
  });

  it('falls back to title-cased feed ids, then services, then a dash', () => {
    renderTable({
      stations: [
        makeStation({
          slug: 'a',
          name: 'Alpha',
          feeds: ['vta-light_rail'],
          // Neither service matches the feed id, and there are two, so neither
          // becomes the label: the feed id is title-cased instead.
          services: ['X', 'Y'],
        }),
        makeStation({slug: 'b', name: 'Bravo', services: ['Muni']}),
        makeStation({slug: 'c', name: 'Charlie'}),
      ],
      agencyEntityIds: {muni: 'agency-muni'},
    });
    const [alpha, bravo, charlie] = tableRows();
    expect(within(alpha).getByText('Vta Light Rail')).toBeTruthy();
    expect(
      within(bravo).getByRole('link', {name: 'Muni'}).getAttribute('href'),
    ).toBe('/agency/agency-muni');
    expect(agencyCell(charlie).textContent).toBe('—');
  });

  it('shows an agency once when two feed ids resolve to the same agency', () => {
    renderTable({
      stations: [makeStation({feeds: ['bart', 'BART'], services: ['BART']})],
      agencyEntityIds: {bart: 'agency-bart'},
    });
    const [row] = tableRows();
    expect(within(row).getAllByRole('link', {name: 'BART'})).toHaveLength(1);
  });

  it('marks weekend-only service, and otherwise shows weekday trips', () => {
    renderTable({
      stations: [
        makeStation({slug: 'a', weekdayTrips: 0, weekendTrips: 48}),
        makeStation({slug: 'b', weekdayTrips: 120}),
      ],
    });
    const [weekendOnly, daily] = tableRows();
    expect(within(weekendOnly).getByText('48 weekend')).toBeTruthy();
    expect(within(weekendOnly).getByText('Weekends only')).toBeTruthy();
    expect(within(daily).getByText('120')).toBeTruthy();
    expect(within(daily).queryByText('Weekends only')).toBeNull();
  });

  it("requests a new column's default direction, and flips the current one", async () => {
    const user = userEvent.setup();
    const props = renderTable({stations: [makeStation({})]});
    await user.click(screen.getByRole('button', {name: /Grade/}));
    expect(props.onSortChange).toHaveBeenLastCalledWith({
      col: 'grade',
      dir: 'desc',
    });
    await user.click(screen.getByRole('button', {name: /Station/}));
    expect(props.onSortChange).toHaveBeenLastCalledWith({
      col: 'alpha',
      dir: 'desc',
    });
  });
});

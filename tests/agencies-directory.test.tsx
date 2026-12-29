// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the AgenciesDirectory island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {AgenciesDirectory} from '../src/islands/AgenciesDirectory.js';
import {VISUAL_AGENCIES} from './visual/fixtures.js';

/** Agency names in table order (the mobile list repeats the rows). */
function tableNames(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('link')
    .filter((a) => a.getAttribute('href')?.startsWith('/agency/'))
    .map((a) => a.textContent ?? '');
}

function statusText(): string {
  return screen.getByRole('status').textContent ?? '';
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', {name: 'Search agency or region'});
}

function modeButton(name: string): HTMLElement {
  return within(screen.getByRole('group', {name: 'Service mode'})).getByRole(
    'button',
    {name},
  );
}

function stationsSortButton(): HTMLElement {
  return within(screen.getByRole('columnheader', {name: /Stations/})).getByRole(
    'button',
  );
}

describe('AgenciesDirectory', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/agencies');
  });
  afterEach(() => {
    cleanup();
  });

  it('lists agencies by name, with links, and Updated only for active feeds', () => {
    render(
      <AgenciesDirectory data={VISUAL_AGENCIES} activeFeedIds={['caltrain']} />,
    );

    expect(tableNames()).toEqual([
      'Amtrak',
      'BART',
      'Caltrain',
      'NYC Subway',
      'San Francisco Bay Ferry',
    ]);
    expect(statusText()).toBe('5 of 5 agencies');
    const table = screen.getByRole('table');
    expect(
      within(table).getByRole('link', {name: 'BART'}).getAttribute('href'),
    ).toBe('/agency/0000000001001000000000000r');
    const updated = within(table).getAllByRole('link', {name: 'Updated'});
    expect(updated.map((a) => a.getAttribute('href'))).toEqual([
      '/changes?agency=caltrain',
    ]);
  });

  it('search matches a region label', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'nyc metro');

    expect(tableNames()).toEqual(['NYC Subway']);
    expect(statusText()).toBe('1 of 5 agencies');
  });

  it('search matches an agency name', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'peninsula');

    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('filters by service mode', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Rail'));

    expect(tableNames()).toEqual(['Amtrak', 'Caltrain']);
  });

  it('offers only regions that have agencies', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(screen.getByRole('button', {name: 'Region'}));

    const labels = within(screen.getByRole('group', {name: 'Region options'}))
      .getAllByRole('checkbox')
      .map((c) => (c.closest('label')?.textContent ?? '').replace(/\d+$/, ''));
    expect(labels).toEqual(['Bay Area', 'NYC Metro', 'US National']);
  });

  it('filters by the chosen regions', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(screen.getByRole('button', {name: 'Region'}));
    const options = screen.getByRole('group', {name: 'Region options'});

    await user.click(
      within(options).getByRole('checkbox', {name: /NYC Metro/}),
    );
    await user.click(
      within(options).getByRole('checkbox', {name: /US National/}),
    );

    expect(tableNames()).toEqual(['Amtrak', 'NYC Subway']);
    expect(screen.getByRole('button', {name: 'Region (2)'})).toBeTruthy();
  });

  it('shows no Reset button without an active filter', () => {
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
  });

  it('shows the Reset button once a filter is active', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Ferry'));

    expect(screen.getByRole('button', {name: 'Reset'})).toBeTruthy();
  });

  it('restores every agency with Reset', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(modeButton('Ferry'));

    await user.click(screen.getByRole('button', {name: 'Reset'}));

    expect(tableNames()).toHaveLength(5);
    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
  });

  it('shows the empty state when nothing matches', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'zzz');

    expect(
      screen.getByText('No transit agencies matched these filters.'),
    ).toBeTruthy();
  });

  it("restores the list with the empty state's Reset filters", async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.type(searchBox(), 'zzz');

    await user.click(screen.getByRole('button', {name: 'Reset filters'}));

    expect(tableNames()).toHaveLength(5);
  });

  it('reads its filters from the URL, ignoring regions without agencies or unknown ones', () => {
    window.history.replaceState(
      null,
      '',
      '/agencies?region=bay-area,philadelphia,atlantis&mode=rail&q=cal',
    );

    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    // Each parameter has its own visible effect, so each one is checked.
    expect(searchBox()).toHaveProperty('value', 'cal');
    expect(screen.getByRole('button', {name: 'Region (1)'})).toBeTruthy();
    expect(modeButton('Rail').getAttribute('aria-pressed')).toBe('true');
    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('writes its filters to the URL, dropping defaults', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Rail'));
    await user.type(searchBox(), 'am');

    expect(window.location.search).toBe('?mode=RAIL&q=am');
  });

  it('removes its filters from the URL with Reset', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(modeButton('Rail'));
    await user.type(searchBox(), 'am');

    await user.click(screen.getByRole('button', {name: 'Reset'}));

    expect(window.location.search).toBe('');
  });

  it('sorts by station count, descending on the first click', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(stationsSortButton());

    expect(tableNames()).toEqual([
      'Amtrak',
      'NYC Subway',
      'BART',
      'Caltrain',
      'San Francisco Bay Ferry',
    ]);
  });

  it('sorts by station count, ascending on the second click', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(stationsSortButton());

    await user.click(stationsSortButton());

    expect(tableNames()).toEqual([
      'San Francisco Bay Ferry',
      'Caltrain',
      'BART',
      'NYC Subway',
      'Amtrak',
    ]);
  });
});

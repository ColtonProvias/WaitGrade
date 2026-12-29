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

describe('AgenciesDirectory', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/agencies');
  });
  afterEach(() => {
    cleanup();
  });

  it('lists agencies by name, with links, region labels, and Updated only for active feeds', () => {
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

  it('searches agency names and region labels', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    const search = screen.getByRole('searchbox', {
      name: 'Search agency or region',
    });
    await user.type(search, 'nyc metro');
    expect(tableNames()).toEqual(['NYC Subway']);
    expect(statusText()).toBe('1 of 5 agencies');
    await user.clear(search);
    await user.type(search, 'peninsula');
    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('filters by service mode', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    const modes = screen.getByRole('group', {name: 'Service mode'});
    await user.click(within(modes).getByRole('button', {name: 'Rail'}));
    expect(tableNames()).toEqual(['Amtrak', 'Caltrain']);
  });

  it('filters by region, offering only regions that have agencies', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(screen.getByRole('button', {name: 'Region'}));
    const options = screen.getByRole('group', {name: 'Region options'});
    const labels = within(options)
      .getAllByRole('checkbox')
      .map((c) => c.closest('label')?.textContent ?? '');
    expect(labels.map((l) => l.replace(/\d+$/, ''))).toEqual([
      'Bay Area',
      'NYC Metro',
      'US National',
    ]);
    await user.click(
      within(options).getByRole('checkbox', {name: /NYC Metro/}),
    );
    await user.click(
      within(options).getByRole('checkbox', {name: /US National/}),
    );
    expect(tableNames()).toEqual(['Amtrak', 'NYC Subway']);
    expect(screen.getByRole('button', {name: 'Region (2)'})).toBeTruthy();
  });

  it('shows Reset only while a filter is active, and restores every agency', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
    const modes = screen.getByRole('group', {name: 'Service mode'});
    await user.click(within(modes).getByRole('button', {name: 'Ferry'}));
    expect(tableNames()).toEqual(['San Francisco Bay Ferry']);
    await user.click(screen.getByRole('button', {name: 'Reset'}));
    expect(tableNames()).toHaveLength(5);
    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
  });

  it('shows the empty state, with its own reset, when nothing matches', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.type(
      screen.getByRole('searchbox', {name: 'Search agency or region'}),
      'zzz',
    );
    expect(
      screen.getByText('No transit agencies matched these filters.'),
    ).toBeTruthy();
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
    expect(
      screen.getByRole('searchbox', {name: 'Search agency or region'}),
    ).toHaveProperty('value', 'cal');
    expect(screen.getByRole('button', {name: 'Region (1)'})).toBeTruthy();
    const modes = screen.getByRole('group', {name: 'Service mode'});
    expect(
      within(modes)
        .getByRole('button', {name: 'Rail'})
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('writes its filters to the URL, dropping defaults', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    const modes = screen.getByRole('group', {name: 'Service mode'});
    await user.click(within(modes).getByRole('button', {name: 'Rail'}));
    await user.type(
      screen.getByRole('searchbox', {name: 'Search agency or region'}),
      'am',
    );
    expect(window.location.search).toBe('?mode=RAIL&q=am');
    await user.click(screen.getByRole('button', {name: 'Reset'}));
    expect(window.location.search).toBe('');
  });

  it('sorts by station count, descending first', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    const header = screen.getByRole('columnheader', {name: /Stations/});
    await user.click(within(header).getByRole('button'));
    expect(tableNames()).toEqual([
      'Amtrak',
      'NYC Subway',
      'BART',
      'Caltrain',
      'San Francisco Bay Ferry',
    ]);
    await user.click(within(header).getByRole('button'));
    expect(tableNames()).toEqual([
      'San Francisco Bay Ferry',
      'Caltrain',
      'BART',
      'NYC Subway',
      'Amtrak',
    ]);
  });
});

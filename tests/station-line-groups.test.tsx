// @vitest-environment happy-dom
/**
 * @fileoverview Grouping and behavior tests for the StationLineGroups island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {ModeCode} from '../src/core/types.js';
import type {ResolvedServiceLine} from '../src/islands/StationLineCard.js';
import {
  type StationLineGroupsProps,
  StationLineGroups,
  groupStationServiceLines,
} from '../src/islands/StationLineGroups.js';

function makeLine(
  id: string,
  operator: string,
  operatorSlug: string,
  mode: ModeCode,
  shortName: string,
  longName?: string,
): ResolvedServiceLine {
  return {
    line: {
      id,
      operatorSlug,
      operator,
      mode,
      shortName,
      longName,
      color: '#0055aa',
      wdTrips: 100,
      branches: [],
    },
    branches: [],
    uniqueStopCount: 0,
    bestRow: null,
  };
}

const BART_RED = makeLine('red', 'BART', 'bart', 'METRO', 'Red');
const BART_BLUE = makeLine('blue', 'BART', 'BART', 'METRO', 'Blue');
const CALTRAIN = makeLine('ct-local', 'Caltrain', 'caltrain', 'RAIL', 'Local');

function renderGroups(
  lines: readonly ResolvedServiceLine[],
  overrides: Partial<StationLineGroupsProps> = {},
) {
  const props: StationLineGroupsProps = {
    groups: groupStationServiceLines(lines),
    stationName: 'Millbrae',
    stationSlug: 'millbrae',
    indexedSet: new Set(),
    allServiceLineCount: lines.length,
    selectedLineIds: new Set(),
    query: '',
    openLines: {},
    onToggleLine: vi.fn(),
    ...overrides,
  };
  render(<StationLineGroups {...props} />);
  return props;
}

function toggleButtons(): HTMLElement[] {
  return screen
    .queryAllByRole('button')
    .filter((b) => b.hasAttribute('aria-expanded'));
}

describe('groupStationServiceLines', () => {
  it('groups lines by operator, case-insensitively, then by mode', () => {
    const groups = groupStationServiceLines([CALTRAIN, BART_RED, BART_BLUE]);
    expect(groups.map((g) => g.operator)).toEqual(['BART', 'Caltrain']);
    expect(groups[0].modes.map((m) => m.mode)).toEqual(['METRO']);
    expect(groups[0].modes[0].items.map((i) => i.line.id)).toEqual([
      'blue',
      'red',
    ]);
  });

  it('orders lines by short name numerically, then by long name', () => {
    const lines = [
      makeLine('l10', 'Muni', 'muni', 'BUS', '10'),
      makeLine('l2b', 'Muni', 'muni', 'BUS', '2', 'Clement'),
      makeLine('l2a', 'Muni', 'muni', 'BUS', '2', 'Bush'),
      makeLine('l1', 'Muni', 'muni', 'BUS', '1'),
    ];
    const [muni] = groupStationServiceLines(lines);
    expect(muni.modes[0].items.map((i) => i.line.id)).toEqual([
      'l1',
      'l2a',
      'l2b',
      'l10',
    ]);
  });
});

describe('StationLineGroups', () => {
  afterEach(() => {
    cleanup();
  });

  it('links agencies to their entity id, their slug, or the curated benchmarks', () => {
    const curated = makeLine('nec', 'Curated', 'curated', 'RAIL', 'NEC');
    renderGroups([BART_RED, CALTRAIN, curated], {
      agencyEntityIds: {bart: 'agency-bart-id'},
    });
    const href = (name: string) =>
      screen.getByRole('link', {name}).getAttribute('href');
    expect(href('BART')).toBe('/agency/agency-bart-id');
    expect(href('Caltrain')).toBe('/agency/caltrain');
    expect(href('Curated')).toBe('/agencies#curated-benchmarks');
  });

  it('lets several lines collapse and toggle when none is selected', async () => {
    const user = userEvent.setup();
    const props = renderGroups([BART_RED, BART_BLUE, CALTRAIN], {
      openLines: {red: true},
    });
    // Sorted order: BART Blue, BART Red, then Caltrain Local.
    const [blue, red, local] = toggleButtons();
    expect(red.getAttribute('aria-expanded')).toBe('true');
    expect(blue.getAttribute('aria-expanded')).toBe('false');
    expect(local.getAttribute('aria-expanded')).toBe('false');
    await user.click(blue);
    expect(props.onToggleLine).toHaveBeenCalledWith('blue');
  });

  it('keeps lines expanded and static for a single line, a selected line, or an active query', () => {
    // Every expanded line panel shows its "THIS STATION" row.
    renderGroups([BART_RED]);
    expect(toggleButtons()).toHaveLength(0);
    expect(screen.getAllByText('THIS STATION')).toHaveLength(1);
    cleanup();
    renderGroups([BART_RED, BART_BLUE], {selectedLineIds: new Set(['red'])});
    expect(toggleButtons()).toHaveLength(0);
    // Only the selected line is expanded.
    expect(screen.getAllByText('THIS STATION')).toHaveLength(1);
    cleanup();
    renderGroups([BART_RED, BART_BLUE], {query: 'blue'});
    expect(toggleButtons()).toHaveLength(0);
    expect(screen.getAllByText('THIS STATION')).toHaveLength(2);
  });

  it('links a line to its page when its entity id is known', () => {
    renderGroups([BART_RED, BART_BLUE], {lineEntityIds: {red: 'line-red-id'}});
    const lineLinks = screen.getAllByRole('link', {name: /line page$/});
    expect(lineLinks).toHaveLength(1);
    expect(lineLinks[0].getAttribute('href')).toBe('/line/line-red-id');
  });
});

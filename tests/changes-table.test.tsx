// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the ChangesTable island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {SortState} from '../src/components/ui/SortableTable.tsx';
import {
  type ChangeTableRow,
  ChangesTable,
  withTriggerLabel,
} from '../src/islands/ChangesTable.js';

const ROWS: ChangeTableRow[] = [
  {
    id: 'chg-1',
    date: '2026-12-20',
    kindLabel: 'Frequency up',
    kindTone: 'up',
    entityLabel: 'Fruitvale',
    entityHref: '/station/fruitvale',
    detail: 'Weekday service improved',
    periodLabel: 'Weekday',
    before: 'B',
    after: 'A',
    agencies: [{key: 'bart', label: 'BART', href: '/agency/bart'}],
    citation: 'WaitGrade change chg-1',
  },
  {
    id: 'chg-2',
    date: '2026-12-21',
    kindLabel: 'Frequency down',
    kindTone: 'down',
    entityLabel: 'Millbrae',
    entityHref: '/station/millbrae',
    detail: 'Weekend service reduced',
    periodLabel: 'Weekend',
    before: 'B',
    after: 'C',
    agencies: [{key: 'caltrain', label: 'Caltrain', href: '/agency/caltrain'}],
    citation: 'WaitGrade change chg-2',
  },
];

const SORT: SortState = {col: 'date', dir: 'desc'};

function renderTable(copiedId: string | null = null) {
  const onSortChange = vi.fn();
  const onCopyCitation = vi.fn();
  render(
    <ChangesTable
      rows={ROWS}
      sort={SORT}
      onSortChange={onSortChange}
      copiedId={copiedId}
      onCopyCitation={onCopyCitation}
    />,
  );
  return {onSortChange, onCopyCitation};
}

describe('ChangesTable', () => {
  afterEach(() => {
    cleanup();
  });

  it('copies the citation for the clicked row', async () => {
    const user = userEvent.setup();
    const {onCopyCitation} = renderTable();
    const millbraeRow = screen.getByRole('row', {name: /Millbrae/});

    await user.click(within(millbraeRow).getByRole('button', {name: 'Copy'}));

    expect(onCopyCitation).toHaveBeenCalledWith(
      'chg-2',
      'WaitGrade change chg-2',
    );
  });

  it('marks only the copied row as copied', () => {
    renderTable('chg-2');
    // Table and mobile buttons for chg-2; chg-1 keeps its original labels.
    expect(screen.getAllByRole('button', {name: 'Copied ✓'})).toHaveLength(2);
    expect(screen.getAllByRole('button', {name: 'Copy'})).toHaveLength(1);
    expect(screen.getAllByRole('button', {name: 'Copy citation'})).toHaveLength(
      1,
    );
  });

  it('requests the next sort state when a sortable header is clicked', async () => {
    const user = userEvent.setup();
    const {onSortChange} = renderTable();
    await user.click(screen.getByRole('button', {name: /Date/}));
    expect(onSortChange).toHaveBeenCalledWith({col: 'date', dir: 'asc'});
  });

  it('appends accurate plain-language trigger labels without overclaiming grading method changes', () => {
    expect(withTriggerLabel('Weekday C → B', 'gtfs-refresh')).toBe(
      'Weekday C → B',
    );
    expect(withTriggerLabel('Weekday C → B', 'config-update')).toBe(
      'Weekday C → B · Feed config update',
    );
    expect(withTriggerLabel('Weekday C → B', 'compiler-update')).toBe(
      'Weekday C → B · Data processing update',
    );
    expect(withTriggerLabel('Weekday C → B', 'spec-update')).toBe(
      'Weekday C → B · Grading method update',
    );
  });
});

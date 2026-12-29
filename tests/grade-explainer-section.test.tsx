// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the GradeExplainerSection island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {
  ExplainDayMode,
  TripGradeExplanation,
} from '../src/core/grade-explain.js';
import {GradeExplainerSection} from '../src/islands/GradeExplainerSection.js';

const FIRST_STEP = 'Run 2 more trips per hour at midday';
const BASE: TripGradeExplanation = {
  currentGrade: 'B',
  nextGrade: 'A',
  nextTargetMaxHEff: 10,
  reasons: [
    'Trains every 12 minutes at midday',
    'Evening gaps reach 30 minutes',
  ],
  recommendations: [FIRST_STEP],
};

function renderSection(
  overrides: Partial<TripGradeExplanation> = {},
  explainDay: ExplainDayMode = 'weekday',
) {
  const onChangeDay = vi.fn();
  render(
    <GradeExplainerSection
      explanation={{...BASE, ...overrides}}
      explainDay={explainDay}
      onChangeDay={onChangeDay}
    />,
  );
  return onChangeDay;
}

function title(): string {
  return (screen.getByRole('heading', {level: 3}).textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('GradeExplainerSection', () => {
  afterEach(() => {
    cleanup();
  });

  it('titles the section by day and grade', () => {
    renderSection();
    expect(title()).toBe('Why Weekday B');
    cleanup();
    renderSection({}, 'weekend');
    expect(title()).toBe('Why Weekend B');
  });

  it('shows the next headway target, the 24/7 tier, or the top tier', () => {
    renderSection();
    expect(screen.getByText('Next: A (≤ 10 min)')).toBeTruthy();
    cleanup();
    renderSection({
      currentGrade: 'A',
      nextGrade: 'A★',
      nextTargetMaxHEff: null,
    });
    expect(screen.getByText('Next: A★ (24/7)')).toBeTruthy();
    cleanup();
    renderSection({
      currentGrade: 'A★',
      nextGrade: null,
      nextTargetMaxHEff: null,
    });
    expect(screen.getByText('Top tier')).toBeTruthy();
  });

  it('shows the improvement cue only for D or F grades', () => {
    renderSection({currentGrade: 'D★', nextGrade: 'C'});
    // The cue repeats the first recommendation above the lists.
    expect(screen.getAllByText(FIRST_STEP)).toHaveLength(2);
    cleanup();
    renderSection({currentGrade: 'B'});
    expect(screen.getAllByText(FIRST_STEP)).toHaveLength(1);
  });

  it('lists the reasons, and next steps only when there are recommendations', () => {
    renderSection();
    for (const reason of BASE.reasons) {
      expect(screen.getByText(reason)).toBeTruthy();
    }
    expect(screen.getByRole('heading', {name: 'How to reach A'})).toBeTruthy();
    cleanup();
    renderSection({recommendations: []});
    expect(screen.queryByRole('heading', {name: /How to reach/})).toBeNull();
    cleanup();
    renderSection({
      currentGrade: 'A★',
      nextGrade: null,
      nextTargetMaxHEff: null,
    });
    expect(
      screen.getByRole('heading', {name: 'Maintaining top tier'}),
    ).toBeTruthy();
  });

  it('switches the explanation day through the Weekday and Weekend toggle', async () => {
    const user = userEvent.setup();
    const onChangeDay = renderSection();
    const group = screen.getByRole('group', {name: 'Grade explanation day'});
    expect(
      within(group)
        .getByRole('button', {name: 'Weekday'})
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await user.click(within(group).getByRole('button', {name: 'Weekend'}));
    expect(onChangeDay).toHaveBeenCalledWith('weekend');
  });
});

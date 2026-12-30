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
  currentIs247: false,
  nextGrade: 'A',
  nextIs247: false,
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

  it.each([
    ['weekday' as const, 'Why Weekday B'],
    ['weekend' as const, 'Why Weekend B'],
  ])('titles the %s section by day and grade', (day, expected) => {
    renderSection({}, day);

    expect(title()).toBe(expected);
  });

  it('includes (24/7) in the heading when currentIs247 is true', () => {
    renderSection({
      currentGrade: 'A',
      currentIs247: true,
      nextGrade: null,
      nextIs247: false,
      nextTargetMaxHEff: null,
    });

    expect(title()).toBe('Why Weekday A (24/7)');
  });

  it.each([
    ['the next headway target', {}, 'Next: A (≤ 10 min)'],
    [
      'the 24/7 tier',
      {
        currentGrade: 'A',
        currentIs247: false,
        nextGrade: 'A',
        nextIs247: true,
        nextTargetMaxHEff: null,
      },
      'Next: A (24/7)',
    ],
    [
      'the top tier',
      {
        currentGrade: 'A',
        currentIs247: true,
        nextGrade: null,
        nextIs247: false,
        nextTargetMaxHEff: null,
      },
      'Top tier',
    ],
  ] as const)('shows %s', (_case, overrides, expected) => {
    renderSection(overrides);

    expect(screen.getByText(expected)).toBeTruthy();
  });

  it('shows the improvement cue for a D or F grade', () => {
    renderSection({currentGrade: 'D', nextGrade: 'C'});

    // The cue repeats the first recommendation above the lists.
    expect(screen.getAllByText(FIRST_STEP)).toHaveLength(2);
  });

  it('shows no improvement cue for other grades', () => {
    renderSection({currentGrade: 'B'});

    expect(screen.getAllByText(FIRST_STEP)).toHaveLength(1);
  });

  it('lists the reasons', () => {
    renderSection();

    expect(screen.getByText('Trains every 12 minutes at midday')).toBeTruthy();
    expect(screen.getByText('Evening gaps reach 30 minutes')).toBeTruthy();
  });

  it('shows next steps when there are recommendations', () => {
    renderSection();

    expect(screen.getByRole('heading', {name: 'How to reach A'})).toBeTruthy();
  });

  it('includes (24/7) in the next-steps heading when nextIs247 is true', () => {
    renderSection({
      currentGrade: 'A',
      currentIs247: false,
      nextGrade: 'A',
      nextIs247: true,
      nextTargetMaxHEff: null,
    });

    expect(
      screen.getByRole('heading', {name: 'How to reach A (24/7)'}),
    ).toBeTruthy();
  });

  it('shows no next steps without recommendations', () => {
    renderSection({recommendations: []});

    expect(screen.queryByRole('heading', {name: /How to reach/})).toBeNull();
  });

  it('shows how to maintain the top tier', () => {
    renderSection({
      currentGrade: 'A',
      currentIs247: true,
      nextGrade: null,
      nextIs247: false,
      nextTargetMaxHEff: null,
    });

    expect(
      screen.getByRole('heading', {name: 'Maintaining top tier'}),
    ).toBeTruthy();
  });

  it('starts the day toggle on Weekday', () => {
    renderSection();

    expect(
      within(screen.getByRole('group', {name: 'Grade explanation day'}))
        .getByRole('button', {name: 'Weekday'})
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('reports Weekend when it is chosen', async () => {
    const user = userEvent.setup();
    const onChangeDay = renderSection();

    await user.click(
      within(
        screen.getByRole('group', {name: 'Grade explanation day'}),
      ).getByRole('button', {name: 'Weekend'}),
    );

    expect(onChangeDay).toHaveBeenCalledWith('weekend');
  });
});

// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the TripMathDialog island.
 */

import {cleanup, fireEvent, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {explainTripGrade} from '../src/core/grade-explain.js';
import {TripMathDialog} from '../src/islands/TripMathDialog.js';
import {VISUAL_TRIPS} from './visual/fixtures.js';

const TRIP = VISUAL_TRIPS['ussfo-embr__ussfo-daly'];

function renderDialog(
  open: boolean,
  onClose = vi.fn(),
  triggerRef?: {readonly current: HTMLButtonElement | null},
) {
  const view = render(
    <TripMathDialog
      open={open}
      onClose={onClose}
      day="weekday"
      onChangeDay={vi.fn()}
      trip={TRIP}
      activeTier={TRIP.combined}
      explanation={explainTripGrade(TRIP, TRIP.combined, 'weekday')}
      triggerRef={triggerRef}
    />,
  );
  return {...view, onClose};
}

describe('TripMathDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens as a labelled dialog when open is true', () => {
    renderDialog(true);
    const dialog = screen.getByRole('dialog');
    expect(dialog.hasAttribute('open')).toBe(true);
    const title = document.getElementById('trip-math-dialog-title');
    expect(dialog.getAttribute('aria-labelledby')).toBe(
      'trip-math-dialog-title',
    );
    expect(title?.textContent?.trim()).not.toBe('');
  });

  it('calls onClose from the close button', async () => {
    const user = userEvent.setup();
    const {onClose} = renderDialog(true);
    await user.click(
      screen.getByRole('button', {name: 'Close calculation dialog'}),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prevents default cancel and calls onClose on Escape', () => {
    const {onClose} = renderDialog(true);
    const dialog = screen.getByRole('dialog');
    const cancelEvent = new Event('cancel', {cancelable: true});
    fireEvent(dialog, cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when open becomes false and restores focus to triggerRef', () => {
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Open grade math';
    document.body.appendChild(triggerBtn);
    const triggerRef = {current: triggerBtn};
    const focusSpy = vi.spyOn(triggerBtn, 'focus');

    try {
      const {rerender, onClose} = renderDialog(true, vi.fn(), triggerRef);
      rerender(
        <TripMathDialog
          open={false}
          onClose={onClose}
          day="weekday"
          onChangeDay={vi.fn()}
          trip={TRIP}
          activeTier={TRIP.combined}
          explanation={explainTripGrade(TRIP, TRIP.combined, 'weekday')}
          triggerRef={triggerRef}
        />,
      );
      expect(
        screen.getByRole('dialog', {hidden: true}).hasAttribute('open'),
      ).toBe(false);
      expect(focusSpy).toHaveBeenCalledTimes(1);
    } finally {
      triggerBtn.remove();
    }
  });
});

// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the BadgePlayground island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it} from 'vitest';
import {BadgePlayground} from '../src/islands/BadgePlayground.js';

/** The embed URL's query parameters, read from the URL snippet. */
function badgeParams(): URLSearchParams {
  const url = screen.getByRole('region', {name: 'Embed URL snippet'});
  return new URL(url.textContent ?? '').searchParams;
}

function select(name: string): HTMLElement {
  return screen.getByRole('combobox', {name});
}

function caption(): string {
  return screen.getByText(/underline = 24\/7 service/).textContent ?? '';
}

function sizeOption(value: string): Element {
  const option = select('SIZE').querySelector(`option[value="${value}"]`);
  if (!option) {
    throw new Error(`no ${value} size option`);
  }
  return option;
}

describe('BadgePlayground', () => {
  afterEach(() => {
    cleanup();
  });

  it('builds the badge from its default settings', () => {
    render(<BadgePlayground />);
    expect(badgeParams().toString()).toBe(
      'wd=B&we=C&lockup=right&size=standard&surface=light&condense=1&width=fixed',
    );
    expect(caption()).toBe('Weekday B | Weekend C · underline = 24/7 service');
  });

  it('adds a star for 24/7 service, except when a day has no service', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const [weekday247] = screen.getAllByRole('checkbox', {
      name: '24/7 service (underline)',
    });
    await user.click(weekday247);
    expect(badgeParams().get('wd')).toBe('B★');

    await user.selectOptions(select('WEEKDAY'), '—');
    expect(badgeParams().get('wd')).toBe('—');
    expect(weekday247.hasAttribute('disabled')).toBe(true);
  });

  it('condenses only when both days match and have service, enabling width then', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(true);

    await user.selectOptions(select('WEEKEND'), 'B');
    expect(caption()).toBe('Condensed Daily B · underline = 24/7 service');
    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(false);

    await user.selectOptions(select('WEEKDAY'), '—');
    await user.selectOptions(select('WEEKEND'), '—');
    expect(caption()).toBe(
      'Weekday No service | Weekend No service · underline = 24/7 service',
    );
    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(true);
  });

  it('limits sizes to what each lockup supports', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    expect(sizeOption('hero').hasAttribute('disabled')).toBe(true);
    await user.selectOptions(select('SIZE'), 'micro');
    expect(badgeParams().get('size')).toBe('micro');

    // Bottom Bar has no micro size, so it falls back to compact.
    await user.selectOptions(select('LOCKUP PLACEMENT'), 'bottom');
    expect(badgeParams().get('size')).toBe('compact');
    expect(sizeOption('micro').hasAttribute('disabled')).toBe(true);
    expect(sizeOption('hero').hasAttribute('disabled')).toBe(false);
    await user.selectOptions(select('SIZE'), 'hero');
    expect(badgeParams().get('size')).toBe('hero');

    // Hero is Bottom Bar only, so Stack + Right falls back to standard.
    await user.selectOptions(select('LOCKUP PLACEMENT'), 'stack_right');
    expect(badgeParams().get('size')).toBe('standard');
  });

  it('sets the surface from the selected swatch', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const dark = screen.getByRole('button', {name: /Dark Civic Slate/});
    await user.click(dark);
    expect(dark.getAttribute('aria-pressed')).toBe('true');
    expect(badgeParams().get('surface')).toBe('dark');

    await user.click(screen.getByRole('button', {name: /Safety Amber/}));
    expect(dark.getAttribute('aria-pressed')).toBe('false');
    expect(badgeParams().get('surface')).toBe('light');
  });
});

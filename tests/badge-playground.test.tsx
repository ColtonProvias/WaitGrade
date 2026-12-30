// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the BadgePlayground island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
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

function sizeOption(name: RegExp): HTMLElement {
  return within(select('SIZE')).getByRole('option', {name});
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

  it('sets wd_247=1 for 24/7 weekday service', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const [weekday247] = screen.getAllByRole('checkbox', {
      name: '24/7 service (underline)',
    });

    await user.click(weekday247);

    expect(badgeParams().get('wd')).toBe('B');
    expect(badgeParams().get('wd_247')).toBe('1');
  });

  it('clears wd_247 and disables 24/7 for a day without service', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const [weekday247] = screen.getAllByRole('checkbox', {
      name: '24/7 service (underline)',
    });
    await user.click(weekday247);

    await user.selectOptions(select('WEEKDAY'), '—');

    expect(badgeParams().get('wd')).toBe('—');
    expect(badgeParams().get('wd_247')).toBeNull();
    expect(weekday247.hasAttribute('disabled')).toBe(true);
  });

  it('starts with width alignment disabled', () => {
    render(<BadgePlayground />);

    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(true);
  });

  it('condenses matching days and enables width alignment', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);

    await user.selectOptions(select('WEEKEND'), 'B');

    expect(caption()).toBe('Condensed Daily B · underline = 24/7 service');
    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(false);
  });

  it('does not condense two days without service', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    await user.selectOptions(select('WEEKEND'), 'B');
    await user.selectOptions(select('WEEKDAY'), '—');

    await user.selectOptions(select('WEEKEND'), '—');

    expect(caption()).toBe(
      'Weekday No service | Weekend No service · underline = 24/7 service',
    );
    expect(select('WIDTH ALIGNMENT').hasAttribute('disabled')).toBe(true);
  });

  it('disables the Hero size for the default lockup', () => {
    render(<BadgePlayground />);

    expect(sizeOption(/^Hero/).hasAttribute('disabled')).toBe(true);
  });

  it('uses the chosen size', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);

    await user.selectOptions(select('SIZE'), 'micro');

    expect(badgeParams().get('size')).toBe('micro');
  });

  it('falls back from micro to compact for the Bottom Bar lockup', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    await user.selectOptions(select('SIZE'), 'micro');

    await user.selectOptions(select('LOCKUP PLACEMENT'), 'bottom');

    // Bottom Bar has no micro size.
    expect(badgeParams().get('size')).toBe('compact');
    expect(sizeOption(/^Micro/).hasAttribute('disabled')).toBe(true);
    expect(sizeOption(/^Hero/).hasAttribute('disabled')).toBe(false);
  });

  it('uses the Hero size with the Bottom Bar lockup', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    await user.selectOptions(select('LOCKUP PLACEMENT'), 'bottom');

    await user.selectOptions(select('SIZE'), 'hero');

    expect(badgeParams().get('size')).toBe('hero');
  });

  it('falls back from Hero to standard for the Stack + Right lockup', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    await user.selectOptions(select('LOCKUP PLACEMENT'), 'bottom');
    await user.selectOptions(select('SIZE'), 'hero');

    await user.selectOptions(select('LOCKUP PLACEMENT'), 'stack_right');

    // Hero is Bottom Bar only.
    expect(badgeParams().get('size')).toBe('standard');
  });

  it('sets the dark surface from its swatch', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const dark = screen.getByRole('button', {name: /Dark Civic Slate/});

    await user.click(dark);

    expect(dark.getAttribute('aria-pressed')).toBe('true');
    expect(badgeParams().get('surface')).toBe('dark');
  });

  it('switches back to the light surface from the amber swatch', async () => {
    const user = userEvent.setup();
    render(<BadgePlayground />);
    const dark = screen.getByRole('button', {name: /Dark Civic Slate/});
    await user.click(dark);

    await user.click(screen.getByRole('button', {name: /Safety Amber/}));

    expect(dark.getAttribute('aria-pressed')).toBe('false');
    expect(badgeParams().get('surface')).toBe('light');
  });
});

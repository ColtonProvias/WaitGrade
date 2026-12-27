// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the BadgeEmbedSnippets island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type * as exportModule from '../src/core/export.js';
import {triggerFileDownload} from '../src/core/export.js';
import {
  BadgeEmbedSnippets,
  type BadgeEmbedSnippetsProps,
} from '../src/islands/BadgeEmbedSnippets.js';

vi.mock('../src/core/export.js', async (importOriginal) => ({
  ...(await importOriginal<typeof exportModule>()),
  triggerFileDownload: vi.fn(),
}));

const PROPS: BadgeEmbedSnippetsProps = {
  activeWd: 'A',
  activeWe: 'B',
  wdBase: 'A',
  weBase: 'B',
  wd247: true,
  we247: false,
  lockup: 'right',
  effectiveSize: 'standard',
  surface: 'light',
  condense: true,
  widthMode: 'fixed',
  svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
};

const URL_TEXT =
  'https://waitgrade.org/badge/custom.svg?wd=A&we=B&lockup=right&size=standard&surface=light&condense=1&width=fixed';
const ALT = 'WaitGrade Weekday A 24/7, Weekend B';
const MARKDOWN = `[![${ALT}](${URL_TEXT})](https://waitgrade.org)`;

function snippet(name: string): string {
  return screen.getByRole('region', {name}).textContent ?? '';
}

describe('BadgeEmbedSnippets', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.mocked(triggerFileDownload).mockClear();
  });

  it('builds the URL, Markdown, and HTML snippets from the badge settings', () => {
    render(<BadgeEmbedSnippets {...PROPS} />);
    expect(snippet('Embed URL snippet')).toBe(URL_TEXT);
    expect(snippet('Markdown embed snippet')).toBe(MARKDOWN);
    expect(snippet('HTML embed snippet')).toBe(
      `<img src="${URL_TEXT.replaceAll('&', '&amp;')}" alt="${ALT}" />`,
    );
  });

  it('copies the Markdown snippet and announces it', async () => {
    const user = userEvent.setup();
    render(<BadgeEmbedSnippets {...PROPS} />);
    await user.click(screen.getByRole('button', {name: 'Copy Markdown'}));
    expect(await navigator.clipboard.readText()).toBe(MARKDOWN);
    expect(screen.getByRole('button', {name: 'Copied'})).toBeTruthy();
    expect(
      screen.getByText('Copied Markdown badge embed to clipboard.'),
    ).toBeTruthy();
  });

  it('shows the fallback message when copying fails', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied'),
    );
    render(<BadgeEmbedSnippets {...PROPS} />);
    await user.click(screen.getByRole('button', {name: 'Copy HTML'}));
    expect(
      screen.getByText('Copy failed — select the snippet and copy manually.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Copy HTML'})).toBeTruthy();
  });

  it('downloads the SVG with a filename built from the grades and layout', async () => {
    const user = userEvent.setup();
    render(<BadgeEmbedSnippets {...PROPS} activeWd="A★" activeWe="—" />);
    await user.click(screen.getByRole('button', {name: 'Download SVG'}));
    expect(triggerFileDownload).toHaveBeenCalledWith(
      PROPS.svgMarkup,
      'waitgrade-A-247-none-right-standard.svg',
      'image/svg+xml;charset=utf-8',
    );
  });
});

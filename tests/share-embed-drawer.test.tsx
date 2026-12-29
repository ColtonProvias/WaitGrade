// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the ShareEmbedDrawer island.
 */

import {cleanup, fireEvent, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type * as exportModule from '../src/core/export.js';
import {triggerFileDownload} from '../src/core/export.js';
import {
  ShareEmbedDrawer,
  type ShareEmbedDrawerProps,
} from '../src/islands/ShareEmbedDrawer.js';

vi.mock('../src/core/export.js', async (importOriginal) => ({
  ...(await importOriginal<typeof exportModule>()),
  triggerFileDownload: vi.fn(),
}));

const PAGE_URL = 'https://waitgrade.org/station/embarcadero?sim=1';

const PROPS: ShareEmbedDrawerProps = {
  title: 'Embarcadero',
  pagePath: '/station/embarcadero',
  badgePath: '/badge/station/embarcadero.svg',
  jsonApiPath: '/api/v1/station/embarcadero?format=full',
  wdGrade: 'A',
  weGrade: 'B',
  wdSub: '6 min',
  extraQuery: 'sim=1',
  testimonyCitation: 'Embarcadero testimony from the page.',
  serviceOptions: [
    {
      slug: 'bart',
      name: 'BART',
      wdGrade: 'A',
      weGrade: 'C',
      wdSub: '5 min',
      weSub: '15 min',
    },
  ],
};

function snippet(name: string): string {
  return screen.getByRole('region', {name}).textContent ?? '';
}

/** The badge URL's parameters, read from the Markdown embed snippet. */
function badgeParams(): URLSearchParams {
  const url = /\]\((https:\/\/[^)]+\.svg\?[^)]+)\)/.exec(
    snippet('Markdown embed snippet'),
  )?.[1];
  return new URL(url ?? '').searchParams;
}

function summaryMeta(): string {
  return (
    document.querySelector('.share-drawer-summary-meta')?.textContent ?? ''
  );
}

/**
 * Sets up user-event with an empty clipboard: its clipboard stub keeps its
 * contents between tests, which would let a missing copy pass unnoticed.
 */
async function setupUser() {
  const user = userEvent.setup();
  await navigator.clipboard.writeText('');
  return user;
}

describe('ShareEmbedDrawer', () => {
  afterEach(() => {
    cleanup();
    vi.mocked(triggerFileDownload).mockClear();
    Reflect.deleteProperty(navigator, 'share');
  });

  it('summarizes what it offers, adding Public Comment only for a safe link', () => {
    render(<ShareEmbedDrawer {...PROPS} />);
    expect(summaryMeta()).toBe('Citation · Print · Badge');
    cleanup();
    render(
      <ShareEmbedDrawer
        {...PROPS}
        badgePath={undefined}
        onExportCsv={() => {}}
      />,
    );
    expect(summaryMeta()).toBe('Citation · CSV');
    cleanup();
    render(<ShareEmbedDrawer {...PROPS} badgePath={undefined} />);
    expect(summaryMeta()).toBe('Citation · Print');
    cleanup();
    render(
      <ShareEmbedDrawer
        {...PROPS}
        civicLinks={[
          {
            feedId: 'bart',
            agencyName: 'BART',
            publicCommentUrl: 'https://www.bart.gov/comments',
          },
        ]}
      />,
    );
    expect(summaryMeta()).toBe('Citation · Print · Badge · Public Comment');
    cleanup();
    render(
      <ShareEmbedDrawer
        {...PROPS}
        civicLinks={[
          {
            feedId: 'bart',
            agencyName: 'BART',
            publicCommentUrl: 'http://www.bart.gov/comments',
          },
        ]}
      />,
    );
    expect(summaryMeta()).toBe('Citation · Print · Badge');
  });

  it('opens when the page asks, by event or a data-open-share element', () => {
    render(
      <>
        <button type="button" data-open-share="">
          Share this station
        </button>
        <ShareEmbedDrawer {...PROPS} />
      </>,
    );
    const drawer = document.querySelector('details') as HTMLDetailsElement;
    expect(drawer.open).toBe(false);
    window.dispatchEvent(new Event('waitgrade:open-share'));
    expect(drawer.open).toBe(true);

    drawer.open = false;
    fireEvent.click(screen.getByRole('button', {name: 'Share this station'}));
    expect(drawer.open).toBe(true);
  });

  it('copies the canonical link and shows that it was copied', async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    expect(snippet('Canonical link snippet')).toBe(PAGE_URL);
    await user.click(screen.getByRole('button', {name: 'Copy URL'}));
    expect(await navigator.clipboard.readText()).toBe(PAGE_URL);
    expect(screen.getAllByRole('button', {name: 'Copied'})).toHaveLength(1);
  });

  it('shares through navigator.share, copying the link only when sharing fails or is unavailable', async () => {
    const user = await setupUser();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      value: share,
      configurable: true,
    });
    render(<ShareEmbedDrawer {...PROPS} />);
    await user.click(screen.getByRole('button', {name: 'Share Page'}));
    expect(share).toHaveBeenCalledWith({title: 'Embarcadero', url: PAGE_URL});
    expect(await navigator.clipboard.readText()).toBe('');

    // Cancelling the share sheet copies nothing.
    share.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
    await user.click(screen.getByRole('button', {name: 'Share Page'}));
    expect(await navigator.clipboard.readText()).toBe('');

    // Any other failure falls back to copying the link.
    share.mockRejectedValueOnce(new Error('not allowed'));
    await user.click(screen.getByRole('button', {name: 'Share Page'}));
    expect(await navigator.clipboard.readText()).toBe(PAGE_URL);
  });

  it('copies the link when navigator.share is unavailable', async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    await user.click(screen.getByRole('button', {name: 'Share Page'}));
    expect(await navigator.clipboard.readText()).toBe(PAGE_URL);
  });

  it("uses the page's testimony unless a service is selected", async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    expect(snippet('Full testimony citation snippet')).toBe(
      'Embarcadero testimony from the page.',
    );
    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Service/}),
      'bart',
    );
    expect(snippet('Full testimony citation snippet')).toContain(
      'Embarcadero (BART) records Weekday WaitGrade A (~5 min effective spacing) and Weekend WaitGrade C (~15 min effective spacing).',
    );
  });

  it('adds the selected service to the link, the JSON API path, and the badge', async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Service/}),
      'bart',
    );
    expect(snippet('Canonical link snippet')).toBe(`${PAGE_URL}&service=bart`);
    expect(
      screen.getByRole('link', {name: /JSON API/}).getAttribute('href'),
    ).toBe('/api/v1/station/embarcadero?format=full&service=bart');
    expect(badgeParams().get('service')).toBe('bart');
    expect(badgeParams().get('wd_sub')).toBe('5 min');
    expect(badgeParams().get('we_sub')).toBe('15 min');
  });

  it('builds the badge URL from the options, without sim, falling back from micro', async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    expect(badgeParams().toString()).toBe(
      'lockup=right&size=compact&surface=light&condense=1&wd_sub=6+min',
    );
    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Background/}),
      'dark',
    );
    await user.click(screen.getByRole('checkbox', {name: /Combine matching/}));
    expect(badgeParams().get('surface')).toBe('dark');
    expect(badgeParams().get('condense')).toBe('0');

    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Size/}),
      'micro',
    );
    expect(badgeParams().get('size')).toBe('micro');
    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Logo position/}),
      'bottom',
    );
    expect(badgeParams().get('size')).toBe('compact');
  });

  it('downloads the badge SVG named for the page and the selected service', async () => {
    const user = await setupUser();
    render(<ShareEmbedDrawer {...PROPS} />);
    await user.selectOptions(
      screen.getByRole('combobox', {name: /^Service/}),
      'bart',
    );
    await user.click(screen.getByRole('button', {name: 'Download SVG'}));
    const [svg, filename, mime] = vi.mocked(triggerFileDownload).mock.calls[0];
    expect(filename).toBe('waitgrade-station-embarcadero-bart.svg');
    expect(mime).toBe('image/svg+xml;charset=utf-8');
    expect(svg).toContain('<svg');
  });
});

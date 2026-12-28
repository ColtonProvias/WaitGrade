// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the LocationScorecard island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {
  LocationScorecardData,
  LocationSpotlightEntry,
} from '../src/core/scorecard.js';
import type {DisplayGrade} from '../src/core/types.js';
import {LocationScorecard} from '../src/islands/LocationScorecard.js';

function makeEntry(
  slug: string,
  name: string,
  wdGrade: DisplayGrade,
  weGrade: DisplayGrade,
): LocationSpotlightEntry {
  return {
    slug,
    name,
    code: slug,
    wdGrade,
    weGrade,
    weekdayTrips: 100,
    services: ['BART'],
  };
}

const SUMMARY = 'Oakland: median hub B weekdays, C weekends (6 hubs).';

function makeScorecard(
  overrides: Partial<LocationScorecardData> = {},
): LocationScorecardData {
  return {
    city: 'Oakland',
    citySlug: 'oakland',
    totalStations: 6,
    wdEvaluatedCount: 5,
    weEvaluatedCount: 3,
    wdDashSharePct: 17,
    weDashSharePct: 50,
    medianWdGrade: 'B',
    medianWeGrade: 'C',
    wdAcPct: 83,
    wdAbPct: 50,
    weAcPct: 50,
    weAbPct: 17,
    wdDistribution: {A: 2, B: 1, C: 2, D: 0, F: 0, dash: 1},
    weDistribution: {A: 1, B: 0, C: 2, D: 0, F: 0, dash: 3},
    showSpotlight: true,
    topHubs: [makeEntry('fruitvale', 'Fruitvale', 'A', 'B')],
    weekendDrops: [
      makeEntry('lake-merritt', 'Lake Merritt', 'A', 'B'),
      makeEntry('coliseum', 'Coliseum', 'B', 'F'),
    ],
    summaryText: SUMMARY,
    ...overrides,
  };
}

/** Text content with whitespace collapsed, as a screen reader would read it. */
function text(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('LocationScorecard', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('switches the distribution summary and service counts between weekday and weekend', async () => {
    const user = userEvent.setup();
    render(<LocationScorecard scorecard={makeScorecard()} />);
    expect(text(screen.getByText(/station grade distribution for/))).toBe(
      'Weekday station grade distribution for Oakland: 2 Grade A, 1 Grade B, 2 Grade C, 1 ungraded (17% no scheduled service).',
    );
    expect(text(screen.getByText(/with weekday service/))).toContain(
      '5/6 with weekday service',
    );

    await user.click(screen.getByRole('button', {name: 'Weekend'}));
    expect(text(screen.getByText(/station grade distribution for/))).toBe(
      'Weekend station grade distribution for Oakland: 1 Grade A, 2 Grade C, 3 ungraded (50% no scheduled service).',
    );
    expect(text(screen.getByText(/with weekend service/))).toContain(
      '3/6 with weekend service',
    );
  });

  it('copies the summary, then shows and announces that it was copied', async () => {
    const user = userEvent.setup();
    render(<LocationScorecard scorecard={makeScorecard()} />);
    await user.click(screen.getByRole('button', {name: 'Copy summary'}));
    expect(await navigator.clipboard.readText()).toBe(SUMMARY);
    expect(screen.getByRole('button', {name: 'Copied'})).toBeTruthy();
    expect(
      screen.getByText(
        'Copied Oakland transit scorecard summary to clipboard.',
      ),
    ).toBeTruthy();
  });

  it('shows the clipboard error visibly when copying fails', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied'),
    );
    render(<LocationScorecard scorecard={makeScorecard()} />);
    await user.click(screen.getByRole('button', {name: 'Copy summary'}));
    const message = screen.getByText(
      'Clipboard unavailable — copy from the summary stats manually.',
    );
    expect(message.className).toBe('loc-copy-error');
  });

  it('links "Check an address" to /near with the region and city', () => {
    render(<LocationScorecard scorecard={makeScorecard()} region="bay-area" />);
    expect(
      screen.getByRole('link', {name: /Check an address/}).getAttribute('href'),
    ).toBe('/near?region=bay-area&city=Oakland');
    cleanup();
    render(<LocationScorecard scorecard={makeScorecard()} />);
    expect(
      screen.getByRole('link', {name: /Check an address/}).getAttribute('href'),
    ).toBe('/near?city=Oakland');
  });

  it('says "hub" for a single station and "hubs" otherwise', () => {
    render(<LocationScorecard scorecard={makeScorecard({totalStations: 1})} />);
    expect(text(screen.getByText(/Median across/))).toContain(
      'Median across 1 hub ',
    );
    cleanup();
    render(<LocationScorecard scorecard={makeScorecard()} />);
    expect(text(screen.getByText(/Median across/))).toContain(
      'Median across 6 hubs ',
    );
  });

  it('lists top hubs and weekend drops, marking one-step drops that stay within A–C as mild', () => {
    render(<LocationScorecard scorecard={makeScorecard()} />);
    expect(
      screen.getByRole('link', {name: /Fruitvale/}).getAttribute('href'),
    ).toBe('/station/fruitvale');
    const mild = within(
      screen.getByRole('link', {name: /Lake Merritt/}),
    ).getByText('Weekday A → Weekend B');
    const severe = within(
      screen.getByRole('link', {name: /Coliseum/}),
    ).getByText('Weekday B → Weekend F');
    expect(mild.classList.contains('is-mild')).toBe(true);
    expect(severe.classList.contains('is-mild')).toBe(false);
    cleanup();
    render(<LocationScorecard scorecard={makeScorecard({weekendDrops: []})} />);
    expect(
      screen.getByText('No weekday-to-weekend grade drops across hubs.'),
    ).toBeTruthy();
  });

  it('omits the spotlights when showSpotlight is false', () => {
    render(
      <LocationScorecard scorecard={makeScorecard({showSpotlight: false})} />,
    );
    expect(screen.queryByText('TOP CAR-LITE HUBS')).toBeNull();
    expect(screen.queryByText('BIGGEST WEEKEND DROPS')).toBeNull();
  });
});

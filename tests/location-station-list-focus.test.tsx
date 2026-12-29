// @vitest-environment happy-dom
/**
 * @fileoverview Focus handling when LocationStationList reveals more stations.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it} from 'vitest';
import type {SiteIndex} from '../src/core/types.js';
import {LocationStationList} from '../src/islands/LocationStationList.js';

type Station = SiteIndex['stations'][number];

/** `count` metro stations, ordered by descending weekday trips. */
function makeStations(count: number): Station[] {
  return Array.from({length: count}, (_, i) => ({
    code: `stop-${i}`,
    slug: `stop-${i}`,
    name: `Stop ${i}`,
    city: 'Oakland',
    citySlug: 'oakland',
    location: 'Oakland, CA',
    services: ['BART'],
    modes: ['METRO'],
    destinationCount: 3,
    weekdayTrips: 1000 - i,
    weekendTrips: 0,
  }));
}

describe('LocationStationList focus on reveal', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps focus on the button for an intermediate reveal', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={makeStations(60)} />);
    const more = screen.getByRole('button', {name: '+24 more (36 remaining)'});
    await user.click(more);
    expect(document.activeElement).toBe(more);
  });

  it('moves focus to the first newly revealed card on the final reveal', async () => {
    const user = userEvent.setup();
    render(<LocationStationList city="Oakland" stations={makeStations(30)} />);
    await user.click(screen.getByRole('button', {name: 'Show 6 remaining'}));
    expect(document.activeElement?.getAttribute('href')).toBe(
      '/station/stop-24',
    );
  });
});

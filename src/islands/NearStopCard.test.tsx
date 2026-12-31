// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the NearStopCard island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {NearStopResult} from '../core/types.js';
import {NearStopCard, type NearStopCardProps} from './NearStopCard.js';

const STOP: NearStopResult = {
  slug: 'civic-center',
  code: 'CIVC',
  name: 'Civic Center',
  city: 'San Francisco',
  location: 'San Francisco, CA',
  region: 'sf',
  lat: 37.7797,
  lon: -122.4139,
  modes: ['METRO'],
  services: ['BART', 'Muni'],
  feeds: ['bart'],
  wdGrade: 'A',
  weGrade: 'B',
  wdHEff: 6,
  weHEff: 12,
  weekdayTrips: 120,
  distanceM: 420,
};

function renderCard(props: Partial<NearStopCardProps> = {}) {
  const onPickOriginStop = vi.fn();
  render(
    <NearStopCard
      stop={STOP}
      radiusM={800}
      destSlug=""
      isGps={false}
      queryCoords={null}
      onPickOriginStop={onPickOriginStop}
      {...props}
    />,
  );
  return onPickOriginStop;
}

describe('NearStopCard', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the stop name, services, and straight-line distance', () => {
    renderCard();

    expect(screen.getByText('Civic Center')).toBeTruthy();
    expect(screen.getByText('BART · Muni')).toBeTruthy();
    expect(screen.getByText(/\(420 m\) straight-line/)).toBeTruthy();
  });

  it('shows the weekday and weekend wait cue', () => {
    renderCard();

    expect(screen.getByText(/Weekday · .+ Weekend/)).toBeTruthy();
  });

  it('links to the station departures', () => {
    renderCard();

    expect(
      screen
        .getByRole('link', {name: 'Station departures'})
        .getAttribute('href'),
    ).toBe('/station/civic-center');
  });

  it('links to a walking route in a new tab when the location came from GPS', () => {
    renderCard({isGps: true, queryCoords: {lat: 37.78, lon: -122.41}});

    const walk = screen.getByRole('link', {name: /Walking route/});
    expect(walk.getAttribute('href')).toBe(
      'https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=37.78,-122.41;37.7797,-122.4139',
    );
    expect(walk.getAttribute('target')).toBe('_blank');
  });

  it('offers no walking route without GPS', () => {
    renderCard({queryCoords: {lat: 37.78, lon: -122.41}});

    expect(screen.queryByRole('link', {name: /Walking route/})).toBeNull();
  });

  it('links to a trip to the chosen destination', () => {
    renderCard({destSlug: 'embarcadero'});

    expect(
      screen.getByRole('link', {name: 'Plan trip'}).getAttribute('href'),
    ).toBe('/trip/civic-center/embarcadero');
  });

  it('marks the stop when it is the chosen destination', () => {
    renderCard({destSlug: 'civic-center'});

    expect(screen.getByText('Selected destination')).toBeTruthy();
    expect(screen.queryByRole('link', {name: 'Plan trip'})).toBeNull();
  });

  it('plans a trip from the stop when no destination is chosen', async () => {
    const user = userEvent.setup();
    const onPickOriginStop = renderCard();

    await user.click(screen.getByRole('button', {name: 'Plan trip from here'}));

    expect(onPickOriginStop).toHaveBeenCalledWith(STOP);
  });
});

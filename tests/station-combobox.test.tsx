// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for StationCombobox and location formatting.
 */

import {cleanup, render} from '@testing-library/preact';
import {createRef} from 'preact';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {LookupStationOption} from '../src/islands/client-index.js';
import {
  StationCombobox,
  formatStationComboboxLocation,
} from '../src/islands/StationCombobox.js';

function renderCombobox(
  suggestions: readonly LookupStationOption[],
  totalMatches: number,
) {
  return render(
    <StationCombobox
      inputId="station-input"
      listId="station-list"
      optionIdPrefix="station-opt"
      label="Station"
      ariaLabel="Station"
      placeholder="Search stations"
      clearAriaLabel="Clear station"
      inputValue=""
      selectedSlug=""
      open
      activeIdx={-1}
      suggestions={suggestions}
      totalMatches={totalMatches}
      compactCls=""
      moreHintSuffix="stations — keep typing to narrow"
      formatAgencyLabel={(st) => st.services?.join(', ') ?? ''}
      wrapRef={createRef<HTMLDivElement>()}
      inputRef={createRef<HTMLInputElement>()}
      onBlurOutside={vi.fn()}
      onFocusInput={vi.fn()}
      onClickInput={vi.fn()}
      onInputText={vi.fn()}
      onKeyDownInput={vi.fn()}
      onClear={vi.fn()}
      onSelectStation={vi.fn()}
      onHighlightIdx={vi.fn()}
    />,
  );
}

describe('formatStationComboboxLocation', () => {
  it('strips a matching city prefix followed by a comma without leaving a leading comma', () => {
    expect(formatStationComboboxLocation('Daly City', 'Daly City, CA')).toEqual(
      {cityLabel: 'Daly City', detailLoc: 'CA'},
    );
  });

  it('strips a matching city prefix followed by a middle dot separator', () => {
    expect(
      formatStationComboboxLocation('Oakland', 'Oakland · East Bay'),
    ).toEqual({cityLabel: 'Oakland', detailLoc: 'East Bay'});
  });

  it('returns an empty detail when location matches the city exactly', () => {
    expect(
      formatStationComboboxLocation('San Francisco', 'San Francisco'),
    ).toEqual({cityLabel: 'San Francisco', detailLoc: ''});
  });

  it('derives the city label from the location when city is empty', () => {
    expect(formatStationComboboxLocation('', 'Daly City, CA')).toEqual({
      cityLabel: 'Daly City',
      detailLoc: 'CA',
    });
  });

  it('falls back to Transit hub when both city and location are empty', () => {
    expect(formatStationComboboxLocation(undefined, '')).toEqual({
      cityLabel: 'Transit hub',
      detailLoc: '',
    });
  });

  it('does not slice a partial-word prefix that shares leading letters with city', () => {
    expect(formatStationComboboxLocation('York', 'Yorkshire, UK')).toEqual({
      cityLabel: 'York',
      detailLoc: 'Yorkshire, UK',
    });
  });
});

describe('StationCombobox', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders city pill and detail location without a leading comma and shows truncation hint when totalMatches exceeds suggestions', () => {
    const stations: LookupStationOption[] = [
      {
        slug: 'daly-city',
        name: 'Daly City',
        city: 'Daly City',
        location: 'Daly City, CA',
        services: ['BART'],
      },
    ];

    const {container} = renderCombobox(stations, 5);

    const cityPill = container.querySelector('.lookup-city-pill');
    const detailLoc = container.querySelector('.lookup-option-loc');
    const moreHint = container.querySelector('.lookup-more-hint');
    expect(cityPill?.textContent).toBe('Daly City');
    expect(detailLoc?.textContent).toBe('CA');
    expect(moreHint?.textContent).toContain(
      'Showing 1 of 5 stations — keep typing to narrow',
    );
  });

  it('omits the truncation hint when all matches are shown', () => {
    const stations: LookupStationOption[] = [
      {
        slug: 'oakland-12th',
        name: '12th St/Oakland City Center',
        city: 'Oakland',
        location: 'Oakland · East Bay',
      },
    ];

    const {container} = renderCombobox(stations, 1);

    expect(container.querySelector('.lookup-more-hint')).toBeNull();
  });
});

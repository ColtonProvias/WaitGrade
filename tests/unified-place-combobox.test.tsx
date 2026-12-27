// @vitest-environment happy-dom
/**
 * @fileoverview ARIA and callback tests for the UnifiedPlaceCombobox island.
 */

import {createRef} from 'preact';
import {cleanup, fireEvent, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {GeoPlaceEntry} from '../src/core/types.js';
import {
  UnifiedPlaceCombobox,
  type UnifiedPlaceComboboxProps,
} from '../src/islands/UnifiedPlaceCombobox.js';
import type {LookupStationOption} from '../src/islands/client-index.js';
import type {UnifiedLookupOption} from '../src/islands/trip-lookup-state.js';

const STATION: LookupStationOption = {
  slug: 'embarcadero',
  name: 'Embarcadero',
  city: 'San Francisco',
  location: 'San Francisco · CA',
  region: 'bay-area',
};
const PLACE: GeoPlaceEntry = {
  kind: 'zip',
  key: '94110',
  label: '94110 Mission District',
  region: 'bay-area',
  lat: 37.75,
  lon: -122.41,
};
const OPTIONS: UnifiedLookupOption[] = [
  {kind: 'station', station: STATION},
  {kind: 'place', place: PLACE},
];

function renderCombobox(overrides: Partial<UnifiedPlaceComboboxProps> = {}) {
  const props: UnifiedPlaceComboboxProps = {
    inputId: 'place-input',
    listId: 'place-list',
    optionIdPrefix: 'place-opt',
    inputValue: '',
    selectedStationSlug: '',
    open: false,
    activeIdx: -1,
    suggestions: OPTIONS,
    totalMatches: OPTIONS.length,
    formatAgencyLabel: () => 'BART',
    wrapRef: createRef(),
    inputRef: createRef(),
    onBlurOutside: vi.fn(),
    onFocusInput: vi.fn(),
    onClickInput: vi.fn(),
    onInputText: vi.fn(),
    onKeyDownInput: vi.fn(),
    onClear: vi.fn(),
    onSelectStation: vi.fn(),
    onSelectPlace: vi.fn(),
    onHighlightIdx: vi.fn(),
    ...overrides,
  };
  render(<UnifiedPlaceCombobox {...props} />);
  return props;
}

function combobox(): HTMLElement {
  return screen.getByRole('combobox', {
    name: 'Station, neighborhood, ZIP, or landmark',
  });
}

describe('UnifiedPlaceCombobox', () => {
  afterEach(() => {
    cleanup();
  });

  it('is collapsed with no list, active option, or clear button when closed and empty', () => {
    renderCombobox();
    expect(combobox().getAttribute('aria-expanded')).toBe('false');
    expect(combobox().hasAttribute('aria-controls')).toBe(false);
    expect(combobox().hasAttribute('aria-activedescendant')).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(
      screen.queryByRole('button', {name: 'Clear station or place'}),
    ).toBeNull();
  });

  it('points aria-activedescendant at the highlighted option when open', () => {
    renderCombobox({open: true, activeIdx: 1});
    expect(combobox().getAttribute('aria-expanded')).toBe('true');
    expect(combobox().getAttribute('aria-controls')).toBe('place-list');
    expect(combobox().getAttribute('aria-activedescendant')).toBe(
      'place-opt-1',
    );
    const options = screen.getAllByRole('option');
    expect(options[1].id).toBe('place-opt-1');
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
    ]);
  });

  it('ignores a highlight index outside the suggestions', () => {
    renderCombobox({open: true, activeIdx: 5});
    expect(combobox().hasAttribute('aria-activedescendant')).toBe(false);
    expect(
      screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected')),
    ).toEqual(['false', 'false']);
  });

  it('shows the empty state without pointing at a list when nothing matches', () => {
    renderCombobox({open: true, suggestions: [], totalMatches: 0});
    expect(
      screen.getByText('No matching stations or places found.'),
    ).toBeTruthy();
    expect(combobox().hasAttribute('aria-controls')).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('reports typing, and clears through the clear button once there is text', async () => {
    const user = userEvent.setup();
    const typing = renderCombobox();
    await user.type(combobox(), 'e');
    expect(typing.onInputText).toHaveBeenCalledWith('e');
    cleanup();

    const withText = renderCombobox({inputValue: 'emb'});
    await user.click(
      screen.getByRole('button', {name: 'Clear station or place'}),
    );
    expect(withText.onClear).toHaveBeenCalledTimes(1);
  });

  it('selects a station or a place by clicking its option', async () => {
    const user = userEvent.setup();
    const props = renderCombobox({open: true});
    const [stationOption, placeOption] = screen.getAllByRole('option');
    await user.click(stationOption);
    expect(props.onSelectStation).toHaveBeenCalledWith(STATION);
    await user.click(placeOption);
    expect(props.onSelectPlace).toHaveBeenCalledWith(PLACE);
  });

  it('highlights a hovered option once per pointer position', () => {
    const props = renderCombobox({open: true, activeIdx: 1});
    const [first, second] = screen.getAllByRole('option');
    fireEvent.mouseMove(first, {clientX: 10, clientY: 20});
    fireEvent.mouseMove(first, {clientX: 10, clientY: 20});
    expect(props.onHighlightIdx).toHaveBeenCalledTimes(1);
    expect(props.onHighlightIdx).toHaveBeenCalledWith(0);
    // `second` is already highlighted (activeIdx is 1), so hovering it does not
    // call onHighlightIdx.
    fireEvent.mouseMove(second, {clientX: 10, clientY: 40});
    expect(props.onHighlightIdx).toHaveBeenCalledTimes(1);
  });

  it('hints at more matches when some are not shown', () => {
    renderCombobox({open: true, totalMatches: 9});
    expect(screen.getByText(/Showing 2 of 9 matches/)).toBeTruthy();
  });

  it('omits the more-matches hint when every match is shown', () => {
    renderCombobox({open: true, totalMatches: 2});
    expect(screen.queryByText(/Showing 2 of/)).toBeNull();
  });
});

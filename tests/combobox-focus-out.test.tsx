// @vitest-environment happy-dom
/**
 * @fileoverview Focus leaving a combobox wrapper reports onBlurOutside, and
 * focus moving within it does not.
 */

import {createRef} from 'preact';
import {cleanup, fireEvent, render, screen} from '@testing-library/preact';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {StationCombobox} from '../src/islands/StationCombobox.js';
import {UnifiedPlaceCombobox} from '../src/islands/UnifiedPlaceCombobox.js';

function noop(): void {}

describe('combobox focus leaving the wrapper', () => {
  afterEach(() => {
    cleanup();
  });

  it('UnifiedPlaceCombobox reports onBlurOutside only when focus leaves it', () => {
    const onBlurOutside = vi.fn();
    render(
      <UnifiedPlaceCombobox
        inputId="place-input"
        listId="place-list"
        optionIdPrefix="place-opt"
        inputValue="emb"
        selectedStationSlug=""
        open={false}
        activeIdx={-1}
        suggestions={[]}
        totalMatches={0}
        formatAgencyLabel={() => ''}
        wrapRef={createRef()}
        inputRef={createRef()}
        onBlurOutside={onBlurOutside}
        onFocusInput={noop}
        onClickInput={noop}
        onInputText={noop}
        onKeyDownInput={noop}
        onClear={noop}
        onSelectStation={noop}
        onSelectPlace={noop}
        onHighlightIdx={noop}
      />,
    );
    const input = screen.getByRole('combobox');
    const clear = screen.getByRole('button', {name: 'Clear station or place'});
    render(<button type="button">Outside</button>);
    const outside = screen.getByRole('button', {name: 'Outside'});

    fireEvent.focusOut(input, {relatedTarget: clear});
    expect(onBlurOutside).not.toHaveBeenCalled();
    fireEvent.focusOut(clear, {relatedTarget: outside});
    expect(onBlurOutside).toHaveBeenCalledTimes(1);
  });

  it('StationCombobox reports onBlurOutside only when focus leaves it', () => {
    const onBlurOutside = vi.fn();
    render(
      <StationCombobox
        inputId="station-input"
        listId="station-list"
        optionIdPrefix="station-opt"
        label="Station"
        ariaLabel="Station"
        placeholder="Search stations"
        clearAriaLabel="Clear station"
        inputValue="emb"
        selectedSlug=""
        open={false}
        activeIdx={-1}
        suggestions={[]}
        totalMatches={0}
        compactCls=""
        moreHintSuffix="stations"
        formatAgencyLabel={() => ''}
        wrapRef={createRef()}
        inputRef={createRef()}
        onBlurOutside={onBlurOutside}
        onFocusInput={noop}
        onClickInput={noop}
        onInputText={noop}
        onKeyDownInput={noop}
        onClear={noop}
        onSelectStation={noop}
        onHighlightIdx={noop}
      />,
    );
    const input = screen.getByRole('combobox');
    const clear = screen.getByRole('button', {name: 'Clear station'});
    render(<button type="button">Outside</button>);
    const outside = screen.getByRole('button', {name: 'Outside'});

    fireEvent.focusOut(input, {relatedTarget: clear});
    expect(onBlurOutside).not.toHaveBeenCalled();
    fireEvent.focusOut(clear, {relatedTarget: outside});
    expect(onBlurOutside).toHaveBeenCalledTimes(1);
  });
});

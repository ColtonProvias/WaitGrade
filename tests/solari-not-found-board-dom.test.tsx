// @vitest-environment happy-dom
/**
 * @fileoverview DOM and Preact behavior tests for the Solari flap controllers
 * and SolariNotFoundBoard island.
 */

import {act, cleanup, render, screen} from '@testing-library/preact';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  applyFlapGroup,
  CELL_STAGGER_MS,
  FLAP_HALF_MS,
  FLAP_SETTLE_BUFFER_MS,
  makeFlapController,
} from '../src/islands/solari-flap-dom.js';
import {SolariNotFoundBoard} from '../src/islands/SolariNotFoundBoard.js';
import type {SolariStationSeed} from '../src/islands/solari-board-logic.js';

function readGroupTopText(root: Element, groupKey: string): string {
  const glyphs = root.querySelectorAll(
    `[data-flap-group="${groupKey}"] .flap-half.top-static .flap-glyph`,
  );
  return Array.from(glyphs, (node) => node.textContent ?? '').join('');
}

const SAMPLE_ROSTER: readonly SolariStationSeed[] = [
  {name: 'GRAND CENTRAL', href: '/station/gct', grade: 'A', code: 'GCT'},
  {name: 'TOKYO STATION', href: '/station/tyo', grade: 'B', code: 'TYO'},
  {name: 'ZURICH HB', href: '/station/zrh', grade: 'A', code: 'ZRH'},
  {name: 'SF EMBARCADERO', href: '/station/emb', grade: 'C', code: 'EMB'},
];

function buildFlapCell(initial = ' '): HTMLElement {
  const cell = document.createElement('span');
  cell.className = 'solari-cell flap-cell keep-me';
  const halves = ['top-static', 'bottom-static', 'top-flip', 'bottom-flip'];
  halves.forEach((halfClass) => {
    const half = document.createElement('span');
    half.className = `flap-half ${halfClass}`;
    const glyph = document.createElement('span');
    glyph.className = 'flap-glyph';
    glyph.textContent = initial;
    half.appendChild(glyph);
    cell.appendChild(half);
  });
  return cell;
}

describe('makeFlapController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('returns null when any required flap layer is missing', () => {
    const incomplete = document.createElement('span');
    const onlyTop = document.createElement('span');
    onlyTop.className = 'flap-half top-static';
    incomplete.appendChild(onlyTop);

    const ctrl = makeFlapController(incomplete);

    expect(ctrl).toBeNull();
  });

  it('cancel clears pending timer and snaps all four layers to current char', () => {
    const cell = buildFlapCell('A');
    const ctrl = makeFlapController(cell);
    expect(ctrl).not.toBeNull();

    ctrl?.flipTo('D', 0, false);
    ctrl?.cancel();
    vi.advanceTimersByTime(FLAP_HALF_MS * 10 + FLAP_SETTLE_BUFFER_MS);

    const layerTexts = Array.from(cell.querySelectorAll('.flap-glyph')).map(
      (node) => node.textContent,
    );
    expect(layerTexts).toEqual(['B', 'B', 'B', 'B']);
    expect(cell.classList.contains('is-flipping')).toBe(false);
  });

  it('skips timers when reduced motion is enabled', () => {
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const cell = buildFlapCell('A');
    const ctrl = makeFlapController(cell);
    expect(ctrl).not.toBeNull();

    ctrl?.flipTo('Z', CELL_STAGGER_MS, true);

    expect(timeoutSpy).not.toHaveBeenCalled();
    const layerTexts = Array.from(cell.querySelectorAll('.flap-glyph')).map(
      (node) => node.textContent,
    );
    expect(layerTexts).toEqual(['Z', 'Z', 'Z', 'Z']);
  });

  it('setVariant updates only its tracked variant class without clobbering modifiers', () => {
    const cell = buildFlapCell('A');
    const ctrl = makeFlapController(cell);
    expect(ctrl).not.toBeNull();

    ctrl?.setVariant('is-ontime');
    ctrl?.setVariant('is-boarding');

    expect(cell.classList.contains('keep-me')).toBe(true);
    expect(cell.classList.contains('is-ontime')).toBe(false);
    expect(cell.classList.contains('is-boarding')).toBe(true);
  });
});

describe('applyFlapGroup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('right-aligns padded text across flap controllers in reduced-motion mode', () => {
    const c1 = makeFlapController(buildFlapCell(' '));
    const c2 = makeFlapController(buildFlapCell(' '));
    const c3 = makeFlapController(buildFlapCell(' '));
    const controllers = [c1, c2, c3].filter(
      (item): item is NonNullable<typeof item> => item !== null,
    );

    applyFlapGroup(controllers, '7', {reduced: true, align: 'right'});

    const texts = controllers.map(
      (ctrl) =>
        ctrl.element.querySelector('.flap-half.top-static .flap-glyph')
          ?.textContent,
    );
    expect(texts).toEqual([' ', ' ', '7']);
  });
});

describe('SolariNotFoundBoard', () => {
  let initialPathname = '/';

  beforeEach(() => {
    initialPathname = window.location.pathname;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 29, 9, 15, 0));
    window.history.replaceState({}, '', '/missing-line-404');
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, '', initialPathname);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('anchors Track 404 in the middle row with colored enamel flaps and lively statuses', () => {
    const {container} = render(<SolariNotFoundBoard roster={SAMPLE_ROSTER} />);

    const region = screen.getByRole('region', {
      name: 'WaitGrade departure board',
    });
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('.solari-rows > .solari-row'),
    );
    const links = container.querySelectorAll('a.solari-row-link');
    const bolts = container.querySelectorAll('.solari-bolt');
    const clockSep = container.querySelector(
      '[data-flap-group="clock"] .flap-sep.is-amber',
    );
    const hiddenGroups = container.querySelectorAll(
      '[data-flap-group][aria-hidden="true"]',
    );

    expect(region).toBeTruthy();
    expect(bolts).toHaveLength(4);
    expect(clockSep?.textContent).toBe(':');
    expect(rows).toHaveLength(5);
    expect(rows[2].classList.contains('is-404')).toBe(true);
    expect(links).toHaveLength(4);
    expect(hiddenGroups.length).toBeGreaterThan(0);
    expect(links[0].querySelector('.sr-only')?.textContent).toBe(
      '09:15 — GRAND CENTRAL — Grade A, Track 01, DEPARTING',
    );
    expect(links[1].querySelector('.sr-only')?.textContent).toBe(
      '09:16 — TOKYO STATION — Grade B, Track 07, BOARDING',
    );
    expect(links[2].querySelector('.sr-only')?.textContent).toBe(
      '09:19 — ZURICH HB — Grade A, Track 12, ON TIME',
    );
    expect(rows[2].querySelector('.sr-only')?.textContent).toBe(
      'Track 404 — MISSING-LINE-404 — NO SERVICE',
    );
    expect(
      rows[0].querySelector('.solari-flap-group.is-grade-a .flap-cell.is-wide'),
    ).not.toBeNull();
    expect(
      rows[1].querySelector('.solari-flap-group.is-grade-b .flap-cell.is-wide'),
    ).not.toBeNull();
    expect(
      rows[2].querySelector(
        '.solari-flap-group.is-grade-none .flap-cell.is-wide',
      ),
    ).not.toBeNull();
    expect(rows[2].querySelectorAll('.flap-cell.is-red')).toHaveLength(3);
  });

  it('preserves row DOM nodes and flips flaps across minute progression and rollover', () => {
    const POLL_MS = 15_000;
    const DWELL_MS = 1_600;
    const SETTLE_MS = 5_000;
    const {container} = render(<SolariNotFoundBoard roster={SAMPLE_ROSTER} />);
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });
    const row0Link = container.querySelectorAll('a.solari-row-link')[0];
    const row0FirstCell = row0Link.querySelector('.flap-cell');

    act(() => {
      vi.setSystemTime(new Date(2026, 11, 29, 9, 16, 0));
      vi.advanceTimersByTime(POLL_MS - SETTLE_MS);
    });
    const departedSummary = row0Link.querySelector('.sr-only')?.textContent;
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    const hadFlippingDuringRollover =
      row0Link.querySelector('.flap-cell.is-flipping') !== null;
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });

    expect(departedSummary).toBe(
      '09:15 — GRAND CENTRAL — Grade A, Track 01, DEPARTED',
    );
    expect(hadFlippingDuringRollover).toBe(true);
    expect(row0Link.isConnected).toBe(true);
    expect(row0FirstCell?.isConnected).toBe(true);
    expect(container.querySelectorAll('a.solari-row-link')[0]).toBe(row0Link);
    expect(row0Link.querySelector('.flap-cell')).toBe(row0FirstCell);
    expect(row0Link.getAttribute('href')).toBe('/station/tyo');
    expect(
      row0Link.querySelector(
        '.solari-flap-group.is-grade-b .flap-cell.is-wide',
      ),
    ).not.toBeNull();
    expect(readGroupTopText(container, 'row-0-dest').trim()).toBe(
      'TOKYO STATION',
    );
    expect(readGroupTopText(container, 'clock')).toBe('0916');
    expect(
      container
        .querySelectorAll('a.solari-row-link')[3]
        .querySelector('.sr-only')?.textContent,
    ).toBe('09:25 — GRAND CENTRAL — Grade A, Track 05, ON TIME');
  });

  it('ignores polls when the wall-clock minute has not changed', () => {
    const POLL_MS = 15_000;
    const SETTLE_MS = 5_000;
    const {container} = render(<SolariNotFoundBoard roster={SAMPLE_ROSTER} />);
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });

    act(() => {
      vi.advanceTimersByTime(POLL_MS);
    });

    expect(container.querySelector('.flap-cell.is-flipping')).toBeNull();
    expect(readGroupTopText(container, 'clock')).toBe('0915');
    expect(readGroupTopText(container, 'row-0-dest').trim()).toBe(
      'GRAND CENTRAL',
    );
  });

  it('updates Track 404 to STILL NONE after three departures roll over', () => {
    const POLL_MS = 15_000;
    const DWELL_MS = 1_600;
    const SETTLE_MS = 5_000;
    const {container} = render(<SolariNotFoundBoard roster={SAMPLE_ROSTER} />);

    act(() => {
      vi.setSystemTime(new Date(2026, 11, 29, 9, 20, 0));
      vi.advanceTimersByTime(POLL_MS);
    });
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });

    const row404 = container.querySelector('.solari-row.is-404');
    const statusGroup = container.querySelector(
      '[data-flap-group="row-404-status"]',
    );
    expect(row404?.querySelector('.sr-only')?.textContent).toBe(
      'Track 404 — MISSING-LINE-404 — STILL NONE',
    );
    expect(statusGroup?.classList.contains('is-departed')).toBe(true);
    expect(readGroupTopText(container, 'row-404-status').trim()).toBe(
      'STILL NONE',
    );
  });

  it('falls back to /explore links when roster prop is empty', () => {
    const {container} = render(<SolariNotFoundBoard roster={[]} />);

    const links = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a.solari-row-link'),
    );

    expect(links).toHaveLength(4);
    expect(
      links.every((link) => link.getAttribute('href') === '/explore'),
    ).toBe(true);
  });

  it('clears intervals and pending timers cleanly on unmount', () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const {unmount} = render(<SolariNotFoundBoard roster={SAMPLE_ROSTER} />);

    unmount();
    vi.runOnlyPendingTimers();

    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});

/**
 * 4-layer hinged split-flap DOM controllers for the Solari 404
 * departure board.
 */

import {computeDrumSequence} from './solari-board-logic.js';

/** Duration of one half-flap fold animation in milliseconds. */
export const FLAP_HALF_MS = 70;

/** Brief mechanical pause between consecutive drum steps in milliseconds. */
export const STEP_PAUSE_MS = 18;

/** Safety margin appended after the fold duration before clearing animation state. */
export const FLAP_SETTLE_BUFFER_MS = 120;

/** Default left-to-right stagger delay between adjacent cells in a group. */
export const CELL_STAGGER_MS = 28;

const FLIP_CLASS = 'is-flipping';
const EMPTY_CHAR = ' ';

/** Imperative handle wrapping one 4-layer `.flap-cell` DOM element. */
export interface FlapController {
  readonly element: HTMLElement;
  readonly setStatic: (char: string) => void;
  readonly flipTo: (
    targetChar: string,
    delayMs?: number,
    reduced?: boolean,
  ) => void;
  readonly setVariant: (variant: string | null) => void;
  readonly cancel: () => void;
}

/** Options controlling how {@link applyFlapGroup} updates a row of cells. */
export interface ApplyFlapGroupOptions {
  readonly reduced?: boolean;
  readonly staggerMs?: number;
  readonly variant?: string | null;
  readonly align?: 'left' | 'right';
}

function normalizeChar(value: string): string {
  const ch = value.slice(0, 1).toUpperCase();
  return ch.length > 0 ? ch : EMPTY_CHAR;
}

/** Trims and pads text to a fixed flap-group character length. */
export function fitTextToLength(
  text: string,
  length: number,
  align: 'left' | 'right',
): string {
  const trimmed = text.slice(0, length);
  return align === 'right'
    ? trimmed.padStart(length, EMPTY_CHAR)
    : trimmed.padEnd(length, EMPTY_CHAR);
}

/**
 * Attaches a controller to a 4-layer `.flap-cell` element containing
 * `.flap-half.top-static`, `.flap-half.bottom-static`, `.flap-half.top-flip`,
 * and `.flap-half.bottom-flip` (each wrapping a `.flap-glyph`). Returns `null`
 * if any layer is missing.
 */
export function makeFlapController(
  element: HTMLElement,
): FlapController | null {
  const topStatic = element.querySelector<HTMLElement>(
    '.flap-half.top-static .flap-glyph',
  );
  const bottomStatic = element.querySelector<HTMLElement>(
    '.flap-half.bottom-static .flap-glyph',
  );
  const topFlip = element.querySelector<HTMLElement>(
    '.flap-half.top-flip .flap-glyph',
  );
  const bottomFlip = element.querySelector<HTMLElement>(
    '.flap-half.bottom-flip .flap-glyph',
  );

  if (
    topStatic === null ||
    bottomStatic === null ||
    topFlip === null ||
    bottomFlip === null
  ) {
    return null;
  }

  const topStaticEl: HTMLElement = topStatic;
  const bottomStaticEl: HTMLElement = bottomStatic;
  const topFlipEl: HTMLElement = topFlip;
  const bottomFlipEl: HTMLElement = bottomFlip;

  let current = normalizeChar(topStaticEl.textContent ?? EMPTY_CHAR);
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let activeVariant: string | null = null;

  function paintGlyphs(
    topStaticChar: string,
    bottomStaticChar: string,
    topFlipChar: string,
    bottomFlipChar: string,
  ): void {
    topStaticEl.textContent = topStaticChar;
    bottomStaticEl.textContent = bottomStaticChar;
    topFlipEl.textContent = topFlipChar;
    bottomFlipEl.textContent = bottomFlipChar;
  }

  function clearPendingTimer(): void {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  }

  function setStatic(char: string): void {
    clearPendingTimer();
    const next = normalizeChar(char);
    current = next;
    element.classList.remove(FLIP_CLASS);
    paintGlyphs(next, next, next, next);
  }

  function cancel(): void {
    clearPendingTimer();
    element.classList.remove(FLIP_CLASS);
    paintGlyphs(current, current, current, current);
  }

  function setVariant(variant: string | null): void {
    if (activeVariant !== null) {
      element.classList.remove(activeVariant);
      activeVariant = null;
    }
    if (variant !== null && variant.length > 0) {
      element.classList.add(variant);
      activeVariant = variant;
    }
  }

  function runStep(sequence: readonly string[], index: number): void {
    if (index >= sequence.length) {
      element.classList.remove(FLIP_CLASS);
      paintGlyphs(current, current, current, current);
      pendingTimer = null;
      return;
    }
    const next = normalizeChar(sequence[index]);
    const prev = current;
    current = next;

    element.classList.remove(FLIP_CLASS);
    paintGlyphs(next, prev, prev, next);
    // Forced reflow restarts the CSS flip keyframes synchronously for the next drum step.
    void element.offsetWidth;
    element.classList.add(FLIP_CLASS);

    const stepDurationMs =
      index === sequence.length - 1
        ? FLAP_HALF_MS * 2 + FLAP_SETTLE_BUFFER_MS
        : FLAP_HALF_MS * 2 + STEP_PAUSE_MS;

    pendingTimer = setTimeout(() => {
      runStep(sequence, index + 1);
    }, stepDurationMs);
  }

  function flipTo(targetChar: string, delayMs = 0, reduced = false): void {
    const target = normalizeChar(targetChar);
    if (reduced) {
      setStatic(target);
      return;
    }
    clearPendingTimer();
    const sequence = computeDrumSequence(current, target);
    if (sequence.length === 0) {
      element.classList.remove(FLIP_CLASS);
      paintGlyphs(current, current, current, current);
      return;
    }
    if (delayMs > 0) {
      pendingTimer = setTimeout(() => {
        runStep(sequence, 0);
      }, delayMs);
      return;
    }
    runStep(sequence, 0);
  }

  return {element, setStatic, flipTo, setVariant, cancel};
}

/** Collects valid {@link FlapController} handles for every `.flap-cell` under `container`. */
export function collectFlapControllers(
  container: HTMLElement,
): readonly FlapController[] {
  const nodes = container.querySelectorAll<HTMLElement>('.flap-cell');
  const controllers: FlapController[] = [];
  for (const node of nodes) {
    const ctrl = makeFlapController(node);
    if (ctrl !== null) {
      controllers.push(ctrl);
    }
  }
  return controllers;
}

/**
 * Applies `text` across a group of flap controllers, aligning left or right,
 * updating optional variant classes, and snapping or staggering flips.
 */
export function applyFlapGroup(
  controllers: readonly FlapController[],
  text: string,
  opts?: ApplyFlapGroupOptions,
): void {
  const reduced = opts?.reduced ?? false;
  const staggerMs = opts?.staggerMs ?? CELL_STAGGER_MS;
  const align = opts?.align ?? 'left';
  const hasVariant = opts !== undefined && 'variant' in opts;
  const fitted = fitTextToLength(text, controllers.length, align);

  for (let i = 0; i < controllers.length; i += 1) {
    const ctrl = controllers[i];
    if (hasVariant) {
      ctrl.setVariant(opts?.variant ?? null);
    }
    const ch = fitted[i];
    if (reduced) {
      ctrl.setStatic(ch);
    } else {
      ctrl.flipTo(ch, i * staggerMs, false);
    }
  }
}

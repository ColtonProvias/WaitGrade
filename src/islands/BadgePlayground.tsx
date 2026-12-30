import {useMemo, useState} from 'preact/hooks';
import type {DisplayGrade} from '../core/types.js';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeWidthMode,
  renderBadgeSvg,
} from '../design-system/badge.js';
import {BadgeEmbedSnippets, formatBadgeAltPart} from './BadgeEmbedSnippets.js';
import './BadgePlayground.css';

const BASE_GRADE_OPTIONS = ['A', 'B', 'C', 'D', 'F', '—'] as const;

const SURFACE_SWATCHES = [
  {id: 'light', label: 'Daylight Card (#FDFDFC)', surface: 'light' as const},
  {id: 'dark', label: 'Dark Civic Slate (#101318)', surface: 'dark' as const},
  {id: 'red', label: 'Agency Red (#B91C1C)', surface: 'dark' as const},
  {id: 'navy', label: 'Agency Navy (#005EA5)', surface: 'dark' as const},
  {id: 'green', label: 'Metro Green (#00723A)', surface: 'dark' as const},
  {id: 'yellow', label: 'Safety Amber (#D99400)', surface: 'light' as const},
];

/** Compact station option type retained for compatibility with visual harness imports. */
export interface PlaygroundStationOption {
  readonly slug: string;
  readonly code: string;
  readonly name: string;
  readonly city: string;
  readonly wdGrade: DisplayGrade;
  readonly weGrade: DisplayGrade;
}

/** Compact trip corridor option type retained for compatibility with visual harness imports. */
export interface PlaygroundTripOption {
  readonly originSlug: string;
  readonly destSlug: string;
  readonly originName: string;
  readonly destName: string;
  readonly wdGrade: DisplayGrade;
  readonly weGrade: DisplayGrade;
}

/** Props for the custom WaitGrade interactive badge generator. */
export interface BadgePlaygroundProps {
  readonly stations?: readonly PlaygroundStationOption[];
  readonly trips?: readonly PlaygroundTripOption[];
}

function getWidthPixelHints(
  lockup: Exclude<BadgeLockup, 'none'>,
  size: BadgeSize,
): {fixedPx: number; slimPx: number} {
  if (lockup === 'bottom') {
    if (size === 'hero') {
      return {fixedPx: 176, slimPx: 112};
    }
    if (size === 'standard') {
      return {fixedPx: 128, slimPx: 80};
    }
    return {fixedPx: 96, slimPx: 64};
  }
  if (lockup === 'stack_right') {
    return size === 'standard'
      ? {fixedPx: 138, slimPx: 138}
      : {fixedPx: 94, slimPx: 94};
  }
  if (size === 'micro') {
    return {fixedPx: 102, slimPx: 76};
  }
  if (size === 'standard') {
    return {fixedPx: 188, slimPx: 110};
  }
  return {fixedPx: 122, slimPx: 92};
}

/**
 * Custom-only interactive playground for WaitGrade badges generating live
 * `/badge/custom.svg` previews and Markdown/HTML embed snippets with 24/7 underline toggles.
 */
export function BadgePlayground(_props: BadgePlaygroundProps) {
  const [wdBase, setWdBase] =
    useState<(typeof BASE_GRADE_OPTIONS)[number]>('B');
  const [weBase, setWeBase] =
    useState<(typeof BASE_GRADE_OPTIONS)[number]>('C');
  const [wd247, setWd247] = useState(false);
  const [we247, setWe247] = useState(false);
  const [lockup, setLockup] = useState<Exclude<BadgeLockup, 'none'>>('right');
  const [size, setSize] = useState<BadgeSize>('standard');
  const [condense, setCondense] = useState(true);
  const [widthMode, setWidthMode] = useState<BadgeWidthMode>('fixed');
  const [swatchId, setSwatchId] = useState('light');

  const activeWd247 = wdBase !== '—' && wd247;
  const activeWe247 = weBase !== '—' && we247;

  const microDisabled = lockup === 'bottom' || lockup === 'stack_right';
  const effectiveSize: BadgeSize =
    microDisabled && size === 'micro'
      ? 'compact'
      : lockup !== 'bottom' && size === 'hero'
        ? 'standard'
        : size;

  const isCondensed =
    condense &&
    wdBase === weBase &&
    wdBase !== '—' &&
    activeWd247 === activeWe247;
  const widthModeIgnored = lockup === 'stack_right' || !isCondensed;
  const {fixedPx, slimPx} = getWidthPixelHints(lockup, effectiveSize);
  const swatch =
    SURFACE_SWATCHES.find((s) => s.id === swatchId) ?? SURFACE_SWATCHES[0];

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd: wdBase,
        we: weBase,
        wd247: activeWd247,
        we247: activeWe247,
        lockup,
        size: effectiveSize,
        surface: swatch.surface,
        condense,
        width: widthMode,
        uid: 'playground',
      }),
    [
      wdBase,
      weBase,
      activeWd247,
      activeWe247,
      lockup,
      effectiveSize,
      swatch.surface,
      condense,
      widthMode,
    ],
  );

  return (
    <div class="wg-stack wg-stack--lg">
      <section
        aria-labelledby="bp-config-heading"
        class="wg-panel wg-stack wg-stack--lg"
      >
        <h2 id="bp-config-heading" class="sr-only">
          Custom badge configuration
        </h2>

        <div class="bp-form-row">
          <div class="bp-field-group">
            <label class="bp-field">
              <span>WEEKDAY</span>
              <select
                value={wdBase}
                onChange={(e) =>
                  setWdBase(
                    (e.currentTarget as HTMLSelectElement)
                      .value as (typeof BASE_GRADE_OPTIONS)[number],
                  )
                }
                class="select select-bordered select-sm bp-select"
              >
                {BASE_GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g === '—' ? '— (No service)' : g}
                  </option>
                ))}
              </select>
            </label>
            <label class="bp-check-sub">
              <input
                type="checkbox"
                class="checkbox checkbox-sm"
                checked={wdBase !== '—' && wd247}
                disabled={wdBase === '—'}
                onChange={(e) =>
                  setWd247((e.currentTarget as HTMLInputElement).checked)
                }
              />
              <span>24/7 service (underline)</span>
            </label>
          </div>

          <div class="bp-field-group">
            <label class="bp-field">
              <span>WEEKEND</span>
              <select
                value={weBase}
                onChange={(e) =>
                  setWeBase(
                    (e.currentTarget as HTMLSelectElement)
                      .value as (typeof BASE_GRADE_OPTIONS)[number],
                  )
                }
                class="select select-bordered select-sm bp-select"
              >
                {BASE_GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g === '—' ? '— (No service)' : g}
                  </option>
                ))}
              </select>
            </label>
            <label class="bp-check-sub">
              <input
                type="checkbox"
                class="checkbox checkbox-sm"
                checked={weBase !== '—' && we247}
                disabled={weBase === '—'}
                onChange={(e) =>
                  setWe247((e.currentTarget as HTMLInputElement).checked)
                }
              />
              <span>24/7 service (underline)</span>
            </label>
          </div>

          <label class="bp-field">
            <span>LOCKUP PLACEMENT</span>
            <select
              value={lockup}
              onChange={(e) => {
                const next = (e.currentTarget as HTMLSelectElement)
                  .value as Exclude<BadgeLockup, 'none'>;
                setLockup(next);
                if (next !== 'bottom' && size === 'hero') {
                  setSize('standard');
                }
                if (
                  (next === 'bottom' || next === 'stack_right') &&
                  size === 'micro'
                ) {
                  setSize('compact');
                }
              }}
              class="select select-bordered select-sm bp-select"
            >
              <option value="right">Lockup A — Logo Right</option>
              <option value="bottom">Lockup B — Bottom Bar</option>
              <option value="stack_right">Lockup C — Stack + Right</option>
            </select>
          </label>
        </div>

        <div class="bp-form-row bp-form-row--end">
          <label class="bp-field">
            <span>SIZE</span>
            <select
              value={effectiveSize}
              onChange={(e) =>
                setSize(
                  (e.currentTarget as HTMLSelectElement).value as BadgeSize,
                )
              }
              class="select select-bordered select-sm bp-select"
            >
              <option value="micro" disabled={microDisabled}>
                Micro (102×24 table row)
              </option>
              <option value="compact">
                {lockup === 'bottom'
                  ? 'Compact (96×53 / bottom bar)'
                  : lockup === 'stack_right'
                    ? 'Compact (94×52 / stacked)'
                    : 'Compact (122×28 / LED)'}
              </option>
              <option value="standard">
                {lockup === 'bottom'
                  ? 'Standard (128×62 / bottom bar)'
                  : lockup === 'stack_right'
                    ? 'Standard (138×64 / stacked)'
                    : 'Standard (188×34 / placard)'}
              </option>
              <option value="hero" disabled={lockup !== 'bottom'}>
                Hero (176×93 / Lockup B large)
              </option>
            </select>
          </label>

          <label class="bp-field">
            <span>WIDTH ALIGNMENT</span>
            <select
              value={widthMode}
              disabled={widthModeIgnored}
              onChange={(e) =>
                setWidthMode(
                  (e.currentTarget as HTMLSelectElement)
                    .value as BadgeWidthMode,
                )
              }
              class="select select-bordered select-sm bp-select"
            >
              <option value="fixed">{`Fixed column (${fixedPx}px)`}</option>
              <option value="slim">{`Slim Daily (${slimPx}px)`}</option>
            </select>
          </label>

          <label class="bp-condense-check">
            <input
              type="checkbox"
              class="checkbox checkbox-sm"
              checked={condense}
              onChange={(e) =>
                setCondense((e.currentTarget as HTMLInputElement).checked)
              }
            />
            <span class="bp-condense-label">
              Condense to <code>Daily</code> when weekday and weekend match
            </span>
          </label>
        </div>

        <div class="bp-swatch-section">
          <h3 class="bp-swatch-title">
            SURFACE CONTRAST &amp; PROTECTIVE KEYLINE TEST
          </h3>
          <div
            role="group"
            aria-label="Preview surface polarity"
            class="bp-swatch-list"
          >
            {SURFACE_SWATCHES.map((s) => {
              const active = swatchId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSwatchId(s.id)}
                  class={`btn btn-sm bp-swatch-btn${active ? ' is-active' : ' btn-outline'}`}
                >
                  <span
                    class={`bp-swatch-chip bp-swatch--${s.id}`}
                    aria-hidden="true"
                  />
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>

        <div class={`bp-preview bp-swatch--${swatch.id}`}>
          <div dangerouslySetInnerHTML={{__html: svgMarkup}} />
          <div class="mono bp-preview-caption">
            {isCondensed
              ? `Condensed Daily ${formatBadgeAltPart(wdBase, wd247)} · underline = 24/7 service`
              : `Weekday ${formatBadgeAltPart(wdBase, wd247)} | Weekend ${formatBadgeAltPart(weBase, we247)} · underline = 24/7 service`}
          </div>
        </div>
      </section>

      <BadgeEmbedSnippets
        wdBase={wdBase}
        weBase={weBase}
        wd247={activeWd247}
        we247={activeWe247}
        lockup={lockup}
        effectiveSize={effectiveSize}
        surface={swatch.surface}
        condense={condense}
        widthMode={widthMode}
        svgMarkup={svgMarkup}
      />
    </div>
  );
}

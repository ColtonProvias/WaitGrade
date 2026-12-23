import {useMemo, useState} from 'preact/hooks';
import {SITE_ORIGIN} from '../core/constants.js';
import {
  escapeHtmlAttr,
  formatGradeFilenamePart,
  triggerFileDownload,
} from '../core/export.js';
import type {DisplayGrade} from '../core/types.js';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeWidthMode,
  renderBadgeSvg,
} from '../design-system/badge.js';
import {useClipboardFeedback} from './use-clipboard.js';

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
      return {fixedPx: 192, slimPx: 136};
    }
    if (size === 'standard') {
      return {fixedPx: 132, slimPx: 88};
    }
    return {fixedPx: 96, slimPx: 68};
  }
  if (lockup === 'stack_right') {
    return size === 'standard'
      ? {fixedPx: 140, slimPx: 140}
      : {fixedPx: 98, slimPx: 98};
  }
  if (size === 'micro') {
    return {fixedPx: 90, slimPx: 75};
  }
  if (size === 'standard') {
    return {fixedPx: 178, slimPx: 126};
  }
  return {fixedPx: 123, slimPx: 93};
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
  const {copied, copyError, copyText} = useClipboardFeedback();

  const activeWd = wdBase === '—' ? '—' : wd247 ? `${wdBase}★` : wdBase;
  const activeWe = weBase === '—' ? '—' : we247 ? `${weBase}★` : weBase;

  const microDisabled = lockup === 'bottom' || lockup === 'stack_right';
  const effectiveSize: BadgeSize =
    microDisabled && size === 'micro'
      ? 'compact'
      : lockup !== 'bottom' && size === 'hero'
        ? 'standard'
        : size;

  const isCondensed = condense && activeWd === activeWe && activeWd !== '—';
  const widthModeIgnored = lockup === 'stack_right' || !isCondensed;
  const {fixedPx, slimPx} = getWidthPixelHints(lockup, effectiveSize);
  const swatch =
    SURFACE_SWATCHES.find((s) => s.id === swatchId) ?? SURFACE_SWATCHES[0];

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd: activeWd,
        we: activeWe,
        lockup,
        size: effectiveSize,
        surface: swatch.surface,
        condense,
        width: widthMode,
        uid: 'playground',
      }),
    [
      activeWd,
      activeWe,
      lockup,
      effectiveSize,
      swatch.surface,
      condense,
      widthMode,
    ],
  );

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      wd: activeWd,
      we: activeWe,
      lockup,
      size: effectiveSize,
      surface: swatch.surface,
      condense: condense ? '1' : '0',
      width: widthMode,
    });
    return `/badge/custom.svg?${params.toString()}`;
  }, [
    activeWd,
    activeWe,
    lockup,
    effectiveSize,
    swatch.surface,
    condense,
    widthMode,
  ]);

  const fullEmbedUrl = `${SITE_ORIGIN}${queryUrl}`;
  const fmtAltPart = (base: string, is247: boolean) =>
    base === '—' ? 'No service' : is247 ? `${base} 24/7` : base;
  const altLabel = `WaitGrade Weekday ${fmtAltPart(wdBase, wd247)}, Weekend ${fmtAltPart(weBase, we247)}`;
  const mdSnippet = `[![${altLabel}](${fullEmbedUrl})](${SITE_ORIGIN})`;
  const htmlSnippet = `<img src="${escapeHtmlAttr(fullEmbedUrl)}" alt="${escapeHtmlAttr(altLabel)}" />`;

  return (
    <div class="island-stack">
      <section aria-labelledby="bp-config-heading" class="web-card bp-card">
        <h2 id="bp-config-heading" class="sr-only">
          Custom badge configuration
        </h2>

        <div class="grid-3col bp-row-end">
          <div class="bp-field-label">
            <label class="bp-field-label">
              WEEKDAY
              <select
                value={wdBase}
                onChange={(e) =>
                  setWdBase(
                    (e.currentTarget as HTMLSelectElement)
                      .value as (typeof BASE_GRADE_OPTIONS)[number],
                  )
                }
                class="bp-select"
              >
                {BASE_GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g === '—' ? '— (No service)' : g}
                  </option>
                ))}
              </select>
            </label>
            <label class="bp-checkbox-label">
              <input
                type="checkbox"
                checked={wdBase !== '—' && wd247}
                disabled={wdBase === '—'}
                onChange={(e) =>
                  setWd247((e.currentTarget as HTMLInputElement).checked)
                }
              />
              24/7 service (underline)
            </label>
          </div>

          <div class="bp-field-label">
            <label class="bp-field-label">
              WEEKEND
              <select
                value={weBase}
                onChange={(e) =>
                  setWeBase(
                    (e.currentTarget as HTMLSelectElement)
                      .value as (typeof BASE_GRADE_OPTIONS)[number],
                  )
                }
                class="bp-select"
              >
                {BASE_GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g === '—' ? '— (No service)' : g}
                  </option>
                ))}
              </select>
            </label>
            <label class="bp-checkbox-label">
              <input
                type="checkbox"
                checked={weBase !== '—' && we247}
                disabled={weBase === '—'}
                onChange={(e) =>
                  setWe247((e.currentTarget as HTMLInputElement).checked)
                }
              />
              24/7 service (underline)
            </label>
          </div>

          <label class="bp-field-label">
            LOCKUP PLACEMENT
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
              class="bp-select"
            >
              <option value="right">Lockup A — Logo Right</option>
              <option value="bottom">Lockup B — Bottom Tab</option>
              <option value="stack_right">Lockup C — Stack + Right</option>
            </select>
          </label>
        </div>

        <div class="grid-3col bp-row-center">
          <label class="bp-field-label">
            SIZE
            <select
              value={effectiveSize}
              onChange={(e) =>
                setSize(
                  (e.currentTarget as HTMLSelectElement).value as BadgeSize,
                )
              }
              class="bp-select"
            >
              <option value="micro" disabled={microDisabled}>
                Micro (90×19 table row)
              </option>
              <option value="compact">
                {lockup === 'bottom'
                  ? 'Compact (96×36 / bottom tab)'
                  : lockup === 'stack_right'
                    ? 'Compact (98×41 / stacked)'
                    : 'Compact (123×22 / LED)'}
              </option>
              <option value="standard">
                {lockup === 'bottom'
                  ? 'Standard (132×45 / bottom tab)'
                  : lockup === 'stack_right'
                    ? 'Standard (140×51 / stacked)'
                    : 'Standard (178×28 / placard)'}
              </option>
              <option value="hero" disabled={lockup !== 'bottom'}>
                Hero (192×70 / Lockup B large)
              </option>
            </select>
          </label>

          <label class="bp-field-label">
            WIDTH ALIGNMENT
            <select
              value={widthMode}
              disabled={widthModeIgnored}
              onChange={(e) =>
                setWidthMode(
                  (e.currentTarget as HTMLSelectElement)
                    .value as BadgeWidthMode,
                )
              }
              class="bp-select"
            >
              <option value="fixed">
                {widthModeIgnored
                  ? `Fixed column (${fixedPx}px · condensed only)`
                  : `Fixed column (${fixedPx}px / matches split)`}
              </option>
              <option value="slim">
                {widthModeIgnored
                  ? `Slim standalone Daily (${slimPx}px · condensed only)`
                  : `Slim standalone Daily (${slimPx}px)`}
              </option>
            </select>
          </label>

          <label class="bp-checkbox-label">
            <input
              type="checkbox"
              checked={condense}
              onChange={(e) =>
                setCondense((e.currentTarget as HTMLInputElement).checked)
              }
            />
            Condense to <code>Daily</code> when Weekday == Weekend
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
            {SURFACE_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={swatchId === s.id}
                onClick={() => setSwatchId(s.id)}
                class={`bp-swatch-btn${swatchId === s.id ? ' is-active' : ''}`}
              >
                <span class="bp-swatch-chip" data-swatch={s.id} />
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div class="bp-preview" data-swatch={swatch.id}>
          <div dangerouslySetInnerHTML={{__html: svgMarkup}} />
          <div class="mono bp-preview-caption">
            {isCondensed
              ? `Condensed Daily ${fmtAltPart(wdBase, wd247)} · underline = 24/7 service`
              : `Weekday ${fmtAltPart(wdBase, wd247)} | Weekend ${fmtAltPart(weBase, we247)} · underline = 24/7 service`}
          </div>
        </div>
      </section>

      <section
        aria-labelledby="bp-embed-heading"
        class="web-card bp-embed-card"
      >
        <div class="bp-embed-head">
          <h2 id="bp-embed-heading" class="bp-embed-title">
            Live Edge-Cached SVG Embed Code
          </h2>
          <button
            type="button"
            onClick={() => {
              const filename = `waitgrade-${formatGradeFilenamePart(activeWd)}-${formatGradeFilenamePart(activeWe)}-${lockup}-${effectiveSize}.svg`;
              triggerFileDownload(
                svgMarkup,
                filename,
                'image/svg+xml;charset=utf-8',
              );
            }}
            class="bp-copy-btn"
          >
            Download SVG
          </button>
        </div>
        <div class="bp-embed-list">
          <div class="bp-embed-row">
            <code
              tabIndex={0}
              role="region"
              aria-label="Embed URL snippet"
              class="mono bp-embed-code"
            >
              {fullEmbedUrl}
            </code>
            <button
              type="button"
              onClick={() => copyText('url', fullEmbedUrl)}
              class="bp-copy-btn"
            >
              {copied === 'url' ? 'Copied' : 'Copy URL'}
            </button>
          </div>
          <div class="bp-embed-row">
            <code
              tabIndex={0}
              role="region"
              aria-label="Markdown embed snippet"
              class="mono bp-embed-code"
            >
              {mdSnippet}
            </code>
            <button
              type="button"
              onClick={() => copyText('md', mdSnippet)}
              class="bp-copy-btn"
            >
              {copied === 'md' ? 'Copied' : 'Copy Markdown'}
            </button>
          </div>
          <div class="bp-embed-row">
            <code
              tabIndex={0}
              role="region"
              aria-label="HTML embed snippet"
              class="mono bp-embed-code"
            >
              {htmlSnippet}
            </code>
            <button
              type="button"
              onClick={() => copyText('html', htmlSnippet)}
              class="bp-copy-btn"
            >
              {copied === 'html' ? 'Copied' : 'Copy HTML'}
            </button>
          </div>
        </div>
        <div
          aria-live="polite"
          class={copyError ? 'bp-copy-status is-error' : 'sr-only'}
        >
          {copyError ??
            (copied === 'url'
              ? 'Copied embed URL to clipboard.'
              : copied === 'md'
                ? 'Copied Markdown badge embed to clipboard.'
                : copied === 'html'
                  ? 'Copied HTML image tag to clipboard.'
                  : '')}
        </div>
      </section>
    </div>
  );
}

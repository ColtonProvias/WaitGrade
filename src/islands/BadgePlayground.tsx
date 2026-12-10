import {useMemo, useState} from 'preact/hooks';
import {SITE_ORIGIN} from '../core/constants.js';
import {
  escapeHtmlAttr,
  formatGradeFilenamePart,
  triggerFileDownload,
} from '../core/export.js';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeWidthMode,
  renderBadgeSvg,
} from '../design-system/badge.js';
import {useClipboardFeedback} from './use-clipboard.js';

const GRADE_OPTIONS = [
  'A',
  'B',
  'C',
  'D',
  'F',
  'A★',
  'B★',
  'C★',
  'D★',
  'F★',
  '—',
];

const SURFACE_SWATCHES = [
  {id: 'light', label: 'Daylight Card (#FFFFFF)', surface: 'light' as const},
  {id: 'dark', label: 'Dark LED PID (#0B0D10)', surface: 'dark' as const},
  {id: 'red', label: 'Agency Red (#B91C1C)', surface: 'dark' as const},
  {id: 'navy', label: 'Agency Navy (#0039A6)', surface: 'dark' as const},
  {id: 'green', label: 'Metro Green (#007A3D)', surface: 'dark' as const},
  {id: 'yellow', label: 'Safety Yellow (#FACC15)', surface: 'light' as const},
];

function getWidthPixelHints(
  lockup: Exclude<BadgeLockup, 'none'>,
  size: BadgeSize,
): {fixedPx: number; slimPx: number} {
  if (lockup === 'bottom') {
    if (size === 'hero') {
      return {fixedPx: 176, slimPx: 124};
    }
    if (size === 'standard') {
      return {fixedPx: 116, slimPx: 84};
    }
    return {fixedPx: 96, slimPx: 68};
  }
  if (lockup === 'stack_right') {
    return size === 'standard'
      ? {fixedPx: 120, slimPx: 120}
      : {fixedPx: 98, slimPx: 98};
  }
  if (size === 'micro') {
    return {fixedPx: 90, slimPx: 75};
  }
  if (size === 'standard') {
    return {fixedPx: 145, slimPx: 112};
  }
  return {fixedPx: 123, slimPx: 93};
}

/**
 * Interactive playground for testing WaitGrade badge lockups, contrast keylines, and SVG embeds.
 */
export function BadgePlayground() {
  const [wd, setWd] = useState('B');
  const [we, setWe] = useState('C');
  const [lockup, setLockup] = useState<Exclude<BadgeLockup, 'none'>>('right');
  const [size, setSize] = useState<BadgeSize>('standard');
  const [condense, setCondense] = useState(true);
  const [widthMode, setWidthMode] = useState<BadgeWidthMode>('fixed');
  const [swatchId, setSwatchId] = useState('light');
  const {copied, copyError, copyText} = useClipboardFeedback();

  const microDisabled = lockup === 'bottom' || lockup === 'stack_right';
  const effectiveSize: BadgeSize =
    microDisabled && size === 'micro'
      ? 'compact'
      : lockup !== 'bottom' && size === 'hero'
        ? 'standard'
        : size;

  const isCondensed = condense && wd === we && wd !== '—';
  const widthModeIgnored = lockup === 'stack_right' || !isCondensed;
  const {fixedPx, slimPx} = getWidthPixelHints(lockup, effectiveSize);

  const swatch =
    SURFACE_SWATCHES.find((s) => s.id === swatchId) ?? SURFACE_SWATCHES[0];

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd,
        we,
        lockup,
        size: effectiveSize,
        surface: swatch.surface,
        condense,
        width: widthMode,
        uid: 'playground',
      }),
    [wd, we, lockup, effectiveSize, swatch.surface, condense, widthMode],
  );

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      wd,
      we,
      lockup,
      size: effectiveSize,
      surface: swatch.surface,
      condense: condense ? '1' : '0',
      width: widthMode,
    });
    return `/badge/custom.svg?${params.toString()}`;
  }, [wd, we, lockup, effectiveSize, swatch.surface, condense, widthMode]);

  const fullEmbedUrl = `${SITE_ORIGIN}${queryUrl}`;
  const mdSnippet = `[![WaitGrade ${wd}/${we}](${fullEmbedUrl})](${SITE_ORIGIN})`;
  const htmlSnippet = `<img src="${escapeHtmlAttr(fullEmbedUrl)}" alt="${escapeHtmlAttr(`WaitGrade ${wd}/${we}`)}" />`;

  return (
    <div class="island-stack">
      <section aria-labelledby="bp-config-heading" class="web-card bp-card">
        <h2 id="bp-config-heading" class="sr-only">
          Badge configuration
        </h2>
        <div class="grid-3col bp-row-end">
          <label class="bp-field-label">
            WEEKDAY (WD)
            <select
              value={wd}
              onChange={(e) => setWd((e.target as HTMLSelectElement).value)}
              class="bp-select"
            >
              {GRADE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g === '—' ? '— (No service)' : g}
                </option>
              ))}
            </select>
          </label>

          <label class="bp-field-label">
            WEEKEND (WE)
            <select
              value={we}
              onChange={(e) => setWe((e.target as HTMLSelectElement).value)}
              class="bp-select"
            >
              {GRADE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g === '—' ? '— (No service)' : g}
                </option>
              ))}
            </select>
          </label>

          <label class="bp-field-label">
            LOCKUP PLACEMENT
            <select
              value={lockup}
              onChange={(e) => {
                const next = (e.target as HTMLSelectElement).value as Exclude<
                  BadgeLockup,
                  'none'
                >;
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
                setSize((e.target as HTMLSelectElement).value as BadgeSize)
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
                  ? 'Standard (116×45 / bottom tab)'
                  : lockup === 'stack_right'
                    ? 'Standard (120×51 / stacked)'
                    : 'Standard (145×28 / placard)'}
              </option>
              <option value="hero" disabled={lockup !== 'bottom'}>
                Hero (176×68 / Lockup B large)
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
                  (e.target as HTMLSelectElement).value as BadgeWidthMode,
                )
              }
              class="bp-select"
            >
              <option value="fixed">
                {widthModeIgnored
                  ? `Fixed column (${fixedPx}px · condensed only)`
                  : `Fixed column (${fixedPx}px / matches WD|WE)`}
              </option>
              <option value="slim">
                {widthModeIgnored
                  ? `Slim standalone DAILY (${slimPx}px · condensed only)`
                  : `Slim standalone DAILY (${slimPx}px)`}
              </option>
            </select>
          </label>

          <label class="bp-checkbox-label">
            <input
              type="checkbox"
              checked={condense}
              onChange={(e) =>
                setCondense((e.target as HTMLInputElement).checked)
              }
            />
            Condense to <code>DAILY</code> when WD == WE
          </label>
        </div>

        {/* Surface Swatch Picker */}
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

        {/* Live Rendered Surface Preview */}
        <div class="bp-preview" data-swatch={swatch.id}>
          <div dangerouslySetInnerHTML={{__html: svgMarkup}} />
          <div class="mono bp-preview-caption">
            {isCondensed
              ? `Condensed DAILY ${wd} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`
              : `Split WD ${wd} | WE ${we} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`}
          </div>
        </div>
      </section>

      {/* Embed Snippet Card */}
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
              const filename = `waitgrade-${formatGradeFilenamePart(wd)}-${formatGradeFilenamePart(we)}-${lockup}-${effectiveSize}.svg`;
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

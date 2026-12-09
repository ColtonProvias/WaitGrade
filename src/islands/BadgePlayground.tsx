import {useMemo, useState} from 'preact/hooks';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeWidthMode,
  renderBadgeSvg,
} from '../design-system/badge.js';

const GRADE_OPTIONS = ['A', 'B', 'C', 'D', 'F', 'A★', 'B★', 'C★', 'D★', '—'];

const SURFACE_SWATCHES = [
  {id: 'light', label: 'Daylight Card (#FFFFFF)', surface: 'light' as const},
  {id: 'dark', label: 'Dark LED PID (#0B0D10)', surface: 'dark' as const},
  {id: 'red', label: 'Agency Red (#B91C1C)', surface: 'dark' as const},
  {id: 'navy', label: 'Agency Navy (#0039A6)', surface: 'dark' as const},
  {id: 'green', label: 'Metro Green (#007A3D)', surface: 'dark' as const},
  {id: 'yellow', label: 'Safety Yellow (#FACC15)', surface: 'light' as const},
];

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
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const swatch =
    SURFACE_SWATCHES.find((s) => s.id === swatchId) ?? SURFACE_SWATCHES[0];

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd,
        we,
        lockup,
        size,
        surface: swatch.surface,
        condense,
        width: widthMode,
        uid: 'playground',
      }),
    [wd, we, lockup, size, swatch.surface, condense, widthMode],
  );

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      wd,
      we,
      lockup,
      size,
      surface: swatch.surface,
      condense: condense ? '1' : '0',
      width: widthMode,
    });
    return `/badge/custom.svg?${params.toString()}`;
  }, [wd, we, lockup, size, swatch.surface, condense, widthMode]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyError(null);
      setCopied(label);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(null);
      setCopyError('Copy failed — select the snippet and copy manually.');
      setTimeout(() => setCopyError(null), 3200);
    }
  };

  return (
    <div class="island-stack">
      <div class="web-card bp-card">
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
              value={size}
              onChange={(e) =>
                setSize((e.target as HTMLSelectElement).value as BadgeSize)
              }
              class="bp-select"
            >
              <option value="micro">Micro (table row)</option>
              <option value="compact">Compact (123×22 / LED)</option>
              <option value="standard">Standard (hero / placard)</option>
              <option value="hero" disabled={lockup !== 'bottom'}>
                Hero (Lockup B large)
              </option>
            </select>
          </label>

          <label class="bp-field-label">
            WIDTH ALIGNMENT
            <select
              value={widthMode}
              onChange={(e) =>
                setWidthMode(
                  (e.target as HTMLSelectElement).value as BadgeWidthMode,
                )
              }
              class="bp-select"
            >
              <option value="fixed">
                Fixed column (123px / matches WD|WE)
              </option>
              <option value="slim">Slim standalone DAILY (93px)</option>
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
          <div class="bp-swatch-title">
            SURFACE CONTRAST &amp; PROTECTIVE KEYLINE TEST
          </div>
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
            {wd === we && wd !== '—' && condense
              ? `Condensed DAILY ${wd} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`
              : `Split WD ${wd} | WE ${we} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`}
          </div>
        </div>
      </div>

      {/* Embed Snippet Card */}
      <div class="web-card bp-embed-card">
        <div class="bp-embed-head">
          <div class="bp-embed-title">Live Edge-Cached SVG Embed Code</div>
          <button
            type="button"
            onClick={() => {
              if (
                typeof window === 'undefined' ||
                typeof Blob === 'undefined'
              ) {
                return;
              }
              const blob = new Blob([svgMarkup], {
                type: 'image/svg+xml;charset=utf-8',
              });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download =
                `waitgrade-${wd}-${we}-${lockup}-${size}.svg`.replace(
                  /[^a-zA-Z0-9._★-]+/g,
                  '-',
                );
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            }}
            class="bp-copy-btn"
          >
            Download SVG
          </button>
        </div>
        <div class="bp-embed-list">
          <div class="bp-embed-row">
            <code class="mono bp-embed-code">
              {`https://waitgrade.org${queryUrl}`}
            </code>
            <button
              type="button"
              onClick={() =>
                copyText('url', `https://waitgrade.org${queryUrl}`)
              }
              class="bp-copy-btn"
            >
              {copied === 'url' ? 'Copied' : 'Copy URL'}
            </button>
          </div>
          <div class="bp-embed-row">
            <code class="mono bp-embed-code">
              {`[![WaitGrade ${wd}/${we}](https://waitgrade.org${queryUrl})](https://waitgrade.org)`}
            </code>
            <button
              type="button"
              onClick={() =>
                copyText(
                  'md',
                  `[![WaitGrade ${wd}/${we}](https://waitgrade.org${queryUrl})](https://waitgrade.org)`,
                )
              }
              class="bp-copy-btn"
            >
              {copied === 'md' ? 'Copied' : 'Copy Markdown'}
            </button>
          </div>
          <div class="bp-embed-row">
            <code class="mono bp-embed-code">
              {`<img src="https://waitgrade.org${queryUrl}" alt="WaitGrade ${wd}/${we}" />`}
            </code>
            <button
              type="button"
              onClick={() =>
                copyText(
                  'html',
                  `<img src="https://waitgrade.org${queryUrl}" alt="WaitGrade ${wd}/${we}" />`,
                )
              }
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
      </div>
    </div>
  );
}

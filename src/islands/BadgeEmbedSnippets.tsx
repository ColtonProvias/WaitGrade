import {useMemo} from 'preact/hooks';
import {SITE_ORIGIN} from '../core/constants.js';
import {escapeHtmlAttr, formatGradeFilenamePart} from '../core/export.js';
import {triggerFileDownload} from './file-download.js';
import type {
  BadgeLockup,
  BadgeSize,
  BadgeSurface,
  BadgeWidthMode,
} from '../design-system/badge.js';
import {useClipboardFeedback} from './use-clipboard.js';
import './BadgePlayground.css';

/** Formats a single day-type grade part for badge alt text and captions. */
export function formatBadgeAltPart(base: string, is247: boolean): string {
  return base === '—' ? 'No service' : is247 ? `${base} 24/7` : base;
}

/** Props for the custom badge embed snippet panel. */
export interface BadgeEmbedSnippetsProps {
  readonly wdBase: string;
  readonly weBase: string;
  readonly wd247: boolean;
  readonly we247: boolean;
  readonly lockup: Exclude<BadgeLockup, 'none'>;
  readonly effectiveSize: BadgeSize;
  readonly surface: BadgeSurface;
  readonly condense: boolean;
  readonly widthMode: BadgeWidthMode;
  readonly svgMarkup: string;
}

/**
 * Renders the copyable URL/Markdown/HTML embed snippets and SVG download action
 * for the custom WaitGrade badge playground.
 */
export function BadgeEmbedSnippets({
  wdBase,
  weBase,
  wd247,
  we247,
  lockup,
  effectiveSize,
  surface,
  condense,
  widthMode,
  svgMarkup,
}: BadgeEmbedSnippetsProps) {
  const {copied, copyError, copyText} = useClipboardFeedback();

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      wd: wdBase,
      we: weBase,
      lockup,
      size: effectiveSize,
      surface,
      condense: condense ? '1' : '0',
      width: widthMode,
    });
    if (wdBase !== '—' && wd247) {
      params.set('wd_247', '1');
    }
    if (weBase !== '—' && we247) {
      params.set('we_247', '1');
    }
    return `/badge/custom.svg?${params.toString()}`;
  }, [
    wdBase,
    weBase,
    wd247,
    we247,
    lockup,
    effectiveSize,
    surface,
    condense,
    widthMode,
  ]);

  const fullEmbedUrl = `${SITE_ORIGIN}${queryUrl}`;
  const altLabel = `WaitGrade Weekday ${formatBadgeAltPart(wdBase, wd247)}, Weekend ${formatBadgeAltPart(weBase, we247)}`;
  const mdSnippet = `[![${altLabel}](${fullEmbedUrl})](${SITE_ORIGIN})`;
  const htmlSnippet = `<img src="${escapeHtmlAttr(fullEmbedUrl)}" alt="${escapeHtmlAttr(altLabel)}" />`;

  return (
    <section
      aria-labelledby="bp-embed-heading"
      class="wg-panel wg-stack wg-stack--sm"
    >
      <div class="bp-embed-head">
        <h2 id="bp-embed-heading" class="bp-embed-title">
          Live Edge-Cached SVG Embed Code
        </h2>
        <button
          type="button"
          onClick={() => {
            const filename = `waitgrade-${formatGradeFilenamePart(wdBase, wd247)}-${formatGradeFilenamePart(weBase, we247)}-${lockup}-${effectiveSize}.svg`;
            triggerFileDownload(
              svgMarkup,
              filename,
              'image/svg+xml;charset=utf-8',
            );
          }}
          class="btn btn-outline btn-sm"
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
            class="btn btn-outline btn-sm bp-embed-btn"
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
            class="btn btn-outline btn-sm bp-embed-btn"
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
            class="btn btn-outline btn-sm bp-embed-btn"
          >
            {copied === 'html' ? 'Copied' : 'Copy HTML'}
          </button>
        </div>
      </div>
      <div aria-live="polite" class={copyError ? 'bp-copy-error' : 'sr-only'}>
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
  );
}

import {useMemo, useState} from 'preact/hooks';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeSurface,
  renderBadgeSvg,
} from '../design-system/badge.js';

/** Props for the inline collapsible share, citation, and badge embed drawer. */
export interface ShareEmbedDrawerProps {
  /** Corridor or station display title. */
  readonly title: string;
  /** Canonical path on waitgrade.org (e.g. `"/trip/ussfo-embr/ussfo-daly"`). */
  readonly pagePath: string;
  /** SVG badge path (e.g. `"/badge/trip/ussfo-embr/ussfo-daly.svg"`). */
  readonly badgePath: string;
  /** JSON API endpoint path (e.g. `"/api/v1/trips/ussfo-embr/ussfo-daly"`). */
  readonly jsonApiPath: string;
  /** Headline weekday display grade. */
  readonly wdGrade: string;
  /** Headline weekend display grade. */
  readonly weGrade: string;
  /** Optional stacked badge weekday sub-label. */
  readonly wdSub?: string;
  /** Optional stacked badge weekend sub-label. */
  readonly weSub?: string;
  /** Optional extra query parameter (e.g. `service=nozomi`). */
  readonly extraQuery?: string;
  /** Short data provenance / snapshot citation string. */
  readonly attribution?: string;
}

/**
 * Collapsible inline panel providing citation text, live badge surface/lockup/size
 * customization, copyable URL/Markdown/HTML snippets, SVG download, and API links.
 */
export function ShareEmbedDrawer({
  title,
  pagePath,
  badgePath,
  jsonApiPath,
  wdGrade,
  weGrade,
  wdSub,
  weSub,
  extraQuery,
  attribution,
}: ShareEmbedDrawerProps) {
  const [surface, setSurface] = useState<BadgeSurface>('light');
  const [lockup, setLockup] = useState<Exclude<BadgeLockup, 'none'>>('right');
  const [size, setSize] = useState<BadgeSize>('compact');
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const origin = 'https://waitgrade.org';

  const effectiveSize: BadgeSize =
    lockup === 'stack_right' && size === 'micro' ? 'compact' : size;

  const pageUrl = `${origin}${pagePath}${extraQuery ? `?${extraQuery}` : ''}`;

  const badgeQueryString = useMemo(() => {
    const params = new URLSearchParams({
      lockup,
      size: effectiveSize,
      surface,
      condense: '1',
    });
    if (extraQuery) {
      const extra = new URLSearchParams(extraQuery);
      extra.forEach((v, k) => {
        params.set(k, v);
      });
    }
    return params.toString();
  }, [lockup, effectiveSize, surface, extraQuery]);

  const badgeRelUrl = `${badgePath}?${badgeQueryString}`;
  const badgeFullUrl = `${origin}${badgeRelUrl}`;

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd: wdGrade,
        we: weGrade,
        size: effectiveSize,
        lockup,
        surface,
        condense: true,
        wdSub,
        weSub,
        uid: `share_${surface}_${lockup}_${effectiveSize}`,
      }),
    [wdGrade, weGrade, effectiveSize, lockup, surface, wdSub, weSub],
  );

  const citationText = `${title} — WaitGrade Weekday ${wdGrade}, Weekend ${weGrade}. ${pageUrl}${attribution ? ` (${attribution})` : ''}`;
  const markdownEmbed = `[![WaitGrade ${title}: WD ${wdGrade} | WE ${weGrade}](${badgeFullUrl})](${pageUrl})`;
  const htmlEmbed = `<a href="${pageUrl}"><img src="${badgeFullUrl}" alt="WaitGrade ${title}: Weekday ${wdGrade}, Weekend ${weGrade}" /></a>`;

  const copyText = async (label: string, text: string) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(text);
      setCopyError(null);
      setCopied(label);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
      setCopyError('Clipboard unavailable — select and copy text manually.');
      setTimeout(() => setCopyError(null), 3200);
    }
  };

  const downloadSvg = () => {
    if (typeof window === 'undefined' || typeof Blob === 'undefined') {
      return;
    }
    const cleanSlug =
      pagePath
        .replace(/^\/+/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-|-$/g, '') || 'waitgrade-badge';
    const blob = new Blob([svgMarkup], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `waitgrade-${cleanSlug}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <details class="formula-box share-drawer">
      <summary class="formula-summary">Share, Cite &amp; Embed Badge</summary>
      <div class="formula-body share-drawer-body">
        <div class="share-controls-grid">
          <label class="share-field-label">
            Surface
            <select
              value={surface}
              onChange={(e) =>
                setSurface(
                  (e.currentTarget as HTMLSelectElement).value as BadgeSurface,
                )
              }
              class="share-select"
            >
              <option value="light">Light surface</option>
              <option value="dark">Dark surface</option>
            </select>
          </label>
          <label class="share-field-label">
            Lockup
            <select
              value={lockup}
              onChange={(e) => {
                const next = (e.currentTarget as HTMLSelectElement)
                  .value as Exclude<BadgeLockup, 'none'>;
                setLockup(next);
                if (next === 'stack_right' && size === 'micro') {
                  setSize('compact');
                }
              }}
              class="share-select"
            >
              <option value="right">Logo Right</option>
              <option value="bottom">Bottom Tab</option>
              <option value="stack_right">Stack + Right</option>
            </select>
          </label>
          <label class="share-field-label">
            Size
            <select
              value={effectiveSize}
              onChange={(e) =>
                setSize(
                  (e.currentTarget as HTMLSelectElement).value as BadgeSize,
                )
              }
              class="share-select"
            >
              <option value="compact">Compact</option>
              <option value="standard">Standard</option>
              <option value="micro" disabled={lockup === 'stack_right'}>
                Micro
              </option>
            </select>
          </label>
        </div>

        <div class="share-preview-box" data-surface={surface}>
          <div dangerouslySetInnerHTML={{__html: svgMarkup}} />
        </div>

        <div class="share-snippets">
          <div class="share-snippet-row">
            <span class="share-snippet-label">Link</span>
            <code class="mono share-snippet-code">{pageUrl}</code>
            <button
              type="button"
              onClick={() => copyText('url', pageUrl)}
              class="share-copy-btn"
            >
              {copied === 'url' ? 'Copied' : 'Copy URL'}
            </button>
          </div>
          <div class="share-snippet-row">
            <span class="share-snippet-label">Cite</span>
            <code class="mono share-snippet-code">{citationText}</code>
            <button
              type="button"
              onClick={() => copyText('cite', citationText)}
              class="share-copy-btn"
            >
              {copied === 'cite' ? 'Copied' : 'Copy Citation'}
            </button>
          </div>
          <div class="share-snippet-row">
            <span class="share-snippet-label">Markdown</span>
            <code class="mono share-snippet-code">{markdownEmbed}</code>
            <button
              type="button"
              onClick={() => copyText('md', markdownEmbed)}
              class="share-copy-btn"
            >
              {copied === 'md' ? 'Copied' : 'Copy Markdown'}
            </button>
          </div>
          <div class="share-snippet-row">
            <span class="share-snippet-label">HTML</span>
            <code class="mono share-snippet-code">{htmlEmbed}</code>
            <button
              type="button"
              onClick={() => copyText('html', htmlEmbed)}
              class="share-copy-btn"
            >
              {copied === 'html' ? 'Copied' : 'Copy HTML'}
            </button>
          </div>
        </div>

        <div class="share-actions-bar">
          <button type="button" onClick={downloadSvg} class="share-copy-btn">
            Download SVG
          </button>
          <a href={badgeRelUrl} class="soft-chip chip-action">
            Raw SVG →
          </a>
          <a href={jsonApiPath} class="soft-chip chip-action">
            JSON API →
          </a>
          <a href="/design" class="soft-chip chip-action">
            Custom Builder →
          </a>
        </div>

        <div
          aria-live="polite"
          class={copyError ? 'share-status is-error' : 'sr-only'}
        >
          {copyError ??
            (copied === 'url'
              ? 'Copied canonical link to clipboard.'
              : copied === 'cite'
                ? 'Copied formatted citation to clipboard.'
                : copied === 'md'
                  ? 'Copied Markdown badge embed to clipboard.'
                  : copied === 'html'
                    ? 'Copied HTML badge embed to clipboard.'
                    : '')}
        </div>
      </div>
    </details>
  );
}

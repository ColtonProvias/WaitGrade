import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {SITE_ORIGIN} from '../core/constants.js';
import {
  escapeHtmlAttr,
  escapeMarkdownAlt,
  escapeMarkdownUrl,
  triggerFileDownload,
} from '../core/export.js';
import {
  type BadgeLockup,
  type BadgeSize,
  type BadgeSurface,
  renderBadgeSvg,
} from '../design-system/badge.js';
import {useClipboardFeedback} from './use-clipboard.js';

/** Service-specific badge option displayed on station share drawers. */
export interface ShareServiceOption {
  /** URL-safe service slug (e.g. `'bart'`, `'caltrain'`). */
  readonly slug: string;
  /** Human-readable operator/service name. */
  readonly name: string;
  /** Weekday display grade for this service at the station. */
  readonly wdGrade: string;
  /** Weekend display grade for this service at the station. */
  readonly weGrade: string;
  /** Optional weekday headway sub-label. */
  readonly wdSub?: string;
  /** Optional weekend headway sub-label. */
  readonly weSub?: string;
}

/** Props for the inline collapsible share, citation, and badge embed drawer. */
export interface ShareEmbedDrawerProps {
  /** Corridor or station display title. */
  readonly title: string;
  /** Canonical path on waitgrade.org (e.g. `"/trip/ussfo-embr/ussfo-daly"`). */
  readonly pagePath: string;
  /** SVG badge path (e.g. `"/badge/trip/ussfo-embr/ussfo-daly.svg"`). */
  readonly badgePath: string;
  /** JSON API endpoint path (e.g. `"/api/v1/trip/ussfo-embr/ussfo-daly"`). */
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
  /** Optional per-service options for filtering station badges via `?service=`. */
  readonly serviceOptions?: readonly ShareServiceOption[];
  /** Short data provenance / snapshot citation string. */
  readonly attribution?: string;
  /** Optional rich testimony-ready public-hearing citation override. */
  readonly testimonyCitation?: string;
}

/**
 * Collapsible inline panel providing citation text, live badge surface/lockup/size
 * customization, copyable URL/Markdown/HTML/Testimony snippets, SVG download, and API links.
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
  serviceOptions,
  attribution,
  testimonyCitation,
}: ShareEmbedDrawerProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [surface, setSurface] = useState<BadgeSurface>('light');
  const [lockup, setLockup] = useState<Exclude<BadgeLockup, 'none'>>('right');
  const [size, setSize] = useState<BadgeSize>('compact');
  const [condense, setCondense] = useState(true);
  const [selectedServiceSlug, setSelectedServiceSlug] = useState('');
  const {copied, copyError, copyText} = useClipboardFeedback(
    'Clipboard unavailable — select and copy text manually.',
  );

  useEffect(() => {
    const handleOpen = () => {
      const el = detailsRef.current;
      if (!el) {
        return;
      }
      el.open = true;
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    };
    const handleClick = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-open-share]')) {
        handleOpen();
      }
    };
    window.addEventListener('waitgrade:open-share', handleOpen);
    document.addEventListener('click', handleClick);
    return () => {
      window.removeEventListener('waitgrade:open-share', handleOpen);
      document.removeEventListener('click', handleClick);
    };
  }, []);

  const origin = SITE_ORIGIN;
  const microDisabled = lockup === 'stack_right' || lockup === 'bottom';
  const effectiveSize: BadgeSize =
    microDisabled && size === 'micro' ? 'compact' : size;

  const activeServiceOption = serviceOptions?.find(
    (opt) => opt.slug === selectedServiceSlug,
  );
  const activeTitle = activeServiceOption
    ? `${title} (${activeServiceOption.name})`
    : title;
  const activeWdGrade = activeServiceOption
    ? activeServiceOption.wdGrade
    : wdGrade;
  const activeWeGrade = activeServiceOption
    ? activeServiceOption.weGrade
    : weGrade;
  const activeWdSub = activeServiceOption ? activeServiceOption.wdSub : wdSub;
  const activeWeSub = activeServiceOption ? activeServiceOption.weSub : weSub;

  const effectiveQueryStr = useMemo(() => {
    const params = new URLSearchParams(extraQuery ?? '');
    if (selectedServiceSlug) {
      params.set('service', selectedServiceSlug);
    }
    return params.toString();
  }, [extraQuery, selectedServiceSlug]);

  const pageUrl = `${origin}${pagePath}${effectiveQueryStr ? `?${effectiveQueryStr}` : ''}`;

  const activeJsonApiPath = useMemo(() => {
    if (!selectedServiceSlug) {
      return jsonApiPath;
    }
    const [base, qs] = jsonApiPath.split('?');
    const params = new URLSearchParams(qs ?? '');
    params.set('service', selectedServiceSlug);
    return `${base}?${params.toString()}`;
  }, [jsonApiPath, selectedServiceSlug]);

  const badgeQueryString = useMemo(() => {
    const params = new URLSearchParams({
      lockup,
      size: effectiveSize,
      surface,
      condense: condense ? '1' : '0',
    });
    if (activeWdSub) {
      params.set('wd_sub', activeWdSub);
    }
    if (activeWeSub) {
      params.set('we_sub', activeWeSub);
    }
    if (effectiveQueryStr) {
      const extra = new URLSearchParams(effectiveQueryStr);
      extra.forEach((v, k) => {
        params.set(k, v);
      });
    }
    return params.toString();
  }, [
    lockup,
    effectiveSize,
    surface,
    condense,
    activeWdSub,
    activeWeSub,
    effectiveQueryStr,
  ]);

  const badgeRelUrl = `${badgePath}?${badgeQueryString}`;
  const badgeFullUrl = `${origin}${badgeRelUrl}`;

  const svgMarkup = useMemo(
    () =>
      renderBadgeSvg({
        wd: activeWdGrade,
        we: activeWeGrade,
        size: effectiveSize,
        lockup,
        surface,
        condense,
        wdSub: activeWdSub,
        weSub: activeWeSub,
        uid: `share_${surface}_${lockup}_${effectiveSize}_${condense ? 'c' : 's'}`,
      }),
    [
      activeWdGrade,
      activeWeGrade,
      effectiveSize,
      lockup,
      surface,
      condense,
      activeWdSub,
      activeWeSub,
    ],
  );

  const citationText = `${activeTitle} — WaitGrade Weekday ${activeWdGrade}, Weekend ${activeWeGrade}. ${pageUrl}${attribution ? ` (${attribution})` : ''}`;
  const testimonyText =
    testimonyCitation && !activeServiceOption
      ? testimonyCitation
      : `Per WaitGrade Spec v0.3 scheduled timetable evaluation (${attribution ?? 'official public schedules'}), ${activeTitle} records Weekday WaitGrade ${activeWdGrade}${activeWdSub ? ` (~${activeWdSub} effective spacing)` : ''} and Weekend WaitGrade ${activeWeGrade}${activeWeSub ? ` (~${activeWeSub} effective spacing)` : ''}. Figures reflect published schedules only (excludes real-time delays or disruptions). Source: ${pageUrl}`;
  const markdownAlt = `WaitGrade ${activeTitle}: WD ${activeWdGrade} | WE ${activeWeGrade}`;
  const markdownEmbed = `[![${escapeMarkdownAlt(markdownAlt)}](${escapeMarkdownUrl(badgeFullUrl)})](${escapeMarkdownUrl(pageUrl)})`;
  const htmlAlt = `WaitGrade ${activeTitle}: Weekday ${activeWdGrade}, Weekend ${activeWeGrade}`;
  const htmlEmbed = `<a href="${escapeHtmlAttr(pageUrl)}"><img src="${escapeHtmlAttr(badgeFullUrl)}" alt="${escapeHtmlAttr(htmlAlt)}" /></a>`;

  const downloadSvg = () => {
    const rawSlug = selectedServiceSlug
      ? `${pagePath}-${selectedServiceSlug}`
      : pagePath;
    const cleanSlug =
      rawSlug
        .replace(/^\/+/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-|-$/g, '') || 'waitgrade-badge';
    triggerFileDownload(
      svgMarkup,
      `waitgrade-${cleanSlug}.svg`,
      'image/svg+xml;charset=utf-8',
    );
  };

  return (
    <details
      id="share-cite-drawer"
      ref={detailsRef}
      class="formula-box share-drawer"
    >
      <summary class="share-drawer-summary">
        <span class="share-drawer-summary-title">
          <span class="formula-toggle-caret" aria-hidden="true">
            ▸
          </span>{' '}
          Share, Cite &amp; Embed Badge
        </span>
      </summary>
      <div class="formula-panel share-drawer-body">
        <div
          class={`share-controls-grid${serviceOptions && serviceOptions.length > 0 ? ' has-service' : ''}`}
        >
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
                if (
                  (next === 'stack_right' || next === 'bottom') &&
                  size === 'micro'
                ) {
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
              <option value="micro" disabled={microDisabled}>
                Micro
              </option>
            </select>
          </label>
          {serviceOptions && serviceOptions.length > 0 && (
            <label class="share-field-label">
              Service
              <select
                value={selectedServiceSlug}
                onChange={(e) =>
                  setSelectedServiceSlug(
                    (e.currentTarget as HTMLSelectElement).value,
                  )
                }
                class="share-select"
              >
                <option value="">All services</option>
                {serviceOptions.map((opt) => (
                  <option key={opt.slug} value={opt.slug}>
                    {opt.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label class="share-condense-label">
          <input
            type="checkbox"
            checked={condense}
            onChange={(e) =>
              setCondense((e.currentTarget as HTMLInputElement).checked)
            }
          />
          <span>
            Condense matching <code class="mono">WD|WE</code> into{' '}
            <code class="mono">DAILY</code>
          </span>
        </label>

        <div
          class="share-preview-box"
          data-surface={surface}
          tabIndex={0}
          role="region"
          aria-label="Badge preview"
        >
          <div dangerouslySetInnerHTML={{__html: svgMarkup}} />
        </div>

        <div class="share-snippets">
          <div class="share-snippet-row">
            <span class="share-snippet-label">Link</span>
            <code
              tabIndex={0}
              role="region"
              aria-label="Canonical link snippet"
              class="mono share-snippet-code"
            >
              {pageUrl}
            </code>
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
            <code
              tabIndex={0}
              role="region"
              aria-label="Citation snippet"
              class="mono share-snippet-code"
            >
              {citationText}
            </code>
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
            <code
              tabIndex={0}
              role="region"
              aria-label="Markdown embed snippet"
              class="mono share-snippet-code"
            >
              {markdownEmbed}
            </code>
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
            <code
              tabIndex={0}
              role="region"
              aria-label="HTML embed snippet"
              class="mono share-snippet-code"
            >
              {htmlEmbed}
            </code>
            <button
              type="button"
              onClick={() => copyText('html', htmlEmbed)}
              class="share-copy-btn"
            >
              {copied === 'html' ? 'Copied' : 'Copy HTML'}
            </button>
          </div>
          <div class="share-snippet-row">
            <span class="share-snippet-label">Testimony</span>
            <code
              tabIndex={0}
              role="region"
              aria-label="Full testimony citation snippet"
              class="mono share-snippet-code"
            >
              {testimonyText}
            </code>
            <button
              type="button"
              onClick={() => copyText('testimony', testimonyText)}
              class="share-copy-btn"
            >
              {copied === 'testimony' ? 'Copied' : 'Copy Testimony'}
            </button>
          </div>
        </div>

        <div class="share-actions-bar">
          <button type="button" onClick={downloadSvg} class="share-copy-btn">
            Download SVG
          </button>
          <a href={badgeRelUrl} class="soft-chip chip-action">
            Raw SVG <span aria-hidden="true">→</span>
          </a>
          <a href={activeJsonApiPath} class="soft-chip chip-action">
            JSON API <span aria-hidden="true">→</span>
          </a>
          <a href="/design" class="soft-chip chip-action">
            Custom Builder <span aria-hidden="true">→</span>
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
                    : copied === 'testimony'
                      ? 'Copied full testimony citation to clipboard.'
                      : '')}
        </div>
      </div>
    </details>
  );
}

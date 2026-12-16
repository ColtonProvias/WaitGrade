import {useEffect, useMemo, useState} from 'preact/hooks';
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
import {
  loadAllRegionSearchStations,
  loadClientSiteIndex,
} from './client-index.js';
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

type PlaygroundMode = 'station' | 'trip' | 'custom';

/** Compact station option passed to the interactive badge generator. */
export interface PlaygroundStationOption {
  /** Canonical station URL slug. */
  readonly slug: string;
  /** Short station code (e.g. `'EMBR'`). */
  readonly code: string;
  /** Human-readable station display name. */
  readonly name: string;
  /** Primary city label. */
  readonly city: string;
  /** Station weekday summary WaitGrade. */
  readonly wdGrade: DisplayGrade;
  /** Station weekend summary WaitGrade. */
  readonly weGrade: DisplayGrade;
}

/** Compact trip corridor option passed to the interactive badge generator. */
export interface PlaygroundTripOption {
  /** Canonical origin station URL slug. */
  readonly originSlug: string;
  /** Canonical destination station URL slug. */
  readonly destSlug: string;
  /** Origin display name. */
  readonly originName: string;
  /** Destination display name. */
  readonly destName: string;
  /** Trip combined weekday WaitGrade. */
  readonly wdGrade: DisplayGrade;
  /** Trip combined weekend WaitGrade. */
  readonly weGrade: DisplayGrade;
}

/** Props for the WaitGrade interactive badge generator playground. */
export interface BadgePlaygroundProps {
  /** Featured stations available immediately before typing a search query. */
  readonly stations?: readonly PlaygroundStationOption[];
  /** Featured trips available immediately before typing a search query. */
  readonly trips?: readonly PlaygroundTripOption[];
}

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
 * Interactive playground for generating live station/trip WaitGrade badges and
 * testing custom grade pairs, lockups, contrast keylines, and SVG embed snippets.
 */
export function BadgePlayground({
  stations = [],
  trips = [],
}: BadgePlaygroundProps) {
  const [mode, setMode] = useState<PlaygroundMode>(
    stations.length > 0 ? 'station' : trips.length > 0 ? 'trip' : 'custom',
  );
  const [stationQuery, setStationQuery] = useState('');
  const [tripQuery, setTripQuery] = useState('');
  const [allStations, setAllStations] =
    useState<readonly PlaygroundStationOption[]>(stations);
  const [allTrips, setAllTrips] =
    useState<readonly PlaygroundTripOption[]>(trips);
  const [stationsLoadState, setStationsLoadState] = useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [tripsLoadState, setTripsLoadState] = useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [stationSlug, setStationSlug] = useState(stations[0]?.slug ?? '');
  const [tripKey, setTripKey] = useState(
    trips[0] ? `${trips[0].originSlug}/${trips[0].destSlug}` : '',
  );
  const [wd, setWd] = useState('B');
  const [we, setWe] = useState('C');
  const [lockup, setLockup] = useState<Exclude<BadgeLockup, 'none'>>('right');
  const [size, setSize] = useState<BadgeSize>('standard');
  const [condense, setCondense] = useState(true);
  const [widthMode, setWidthMode] = useState<BadgeWidthMode>('fixed');
  const [swatchId, setSwatchId] = useState('light');
  const {copied, copyError, copyText} = useClipboardFeedback();

  useEffect(() => {
    if (stationQuery.trim().length < 2 || stationsLoadState !== 'idle') {
      return undefined;
    }
    let active = true;
    setStationsLoadState('loading');
    void loadAllRegionSearchStations().then((loaded) => {
      if (!active) {
        return;
      }
      if (!loaded) {
        setStationsLoadState('error');
        return;
      }
      setAllStations(
        loaded.map((s) => ({
          slug: s.slug,
          code: s.code,
          name: s.name,
          city: s.city,
          wdGrade: s.wdGrade ?? '—',
          weGrade: s.weGrade ?? '—',
        })),
      );
      setStationsLoadState('loaded');
    });
    return () => {
      active = false;
    };
  }, [stationQuery, stationsLoadState]);

  useEffect(() => {
    if (
      tripQuery.trim().length < 2 ||
      allTrips.length > 0 ||
      tripsLoadState !== 'idle'
    ) {
      return undefined;
    }
    let active = true;
    setTripsLoadState('loading');
    void loadClientSiteIndex().then((idx) => {
      if (!active) {
        return;
      }
      if (!idx) {
        setTripsLoadState('error');
        return;
      }
      if (idx.featuredTrips.length > 0) {
        setAllTrips(
          idx.featuredTrips.map((t) => ({
            originSlug: t.originSlug,
            destSlug: t.destSlug,
            originName: t.originName,
            destName: t.destName,
            wdGrade: t.wdGrade,
            weGrade: t.weGrade,
          })),
        );
      }
      setTripsLoadState('loaded');
    });
    return () => {
      active = false;
    };
  }, [tripQuery, allTrips.length, tripsLoadState]);

  const filteredStations = useMemo(() => {
    const q = stationQuery.trim().toLowerCase();
    if (!q) {
      return allStations.slice(0, 80);
    }
    return allStations
      .filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.city.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          s.slug.toLowerCase().includes(q),
      )
      .slice(0, 80);
  }, [allStations, stationQuery]);

  const filteredTrips = useMemo(() => {
    const q = tripQuery.trim().toLowerCase();
    if (!q) {
      return allTrips.slice(0, 80);
    }
    return allTrips
      .filter(
        (t) =>
          t.originName.toLowerCase().includes(q) ||
          t.destName.toLowerCase().includes(q) ||
          t.originSlug.toLowerCase().includes(q) ||
          t.destSlug.toLowerCase().includes(q),
      )
      .slice(0, 80);
  }, [allTrips, tripQuery]);

  const selectedStation = useMemo(
    () =>
      allStations.find((s) => s.slug === stationSlug) ??
      filteredStations[0] ??
      stations[0] ??
      null,
    [allStations, stationSlug, filteredStations, stations],
  );

  const selectedTrip = useMemo(
    () =>
      allTrips.find((t) => `${t.originSlug}/${t.destSlug}` === tripKey) ??
      filteredTrips[0] ??
      trips[0] ??
      null,
    [allTrips, tripKey, filteredTrips, trips],
  );

  const activeWd =
    mode === 'station' && selectedStation
      ? selectedStation.wdGrade
      : mode === 'trip' && selectedTrip
        ? selectedTrip.wdGrade
        : wd;
  const activeWe =
    mode === 'station' && selectedStation
      ? selectedStation.weGrade
      : mode === 'trip' && selectedTrip
        ? selectedTrip.weGrade
        : we;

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
    const commonParams = {
      lockup,
      size: effectiveSize,
      surface: swatch.surface,
      condense: condense ? '1' : '0',
      width: widthMode,
    };
    if (mode === 'station' && selectedStation) {
      const params = new URLSearchParams(commonParams);
      return `/badge/station/${selectedStation.slug}.svg?${params.toString()}`;
    }
    if (mode === 'trip' && selectedTrip) {
      const params = new URLSearchParams(commonParams);
      return `/badge/trip/${selectedTrip.originSlug}/${selectedTrip.destSlug}.svg?${params.toString()}`;
    }
    const params = new URLSearchParams({
      wd: activeWd,
      we: activeWe,
      ...commonParams,
    });
    return `/badge/custom.svg?${params.toString()}`;
  }, [
    mode,
    selectedStation,
    selectedTrip,
    activeWd,
    activeWe,
    lockup,
    effectiveSize,
    swatch.surface,
    condense,
    widthMode,
  ]);

  const fullEmbedUrl = `${SITE_ORIGIN}${queryUrl}`;
  const targetPageUrl =
    mode === 'station' && selectedStation
      ? `${SITE_ORIGIN}/station/${selectedStation.slug}`
      : mode === 'trip' && selectedTrip
        ? `${SITE_ORIGIN}/trip/${selectedTrip.originSlug}/${selectedTrip.destSlug}`
        : SITE_ORIGIN;
  const altLabel =
    mode === 'station' && selectedStation
      ? `WaitGrade ${selectedStation.name} (${activeWd}/${activeWe})`
      : mode === 'trip' && selectedTrip
        ? `WaitGrade ${selectedTrip.originName} → ${selectedTrip.destName} (${activeWd}/${activeWe})`
        : `WaitGrade ${activeWd}/${activeWe}`;
  const mdSnippet = `[![${altLabel}](${fullEmbedUrl})](${targetPageUrl})`;
  const htmlSnippet = `<img src="${escapeHtmlAttr(fullEmbedUrl)}" alt="${escapeHtmlAttr(altLabel)}" />`;

  return (
    <div class="island-stack">
      <section aria-labelledby="bp-config-heading" class="web-card bp-card">
        <h2 id="bp-config-heading" class="sr-only">
          Badge configuration
        </h2>

        <div
          class="bp-mode-tabs"
          role="tablist"
          aria-label="Badge target source"
        >
          {stations.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'station'}
              onClick={() => setMode('station')}
              class={`bp-mode-tab${mode === 'station' ? ' is-active' : ''}`}
            >
              Station badge
            </button>
          )}
          {trips.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'trip'}
              onClick={() => setMode('trip')}
              class={`bp-mode-tab${mode === 'trip' ? ' is-active' : ''}`}
            >
              Trip badge
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'custom'}
            onClick={() => setMode('custom')}
            class={`bp-mode-tab${mode === 'custom' ? ' is-active' : ''}`}
          >
            Custom grades
          </button>
        </div>

        {mode === 'station' && (
          <div class="bp-picker-row">
            <label class="bp-field-label">
              FILTER STATIONS
              <input
                type="search"
                value={stationQuery}
                onInput={(e) =>
                  setStationQuery((e.currentTarget as HTMLInputElement).value)
                }
                placeholder="Search by station name, city, or code..."
                class="bp-search-input"
              />
            </label>
            <label class="bp-field-label">
              STATION ({filteredStations.length} SHOWN)
              <select
                value={selectedStation?.slug ?? ''}
                onChange={(e) =>
                  setStationSlug((e.currentTarget as HTMLSelectElement).value)
                }
                class="bp-select bp-target-select"
              >
                {filteredStations.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name} · {st.city} (WD {st.wdGrade} / WE {st.weGrade})
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {mode === 'trip' && (
          <div class="bp-picker-row">
            <label class="bp-field-label">
              FILTER FEATURED TRIPS
              <input
                type="search"
                value={tripQuery}
                onInput={(e) =>
                  setTripQuery((e.currentTarget as HTMLInputElement).value)
                }
                placeholder="Search by origin or destination..."
                class="bp-search-input"
              />
            </label>
            <label class="bp-field-label">
              TRIP CORRIDOR ({filteredTrips.length} SHOWN)
              <select
                value={
                  selectedTrip
                    ? `${selectedTrip.originSlug}/${selectedTrip.destSlug}`
                    : ''
                }
                onChange={(e) =>
                  setTripKey((e.currentTarget as HTMLSelectElement).value)
                }
                class="bp-select bp-target-select"
              >
                {filteredTrips.map((tr) => {
                  const key = `${tr.originSlug}/${tr.destSlug}`;
                  return (
                    <option key={key} value={key}>
                      {tr.originName} → {tr.destName} (WD {tr.wdGrade} / WE{' '}
                      {tr.weGrade})
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
        )}

        <div class="grid-3col bp-row-end">
          {mode === 'custom' && (
            <>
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
            </>
          )}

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
              ? `Condensed DAILY ${activeWd} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`
              : `Split WD ${activeWd} | WE ${activeWe} · protective ${swatch.surface === 'dark' ? '#FFFFFF' : '#0B0D10'} 1.5px keyline`}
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
              const filename =
                mode === 'station' && selectedStation
                  ? `waitgrade-station-${selectedStation.slug}-${lockup}-${effectiveSize}.svg`
                  : mode === 'trip' && selectedTrip
                    ? `waitgrade-trip-${selectedTrip.originSlug}-${selectedTrip.destSlug}-${lockup}-${effectiveSize}.svg`
                    : `waitgrade-${formatGradeFilenamePart(activeWd)}-${formatGradeFilenamePart(activeWe)}-${lockup}-${effectiveSize}.svg`;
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

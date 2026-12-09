import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import type {
  CustomStudioPayload,
  DistanceTier,
  LineStripSnapshot,
  StationHubSnapshot,
  StudioBundle,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {riderFooterHtml} from '../design-system/footer.js';
import {modePillHtml} from '../design-system/icons.js';
import {waitgradeLogoSvg} from '../design-system/logo.js';
import {
  PAPER_SPECS,
  groupDestinationsForServiceView,
  groupDestinationsForTrackView,
  maxRowsPerPosterGroup,
  renderPosterSvg,
  type StudioPaperId,
  type StudioTabId,
} from '../design-system/studio-svg.js';
import {
  timelineSvg,
  type TimelineStopInput,
} from '../design-system/timeline.js';
import {fmtDur, fmtKm} from '../design-system/tokens.js';

/** Props for the Print Signage Studio configurator and preview island. */
export interface StudioAppProps {
  bundle: StudioBundle;
  allStations: Array<{slug: string; name: string; location: string}>;
}

const CUSTOM_STORAGE_KEY = 'waitgrade:custom-studio:v1';

const PAPER_PX: Record<StudioPaperId, {w: number; h: number}> = {
  a4: {w: (210 * 96) / 25.4, h: (297 * 96) / 25.4},
  letter: {w: 8.5 * 96, h: 11 * 96},
  a3: {w: (420 * 96) / 25.4, h: (297 * 96) / 25.4},
  tabloid: {w: 17 * 96, h: 11 * 96},
  'strip-mm': {w: (900 * 96) / 25.4, h: (84 * 96) / 25.4},
  'strip-in': {w: 36 * 96, h: 3.25 * 96},
};

const TIER_DESCS: Record<DistanceTier, string> = {
  Urban: '< 20 km',
  Regional: '20–100 km',
  'Inter-City': '100–550 km',
  'Long-Distance': '> 550 km',
};

const TABS: Array<{
  id: StudioTabId;
  title: string;
  subtitle: string;
  defaultPaper: StudioPaperId;
}> = [
  {
    id: '01A',
    title: '01A · Per-Service Poster',
    subtitle: 'Grouped by operator',
    defaultPaper: 'a4',
  },
  {
    id: '01B',
    title: '01B · Per-Track Poster',
    subtitle: 'Grouped by platform/tier',
    defaultPaper: 'a4',
  },
  {
    id: '02',
    title: '02 · Station Board',
    subtitle: 'A3 / Tabloid landscape',
    defaultPaper: 'a3',
  },
  {
    id: '03',
    title: '03 · Slim Strips',
    subtitle: 'Single strip or 6-up sheet',
    defaultPaper: 'strip-mm',
  },
  {
    id: '04',
    title: '04 · Dark LED & Color',
    subtitle: 'PID & brand interop',
    defaultPaper: 'a4',
  },
];

function defaultPaperForTab(
  tabId: StudioTabId,
  currentPaper: StudioPaperId,
  strip6Up: boolean,
): StudioPaperId {
  const isMetric =
    currentPaper === 'a4' ||
    currentPaper === 'a3' ||
    currentPaper === 'strip-mm';
  if (tabId === '01A' || tabId === '01B' || tabId === '04') {
    return isMetric ? 'a4' : 'letter';
  }
  if (tabId === '02') {
    return isMetric ? 'a3' : 'tabloid';
  }
  if (tabId === '03') {
    if (strip6Up) {
      return isMetric ? 'a4' : 'letter';
    }
    return isMetric ? 'strip-mm' : 'strip-in';
  }
  return 'a4';
}

function updateDynamicPageRule(paperId: StudioPaperId): void {
  if (typeof document === 'undefined') {
    return;
  }
  const spec = PAPER_SPECS[paperId];
  let styleEl = document.getElementById(
    'wg-dynamic-page-rule',
  ) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'wg-dynamic-page-rule';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@page { size: ${spec.cssWidth} ${spec.cssHeight}; margin: 0; }`;
}

/**
 * Interactive Print Signage Studio supporting vector SVG export and multi-size PDF printing.
 */
export function StudioApp({bundle, allStations}: StudioAppProps) {
  const [tab, setTab] = useState<StudioTabId>('01A');
  const [paper, setPaper] = useState<StudioPaperId>('a4');
  const [strip6Up, setStrip6Up] = useState<boolean>(false);
  const [condense, setCondense] = useState<boolean>(true);
  const [presetKey, setPresetKey] = useState<string>('millbrae');
  const [station, setStation] = useState<StationHubSnapshot>(
    bundle.presets.millbrae,
  );
  const [stationOptions, setStationOptions] = useState(allStations);
  const [customPayload, setCustomPayload] =
    useState<CustomStudioPayload | null>(null);
  const [loadingPreset, setLoadingPreset] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');
  const [scale, setScale] = useState<number>(1);

  const stageRef = useRef<HTMLDivElement>(null);
  const zoomShellRef = useRef<HTMLDivElement>(null);
  const zoomBoxRef = useRef<HTMLDivElement>(null);

  const effectivePaper: StudioPaperId = useMemo(() => {
    if (tab === '03' && strip6Up) {
      return paper === 'strip-in' || paper === 'letter' || paper === 'tabloid'
        ? 'letter'
        : 'a4';
    }
    return paper;
  }, [tab, paper, strip6Up]);

  const activeLineStrip: LineStripSnapshot | undefined = useMemo(() => {
    if (customPayload?.lineStrip && presetKey === 'custom') {
      return customPayload.lineStrip;
    }
    if (
      presetKey === 'caltrainMainline' ||
      station.slug === 'millbrae' ||
      station.slug === 'san-jose-diridon' ||
      station.slug === 'san-francisco-4th-king' ||
      station.slug === 'palo-alto' ||
      station.slug === 'sunnyvale'
    ) {
      return bundle.presets.caltrainMainline;
    }
    return undefined;
  }, [bundle.presets.caltrainMainline, customPayload, presetKey, station.slug]);

  const selectStationPreset = async (key: string) => {
    setLoadError('');
    if (key === 'custom' && customPayload) {
      setPresetKey('custom');
      setStation(customPayload.station);
      return;
    }
    if (key === 'millbrae') {
      setPresetKey('millbrae');
      setStation(bundle.presets.millbrae);
      return;
    }
    if (key === 'san-jose-diridon' || key === 'sanJoseDiridon') {
      setPresetKey('san-jose-diridon');
      setStation(bundle.presets.sanJoseDiridon);
      return;
    }
    if (key === 'shin-osaka' || key === 'shinOsaka') {
      setPresetKey('shin-osaka');
      setStation(bundle.presets.shinOsaka);
      return;
    }
    if (key === 'caltrainMainline') {
      setPresetKey('caltrainMainline');
      setStation(bundle.presets.millbrae);
      return;
    }

    setPresetKey(key);
    setLoadingPreset(true);
    try {
      const encoded = encodeURIComponent(key);
      let res = await fetch(`/data/v1/stations/${encoded}.json`);
      if (!res.ok) {
        res = await fetch(`/api/v1/station/${encoded}`);
      }
      if (!res.ok) {
        throw new Error(`Station snapshot not found (${res.status})`);
      }
      const data = (await res.json()) as StationHubSnapshot;
      setStation(data);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load station',
      );
    } finally {
      setLoadingPreset(false);
    }
  };

  // Sync URL params (?tab=..., ?preset=..., ?source=custom) on mount
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const tParam = params.get('tab')?.toUpperCase();
    const pParam = params.get('preset');
    const sourceParam = params.get('source');
    const strip6Param = params.get('sixup');

    const next6Up = strip6Param === '1';
    if (next6Up) {
      setStrip6Up(true);
    }

    if (
      tParam === '01A' ||
      tParam === '01B' ||
      tParam === '02' ||
      tParam === '03' ||
      tParam === '04'
    ) {
      setTab(tParam);
      setPaper(defaultPaperForTab(tParam, 'a4', next6Up));
    }

    if (sourceParam === 'custom') {
      try {
        const raw = window.localStorage.getItem(CUSTOM_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as CustomStudioPayload;
          if (parsed && parsed.station) {
            setCustomPayload(parsed);
            setPresetKey('custom');
            setStation(parsed.station);
            return;
          }
        }
      } catch {
        // Ignore corrupt localStorage payload
      }
    }

    if (pParam) {
      void selectStationPreset(pParam);
    }
  }, []);

  // Load full 668-station index lazily so initial SSR HTML remains compact
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    let active = true;
    fetch('/data/v1/index.json')
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              stations?: Array<{slug: string; name: string; location: string}>;
            }>)
          : null,
      )
      .then((payload) => {
        if (!active || !payload?.stations?.length) {
          return;
        }
        setStationOptions(
          payload.stations.map((s) => ({
            slug: s.slug,
            name: s.name,
            location: s.location,
          })),
        );
      })
      .catch(() => {
        // Keep initial featured subset if offline
      });
    return () => {
      active = false;
    };
  }, []);

  // Inject dynamic @page rule whenever effectivePaper changes
  useEffect(() => {
    updateDynamicPageRule(effectivePaper);
  }, [effectivePaper]);

  // Responsive viewport fitting via ResizeObserver so 390px mobile has zero horizontal scroll
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }

    const recompute = () => {
      const availW = Math.max(240, el.clientWidth - 24);
      const natW = PAPER_PX[effectivePaper].w;
      const nextScale = Math.min(1, availW / natW);
      setScale(nextScale);
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [effectivePaper]);

  const handleTabChange = (nextTab: StudioTabId) => {
    setTab(nextTab);
    setPaper((prev) => defaultPaperForTab(nextTab, prev, strip6Up));
  };

  const handleDownloadSvg = () => {
    const svg = renderPosterSvg({
      tab,
      paper: effectivePaper,
      station,
      lineStrip: activeLineStrip,
      condense,
      strip6Up,
    });
    const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `waitgrade-${station.slug}-${tab.toLowerCase()}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePrintPdf = () => {
    updateDynamicPageRule(effectivePaper);
    window.print();
  };

  const natPx = PAPER_PX[effectivePaper];
  const scaledHeightPx = Math.ceil(natPx.h * scale);

  useEffect(() => {
    if (zoomBoxRef.current) {
      zoomBoxRef.current.style.setProperty('--studio-scale', String(scale));
    }
    if (zoomShellRef.current) {
      if (scale < 1) {
        zoomShellRef.current.style.setProperty(
          '--studio-scaled-height',
          `${scaledHeightPx}px`,
        );
      } else {
        zoomShellRef.current.style.removeProperty('--studio-scaled-height');
      }
    }
  }, [scale, scaledHeightPx]);

  const sampleDateNote = useMemo(() => {
    const entries = Object.entries(station.sampleDates).map(
      ([k, v]) => `${k} ${v}`,
    );
    return entries.slice(0, 3).join(' · ');
  }, [station.sampleDates]);

  const serviceGroups = useMemo(
    () => groupDestinationsForServiceView(station),
    [station],
  );
  const trackGroups = useMemo(
    () => groupDestinationsForTrackView(station),
    [station],
  );
  const activePortraitGroups = tab === '01A' ? serviceGroups : trackGroups;

  const tlStops: TimelineStopInput[] = useMemo(() => {
    if (activeLineStrip && activeLineStrip.stations.length > 1) {
      return activeLineStrip.stations.map((s) => ({
        name: s.name,
        km: s.distKm,
        durMin: s.medDurFromStartMin,
        wdGrade: s.weekdayGrade,
        weGrade: s.weekendGrade,
        isMajor: s.isMajor,
        transfers: s.transfers,
      }));
    }
    return station.destinations.slice(0, 8).map((d, i) => ({
      name: d.destName,
      km: d.distanceKm,
      durMin: d.durMin ?? (i + 1) * 10,
      wdGrade: d.wdGrade,
      weGrade: d.weGrade,
      isMajor: true,
    }));
  }, [activeLineStrip, station.destinations]);

  const paperOptions: Array<{id: StudioPaperId; label: string}> =
    tab === '02'
      ? [
          {id: 'a3', label: 'A3 Landscape (420 × 297 mm)'},
          {id: 'tabloid', label: 'US Tabloid (17 × 11 in)'},
        ]
      : tab === '03' && !strip6Up
        ? [
            {id: 'strip-mm', label: 'Metric Strip (900 × 84 mm)'},
            {id: 'strip-in', label: 'US Strip (36 × 3.25 in)'},
          ]
        : [
            {id: 'a4', label: 'A4 Portrait (210 × 297 mm)'},
            {id: 'letter', label: 'US Letter (8.5 × 11 in)'},
          ];

  const sheetHeaderLogo = waitgradeLogoSvg(38, {darkBg: true});
  const slimLogo = waitgradeLogoSvg(28, {darkBg: true});
  const sheetTimelineSvg = timelineSvg(tlStops, {
    width: effectivePaper === 'tabloid' ? 1500 : 1460,
    condenseEqual: condense,
    uid: `studio_${station.slug}_board`,
  });
  const slimStripSvg = timelineSvg(tlStops, {
    width: 960,
    slim: true,
    condenseEqual: condense,
    uid: `studio_${station.slug}_slim`,
  });

  return (
    <div class="studio-shell">
      {/* Studio Control Toolbar (hidden on print) */}
      <section class="web-card no-print studio-toolbar">
        <div class="studio-toolbar-head">
          <div>
            <div class="mono studio-kicker">
              PRINT SIGNAGE STUDIO · PHYSICAL @PAGE &amp; VECTOR SVG
            </div>
            <h1 class="studio-title">
              Station Posters, Platform Strips &amp; LED Boards
            </h1>
          </div>

          <div class="studio-actions">
            <button
              type="button"
              id="studio-download-svg"
              onClick={handleDownloadSvg}
              class="soft-chip studio-download-btn"
            >
              Download SVG
            </button>
            <button
              type="button"
              id="studio-print-pdf"
              onClick={handlePrintPdf}
              class="studio-print-btn"
            >
              Print / Save PDF →
            </button>
          </div>
        </div>

        {/* 5 Template Tabs */}
        <div
          class="studio-tabs"
          role="tablist"
          aria-label="Signage template type"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-tab={t.id}
                onClick={() => handleTabChange(t.id)}
                class={`studio-tab-btn${active ? ' is-active' : ''}`}
              >
                <div class="studio-tab-title">{t.title}</div>
                <div class="studio-tab-sub">{t.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Controls Grid */}
        <div class="studio-controls-row">
          <label class="studio-select-label">
            <span>STATION OR PRESET</span>
            <select
              aria-label="Station or Preset"
              value={presetKey}
              onChange={(e) =>
                void selectStationPreset((e.target as HTMLSelectElement).value)
              }
              class="studio-select"
            >
              {customPayload && (
                <option value="custom">Custom: {customPayload.title}</option>
              )}
              <optgroup label="Featured Multi-Service Hubs">
                <option value="millbrae">Millbrae (BART + Caltrain)</option>
                <option value="san-jose-diridon">
                  San Jose Diridon (Caltrain + VTA + Amtrak)
                </option>
                <option value="ny-moynihan">
                  New York Penn Station (Amtrak + LIRR + NJT + Subway)
                </option>
                <option value="grand-central">
                  Grand Central Terminal (Metro-North + LIRR + Subway)
                </option>
                <option value="chicago-union">
                  Chicago Union Station (Amtrak + Metra)
                </option>
                <option value="clark-lake">
                  Chicago Clark/Lake (CTA 'L' Loop Hub)
                </option>
                <option value="shin-osaka">
                  Shin-Osaka (Shinkansen + JR + Metro)
                </option>
                <option value="caltrainMainline">
                  Caltrain Mainline Strip (SF ↔ Gilroy)
                </option>
              </optgroup>
              <optgroup
                label={`All Indexed Stations (${stationOptions.length})`}
              >
                {stationOptions.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name} — {st.location}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          <label class="studio-select-label">
            <span>PHYSICAL PAPER SIZE</span>
            <select
              aria-label="Physical paper size"
              value={effectivePaper}
              onChange={(e) =>
                setPaper((e.target as HTMLSelectElement).value as StudioPaperId)
              }
              class="studio-select"
            >
              {paperOptions.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.label}
                </option>
              ))}
            </select>
          </label>

          <div class="studio-toggles">
            <label class="studio-checkbox-label">
              <input
                type="checkbox"
                checked={condense}
                onChange={(e) =>
                  setCondense((e.target as HTMLInputElement).checked)
                }
              />
              <span>Condense equal WD = WE to DAILY</span>
            </label>

            {tab === '03' && (
              <label class="studio-checkbox-label">
                <input
                  type="checkbox"
                  checked={strip6Up}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    setStrip6Up(checked);
                    setPaper((prev) => defaultPaperForTab('03', prev, checked));
                  }}
                />
                <span>6-Up Cut Sheet (A4 / Letter)</span>
              </label>
            )}
          </div>
        </div>

        <div class="mono studio-meta-bar">
          <span>
            Active sheet:{' '}
            <strong>
              {PAPER_SPECS[effectivePaper].cssWidth} ×{' '}
              {PAPER_SPECS[effectivePaper].cssHeight}
            </strong>
            {' · '}Screen fit scale: <strong>{Math.round(scale * 100)}%</strong>{' '}
            (prints at exact 100%)
          </span>
          {loadingPreset && (
            <span class="studio-loading-msg">Loading station snapshot…</span>
          )}
          {loadError && <span class="studio-error-msg">{loadError}</span>}
        </div>
      </section>

      {/* Scaled Physical Preview Stage */}
      <section class="studio-stage" ref={stageRef}>
        <div
          ref={zoomShellRef}
          class={`studio-zoom-shell${scale < 1 ? ' is-scaled' : ''}`}
        >
          <div ref={zoomBoxRef} class="studio-zoom-box">
            <div class="print-sheet" data-paper={effectivePaper} data-tab={tab}>
              {/* ==================== TAB 01A & 01B: PORTRAIT STATION POSTERS ==================== */}
              {(tab === '01A' || tab === '01B') && (
                <>
                  <div class="studio-poster-head">
                    <div class="studio-poster-brand">
                      <span
                        dangerouslySetInnerHTML={{__html: sheetHeaderLogo}}
                      />
                      <div>
                        <div class="mono studio-poster-kicker">
                          {tab === '01B'
                            ? 'WAITGRADE · PLATFORM & TRACK GUIDE'
                            : 'WAITGRADE · STATION SERVICE GUIDE'}
                        </div>
                        <div class="studio-poster-title">{station.name}</div>
                      </div>
                    </div>
                    <div class="studio-poster-loc">{station.location}</div>
                  </div>

                  <div class="studio-poster-body">
                    {activePortraitGroups.map((grp) => (
                      <div key={grp.groupLabel}>
                        <div class="studio-group-head">
                          <span
                            dangerouslySetInnerHTML={{
                              __html: modePillHtml(grp.mode),
                            }}
                          />
                          <span class="mono studio-group-label">
                            {grp.groupLabel}
                          </span>
                        </div>
                        <div class="studio-group-rows">
                          {grp.rows
                            .slice(
                              0,
                              maxRowsPerPosterGroup(
                                activePortraitGroups.length,
                              ),
                            )
                            .map((row) => (
                              <div
                                key={`${grp.groupLabel}-${row.destSlug}-${row.operator}`}
                                class="studio-poster-row"
                              >
                                <div class="studio-poster-row-left">
                                  <div class="studio-poster-dest">
                                    {row.destName}
                                  </div>
                                  <div class="mono studio-poster-meta">
                                    {row.operator}
                                    {row.routeLabel
                                      ? ` · ${row.routeLabel}`
                                      : ''}{' '}
                                    · {fmtDur(row.durMin)} (
                                    {fmtKm(row.distanceKm)}, {row.tier})
                                  </div>
                                </div>
                                <div class="studio-poster-row-right">
                                  <span class="mono studio-poster-wait">
                                    {row.wdHEff !== null
                                      ? `WD ~${Math.round(row.wdHEff)}m`
                                      : 'WD —'}{' '}
                                    ·{' '}
                                    {row.weHEff !== null
                                      ? `WE ~${Math.round(row.weHEff)}m`
                                      : 'WE —'}
                                  </span>
                                  <span
                                    dangerouslySetInnerHTML={{
                                      __html: renderBadgeHtml({
                                        wd: row.wdGrade,
                                        we: row.weGrade,
                                        size: 'standard',
                                        lockup: 'right',
                                        condense,
                                        width: 'fixed',
                                      }),
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div
                    class="studio-sheet-foot"
                    dangerouslySetInnerHTML={{
                      __html: riderFooterHtml(false, sampleDateNote),
                    }}
                  />
                </>
              )}

              {/* ==================== TAB 02: LANDSCAPE STATION BOARD ==================== */}
              {tab === '02' && (
                <>
                  <div class="studio-board-head">
                    <div class="studio-board-brand">
                      <span
                        dangerouslySetInnerHTML={{
                          __html: waitgradeLogoSvg(46, {darkBg: true}),
                        }}
                      />
                      <div>
                        <div class="mono studio-board-kicker">
                          WAITGRADE · STATION-WIDE CONVENIENCE BOARD
                        </div>
                        <div class="studio-board-title">{station.name}</div>
                      </div>
                    </div>
                    <div class="studio-board-loc">{station.location}</div>
                  </div>

                  <div class="studio-board-body">
                    {/* Best by tier */}
                    <div class="studio-board-tiers">
                      {(
                        [
                          'Urban',
                          'Regional',
                          'Inter-City',
                          'Long-Distance',
                        ] as DistanceTier[]
                      ).map((tier) => {
                        const win = station.bestByTier[tier];
                        return (
                          <div key={tier} class="studio-board-tier-card">
                            <div class="studio-min0">
                              <div class="mono studio-board-tier-kicker">
                                {tier.toUpperCase()} ({TIER_DESCS[tier]})
                              </div>
                              {win ? (
                                <>
                                  <div class="studio-board-tier-dest">
                                    {win.destination}
                                  </div>
                                  <div class="mono studio-board-tier-route">
                                    {win.route}
                                  </div>
                                </>
                              ) : (
                                <div class="studio-board-tier-empty">
                                  No corridors in tier
                                </div>
                              )}
                            </div>
                            {win && (
                              <span
                                dangerouslySetInnerHTML={{
                                  __html: renderBadgeHtml({
                                    wd: win.wdGrade,
                                    we: win.weGrade,
                                    size: 'compact',
                                    lockup: 'right',
                                    condense,
                                    width: 'fixed',
                                  }),
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Two-column destination grid */}
                    <div class="studio-board-grid">
                      {station.destinations.slice(0, 12).map((row) => (
                        <div
                          key={`${row.destSlug}-${row.operator}`}
                          class="studio-board-dest-card"
                        >
                          <div class="studio-min0">
                            <div class="studio-board-dest-top">
                              <span
                                dangerouslySetInnerHTML={{
                                  __html: modePillHtml(row.mode),
                                }}
                              />
                              <span class="studio-board-dest-name">
                                {row.destName}
                              </span>
                            </div>
                            <div class="mono studio-board-dest-meta">
                              {row.operator} · {fmtDur(row.durMin)} ·{' '}
                              {fmtKm(row.distanceKm)} ({row.tier})
                            </div>
                          </div>
                          <div class="studio-poster-row-right">
                            <span class="mono studio-board-wait">
                              {row.wdHEff !== null
                                ? `WD ~${Math.round(row.wdHEff)}m`
                                : 'WD —'}{' '}
                              ·{' '}
                              {row.weHEff !== null
                                ? `WE ~${Math.round(row.weHEff)}m`
                                : 'WE —'}
                            </span>
                            <span
                              dangerouslySetInnerHTML={{
                                __html: renderBadgeHtml({
                                  wd: row.wdGrade,
                                  we: row.weGrade,
                                  size: 'standard',
                                  lockup: 'right',
                                  condense,
                                  width: 'fixed',
                                }),
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Embedded Corridor Strip */}
                    <div class="studio-board-strip-box">
                      <div class="mono studio-board-strip-title">
                        {activeLineStrip
                          ? activeLineStrip.name.toUpperCase()
                          : `${station.name.toUpperCase()} CORRIDOR OVERVIEW`}
                      </div>
                      <div
                        dangerouslySetInnerHTML={{__html: sheetTimelineSvg}}
                      />
                    </div>
                  </div>

                  <div
                    class="studio-sheet-foot"
                    dangerouslySetInnerHTML={{
                      __html: riderFooterHtml(true, sampleDateNote),
                    }}
                  />
                </>
              )}

              {/* ==================== TAB 03: SLIM PLATFORM STRIP / 6-UP SHEET ==================== */}
              {tab === '03' && !strip6Up && (
                <div class="studio-strip-wrap">
                  <div class="studio-strip-brand">
                    <span
                      dangerouslySetInnerHTML={{
                        __html: waitgradeLogoSvg(44, {darkBg: true}),
                      }}
                    />
                    <div class="studio-min0">
                      <div class="mono studio-strip-kicker">
                        CORRIDOR FREQUENCY STRIP
                      </div>
                      <div class="studio-strip-agency">
                        {activeLineStrip
                          ? activeLineStrip.agencyName
                          : station.name}
                      </div>
                      <div class="mono studio-strip-sub">
                        {activeLineStrip
                          ? activeLineStrip.name
                          : station.location}
                      </div>
                    </div>
                  </div>
                  <div class="studio-strip-chart">
                    <div
                      class="studio-full-w"
                      dangerouslySetInnerHTML={{__html: slimStripSvg}}
                    />
                  </div>
                </div>
              )}

              {tab === '03' && strip6Up && (
                <div class="studio-sixup-wrap">
                  <div class="studio-sixup-head">
                    <span class="mono studio-sixup-title">
                      WAITGRADE · 6-UP PLATFORM STRIP CUT SHEET (
                      {station.name.toUpperCase()})
                    </span>
                    <span class="mono studio-sixup-guide">
                      Cut along dashed guide lines
                    </span>
                  </div>
                  {[0, 1, 2, 3, 4, 5].map((copyIdx) => (
                    <div key={copyIdx} class="studio-sixup-cell">
                      <div class="studio-sixup-brand">
                        <span dangerouslySetInnerHTML={{__html: slimLogo}} />
                        <div class="studio-min0">
                          <div class="mono studio-sixup-kicker">WAITGRADE</div>
                          <div class="studio-sixup-agency">
                            {activeLineStrip
                              ? activeLineStrip.agencyName
                              : station.name}
                          </div>
                        </div>
                      </div>
                      <div class="studio-sixup-chart">
                        <div
                          class="studio-full-w"
                          dangerouslySetInnerHTML={{
                            __html: timelineSvg(tlStops, {
                              width: 760,
                              slim: true,
                              condenseEqual: condense,
                              uid: `sixup_${copyIdx}`,
                            }),
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* ==================== TAB 04: DARK LED & AGENCY COLOR INTEROP ==================== */}
              {tab === '04' && (
                <>
                  <div class="studio-led-body">
                    {/* Dark LED Departure Board */}
                    <div class="studio-led-panel">
                      <div class="studio-led-head">
                        <div class="studio-led-brand">
                          <span
                            dangerouslySetInnerHTML={{__html: sheetHeaderLogo}}
                          />
                          <div>
                            <div class="mono studio-led-kicker">
                              DARK OLED / LED CONCOURSE DISPLAY
                            </div>
                            <div class="studio-led-title">
                              {station.name} Departures
                            </div>
                          </div>
                        </div>
                        <span class="mono studio-led-keyline">
                          1.5px white protective keyline
                        </span>
                      </div>

                      {station.destinations.slice(0, 6).map((row) => (
                        <div
                          key={`led-${row.destSlug}-${row.operator}`}
                          class="studio-led-row"
                        >
                          <div>
                            <div class="studio-led-dest">{row.destName}</div>
                            <div class="mono studio-led-meta">
                              {row.operator} · {fmtDur(row.durMin)} ·{' '}
                              {fmtKm(row.distanceKm)}
                            </div>
                          </div>
                          <span
                            dangerouslySetInnerHTML={{
                              __html: renderBadgeHtml({
                                wd: row.wdGrade,
                                we: row.weGrade,
                                size: 'standard',
                                lockup: 'right',
                                surface: 'dark',
                                condense,
                                width: 'fixed',
                              }),
                            }}
                          />
                        </div>
                      ))}
                    </div>

                    {/* Agency Brand Color Drop-Ins */}
                    <div>
                      <div class="studio-dropins-title">
                        Agency Brand-Color Wayfinding Drop-Ins
                      </div>
                      <div class="studio-dropins-grid">
                        {[
                          {
                            swatch: 'ttc-red',
                            name: 'Red Line / TTC Style Header',
                            wd: 'A',
                            we: 'B',
                          },
                          {
                            swatch: 'green',
                            name: 'Green Corridor Banner',
                            wd: 'B',
                            we: 'C',
                          },
                          {
                            swatch: 'amber',
                            name: 'Amber Express Timetable',
                            wd: 'A',
                            we: 'A',
                          },
                          {
                            swatch: 'commuter-blue',
                            name: 'Commuter Blue Signboard',
                            wd: 'C',
                            we: 'D',
                          },
                        ].map((sw) => (
                          <div
                            key={sw.name}
                            class="studio-dropin-card"
                            data-led-swatch={sw.swatch}
                          >
                            <div>
                              <div class="studio-dropin-name">{sw.name}</div>
                              <div class="mono studio-dropin-note">
                                Protected by 1.5px keyline
                              </div>
                            </div>
                            <span
                              dangerouslySetInnerHTML={{
                                __html: renderBadgeHtml({
                                  wd: sw.wd,
                                  we: sw.we,
                                  size: 'compact',
                                  lockup: 'right',
                                  condense,
                                  width: 'fixed',
                                }),
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div
                    class="studio-sheet-foot"
                    dangerouslySetInnerHTML={{
                      __html: riderFooterHtml(true, 'LED & Brand Interop'),
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

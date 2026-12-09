import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type {
  CustomStudioPayload,
  DistanceTier,
  LineStripSnapshot,
  StationHubSnapshot,
  StudioBundle,
} from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { riderFooterHtml } from "../design-system/footer.js";
import { modePillHtml } from "../design-system/icons.js";
import { waitgradeLogoSvg } from "../design-system/logo.js";
import {
  PAPER_SPECS,
  groupDestinationsForServiceView,
  groupDestinationsForTrackView,
  maxRowsPerPosterGroup,
  renderPosterSvg,
  type StudioPaperId,
  type StudioTabId,
} from "../design-system/studio-svg.js";
import { timelineSvg, type TimelineStopInput } from "../design-system/timeline.js";
import { fmtDur, fmtKm } from "../design-system/tokens.js";

export interface StudioAppProps {
  bundle: StudioBundle;
  allStations: Array<{ slug: string; name: string; location: string }>;
}

const CUSTOM_STORAGE_KEY = "waitgrade:custom-studio:v1";

const PAPER_PX: Record<StudioPaperId, { w: number; h: number }> = {
  a4: { w: (210 * 96) / 25.4, h: (297 * 96) / 25.4 },
  letter: { w: 8.5 * 96, h: 11 * 96 },
  a3: { w: (420 * 96) / 25.4, h: (297 * 96) / 25.4 },
  tabloid: { w: 17 * 96, h: 11 * 96 },
  "strip-mm": { w: (900 * 96) / 25.4, h: (84 * 96) / 25.4 },
  "strip-in": { w: 36 * 96, h: 3.25 * 96 },
};

const TIER_DESCS: Record<DistanceTier, string> = {
  Urban: "< 20 km",
  Regional: "20–100 km",
  "Inter-City": "100–550 km",
  "Long-Distance": "> 550 km",
};

const TABS: Array<{ id: StudioTabId; title: string; subtitle: string; defaultPaper: StudioPaperId }> = [
  { id: "01A", title: "01A · Per-Service Poster", subtitle: "Grouped by operator", defaultPaper: "a4" },
  { id: "01B", title: "01B · Per-Track Poster", subtitle: "Grouped by platform/tier", defaultPaper: "a4" },
  { id: "02", title: "02 · Station Board", subtitle: "A3 / Tabloid landscape", defaultPaper: "a3" },
  { id: "03", title: "03 · Slim Strips", subtitle: "Single strip or 6-up sheet", defaultPaper: "strip-mm" },
  { id: "04", title: "04 · Dark LED & Color", subtitle: "PID & brand interop", defaultPaper: "a4" },
];

function defaultPaperForTab(tabId: StudioTabId, currentPaper: StudioPaperId, strip6Up: boolean): StudioPaperId {
  const isMetric = currentPaper === "a4" || currentPaper === "a3" || currentPaper === "strip-mm";
  if (tabId === "01A" || tabId === "01B" || tabId === "04") {
    return isMetric ? "a4" : "letter";
  }
  if (tabId === "02") {
    return isMetric ? "a3" : "tabloid";
  }
  if (tabId === "03") {
    if (strip6Up) return isMetric ? "a4" : "letter";
    return isMetric ? "strip-mm" : "strip-in";
  }
  return "a4";
}

function updateDynamicPageRule(paperId: StudioPaperId): void {
  if (typeof document === "undefined") return;
  const spec = PAPER_SPECS[paperId];
  let styleEl = document.getElementById("wg-dynamic-page-rule") as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "wg-dynamic-page-rule";
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@page { size: ${spec.cssWidth} ${spec.cssHeight}; margin: 0; }`;
}

export default function StudioApp({ bundle, allStations }: StudioAppProps) {
  const [tab, setTab] = useState<StudioTabId>("01A");
  const [paper, setPaper] = useState<StudioPaperId>("a4");
  const [strip6Up, setStrip6Up] = useState<boolean>(false);
  const [condense, setCondense] = useState<boolean>(true);
  const [presetKey, setPresetKey] = useState<string>("millbrae");
  const [station, setStation] = useState<StationHubSnapshot>(bundle.presets.millbrae);
  const [stationOptions, setStationOptions] = useState(allStations);
  const [customPayload, setCustomPayload] = useState<CustomStudioPayload | null>(null);
  const [loadingPreset, setLoadingPreset] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>("");
  const [scale, setScale] = useState<number>(1);

  const stageRef = useRef<HTMLDivElement>(null);

  const effectivePaper: StudioPaperId = useMemo(() => {
    if (tab === "03" && strip6Up) {
      return paper === "strip-in" || paper === "letter" || paper === "tabloid" ? "letter" : "a4";
    }
    return paper;
  }, [tab, paper, strip6Up]);

  const activeLineStrip: LineStripSnapshot | undefined = useMemo(() => {
    if (customPayload?.lineStrip && presetKey === "custom") {
      return customPayload.lineStrip;
    }
    if (
      presetKey === "caltrainMainline" ||
      station.slug === "millbrae" ||
      station.slug === "san-jose-diridon" ||
      station.slug === "san-francisco-4th-king" ||
      station.slug === "palo-alto" ||
      station.slug === "sunnyvale"
    ) {
      return bundle.presets.caltrainMainline;
    }
    return undefined;
  }, [bundle.presets.caltrainMainline, customPayload, presetKey, station.slug]);

  const selectStationPreset = async (key: string) => {
    setLoadError("");
    if (key === "custom" && customPayload) {
      setPresetKey("custom");
      setStation(customPayload.station);
      return;
    }
    if (key === "millbrae") {
      setPresetKey("millbrae");
      setStation(bundle.presets.millbrae);
      return;
    }
    if (key === "san-jose-diridon" || key === "sanJoseDiridon") {
      setPresetKey("san-jose-diridon");
      setStation(bundle.presets.sanJoseDiridon);
      return;
    }
    if (key === "shin-osaka" || key === "shinOsaka") {
      setPresetKey("shin-osaka");
      setStation(bundle.presets.shinOsaka);
      return;
    }
    if (key === "caltrainMainline") {
      setPresetKey("caltrainMainline");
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
      setLoadError(err instanceof Error ? err.message : "Failed to load station");
    } finally {
      setLoadingPreset(false);
    }
  };

  // Sync URL params (?tab=..., ?preset=..., ?source=custom) on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tParam = params.get("tab")?.toUpperCase();
    const pParam = params.get("preset");
    const sourceParam = params.get("source");
    const strip6Param = params.get("sixup");

    const next6Up = strip6Param === "1";
    if (next6Up) setStrip6Up(true);

    let nextTab: StudioTabId = "01A";
    if (tParam === "01A" || tParam === "01B" || tParam === "02" || tParam === "03" || tParam === "04") {
      nextTab = tParam;
      setTab(nextTab);
      setPaper(defaultPaperForTab(nextTab, "a4", next6Up));
    }

    if (sourceParam === "custom") {
      try {
        const raw = window.localStorage.getItem(CUSTOM_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as CustomStudioPayload;
          if (parsed && parsed.station) {
            setCustomPayload(parsed);
            setPresetKey("custom");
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
    if (typeof window === "undefined") return;
    let active = true;
    fetch("/data/v1/index.json")
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{ stations?: Array<{ slug: string; name: string; location: string }> }>)
          : null,
      )
      .then((payload) => {
        if (!active || !payload?.stations?.length) return;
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
    if (!el || typeof ResizeObserver === "undefined") return;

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
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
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

  const sampleDateNote = useMemo(() => {
    const entries = Object.entries(station.sampleDates).map(([k, v]) => `${k} ${v}`);
    return entries.slice(0, 3).join(" · ");
  }, [station.sampleDates]);

  const serviceGroups = useMemo(() => groupDestinationsForServiceView(station), [station]);
  const trackGroups = useMemo(() => groupDestinationsForTrackView(station), [station]);
  const activePortraitGroups = tab === "01A" ? serviceGroups : trackGroups;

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

  const paperOptions: Array<{ id: StudioPaperId; label: string }> =
    tab === "02"
      ? [
          { id: "a3", label: "A3 Landscape (420 × 297 mm)" },
          { id: "tabloid", label: "US Tabloid (17 × 11 in)" },
        ]
      : tab === "03" && !strip6Up
        ? [
            { id: "strip-mm", label: "Metric Strip (900 × 84 mm)" },
            { id: "strip-in", label: "US Strip (36 × 3.25 in)" },
          ]
        : [
            { id: "a4", label: "A4 Portrait (210 × 297 mm)" },
            { id: "letter", label: "US Letter (8.5 × 11 in)" },
          ];

  const sheetHeaderLogo = waitgradeLogoSvg(38, { darkBg: true });
  const slimLogo = waitgradeLogoSvg(28, { darkBg: true });
  const sheetTimelineSvg = timelineSvg(tlStops, {
    width: effectivePaper === "tabloid" ? 1500 : 1460,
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
    <div class="studio-shell" style="display:flex; flex-direction:column; gap:18px;">
      {/* Studio Control Toolbar (hidden on print) */}
      <section class="web-card no-print" style="padding:16px 18px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
          <div>
            <div class="mono" style="font-size:11px; font-weight:800; color:#005EA5; letter-spacing:0.6px; margin-bottom:3px;">
              PRINT SIGNAGE STUDIO · PHYSICAL @PAGE &amp; VECTOR SVG
            </div>
            <h1 style="font-size:clamp(22px, 3.5vw, 28px); font-weight:800; letter-spacing:-0.4px; color:#0B0D10;">
              Station Posters, Platform Strips &amp; LED Boards
            </h1>
          </div>

          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <button
              type="button"
              id="studio-download-svg"
              onClick={handleDownloadSvg}
              class="soft-chip"
              style="padding:9px 15px; font-size:13px; font-weight:700; cursor:pointer; background:#FFFFFF; border:1.5px solid #0B0D10; color:#0B0D10;"
            >
              Download SVG
            </button>
            <button
              type="button"
              id="studio-print-pdf"
              onClick={handlePrintPdf}
              style="padding:9px 16px; border-radius:999px; border:1.5px solid #0B0D10; background:#0B0D10; color:#FFFFFF; font-size:13px; font-weight:800; cursor:pointer;"
            >
              Print / Save PDF →
            </button>
          </div>
        </div>

        {/* 5 Template Tabs */}
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px;" role="tablist" aria-label="Signage template type">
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
                style={`padding:8px 13px; border-radius:8px; border:1.5px solid ${active ? "#0B0D10" : "#CBD5E1"}; background:${active ? "#0B0D10" : "#F8FAFC"}; color:${active ? "#FFFFFF" : "#0B0D10"}; cursor:pointer; text-align:left;`}
              >
                <div style="font-size:12.5px; font-weight:800;">{t.title}</div>
                <div style={`font-size:10.5px; color:${active ? "#CBD5E1" : "#64748B"};`}>{t.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Controls Grid */}
        <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:center; padding-top:12px; border-top:1px solid #E2E8F0;">
          <label style="display:flex; flex-direction:column; gap:4px; font-size:11.5px; font-weight:700; color:#475569; min-width:210px; flex:1;">
            <span>STATION OR PRESET</span>
            <select
              aria-label="Station or Preset"
              value={presetKey}
              onChange={(e) => void selectStationPreset((e.target as HTMLSelectElement).value)}
              style="padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; background:#FFFFFF; color:#0B0D10; font-size:13px; font-weight:600;"
            >
              {customPayload && <option value="custom">Custom: {customPayload.title}</option>}
              <optgroup label="Featured Multi-Service Hubs">
                <option value="millbrae">Millbrae (BART + Caltrain)</option>
                <option value="san-jose-diridon">San Jose Diridon (Caltrain + VTA + Amtrak)</option>
                <option value="ny-moynihan">New York Penn Station (Amtrak + LIRR + NJT + Subway)</option>
                <option value="grand-central">Grand Central Terminal (Metro-North + LIRR + Subway)</option>
                <option value="chicago-union">Chicago Union Station (Amtrak + Metra)</option>
                <option value="clark-lake">Chicago Clark/Lake (CTA 'L' Loop Hub)</option>
                <option value="shin-osaka">Shin-Osaka (Shinkansen + JR + Metro)</option>
                <option value="caltrainMainline">Caltrain Mainline Strip (SF ↔ Gilroy)</option>
              </optgroup>
              <optgroup label={`All Indexed Stations (${stationOptions.length})`}>
                {stationOptions.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name} — {st.location}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          <label style="display:flex; flex-direction:column; gap:4px; font-size:11.5px; font-weight:700; color:#475569; min-width:210px; flex:1;">
            <span>PHYSICAL PAPER SIZE</span>
            <select
              aria-label="Physical paper size"
              value={effectivePaper}
              onChange={(e) => setPaper((e.target as HTMLSelectElement).value as StudioPaperId)}
              style="padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; background:#FFFFFF; color:#0B0D10; font-size:13px; font-weight:600;"
            >
              {paperOptions.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.label}
                </option>
              ))}
            </select>
          </label>

          <div style="display:flex; flex-wrap:wrap; gap:14px; align-items:center; padding-top:14px;">
            <label style="display:inline-flex; align-items:center; gap:6px; font-size:12.5px; font-weight:600; color:#0B0D10; cursor:pointer;">
              <input
                type="checkbox"
                checked={condense}
                onChange={(e) => setCondense((e.target as HTMLInputElement).checked)}
              />
              <span>Condense equal WD = WE to DAILY</span>
            </label>

            {tab === "03" && (
              <label style="display:inline-flex; align-items:center; gap:6px; font-size:12.5px; font-weight:600; color:#0B0D10; cursor:pointer;">
                <input
                  type="checkbox"
                  checked={strip6Up}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    setStrip6Up(checked);
                    setPaper((prev) => defaultPaperForTab("03", prev, checked));
                  }}
                />
                <span>6-Up Cut Sheet (A4 / Letter)</span>
              </label>
            )}
          </div>
        </div>

        <div class="mono" style="margin-top:10px; font-size:11px; color:#64748B; display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <span>
            Active sheet: <strong>{PAPER_SPECS[effectivePaper].cssWidth} × {PAPER_SPECS[effectivePaper].cssHeight}</strong>
            {" · "}Screen fit scale: <strong>{Math.round(scale * 100)}%</strong> (prints at exact 100%)
          </span>
          {loadingPreset && <span style="color:#005EA5;">Loading station snapshot…</span>}
          {loadError && <span style="color:#C41E22;">{loadError}</span>}
        </div>
      </section>

      {/* Scaled Physical Preview Stage */}
      <section class="studio-stage" ref={stageRef}>
        <div
          class="studio-zoom-shell"
          style={scale < 1 ? { height: `${scaledHeightPx}px` } : undefined}
        >
          <div
            class="studio-zoom-box"
            style={`--studio-scale: ${scale};`}
          >
            <div class="print-sheet" data-paper={effectivePaper} data-tab={tab}>
              {/* ==================== TAB 01A & 01B: PORTRAIT STATION POSTERS ==================== */}
              {(tab === "01A" || tab === "01B") && (
                <>
                  <div style="background:#0B0D10; color:#FFFFFF; padding:18px 26px 16px; border-bottom:4px solid #E5A000; display:flex; justify-content:space-between; align-items:center; gap:16px;">
                    <div style="display:flex; align-items:center; gap:14px;">
                      <span dangerouslySetInnerHTML={{ __html: sheetHeaderLogo }} />
                      <div>
                        <div class="mono" style="font-size:10px; font-weight:800; color:#E5A000; letter-spacing:1.1px;">
                          {tab === "01B" ? "WAITGRADE · PLATFORM & TRACK GUIDE" : "WAITGRADE · STATION SERVICE GUIDE"}
                        </div>
                        <div style="font-size:26px; font-weight:800; line-height:1.1; letter-spacing:-0.4px;">
                          {station.name}
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right; font-size:11.5px; color:#CBD5E1; font-weight:600; max-width:250px;">
                      {station.location}
                    </div>
                  </div>

                  <div style="padding:18px 26px; flex:1; display:flex; flex-direction:column; gap:14px; overflow:hidden;">
                    {activePortraitGroups.map((grp) => (
                      <div key={grp.groupLabel}>
                        <div style="display:flex; align-items:center; gap:8px; padding:5px 10px; background:#F1F5F9; border:1px solid #CBD5E1; border-radius:4px; margin-bottom:6px;">
                          <span dangerouslySetInnerHTML={{ __html: modePillHtml(grp.mode) }} />
                          <span class="mono" style="font-size:10.5px; font-weight:800; color:#0B0D10;">
                            {grp.groupLabel}
                          </span>
                        </div>
                        <div style="display:flex; flex-direction:column;">
                          {grp.rows.slice(0, maxRowsPerPosterGroup(activePortraitGroups.length)).map((row) => (
                            <div
                              key={`${grp.groupLabel}-${row.destSlug}-${row.operator}`}
                              style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:7px 4px; border-bottom:1px solid #E2E8F0;"
                            >
                              <div style="min-width:0; flex:1;">
                                <div style="font-size:14px; font-weight:800; color:#0B0D10; line-height:1.2;">
                                  {row.destName}
                                </div>
                                <div class="mono" style="font-size:10px; color:#475569; margin-top:2px;">
                                  {row.operator}
                                  {row.routeLabel ? ` · ${row.routeLabel}` : ""} · {fmtDur(row.durMin)} ({fmtKm(row.distanceKm)}, {row.tier})
                                </div>
                              </div>
                              <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
                                <span class="mono" style="font-size:10.5px; font-weight:700; color:#334155;">
                                  {row.wdHEff !== null ? `WD ~${Math.round(row.wdHEff)}m` : "WD —"} ·{" "}
                                  {row.weHEff !== null ? `WE ~${Math.round(row.weHEff)}m` : "WE —"}
                                </span>
                                <span
                                  dangerouslySetInnerHTML={{
                                    __html: renderBadgeHtml({
                                      wd: row.wdGrade,
                                      we: row.weGrade,
                                      size: "standard",
                                      lockup: "right",
                                      condense,
                                      width: "fixed",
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

                  <div style="margin-top:auto;" dangerouslySetInnerHTML={{ __html: riderFooterHtml(false, sampleDateNote) }} />
                </>
              )}

              {/* ==================== TAB 02: LANDSCAPE STATION BOARD ==================== */}
              {tab === "02" && (
                <>
                  <div style="background:#0B0D10; color:#FFFFFF; padding:22px 34px 18px; border-bottom:5px solid #E5A000; display:flex; justify-content:space-between; align-items:center; gap:20px;">
                    <div style="display:flex; align-items:center; gap:16px;">
                      <span dangerouslySetInnerHTML={{ __html: waitgradeLogoSvg(46, { darkBg: true }) }} />
                      <div>
                        <div class="mono" style="font-size:11.5px; font-weight:800; color:#E5A000; letter-spacing:1.3px;">
                          WAITGRADE · STATION-WIDE CONVENIENCE BOARD
                        </div>
                        <div style="font-size:34px; font-weight:800; line-height:1.1; letter-spacing:-0.6px;">
                          {station.name}
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right; font-size:14px; color:#CBD5E1; font-weight:600;">
                      {station.location}
                    </div>
                  </div>

                  <div style="padding:20px 34px; flex:1; display:flex; flex-direction:column; gap:18px; overflow:hidden;">
                    {/* Best by tier */}
                    <div style="display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:12px;">
                      {(["Urban", "Regional", "Inter-City", "Long-Distance"] as DistanceTier[]).map((tier) => {
                        const win = station.bestByTier[tier];
                        return (
                          <div
                            key={tier}
                            style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:8px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; gap:10px;"
                          >
                            <div style="min-width:0;">
                              <div class="mono" style="font-size:10px; font-weight:800; color:#475569;">
                                {tier.toUpperCase()} ({TIER_DESCS[tier]})
                              </div>
                              {win ? (
                                <>
                                  <div style="font-size:14.5px; font-weight:800; color:#0B0D10; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                                    {win.destination}
                                  </div>
                                  <div class="mono" style="font-size:10px; color:#64748B;">
                                    {win.route}
                                  </div>
                                </>
                              ) : (
                                <div style="font-size:12px; color:#94A3B8; margin-top:4px;">No corridors in tier</div>
                              )}
                            </div>
                            {win && (
                              <span
                                dangerouslySetInnerHTML={{
                                  __html: renderBadgeHtml({
                                    wd: win.wdGrade,
                                    we: win.weGrade,
                                    size: "compact",
                                    lockup: "right",
                                    condense,
                                    width: "fixed",
                                  }),
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Two-column destination grid */}
                    <div style="display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px 24px; flex:1; align-content:start;">
                      {station.destinations.slice(0, 12).map((row) => (
                        <div
                          key={`${row.destSlug}-${row.operator}`}
                          style="background:#FFFFFF; border:1px solid #CBD5E1; border-radius:6px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; gap:12px;"
                        >
                          <div style="min-width:0;">
                            <div style="display:flex; align-items:center; gap:8px;">
                              <span dangerouslySetInnerHTML={{ __html: modePillHtml(row.mode) }} />
                              <span style="font-size:15px; font-weight:800; color:#0B0D10;">{row.destName}</span>
                            </div>
                            <div class="mono" style="font-size:10.5px; color:#475569; margin-top:3px;">
                              {row.operator} · {fmtDur(row.durMin)} · {fmtKm(row.distanceKm)} ({row.tier})
                            </div>
                          </div>
                          <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
                            <span class="mono" style="font-size:11px; font-weight:700; color:#334155;">
                              {row.wdHEff !== null ? `WD ~${Math.round(row.wdHEff)}m` : "WD —"} ·{" "}
                              {row.weHEff !== null ? `WE ~${Math.round(row.weHEff)}m` : "WE —"}
                            </span>
                            <span
                              dangerouslySetInnerHTML={{
                                __html: renderBadgeHtml({
                                  wd: row.wdGrade,
                                  we: row.weGrade,
                                  size: "standard",
                                  lockup: "right",
                                  condense,
                                  width: "fixed",
                                }),
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Embedded Corridor Strip */}
                    <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:8px; padding:10px 14px;">
                      <div class="mono" style="font-size:10.5px; font-weight:800; color:#0B0D10; margin-bottom:4px;">
                        {activeLineStrip ? activeLineStrip.name.toUpperCase() : `${station.name.toUpperCase()} CORRIDOR OVERVIEW`}
                      </div>
                      <div dangerouslySetInnerHTML={{ __html: sheetTimelineSvg }} />
                    </div>
                  </div>

                  <div style="margin-top:auto;" dangerouslySetInnerHTML={{ __html: riderFooterHtml(true, sampleDateNote) }} />
                </>
              )}

              {/* ==================== TAB 03: SLIM PLATFORM STRIP / 6-UP SHEET ==================== */}
              {tab === "03" && !strip6Up && (
                <div style="display:flex; height:100%; width:100%; align-items:stretch;">
                  <div style="width:26%; background:#0B0D10; color:#FFFFFF; border-right:5px solid #E5A000; padding:0 24px; display:flex; align-items:center; gap:16px; flex-shrink:0;">
                    <span dangerouslySetInnerHTML={{ __html: waitgradeLogoSvg(44, { darkBg: true }) }} />
                    <div style="min-width:0;">
                      <div class="mono" style="font-size:11px; font-weight:800; color:#E5A000; letter-spacing:1px;">
                        CORRIDOR FREQUENCY STRIP
                      </div>
                      <div style="font-size:24px; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                        {activeLineStrip ? activeLineStrip.agencyName : station.name}
                      </div>
                      <div class="mono" style="font-size:11px; color:#CBD5E1;">
                        {activeLineStrip ? activeLineStrip.name : station.location}
                      </div>
                    </div>
                  </div>
                  <div style="flex:1; background:#FFFFFF; padding:8px 18px; display:flex; align-items:center;">
                    <div style="width:100%;" dangerouslySetInnerHTML={{ __html: slimStripSvg }} />
                  </div>
                </div>
              )}

              {tab === "03" && strip6Up && (
                <div style="padding:18px 20px; height:100%; display:flex; flex-direction:column; justify-content:space-between;">
                  <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:6px; border-bottom:1px solid #CBD5E1;">
                    <span class="mono" style="font-size:10px; font-weight:800; color:#0B0D10;">
                      WAITGRADE · 6-UP PLATFORM STRIP CUT SHEET ({station.name.toUpperCase()})
                    </span>
                    <span class="mono" style="font-size:9.5px; color:#64748B;">Cut along dashed guide lines</span>
                  </div>
                  {[0, 1, 2, 3, 4, 5].map((copyIdx) => (
                    <div
                      key={copyIdx}
                      style="border:1px dashed #94A3B8; display:flex; align-items:stretch; height:14.2%; overflow:hidden;"
                    >
                      <div style="width:24%; background:#0B0D10; color:#FFFFFF; padding:0 10px; display:flex; align-items:center; gap:8px; border-right:3px solid #E5A000;">
                        <span dangerouslySetInnerHTML={{ __html: slimLogo }} />
                        <div style="min-width:0;">
                          <div class="mono" style="font-size:7.5px; color:#E5A000; font-weight:800;">WAITGRADE</div>
                          <div style="font-size:11px; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                            {activeLineStrip ? activeLineStrip.agencyName : station.name}
                          </div>
                        </div>
                      </div>
                      <div style="flex:1; background:#FFFFFF; padding:4px 8px; display:flex; align-items:center;">
                        <div
                          style="width:100%;"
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
              {tab === "04" && (
                <>
                  <div style="padding:24px 26px; flex:1; display:flex; flex-direction:column; gap:18px; overflow:hidden;">
                    {/* Dark LED Departure Board */}
                    <div style="background:#0B0D10; color:#FFFFFF; border-radius:10px; padding:20px 22px; display:flex; flex-direction:column; gap:12px;">
                      <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding-bottom:10px; border-bottom:1px solid #1E293B;">
                        <div style="display:flex; align-items:center; gap:12px;">
                          <span dangerouslySetInnerHTML={{ __html: sheetHeaderLogo }} />
                          <div>
                            <div class="mono" style="font-size:10px; font-weight:800; color:#E5A000; letter-spacing:1px;">
                              DARK OLED / LED CONCOURSE DISPLAY
                            </div>
                            <div style="font-size:21px; font-weight:800;">{station.name} Departures</div>
                          </div>
                        </div>
                        <span class="mono" style="font-size:10px; color:#94A3B8;">1.5px white protective keyline</span>
                      </div>

                      {station.destinations.slice(0, 6).map((row) => (
                        <div
                          key={`led-${row.destSlug}-${row.operator}`}
                          style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:6px 0; border-bottom:1px solid #1E293B;"
                        >
                          <div>
                            <div style="font-size:15px; font-weight:800; color:#FFFFFF;">{row.destName}</div>
                            <div class="mono" style="font-size:10.5px; color:#94A3B8;">
                              {row.operator} · {fmtDur(row.durMin)} · {fmtKm(row.distanceKm)}
                            </div>
                          </div>
                          <span
                            dangerouslySetInnerHTML={{
                              __html: renderBadgeHtml({
                                wd: row.wdGrade,
                                we: row.weGrade,
                                size: "standard",
                                lockup: "right",
                                surface: "dark",
                                condense,
                                width: "fixed",
                              }),
                            }}
                          />
                        </div>
                      ))}
                    </div>

                    {/* Agency Brand Color Drop-Ins */}
                    <div>
                      <div style="font-size:14px; font-weight:800; color:#0B0D10; margin-bottom:10px;">
                        Agency Brand-Color Wayfinding Drop-Ins
                      </div>
                      <div style="display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px;">
                        {[
                          { bg: "#C41E22", fg: "#FFFFFF", name: "Red Line / TTC Style Header", wd: "A", we: "B" },
                          { bg: "#007A3D", fg: "#FFFFFF", name: "Green Corridor Banner", wd: "B", we: "C" },
                          { bg: "#E5A000", fg: "#0B0D10", name: "Amber Express Timetable", wd: "A", we: "A" },
                          { bg: "#005EA5", fg: "#FFFFFF", name: "Commuter Blue Signboard", wd: "C", we: "D" },
                        ].map((sw) => (
                          <div
                            key={sw.name}
                            style={`background:${sw.bg}; color:${sw.fg}; border-radius:8px; padding:16px 14px; display:flex; justify-content:space-between; align-items:center; gap:10px;`}
                          >
                            <div>
                              <div style="font-size:13px; font-weight:800;">{sw.name}</div>
                              <div class="mono" style="font-size:10px; opacity:0.88;">Protected by 1.5px keyline</div>
                            </div>
                            <span
                              dangerouslySetInnerHTML={{
                                __html: renderBadgeHtml({
                                  wd: sw.wd,
                                  we: sw.we,
                                  size: "compact",
                                  lockup: "right",
                                  condense,
                                  width: "fixed",
                                }),
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div style="margin-top:auto;" dangerouslySetInnerHTML={{ __html: riderFooterHtml(true, "LED & Brand Interop") }} />
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

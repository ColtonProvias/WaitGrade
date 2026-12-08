import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  buildCustomStationSnapshot,
  decodeCalculatorHash,
  encodeCalculatorHash,
  evaluateSyntheticDay,
  extendServiceByOneHour,
  formatDeparturesCompact,
  insertTrainInLargestActiveGap,
  parseDepartureTimesInput,
} from "../core/calculator-helpers.js";
import {
  makePiecewiseDepartures,
  type OdSummarizeResult,
} from "../core/gtfs-parser.js";
import { roundTo } from "../core/headway.js";
import { buildOdSummary } from "../core/pareto.js";
import { pickWorseDay, tierForDistance } from "../core/tiers.js";
import type { CustomStudioPayload, ModeCode } from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { modePillHtml } from "../design-system/icons.js";
import { riderScheduleBarSvg } from "../design-system/schedule-bar.js";
import {
  convenienceHeadline,
  fmtDur,
  fmtHhmm,
  fmtKm,
  gradeToken,
  transitFirstLast,
} from "../design-system/tokens.js";
import type {
  WorkerRequest,
  WorkerResponse,
  WorkerStationOption,
} from "./workers/gtfs.worker.js";

type WorkerCommand = {
  [K in WorkerRequest["type"]]: Omit<Extract<WorkerRequest, { type: K }>, "id">;
}[WorkerRequest["type"]];

const CUSTOM_STORAGE_KEY = "waitgrade:custom-studio:v1";

function defaultExampleState() {
  const wdDeps = makePiecewiseDepartures(
    [6, 0],
    [23, 30],
    [
      [9 * 60, 15],
      [15 * 60 + 30, 30],
      [19 * 60, 15],
      [24 * 60, 30],
    ],
  );
  const weDeps = makePiecewiseDepartures([7, 0], [23, 0], [[24 * 60, 30]]);
  return {
    origin: "Palo Alto",
    dest: "San Francisco",
    operator: "Caltrain Example",
    mode: "RAIL" as ModeCode,
    distanceKm: 48.3,
    tFastMin: 38,
    wdDeps,
    weDeps,
  };
}

export default function CalculatorApp() {
  const [activeTab, setActiveTab] = useState<"gtfs" | "custom">("gtfs");

  // ---------- TAB 1: BYO GTFS WEB WORKER STATE ----------
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(1);
  const pendingHubNavRef = useRef<boolean>(false);
  const fileBufferRef = useRef<{ name: string; buffer: ArrayBuffer } | null>(null);

  const [railOnly, setRailOnly] = useState<boolean>(false);
  const [allowTransfers, setAllowTransfers] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [workerBusy, setWorkerBusy] = useState<string>("");
  const [workerError, setWorkerError] = useState<string>("");

  const [feedMeta, setFeedMeta] = useState<{
    feedName: string;
    routeCount: number;
    tripCount: number;
    dates: { weekday: string; saturday: string; sunday: string };
    stations: WorkerStationOption[];
  } | null>(null);

  const [originQuery, setOriginQuery] = useState<string>("");
  const [destQuery, setDestQuery] = useState<string>("");
  const [originId, setOriginId] = useState<string>("");
  const [destId, setDestId] = useState<string>("");
  const [odResult, setOdResult] = useState<OdSummarizeResult | null>(null);
  const [gtfsSchedDay, setGtfsSchedDay] = useState<"weekday" | "sunday">("weekday");

  // ---------- TAB 2: CUSTOM TIMETABLE & WHAT-IF STATE ----------
  const initial = useMemo(() => defaultExampleState(), []);
  const [cOrigin, setCOrigin] = useState<string>(initial.origin);
  const [cDest, setCDest] = useState<string>(initial.dest);
  const [cOperator, setCOperator] = useState<string>(initial.operator);
  const [cMode, setCMode] = useState<ModeCode>(initial.mode);
  const [cDistKm, setCDistKm] = useState<number>(initial.distanceKm);
  const [cTFastMin, setCTFastMin] = useState<number>(initial.tFastMin);
  const [wdDeps, setWdDeps] = useState<number[]>(initial.wdDeps);
  const [weDeps, setWeDeps] = useState<number[]>(initial.weDeps);
  const [wdText, setWdText] = useState<string>(() => formatDeparturesCompact(initial.wdDeps));
  const [weText, setWeText] = useState<string>(() => formatDeparturesCompact(initial.weDeps));
  const [customSchedDay, setCustomSchedDay] = useState<"weekday" | "weekend">("weekday");
  const [whatIfBanner, setWhatIfBanner] = useState<string>("");
  const [shareMsg, setShareMsg] = useState<string>("");

  // Clockface preset generator fields
  const [genPeakMin, setGenPeakMin] = useState<number>(15);
  const [genBaseMin, setGenBaseMin] = useState<number>(30);
  const [genStartHr, setGenStartHr] = useState<number>(6);
  const [genEndHr, setGenEndHr] = useState<number>(23);

  const postWorker = (req: WorkerCommand) => {
    const w = workerRef.current;
    if (!w) return;
    const id = reqIdRef.current++;
    w.postMessage({ ...req, id });
  };

  // Client-only Worker setup + URL #cfg= restore
  useEffect(() => {
    if (typeof window === "undefined") return;

    if (window.location.hash.startsWith("#cfg=")) {
      const restored = decodeCalculatorHash(window.location.hash);
      if (restored) {
        setActiveTab("custom");
        setCOrigin(restored.origin);
        setCDest(restored.dest);
        setCOperator(restored.operator);
        setCMode(restored.mode);
        setCDistKm(restored.distanceKm);
        setCTFastMin(restored.tFastMin);
        setWdDeps(restored.wdDeps);
        setWeDeps(restored.weDeps);
        setWdText(formatDeparturesCompact(restored.wdDeps));
        setWeText(formatDeparturesCompact(restored.weDeps));
      }
    }

    const w = new Worker(new URL("./workers/gtfs.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = w;

    w.addEventListener("message", (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      setWorkerBusy("");
      if (msg.type === "ERROR") {
        setWorkerError(msg.message);
        pendingHubNavRef.current = false;
        return;
      }
      if (msg.type === "LOADED") {
        setWorkerError("");
        setFeedMeta({
          feedName: msg.feedName,
          routeCount: msg.routeCount,
          tripCount: msg.tripCount,
          dates: msg.dates,
          stations: msg.stations,
        });
        const defO = msg.stations[0]?.id ?? "";
        const defD = msg.stations[Math.min(3, Math.max(0, msg.stations.length - 1))]?.id ?? "";
        setOriginId(defO);
        setDestId(defD !== defO ? defD : (msg.stations[1]?.id ?? ""));
        return;
      }
      if (msg.type === "OD_RESULT") {
        setWorkerError("");
        setOdResult(msg.result);
        return;
      }
      if (msg.type === "STATION_HUB" && pendingHubNavRef.current) {
        pendingHubNavRef.current = false;
        const payload: CustomStudioPayload = {
          title: `${msg.station.name} (${msg.station.services[0]?.name ?? "GTFS"})`,
          subtitle: msg.station.location,
          station: msg.station,
          createdAt: new Date().toISOString(),
        };
        window.localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(payload));
        window.location.href = "/studio?source=custom";
      }
    });

    return () => {
      w.terminate();
      workerRef.current = null;
    };
  }, []);

  // Auto-evaluate O-D whenever selection or transfer toggle changes
  useEffect(() => {
    if (!feedMeta || !originId || !destId || originId === destId) {
      setOdResult(null);
      return;
    }
    setWorkerBusy("Evaluating corridor…");
    postWorker({
      type: "EVAL_OD",
      originId,
      destId,
      allowTransfers,
    });
  }, [feedMeta, originId, destId, allowTransfers]);

  const loadZipFile = async (file: File) => {
    setWorkerError("");
    setWorkerBusy(`Reading ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      fileBufferRef.current = { name: file.name, buffer: buf.slice(0) };
      setWorkerBusy(`Parsing ${file.name} locally in Web Worker…`);
      const w = workerRef.current;
      if (!w) return;
      const id = reqIdRef.current++;
      // Pass copy so railOnly toggle can re-parse if needed
      const clone = buf.slice(0);
      w.postMessage(
        {
          id,
          type: "LOAD_ZIP",
          name: file.name,
          buffer: clone,
          railOnly,
        } satisfies WorkerRequest,
        [clone],
      );
    } catch (err) {
      setWorkerBusy("");
      setWorkerError(err instanceof Error ? err.message : "Failed to read .zip file");
    }
  };

  const handleToggleRailOnly = (checked: boolean) => {
    setRailOnly(checked);
    const saved = fileBufferRef.current;
    if (saved && workerRef.current) {
      setWorkerBusy(`Re-parsing ${saved.name}…`);
      const id = reqIdRef.current++;
      const clone = saved.buffer.slice(0);
      workerRef.current.postMessage(
        {
          id,
          type: "LOAD_ZIP",
          name: saved.name,
          buffer: clone,
          railOnly: checked,
        } satisfies WorkerRequest,
        [clone],
      );
    }
  };

  const filteredOriginStations = useMemo(() => {
    if (!feedMeta) return [];
    const q = originQuery.trim().toLowerCase();
    const list = q
      ? feedMeta.stations.filter((s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      : feedMeta.stations;
    return list.slice(0, 150);
  }, [feedMeta, originQuery]);

  const filteredDestStations = useMemo(() => {
    if (!feedMeta) return [];
    const q = destQuery.trim().toLowerCase();
    const list = q
      ? feedMeta.stations.filter((s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      : feedMeta.stations;
    return list.slice(0, 150);
  }, [feedMeta, destQuery]);

  const handleSendGtfsHubToStudio = () => {
    if (!originId) return;
    pendingHubNavRef.current = true;
    setWorkerBusy("Building station poster snapshot…");
    postWorker({
      type: "EVAL_STATION_HUB",
      originId,
      allowTransfers,
      maxDestinations: 12,
    });
  };

  // ---------- TAB 2 COMPUTATION ----------
  const customTier = useMemo(() => tierForDistance(Math.max(0.5, cDistKm)), [cDistKm]);
  const wdEval = useMemo(
    () => evaluateSyntheticDay(wdDeps, Math.max(0, cTFastMin), customTier),
    [wdDeps, cTFastMin, customTier],
  );
  const weEval = useMemo(
    () => evaluateSyntheticDay(weDeps, Math.max(0, cTFastMin), customTier),
    [weDeps, cTFastMin, customTier],
  );
  const customSummary = useMemo(
    () => buildOdSummary(wdEval, weEval, weEval, wdEval, weEval, weEval),
    [wdEval, weEval],
  );

  const handleApplyClockface = () => {
    const pk = Math.max(3, Math.min(180, genPeakMin));
    const bs = Math.max(5, Math.min(240, genBaseMin));
    const nextWd = makePiecewiseDepartures(
      [genStartHr, 0],
      [genEndHr, 30],
      [
        [9 * 60, pk],
        [15 * 60 + 30, bs],
        [19 * 60, pk],
        [24 * 60, bs],
      ],
    );
    const nextWe = makePiecewiseDepartures(
      [Math.min(23, genStartHr + 1), 0],
      [genEndHr, 0],
      [[24 * 60, bs]],
    );
    setWdDeps(nextWd);
    setWeDeps(nextWe);
    setWdText(formatDeparturesCompact(nextWd));
    setWeText(formatDeparturesCompact(nextWe));
    setWhatIfBanner(`Generated clockface schedule (${pk}m peak / ${bs}m base).`);
  };

  const handlePlusOneTrain = () => {
    const beforeHEff = wdEval.hEff;
    const beforeGrade = wdEval.displayGrade;
    const { nextDeps, addedMin, gapBeforeMin } = insertTrainInLargestActiveGap(
      wdDeps,
      Math.max(0, cTFastMin),
      customTier,
    );
    const afterEval = evaluateSyntheticDay(nextDeps, Math.max(0, cTFastMin), customTier);
    setWdDeps(nextDeps);
    setWdText(formatDeparturesCompact(nextDeps));

    if (addedMin !== null && beforeHEff !== null && afterEval.hEff !== null) {
      const delta = roundTo(beforeHEff - afterEval.hEff, 1);
      setWhatIfBanner(
        `Added 1 train at ${fmtHhmm(addedMin)} inside the ${gapBeforeMin.toFixed(0)}m gap: ` +
          `${beforeHEff.toFixed(1)}m (${beforeGrade}) → ${afterEval.hEff.toFixed(1)}m (${afterEval.displayGrade}), −${delta.toFixed(1)}m effective wait.`,
      );
    } else if (addedMin !== null) {
      setWhatIfBanner(`Added 1 departure at ${fmtHhmm(addedMin)}.`);
    }
  };

  const handleExtendHour = () => {
    const beforeHEff = wdEval.hEff;
    const nextDeps = extendServiceByOneHour(wdDeps);
    const afterEval = evaluateSyntheticDay(nextDeps, Math.max(0, cTFastMin), customTier);
    setWdDeps(nextDeps);
    setWdText(formatDeparturesCompact(nextDeps));
    const addedCount = nextDeps.length - wdDeps.length;
    if (beforeHEff !== null && afterEval.hEff !== null) {
      setWhatIfBanner(
        `Extended service +1 hour (+${addedCount} trains): ${beforeHEff.toFixed(1)}m → ${afterEval.hEff.toFixed(1)}m.`,
      );
    }
  };

  const handleCopyShareHash = async () => {
    const hash = encodeCalculatorHash({
      origin: cOrigin,
      dest: cDest,
      distanceKm: cDistKm,
      tFastMin: cTFastMin,
      mode: cMode,
      operator: cOperator,
      wdDeps,
      weDeps,
    });
    window.history.replaceState(null, "", hash);
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareMsg("Copied share URL!");
    } catch {
      setShareMsg("Updated URL hash!");
    }
    setTimeout(() => setShareMsg(""), 2600);
  };

  const handleOpenCustomInStudio = () => {
    const hub = buildCustomStationSnapshot({
      originName: cOrigin,
      destName: cDest,
      distanceKm: cDistKm,
      tFastMin: cTFastMin,
      mode: cMode,
      operator: cOperator,
      wdDeps,
      weDeps,
    });
    const payload: CustomStudioPayload = {
      title: `${cOrigin} → ${cDest}`,
      subtitle: `${cOperator} · ${fmtKm(cDistKm)} (${customTier})`,
      station: hub,
      createdAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(payload));
    window.location.href = "/studio?source=custom";
  };

  const gtfsDayStats = odResult
    ? gtfsSchedDay === "weekday"
      ? odResult.weekday.withTransfers
      : pickWorseDay(odResult.saturday.withTransfers, odResult.sunday.withTransfers)
    : null;
  const gtfsFirstLast = gtfsDayStats ? transitFirstLast(gtfsDayStats.departuresMod1440) : null;
  const customFirstLast = transitFirstLast(
    customSchedDay === "weekday" ? wdEval.departuresMod1440 : weEval.departuresMod1440,
  );

  return (
    <div style="display:flex; flex-direction:column; gap:18px;">
      {/* Header & Mode Switcher */}
      <section class="web-card" style="padding:20px 22px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-end; flex-wrap:wrap; gap:14px;">
          <div>
            <div class="mono" style="font-size:11px; font-weight:800; color:#005EA5; letter-spacing:0.5px; margin-bottom:4px;">
              100% CLIENT-SIDE EVALUATOR · ZERO SERVER UPLOAD
            </div>
            <h1 style="font-size:clamp(22px, 4vw, 30px); font-weight:800; letter-spacing:-0.5px; color:#0B0D10;">
              BYO GTFS Feed &amp; Schedule Simulator
            </h1>
            <p style="font-size:14px; color:#475569; margin-top:4px;">
              Grade any public transit agency directly in your browser Web Worker, or test "+1 train" timetable improvements.
            </p>
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap;" role="tablist" aria-label="Calculator mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "gtfs"}
              onClick={() => setActiveTab("gtfs")}
              style={`padding:9px 15px; border-radius:999px; border:1.5px solid #0B0D10; font-size:13px; font-weight:800; cursor:pointer; background:${activeTab === "gtfs" ? "#0B0D10" : "#FFFFFF"}; color:${activeTab === "gtfs" ? "#FFFFFF" : "#0B0D10"};`}
            >
              1. Drop Any GTFS .zip
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "custom"}
              onClick={() => setActiveTab("custom")}
              style={`padding:9px 15px; border-radius:999px; border:1.5px solid #0B0D10; font-size:13px; font-weight:800; cursor:pointer; background:${activeTab === "custom" ? "#0B0D10" : "#FFFFFF"}; color:${activeTab === "custom" ? "#FFFFFF" : "#0B0D10"};`}
            >
              2. Custom Timetable &amp; What-If
            </button>
          </div>
        </div>
      </section>

      {/* ==================== TAB 1: BYO GTFS .ZIP ==================== */}
      {activeTab === "gtfs" && (
        <div style="display:flex; flex-direction:column; gap:16px;">
          <section class="web-card" style="padding:20px 22px;">
            <label
              for="gtfs-file-input"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer?.files?.[0];
                if (f) void loadZipFile(f);
              }}
              style={`display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; gap:8px; padding:28px 18px; border:2px dashed ${isDragging ? "#005EA5" : "#CBD5E1"}; border-radius:10px; background:${isDragging ? "#F0F7FC" : "#F8FAFC"}; cursor:pointer;`}
            >
              <input
                id="gtfs-file-input"
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  const f = (e.target as HTMLInputElement).files?.[0];
                  if (f) void loadZipFile(f);
                }}
                style="position:absolute; width:1px; height:1px; opacity:0; overflow:hidden;"
              />
              <span style="font-size:15px; font-weight:800; color:#0B0D10;">
                Drop a GTFS <span class="mono">.zip</span> file here, or click to choose a file
              </span>
              <span style="font-size:12.5px; color:#64748B;">
                Parsed 100% locally inside a browser Web Worker using fflate streaming CSV scan — no files ever leave your device.
              </span>
              {workerBusy && (
                <span class="mono" style="margin-top:4px; font-size:12px; font-weight:700; color:#005EA5;">
                  {workerBusy}
                </span>
              )}
            </label>

            <div style="display:flex; flex-wrap:wrap; gap:18px; margin-top:14px; font-size:12.5px; color:#334155;">
              <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
                <input
                  type="checkbox"
                  checked={railOnly}
                  onChange={(e) => handleToggleRailOnly((e.target as HTMLInputElement).checked)}
                />
                <span>Rail / Metro / Ferry only (skip bus trips for faster parsing on large regional feeds)</span>
              </label>

              <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
                <input
                  type="checkbox"
                  checked={allowTransfers}
                  onChange={(e) => setAllowTransfers((e.target as HTMLInputElement).checked)}
                />
                <span>Include timed 1-transfer connections (2–15 min)</span>
              </label>
            </div>

            {workerError && (
              <div style="margin-top:12px; padding:10px 14px; border-radius:8px; background:#FEF2F2; border:1px solid #FECACA; color:#991B1B; font-size:13px;">
                {workerError}
              </div>
            )}
          </section>

          {feedMeta && (
            <>
              {/* Feed Metadata + Origin / Destination Pickers */}
              <section class="web-card" style="padding:18px 22px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding-bottom:12px; border-bottom:1px solid #F1F5F9;">
                  <div>
                    <div style="font-size:15px; font-weight:800; color:#0B0D10;">{feedMeta.feedName}</div>
                    <div class="mono" style="font-size:11.5px; color:#64748B;">
                      {feedMeta.routeCount} routes · {feedMeta.tripCount} trips ·{" "}
                      {feedMeta.stations.length} active stations · Sample dates: WD {feedMeta.dates.weekday} / Sat{" "}
                      {feedMeta.dates.saturday} / Sun {feedMeta.dates.sunday}
                    </div>
                  </div>
                  <button
                    type="button"
                    id="calc-gtfs-open-studio"
                    onClick={handleSendGtfsHubToStudio}
                    disabled={!originId}
                    style="padding:8px 14px; border-radius:999px; border:1.5px solid #0B0D10; background:#FFFFFF; color:#0B0D10; font-size:12.5px; font-weight:800; cursor:pointer;"
                  >
                    Build Station Poster &amp; Open in Studio →
                  </button>
                </div>

                <div class="grid-2col" style="margin-top:14px;">
                  <div>
                    <label style="display:block; font-size:11.5px; font-weight:700; color:#64748B; margin-bottom:4px;">
                      ORIGIN STATION
                    </label>
                    <input
                      type="search"
                      placeholder="Filter origin stops…"
                      value={originQuery}
                      onInput={(e) => setOriginQuery((e.target as HTMLInputElement).value)}
                      style="width:100%; padding:7px 10px; border-radius:8px; border:1px solid #E2E8F0; font-size:12.5px; margin-bottom:6px;"
                    />
                    <select
                      aria-label="Origin Station"
                      value={originId}
                      onChange={(e) => setOriginId((e.target as HTMLSelectElement).value)}
                      style="width:100%; padding:9px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13.5px; font-weight:600; background:#FFFFFF;"
                    >
                      {filteredOriginStations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.weekdayDeps} WD)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style="display:block; font-size:11.5px; font-weight:700; color:#64748B; margin-bottom:4px;">
                      DESTINATION STATION
                    </label>
                    <input
                      type="search"
                      placeholder="Filter destination stops…"
                      value={destQuery}
                      onInput={(e) => setDestQuery((e.target as HTMLInputElement).value)}
                      style="width:100%; padding:7px 10px; border-radius:8px; border:1px solid #E2E8F0; font-size:12.5px; margin-bottom:6px;"
                    />
                    <select
                      aria-label="Destination Station"
                      value={destId}
                      onChange={(e) => setDestId((e.target as HTMLSelectElement).value)}
                      style="width:100%; padding:9px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13.5px; font-weight:600; background:#FFFFFF;"
                    >
                      {filteredDestStations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.weekdayDeps} WD)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              {/* Live Evaluated Corridor Card */}
              {odResult && (
                <section class="web-card" style="padding:20px 22px; display:flex; flex-direction:column; gap:16px;">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:14px;">
                    <div>
                      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                        <span class="soft-chip mono" style="padding:2px 9px; font-size:11px; font-weight:700;">
                          {fmtKm(odResult.distanceKm)} · {odResult.tier} Tier
                        </span>
                        {odResult.weekday.withTransfers.minDurMin && (
                          <span class="mono" style="font-size:12px; color:#64748B;">
                            Fastest ride {fmtDur(odResult.weekday.withTransfers.minDurMin)} ({odResult.distanceSource})
                          </span>
                        )}
                      </div>
                      <h2 style="font-size:22px; font-weight:800; color:#0B0D10;">
                        {odResult.origin} → {odResult.destination}
                      </h2>
                      <p style="font-size:14.5px; color:#334155; margin-top:4px;">
                        {convenienceHeadline(odResult.summary.weekdayGrade, odResult.summary.weekendGrade)}
                      </p>
                    </div>

                    <span
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: odResult.summary.weekdayGrade,
                          we: odResult.summary.weekendGrade,
                          size: "hero",
                          lockup: "bottom",
                          condense: true,
                          width: "fixed",
                          wdSub:
                            odResult.summary.weekdayHEff !== null
                              ? `${odResult.summary.weekdayHEff.toFixed(1)}m wait`
                              : "No service",
                          weSub:
                            odResult.summary.weekendHEff !== null
                              ? `${odResult.summary.weekendHEff.toFixed(1)}m wait`
                              : "No service",
                        }),
                      }}
                    />
                  </div>

                  {/* Weekday & Weekend Metrics */}
                  {(() => {
                    const wd = odResult.weekday.withTransfers;
                    const we = pickWorseDay(odResult.saturday.withTransfers, odResult.sunday.withTransfers);
                    const wdTok = gradeToken(wd.displayGrade);
                    const weTok = gradeToken(we.displayGrade);
                    return (
                      <div class="grid-2col">
                        <div style={`background:${wdTok.soft}; border:1px solid ${wdTok.border}; border-radius:10px; padding:12px 14px;`}>
                          <div class="mono" style={`font-size:10.5px; font-weight:800; color:${wdTok.softText};`}>
                            WEEKDAY ({odResult.weekday.date})
                          </div>
                          <div style="font-size:20px; font-weight:800; color:#0B0D10; margin-top:2px;">
                            {wd.hEff !== null ? `~${wd.hEff.toFixed(1)} min effective wait` : "No trains scheduled"}
                          </div>
                          <div class="mono" style="font-size:11.5px; color:#475569; margin-top:4px;">
                            {wd.directKept} direct + {wd.transferKept} transfer trips · Grade {wd.displayGrade}
                          </div>
                        </div>

                        <div style={`background:${weTok.soft}; border:1px solid ${weTok.border}; border-radius:10px; padding:12px 14px;`}>
                          <div class="mono" style={`font-size:10.5px; font-weight:800; color:${weTok.softText};`}>
                            WEEKEND WORST DAY ({odResult.sunday.date})
                          </div>
                          <div style="font-size:20px; font-weight:800; color:#0B0D10; margin-top:2px;">
                            {we.hEff !== null ? `~${we.hEff.toFixed(1)} min effective wait` : "No trains scheduled"}
                          </div>
                          <div class="mono" style="font-size:11.5px; color:#475569; margin-top:4px;">
                            {we.directKept} direct + {we.transferKept} transfer trips · Grade {we.displayGrade}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 24h Schedule Bar */}
                  <div>
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                      <div>
                        <span style="font-size:13.5px; font-weight:800; color:#0B0D10;">When trains run (24 hours)</span>
                        {gtfsFirstLast && (
                          <span class="mono" style="margin-left:8px; font-size:11.5px; color:#64748B;">
                            {gtfsFirstLast[0]}–{gtfsFirstLast[1]}
                          </span>
                        )}
                      </div>
                      <div style="display:flex; gap:6px;">
                        <button
                          type="button"
                          onClick={() => setGtfsSchedDay("weekday")}
                          style={`padding:4px 10px; border-radius:999px; font-size:11.5px; font-weight:700; border:1px solid ${gtfsSchedDay === "weekday" ? "#0B0D10" : "#CBD5E1"}; background:${gtfsSchedDay === "weekday" ? "#0B0D10" : "#FFFFFF"}; color:${gtfsSchedDay === "weekday" ? "#FFFFFF" : "#475569"}; cursor:pointer;`}
                        >
                          Weekday
                        </button>
                        <button
                          type="button"
                          onClick={() => setGtfsSchedDay("sunday")}
                          style={`padding:4px 10px; border-radius:999px; font-size:11.5px; font-weight:700; border:1px solid ${gtfsSchedDay === "sunday" ? "#0B0D10" : "#CBD5E1"}; background:${gtfsSchedDay === "sunday" ? "#0B0D10" : "#FFFFFF"}; color:${gtfsSchedDay === "sunday" ? "#FFFFFF" : "#475569"}; cursor:pointer;`}
                        >
                          Sunday
                        </button>
                      </div>
                    </div>
                    <div
                      dangerouslySetInnerHTML={{
                        __html: riderScheduleBarSvg(gtfsDayStats?.departuresMod1440 ?? [], {
                          uid: `gtfs_calc_${gtfsSchedDay}`,
                          width: 680,
                        }),
                      }}
                    />
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CUSTOM TIMETABLE & WHAT-IF SIMULATOR ==================== */}
      {activeTab === "custom" && (
        <div class="grid-2col" style="align-items:start;">
          {/* Left Column: Corridor Config & Departure Editor */}
          <section class="web-card" style="padding:18px 20px; display:flex; flex-direction:column; gap:14px;">
            <div style="font-size:14.5px; font-weight:800; color:#0B0D10;">
              1. Corridor Parameters &amp; Schedule Input
            </div>

            <div class="grid-2col">
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                ORIGIN NAME
                <input
                  type="text"
                  value={cOrigin}
                  onInput={(e) => setCOrigin((e.target as HTMLInputElement).value)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px;"
                />
              </label>
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                DESTINATION NAME
                <input
                  type="text"
                  value={cDest}
                  onInput={(e) => setCDest((e.target as HTMLInputElement).value)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px;"
                />
              </label>
            </div>

            <div class="grid-2col">
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                OPERATOR / LINE
                <input
                  type="text"
                  value={cOperator}
                  onInput={(e) => setCOperator((e.target as HTMLInputElement).value)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px;"
                />
              </label>
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                MODE
                <select
                  value={cMode}
                  onChange={(e) => setCMode((e.target as HTMLSelectElement).value as ModeCode)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px; background:#FFFFFF;"
                >
                  {(["RAIL", "METRO", "LRT", "HSR", "BRT", "BUS", "FERRY"] as ModeCode[]).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </label>
            </div>

            <div class="grid-2col">
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                DISTANCE (KM) → {customTier.toUpperCase()} TIER
                <input
                  type="number"
                  min={0.5}
                  max={2500}
                  step={0.5}
                  value={cDistKm}
                  onInput={(e) => setCDistKm(Number.parseFloat((e.target as HTMLInputElement).value) || 1)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px;"
                />
              </label>
              <label style="font-size:11.5px; font-weight:700; color:#475569;">
                FASTEST RIDE TIME T_FAST (MIN)
                <input
                  type="number"
                  min={0}
                  max={720}
                  step={1}
                  value={cTFastMin}
                  onInput={(e) => setCTFastMin(Number.parseFloat((e.target as HTMLInputElement).value) || 0)}
                  style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:13px;"
                />
              </label>
            </div>

            {/* Clockface Generator */}
            <div style="background:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; padding:12px;">
              <div style="font-size:12px; font-weight:800; color:#0B0D10; margin-bottom:8px;">
                Clockface Preset Generator
              </div>
              <div class="grid-4col">
                <label style="font-size:10.5px; font-weight:700; color:#64748B;">
                  FIRST HR
                  <input
                    type="number"
                    min={0}
                    max={22}
                    value={genStartHr}
                    onInput={(e) => setGenStartHr(Number.parseInt((e.target as HTMLInputElement).value, 10) || 6)}
                    style="width:100%; margin-top:2px; padding:6px; border-radius:6px; border:1px solid #CBD5E1; font-size:12px;"
                  />
                </label>
                <label style="font-size:10.5px; font-weight:700; color:#64748B;">
                  LAST HR
                  <input
                    type="number"
                    min={1}
                    max={23}
                    value={genEndHr}
                    onInput={(e) => setGenEndHr(Number.parseInt((e.target as HTMLInputElement).value, 10) || 23)}
                    style="width:100%; margin-top:2px; padding:6px; border-radius:6px; border:1px solid #CBD5E1; font-size:12px;"
                  />
                </label>
                <label style="font-size:10.5px; font-weight:700; color:#64748B;">
                  PEAK (M)
                  <input
                    type="number"
                    min={3}
                    max={180}
                    value={genPeakMin}
                    onInput={(e) => setGenPeakMin(Number.parseInt((e.target as HTMLInputElement).value, 10) || 15)}
                    style="width:100%; margin-top:2px; padding:6px; border-radius:6px; border:1px solid #CBD5E1; font-size:12px;"
                  />
                </label>
                <label style="font-size:10.5px; font-weight:700; color:#64748B;">
                  BASE (M)
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={genBaseMin}
                    onInput={(e) => setGenBaseMin(Number.parseInt((e.target as HTMLInputElement).value, 10) || 30)}
                    style="width:100%; margin-top:2px; padding:6px; border-radius:6px; border:1px solid #CBD5E1; font-size:12px;"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleApplyClockface}
                class="soft-chip"
                style="margin-top:10px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;"
              >
                Generate Clockface Departures
              </button>
            </div>

            <label style="font-size:11.5px; font-weight:700; color:#475569;">
              WEEKDAY DEPARTURES ({wdDeps.length} trains — HH:MM)
              <textarea
                rows={4}
                value={wdText}
                onInput={(e) => {
                  const val = (e.target as HTMLTextAreaElement).value;
                  setWdText(val);
                  setWdDeps(parseDepartureTimesInput(val));
                  setWhatIfBanner("");
                }}
                class="mono"
                style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:11.5px; line-height:1.45;"
              />
            </label>

            <label style="font-size:11.5px; font-weight:700; color:#475569;">
              WEEKEND DEPARTURES ({weDeps.length} trains — HH:MM)
              <textarea
                rows={3}
                value={weText}
                onInput={(e) => {
                  const val = (e.target as HTMLTextAreaElement).value;
                  setWeText(val);
                  setWeDeps(parseDepartureTimesInput(val));
                }}
                class="mono"
                style="width:100%; margin-top:4px; padding:8px 10px; border-radius:8px; border:1px solid #CBD5E1; font-size:11.5px; line-height:1.45;"
              />
            </label>
          </section>

          {/* Right Column: Live WaitGrade Output & What-If Simulator */}
          <section class="web-card" style="padding:18px 20px; display:flex; flex-direction:column; gap:15px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
                  <span dangerouslySetInnerHTML={{ __html: modePillHtml(cMode) }} />
                  <span class="mono" style="font-size:11.5px; color:#64748B;">
                    {fmtKm(cDistKm)} · {customTier} · W = {wdEval.wMin}m
                  </span>
                </div>
                <h2 style="font-size:20px; font-weight:800; color:#0B0D10;">
                  {cOrigin} → {cDest}
                </h2>
                <p style="font-size:13.5px; color:#475569; margin-top:2px;">
                  {convenienceHeadline(customSummary.weekdayGrade, customSummary.weekendGrade)}
                </p>
              </div>

              <span
                dangerouslySetInnerHTML={{
                  __html: renderBadgeHtml({
                    wd: customSummary.weekdayGrade,
                    we: customSummary.weekendGrade,
                    size: "hero",
                    lockup: "bottom",
                    condense: true,
                    width: "fixed",
                    wdSub:
                      wdEval.hEff !== null ? `${wdEval.hEff.toFixed(1)}m wait` : "No service",
                    weSub:
                      weEval.hEff !== null ? `${weEval.hEff.toFixed(1)}m wait` : "No service",
                  }),
                }}
              />
            </div>

            {/* What-If Simulator Actions */}
            <div style="background:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; padding:12px 14px;">
              <div style="font-size:12px; font-weight:800; color:#0B0D10; margin-bottom:8px;">
                What-If Timetable Experiments
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                <button
                  type="button"
                  id="calc-plus-one-train"
                  onClick={handlePlusOneTrain}
                  style="padding:7px 12px; border-radius:8px; border:1.5px solid #0B0D10; background:#0B0D10; color:#FFFFFF; font-size:12px; font-weight:700; cursor:pointer;"
                >
                  +1 Train in Largest Daytime Gap
                </button>
                <button
                  type="button"
                  id="calc-extend-hour"
                  onClick={handleExtendHour}
                  class="soft-chip"
                  style="padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer;"
                >
                  Extend Service +1 Hour Later
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWeDeps([...wdDeps]);
                    setWeText(formatDeparturesCompact(wdDeps));
                    setWhatIfBanner("Copied weekday timetable to weekend.");
                  }}
                  class="soft-chip"
                  style="padding:7px 12px; font-size:12px; font-weight:600; cursor:pointer;"
                >
                  Copy WD → WE
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ex = defaultExampleState();
                    setCOrigin(ex.origin);
                    setCDest(ex.dest);
                    setCOperator(ex.operator);
                    setCMode(ex.mode);
                    setCDistKm(ex.distanceKm);
                    setCTFastMin(ex.tFastMin);
                    setWdDeps(ex.wdDeps);
                    setWeDeps(ex.weDeps);
                    setWdText(formatDeparturesCompact(ex.wdDeps));
                    setWeText(formatDeparturesCompact(ex.weDeps));
                    setWhatIfBanner("");
                  }}
                  class="soft-chip"
                  style="padding:7px 12px; font-size:12px; font-weight:600; cursor:pointer;"
                >
                  Reset Example
                </button>
              </div>
              {whatIfBanner && (
                <div class="mono" id="calc-whatif-banner" style="margin-top:9px; font-size:11.5px; font-weight:700; color:#065F46; background:#F0F9F4; border:1px solid #A7F3D0; border-radius:6px; padding:6px 10px;">
                  {whatIfBanner}
                </div>
              )}
            </div>

            {/* Key Math Readout */}
            <div class="grid-2col">
              <div style="background:#F8FAFC; border:1px solid #E2E8F0; border-radius:8px; padding:10px 12px;">
                <div class="mono" style="font-size:10.5px; color:#64748B; font-weight:700;">WEEKDAY</div>
                <div id="calc-custom-wd-heff" style="font-size:19px; font-weight:800; color:#0B0D10;">
                  {wdEval.hEff !== null ? `${wdEval.hEff.toFixed(1)} min` : "—"} ({wdEval.displayGrade})
                </div>
                <div class="mono" style="font-size:11px; color:#475569;">
                  {wdEval.countActive} active / {wdEval.countRaw} total · M={wdEval.mMin}m cap
                </div>
              </div>

              <div style="background:#F8FAFC; border:1px solid #E2E8F0; border-radius:8px; padding:10px 12px;">
                <div class="mono" style="font-size:10.5px; color:#64748B; font-weight:700;">WEEKEND</div>
                <div style="font-size:19px; font-weight:800; color:#0B0D10;">
                  {weEval.hEff !== null ? `${weEval.hEff.toFixed(1)} min` : "—"} ({weEval.displayGrade})
                </div>
                <div class="mono" style="font-size:11px; color:#475569;">
                  {weEval.countActive} active / {weEval.countRaw} total · W={weEval.wMin}m
                </div>
              </div>
            </div>

            {/* 24h Schedule Bar */}
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <span style="font-size:13px; font-weight:800;">
                  24h Departure Strip {customFirstLast ? `(${customFirstLast[0]}–${customFirstLast[1]})` : ""}
                </span>
                <div style="display:flex; gap:6px;">
                  <button
                    type="button"
                    onClick={() => setCustomSchedDay("weekday")}
                    style={`padding:3px 9px; border-radius:999px; font-size:11px; font-weight:700; border:1px solid ${customSchedDay === "weekday" ? "#0B0D10" : "#CBD5E1"}; background:${customSchedDay === "weekday" ? "#0B0D10" : "#FFFFFF"}; color:${customSchedDay === "weekday" ? "#FFFFFF" : "#475569"}; cursor:pointer;`}
                  >
                    Weekday
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomSchedDay("weekend")}
                    style={`padding:3px 9px; border-radius:999px; font-size:11px; font-weight:700; border:1px solid ${customSchedDay === "weekend" ? "#0B0D10" : "#CBD5E1"}; background:${customSchedDay === "weekend" ? "#0B0D10" : "#FFFFFF"}; color:${customSchedDay === "weekend" ? "#FFFFFF" : "#475569"}; cursor:pointer;`}
                  >
                    Weekend
                  </button>
                </div>
              </div>
              <div
                dangerouslySetInnerHTML={{
                  __html: riderScheduleBarSvg(
                    customSchedDay === "weekday" ? wdEval.departuresMod1440 : weEval.departuresMod1440,
                    { uid: `custom_${customSchedDay}`, width: 520 },
                  ),
                }}
              />
            </div>

            {/* Share & Send to Print Studio */}
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; padding-top:8px; border-top:1px solid #F1F5F9;">
              <button
                type="button"
                id="calc-copy-hash"
                onClick={() => void handleCopyShareHash()}
                class="soft-chip"
                style="padding:8px 14px; font-size:12.5px; font-weight:700; cursor:pointer;"
              >
                {shareMsg || "Copy Shareable URL (#cfg=...)"}
              </button>
              <button
                type="button"
                id="calc-open-studio"
                onClick={handleOpenCustomInStudio}
                style="padding:8px 15px; border-radius:999px; border:1.5px solid #0B0D10; background:#0B0D10; color:#FFFFFF; font-size:12.5px; font-weight:800; cursor:pointer;"
              >
                Open in Print Studio →
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

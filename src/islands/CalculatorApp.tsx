import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {
  buildCustomStationSnapshot,
  decodeCalculatorHash,
  encodeCalculatorHash,
  evaluateSyntheticDay,
  extendServiceByOneHour,
  formatDeparturesCompact,
  insertTrainInLargestActiveGap,
  parseDepartureTimesInput,
} from '../core/calculator-helpers.js';
import {
  makePiecewiseDepartures,
  type OdSummarizeResult,
} from '../core/gtfs-parser.js';
import {roundTo} from '../core/headway.js';
import {buildOdSummary} from '../core/pareto.js';
import {pickWorseDay, tierForDistance} from '../core/tiers.js';
import type {CustomStudioPayload, ModeCode} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {riderScheduleBarSvg} from '../design-system/schedule-bar.js';
import {
  convenienceHeadline,
  fmtDur,
  fmtHhmm,
  fmtKm,
  transitFirstLast,
} from '../design-system/tokens.js';
import type {
  WorkerRequest,
  WorkerResponse,
  WorkerStationOption,
} from './workers/gtfs.worker.js';

type WorkerCommand = {
  [K in WorkerRequest['type']]: Omit<Extract<WorkerRequest, {type: K}>, 'id'>;
}[WorkerRequest['type']];

const CUSTOM_STORAGE_KEY = 'waitgrade:custom-studio:v1';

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
    origin: 'Palo Alto',
    dest: 'San Francisco',
    operator: 'Caltrain Example',
    mode: 'RAIL' as ModeCode,
    distanceKm: 48.3,
    tFastMin: 38,
    wdDeps,
    weDeps,
  };
}

/**
 * Interactive client-side BYO GTFS .zip evaluator and what-if timetable simulator.
 */
export function CalculatorApp() {
  const [activeTab, setActiveTab] = useState<'gtfs' | 'custom'>('gtfs');

  // ---------- TAB 1: BYO GTFS WEB WORKER STATE ----------
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(1);
  const pendingHubNavRef = useRef<boolean>(false);
  const fileBufferRef = useRef<{name: string; buffer: ArrayBuffer} | null>(
    null,
  );

  const [railOnly, setRailOnly] = useState<boolean>(false);
  const [allowTransfers, setAllowTransfers] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [workerBusy, setWorkerBusy] = useState<string>('');
  const [workerError, setWorkerError] = useState<string>('');

  const [feedMeta, setFeedMeta] = useState<{
    feedName: string;
    routeCount: number;
    tripCount: number;
    dates: {weekday: string; saturday: string; sunday: string};
    stations: WorkerStationOption[];
  } | null>(null);

  const [originQuery, setOriginQuery] = useState<string>('');
  const [destQuery, setDestQuery] = useState<string>('');
  const [originId, setOriginId] = useState<string>('');
  const [destId, setDestId] = useState<string>('');
  const [odResult, setOdResult] = useState<OdSummarizeResult | null>(null);
  const [gtfsSchedDay, setGtfsSchedDay] = useState<'weekday' | 'sunday'>(
    'weekday',
  );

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
  const [wdText, setWdText] = useState<string>(() =>
    formatDeparturesCompact(initial.wdDeps),
  );
  const [weText, setWeText] = useState<string>(() =>
    formatDeparturesCompact(initial.weDeps),
  );
  const [customSchedDay, setCustomSchedDay] = useState<'weekday' | 'weekend'>(
    'weekday',
  );
  const [whatIfBanner, setWhatIfBanner] = useState<string>('');
  const [shareMsg, setShareMsg] = useState<string>('');

  // Clockface preset generator fields
  const [genPeakMin, setGenPeakMin] = useState<number>(15);
  const [genBaseMin, setGenBaseMin] = useState<number>(30);
  const [genStartHr, setGenStartHr] = useState<number>(6);
  const [genEndHr, setGenEndHr] = useState<number>(23);

  const postWorker = (req: WorkerCommand) => {
    const w = workerRef.current;
    if (!w) {
      return;
    }
    const id = reqIdRef.current++;
    w.postMessage({...req, id});
  };

  // Client-only Worker setup + URL #cfg= restore
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    if (window.location.hash.startsWith('#cfg=')) {
      const restored = decodeCalculatorHash(window.location.hash);
      if (restored) {
        setActiveTab('custom');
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

    const w = new Worker(new URL('./workers/gtfs.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = w;

    w.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      setWorkerBusy('');
      if (msg.type === 'ERROR') {
        setWorkerError(msg.message);
        pendingHubNavRef.current = false;
        return;
      }
      if (msg.type === 'LOADED') {
        setWorkerError('');
        setFeedMeta({
          feedName: msg.feedName,
          routeCount: msg.routeCount,
          tripCount: msg.tripCount,
          dates: msg.dates,
          stations: msg.stations,
        });
        const defO = msg.stations[0]?.id ?? '';
        const defD =
          msg.stations[Math.min(3, Math.max(0, msg.stations.length - 1))]?.id ??
          '';
        setOriginId(defO);
        setDestId(defD !== defO ? defD : (msg.stations[1]?.id ?? ''));
        return;
      }
      if (msg.type === 'OD_RESULT') {
        setWorkerError('');
        setOdResult(msg.result);
        return;
      }
      if (msg.type === 'STATION_HUB' && pendingHubNavRef.current) {
        pendingHubNavRef.current = false;
        const payload: CustomStudioPayload = {
          title: `${msg.station.name} (${msg.station.services[0]?.name ?? 'GTFS'})`,
          subtitle: msg.station.location,
          station: msg.station,
          createdAt: new Date().toISOString(),
        };
        window.localStorage.setItem(
          CUSTOM_STORAGE_KEY,
          JSON.stringify(payload),
        );
        window.location.href = '/studio?source=custom';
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
    setWorkerBusy('Evaluating corridor…');
    postWorker({
      type: 'EVAL_OD',
      originId,
      destId,
      allowTransfers,
    });
  }, [feedMeta, originId, destId, allowTransfers]);

  const loadZipFile = async (file: File) => {
    setWorkerError('');
    setWorkerBusy(`Reading ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      fileBufferRef.current = {name: file.name, buffer: buf.slice(0)};
      setWorkerBusy(`Parsing ${file.name} locally in Web Worker…`);
      const w = workerRef.current;
      if (!w) {
        return;
      }
      const id = reqIdRef.current++;
      // Pass copy so railOnly toggle can re-parse if needed
      const clone = buf.slice(0);
      w.postMessage(
        {
          id,
          type: 'LOAD_ZIP',
          name: file.name,
          buffer: clone,
          railOnly,
        } satisfies WorkerRequest,
        [clone],
      );
    } catch (err) {
      setWorkerBusy('');
      setWorkerError(
        err instanceof Error ? err.message : 'Failed to read .zip file',
      );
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
          type: 'LOAD_ZIP',
          name: saved.name,
          buffer: clone,
          railOnly: checked,
        } satisfies WorkerRequest,
        [clone],
      );
    }
  };

  const filteredOriginStations = useMemo(() => {
    if (!feedMeta) {
      return [];
    }
    const q = originQuery.trim().toLowerCase();
    const list = q
      ? feedMeta.stations.filter(
          (s) =>
            s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q),
        )
      : feedMeta.stations;
    return list.slice(0, 150);
  }, [feedMeta, originQuery]);

  const filteredDestStations = useMemo(() => {
    if (!feedMeta) {
      return [];
    }
    const q = destQuery.trim().toLowerCase();
    const list = q
      ? feedMeta.stations.filter(
          (s) =>
            s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q),
        )
      : feedMeta.stations;
    return list.slice(0, 150);
  }, [feedMeta, destQuery]);

  const handleSendGtfsHubToStudio = () => {
    if (!originId) {
      return;
    }
    pendingHubNavRef.current = true;
    setWorkerBusy('Building station poster snapshot…');
    postWorker({
      type: 'EVAL_STATION_HUB',
      originId,
      allowTransfers,
      maxDestinations: 12,
    });
  };

  // ---------- TAB 2 COMPUTATION ----------
  const customTier = useMemo(
    () => tierForDistance(Math.max(0.5, cDistKm)),
    [cDistKm],
  );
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
    setWhatIfBanner(
      `Generated clockface schedule (${pk}m peak / ${bs}m base).`,
    );
  };

  const handlePlusOneTrain = () => {
    const beforeHEff = wdEval.hEff;
    const beforeGrade = wdEval.displayGrade;
    const {nextDeps, addedMin, gapBeforeMin} = insertTrainInLargestActiveGap(
      wdDeps,
      Math.max(0, cTFastMin),
      customTier,
    );
    const afterEval = evaluateSyntheticDay(
      nextDeps,
      Math.max(0, cTFastMin),
      customTier,
    );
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
    const afterEval = evaluateSyntheticDay(
      nextDeps,
      Math.max(0, cTFastMin),
      customTier,
    );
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
    window.history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareMsg('Copied share URL!');
    } catch {
      setShareMsg('Updated URL hash!');
    }
    setTimeout(() => setShareMsg(''), 2600);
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
    window.location.href = '/studio?source=custom';
  };

  const gtfsDayStats = odResult
    ? gtfsSchedDay === 'weekday'
      ? odResult.weekday.withTransfers
      : pickWorseDay(
          odResult.saturday.withTransfers,
          odResult.sunday.withTransfers,
        )
    : null;
  const gtfsFirstLast = gtfsDayStats
    ? transitFirstLast(gtfsDayStats.departuresMod1440)
    : null;
  const customFirstLast = transitFirstLast(
    customSchedDay === 'weekday'
      ? wdEval.departuresMod1440
      : weEval.departuresMod1440,
  );
  const gradeAttr = (g: string): string => {
    const clean = g.replace('★', '');
    return clean === '—' || !clean ? 'none' : clean.toLowerCase();
  };

  return (
    <div class="island-stack">
      {/* Header & Mode Switcher */}
      <section class="web-card calc-header-card">
        <div class="calc-header-row">
          <div>
            <div class="mono calc-kicker">
              100% CLIENT-SIDE EVALUATOR · ZERO SERVER UPLOAD
            </div>
            <h1 class="calc-title">BYO GTFS Feed &amp; Schedule Simulator</h1>
            <p class="calc-subtitle">
              Grade any public transit agency directly in your browser Web
              Worker, or test "+1 train" timetable improvements.
            </p>
          </div>

          <div class="calc-tabs" role="tablist" aria-label="Calculator mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'gtfs'}
              onClick={() => setActiveTab('gtfs')}
              class={`calc-tab-btn${activeTab === 'gtfs' ? ' is-active' : ''}`}
            >
              1. Drop Any GTFS .zip
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'custom'}
              onClick={() => setActiveTab('custom')}
              class={`calc-tab-btn${activeTab === 'custom' ? ' is-active' : ''}`}
            >
              2. Custom Timetable &amp; What-If
            </button>
          </div>
        </div>
      </section>

      {/* ==================== TAB 1: BYO GTFS .ZIP ==================== */}
      {activeTab === 'gtfs' && (
        <div class="island-stack island-stack--md">
          <section class="web-card calc-header-card">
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
                if (f) {
                  void loadZipFile(f);
                }
              }}
              class={`calc-dropzone${isDragging ? ' is-dragging' : ''}`}
            >
              <input
                id="gtfs-file-input"
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  const f = (e.target as HTMLInputElement).files?.[0];
                  if (f) {
                    void loadZipFile(f);
                  }
                }}
                class="calc-file-input"
              />
              <span class="calc-dropzone-title">
                Drop a GTFS <span class="mono">.zip</span> file here, or click
                to choose a file
              </span>
              <span class="calc-dropzone-sub">
                Parsed 100% locally inside a browser Web Worker using fflate
                streaming CSV scan — no files ever leave your device.
              </span>
              {workerBusy && (
                <span class="mono calc-worker-busy">{workerBusy}</span>
              )}
            </label>

            <div class="calc-options-row">
              <label class="calc-checkbox-label">
                <input
                  type="checkbox"
                  checked={railOnly}
                  onChange={(e) =>
                    handleToggleRailOnly((e.target as HTMLInputElement).checked)
                  }
                />
                <span>
                  Rail / Metro / Ferry only (skip bus trips for faster parsing
                  on large regional feeds)
                </span>
              </label>

              <label class="calc-checkbox-label">
                <input
                  type="checkbox"
                  checked={allowTransfers}
                  onChange={(e) =>
                    setAllowTransfers((e.target as HTMLInputElement).checked)
                  }
                />
                <span>Include timed 1-transfer connections (2–15 min)</span>
              </label>
            </div>

            {workerError && <div class="calc-error-banner">{workerError}</div>}
          </section>

          {feedMeta && (
            <>
              {/* Feed Metadata + Origin / Destination Pickers */}
              <section class="web-card calc-meta-card">
                <div class="calc-meta-head">
                  <div>
                    <div class="calc-feed-name">{feedMeta.feedName}</div>
                    <div class="mono calc-feed-stats">
                      {feedMeta.routeCount} routes · {feedMeta.tripCount} trips
                      · {feedMeta.stations.length} active stations · Sample
                      dates: WD {feedMeta.dates.weekday} / Sat{' '}
                      {feedMeta.dates.saturday} / Sun {feedMeta.dates.sunday}
                    </div>
                  </div>
                  <button
                    type="button"
                    id="calc-gtfs-open-studio"
                    onClick={handleSendGtfsHubToStudio}
                    disabled={!originId}
                    class="calc-studio-outline-btn"
                  >
                    Build Station Poster &amp; Open in Studio →
                  </button>
                </div>

                <div class="grid-2col calc-od-pickers">
                  <div>
                    <label class="calc-picker-label">ORIGIN STATION</label>
                    <input
                      type="search"
                      placeholder="Filter origin stops…"
                      value={originQuery}
                      onInput={(e) =>
                        setOriginQuery((e.target as HTMLInputElement).value)
                      }
                      class="calc-picker-search"
                    />
                    <select
                      aria-label="Origin Station"
                      value={originId}
                      onChange={(e) =>
                        setOriginId((e.target as HTMLSelectElement).value)
                      }
                      class="calc-picker-select"
                    >
                      {filteredOriginStations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.weekdayDeps} WD)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label class="calc-picker-label">DESTINATION STATION</label>
                    <input
                      type="search"
                      placeholder="Filter destination stops…"
                      value={destQuery}
                      onInput={(e) =>
                        setDestQuery((e.target as HTMLInputElement).value)
                      }
                      class="calc-picker-search"
                    />
                    <select
                      aria-label="Destination Station"
                      value={destId}
                      onChange={(e) =>
                        setDestId((e.target as HTMLSelectElement).value)
                      }
                      class="calc-picker-select"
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
                <section class="web-card calc-panel-card">
                  <div class="calc-corridor-head">
                    <div>
                      <div class="calc-corridor-meta-row">
                        <span class="soft-chip mono calc-tier-chip">
                          {fmtKm(odResult.distanceKm)} · {odResult.tier} Tier
                        </span>
                        {odResult.weekday.withTransfers.minDurMin && (
                          <span class="mono calc-fastest-ride">
                            Fastest ride{' '}
                            {fmtDur(odResult.weekday.withTransfers.minDurMin)} (
                            {odResult.distanceSource})
                          </span>
                        )}
                      </div>
                      <h2 class="calc-corridor-title">
                        {odResult.origin} → {odResult.destination}
                      </h2>
                      <p class="calc-corridor-headline">
                        {convenienceHeadline(
                          odResult.summary.weekdayGrade,
                          odResult.summary.weekendGrade,
                        )}
                      </p>
                    </div>

                    <span
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: odResult.summary.weekdayGrade,
                          we: odResult.summary.weekendGrade,
                          size: 'hero',
                          lockup: 'bottom',
                          condense: true,
                          width: 'fixed',
                          wdSub:
                            odResult.summary.weekdayHEff !== null
                              ? `${odResult.summary.weekdayHEff.toFixed(1)}m wait`
                              : 'No service',
                          weSub:
                            odResult.summary.weekendHEff !== null
                              ? `${odResult.summary.weekendHEff.toFixed(1)}m wait`
                              : 'No service',
                        }),
                      }}
                    />
                  </div>

                  {/* Weekday & Weekend Metrics */}
                  {(() => {
                    const wd = odResult.weekday.withTransfers;
                    const we = pickWorseDay(
                      odResult.saturday.withTransfers,
                      odResult.sunday.withTransfers,
                    );
                    return (
                      <div class="grid-2col">
                        <div
                          class="calc-grade-box"
                          data-grade={gradeAttr(wd.displayGrade)}
                        >
                          <div class="mono calc-grade-box-kicker">
                            WEEKDAY ({odResult.weekday.date})
                          </div>
                          <div class="calc-grade-box-val">
                            {wd.hEff !== null
                              ? `~${wd.hEff.toFixed(1)} min effective wait`
                              : 'No trains scheduled'}
                          </div>
                          <div class="mono calc-grade-box-sub">
                            {wd.directKept} direct + {wd.transferKept} transfer
                            trips · Grade {wd.displayGrade}
                          </div>
                        </div>

                        <div
                          class="calc-grade-box"
                          data-grade={gradeAttr(we.displayGrade)}
                        >
                          <div class="mono calc-grade-box-kicker">
                            WEEKEND WORST DAY ({odResult.sunday.date})
                          </div>
                          <div class="calc-grade-box-val">
                            {we.hEff !== null
                              ? `~${we.hEff.toFixed(1)} min effective wait`
                              : 'No trains scheduled'}
                          </div>
                          <div class="mono calc-grade-box-sub">
                            {we.directKept} direct + {we.transferKept} transfer
                            trips · Grade {we.displayGrade}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 24h Schedule Bar */}
                  <div>
                    <div class="calc-sched-head">
                      <div>
                        <span class="calc-sched-title">
                          When trains run (24 hours)
                        </span>
                        {gtfsFirstLast && (
                          <span class="mono calc-sched-span">
                            {gtfsFirstLast[0]}–{gtfsFirstLast[1]}
                          </span>
                        )}
                      </div>
                      <div class="calc-day-pills">
                        <button
                          type="button"
                          onClick={() => setGtfsSchedDay('weekday')}
                          class={`calc-day-pill${gtfsSchedDay === 'weekday' ? ' is-active' : ''}`}
                        >
                          Weekday
                        </button>
                        <button
                          type="button"
                          onClick={() => setGtfsSchedDay('sunday')}
                          class={`calc-day-pill${gtfsSchedDay === 'sunday' ? ' is-active' : ''}`}
                        >
                          Sunday
                        </button>
                      </div>
                    </div>
                    <div
                      dangerouslySetInnerHTML={{
                        __html: riderScheduleBarSvg(
                          gtfsDayStats?.departuresMod1440 ?? [],
                          {
                            uid: `gtfs_calc_${gtfsSchedDay}`,
                            width: 680,
                          },
                        ),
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
      {activeTab === 'custom' && (
        <div class="grid-2col calc-custom-grid">
          {/* Left Column: Corridor Config & Departure Editor */}
          <section class="web-card calc-custom-col">
            <div class="calc-col-title">
              1. Corridor Parameters &amp; Schedule Input
            </div>

            <div class="grid-2col">
              <label class="calc-field-label">
                ORIGIN NAME
                <input
                  type="text"
                  value={cOrigin}
                  onInput={(e) =>
                    setCOrigin((e.target as HTMLInputElement).value)
                  }
                  class="calc-input"
                />
              </label>
              <label class="calc-field-label">
                DESTINATION NAME
                <input
                  type="text"
                  value={cDest}
                  onInput={(e) =>
                    setCDest((e.target as HTMLInputElement).value)
                  }
                  class="calc-input"
                />
              </label>
            </div>

            <div class="grid-2col">
              <label class="calc-field-label">
                OPERATOR / LINE
                <input
                  type="text"
                  value={cOperator}
                  onInput={(e) =>
                    setCOperator((e.target as HTMLInputElement).value)
                  }
                  class="calc-input"
                />
              </label>
              <label class="calc-field-label">
                MODE
                <select
                  value={cMode}
                  onChange={(e) =>
                    setCMode((e.target as HTMLSelectElement).value as ModeCode)
                  }
                  class="calc-input calc-input--select"
                >
                  {(
                    [
                      'RAIL',
                      'METRO',
                      'LRT',
                      'HSR',
                      'BRT',
                      'BUS',
                      'FERRY',
                    ] as ModeCode[]
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div class="grid-2col">
              <label class="calc-field-label">
                DISTANCE (KM) → {customTier.toUpperCase()} TIER
                <input
                  type="number"
                  min={0.5}
                  max={2500}
                  step={0.5}
                  value={cDistKm}
                  onInput={(e) =>
                    setCDistKm(
                      Number.parseFloat((e.target as HTMLInputElement).value) ||
                        1,
                    )
                  }
                  class="calc-input"
                />
              </label>
              <label class="calc-field-label">
                FASTEST RIDE TIME T_FAST (MIN)
                <input
                  type="number"
                  min={0}
                  max={720}
                  step={1}
                  value={cTFastMin}
                  onInput={(e) =>
                    setCTFastMin(
                      Number.parseFloat((e.target as HTMLInputElement).value) ||
                        0,
                    )
                  }
                  class="calc-input"
                />
              </label>
            </div>

            {/* Clockface Generator */}
            <div class="calc-subbox">
              <div class="calc-subbox-title">Clockface Preset Generator</div>
              <div class="grid-4col">
                <label class="calc-gen-label">
                  FIRST HR
                  <input
                    type="number"
                    min={0}
                    max={22}
                    value={genStartHr}
                    onInput={(e) =>
                      setGenStartHr(
                        Number.parseInt(
                          (e.target as HTMLInputElement).value,
                          10,
                        ) || 6,
                      )
                    }
                    class="calc-gen-input"
                  />
                </label>
                <label class="calc-gen-label">
                  LAST HR
                  <input
                    type="number"
                    min={1}
                    max={23}
                    value={genEndHr}
                    onInput={(e) =>
                      setGenEndHr(
                        Number.parseInt(
                          (e.target as HTMLInputElement).value,
                          10,
                        ) || 23,
                      )
                    }
                    class="calc-gen-input"
                  />
                </label>
                <label class="calc-gen-label">
                  PEAK (M)
                  <input
                    type="number"
                    min={3}
                    max={180}
                    value={genPeakMin}
                    onInput={(e) =>
                      setGenPeakMin(
                        Number.parseInt(
                          (e.target as HTMLInputElement).value,
                          10,
                        ) || 15,
                      )
                    }
                    class="calc-gen-input"
                  />
                </label>
                <label class="calc-gen-label">
                  BASE (M)
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={genBaseMin}
                    onInput={(e) =>
                      setGenBaseMin(
                        Number.parseInt(
                          (e.target as HTMLInputElement).value,
                          10,
                        ) || 30,
                      )
                    }
                    class="calc-gen-input"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleApplyClockface}
                class="soft-chip calc-gen-btn"
              >
                Generate Clockface Departures
              </button>
            </div>

            <label class="calc-field-label">
              WEEKDAY DEPARTURES ({wdDeps.length} trains — HH:MM)
              <textarea
                rows={4}
                value={wdText}
                onInput={(e) => {
                  const val = (e.target as HTMLTextAreaElement).value;
                  setWdText(val);
                  setWdDeps(parseDepartureTimesInput(val));
                  setWhatIfBanner('');
                }}
                class="mono calc-input calc-input--mono"
              />
            </label>

            <label class="calc-field-label">
              WEEKEND DEPARTURES ({weDeps.length} trains — HH:MM)
              <textarea
                rows={3}
                value={weText}
                onInput={(e) => {
                  const val = (e.target as HTMLTextAreaElement).value;
                  setWeText(val);
                  setWeDeps(parseDepartureTimesInput(val));
                }}
                class="mono calc-input calc-input--mono"
              />
            </label>
          </section>

          {/* Right Column: Live WaitGrade Output & What-If Simulator */}
          <section class="web-card calc-custom-out">
            <div class="calc-out-head">
              <div>
                <div class="calc-out-meta">
                  <span
                    dangerouslySetInnerHTML={{__html: modePillHtml(cMode)}}
                  />
                  <span class="mono calc-out-stats">
                    {fmtKm(cDistKm)} · {customTier} · W = {wdEval.wMin}m
                  </span>
                </div>
                <h2 class="calc-out-title">
                  {cOrigin} → {cDest}
                </h2>
                <p class="calc-out-headline">
                  {convenienceHeadline(
                    customSummary.weekdayGrade,
                    customSummary.weekendGrade,
                  )}
                </p>
              </div>

              <span
                dangerouslySetInnerHTML={{
                  __html: renderBadgeHtml({
                    wd: customSummary.weekdayGrade,
                    we: customSummary.weekendGrade,
                    size: 'hero',
                    lockup: 'bottom',
                    condense: true,
                    width: 'fixed',
                    wdSub:
                      wdEval.hEff !== null
                        ? `${wdEval.hEff.toFixed(1)}m wait`
                        : 'No service',
                    weSub:
                      weEval.hEff !== null
                        ? `${weEval.hEff.toFixed(1)}m wait`
                        : 'No service',
                  }),
                }}
              />
            </div>

            {/* What-If Simulator Actions */}
            <div class="calc-subbox calc-subbox--whatif">
              <div class="calc-subbox-title">What-If Timetable Experiments</div>
              <div class="calc-whatif-row">
                <button
                  type="button"
                  id="calc-plus-one-train"
                  onClick={handlePlusOneTrain}
                  class="calc-primary-btn"
                >
                  +1 Train in Largest Daytime Gap
                </button>
                <button
                  type="button"
                  id="calc-extend-hour"
                  onClick={handleExtendHour}
                  class="soft-chip calc-whatif-chip calc-whatif-chip--bold"
                >
                  Extend Service +1 Hour Later
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWeDeps([...wdDeps]);
                    setWeText(formatDeparturesCompact(wdDeps));
                    setWhatIfBanner('Copied weekday timetable to weekend.');
                  }}
                  class="soft-chip calc-whatif-chip"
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
                    setWhatIfBanner('');
                  }}
                  class="soft-chip calc-whatif-chip"
                >
                  Reset Example
                </button>
              </div>
              {whatIfBanner && (
                <div class="mono calc-whatif-banner" id="calc-whatif-banner">
                  {whatIfBanner}
                </div>
              )}
            </div>

            {/* Key Math Readout */}
            <div class="grid-2col">
              <div class="calc-math-box">
                <div class="mono calc-math-kicker">WEEKDAY</div>
                <div id="calc-custom-wd-heff" class="calc-math-val">
                  {wdEval.hEff !== null ? `${wdEval.hEff.toFixed(1)} min` : '—'}{' '}
                  ({wdEval.displayGrade})
                </div>
                <div class="mono calc-math-sub">
                  {wdEval.countActive} active / {wdEval.countRaw} total · M=
                  {wdEval.mMin}m cap
                </div>
              </div>

              <div class="calc-math-box">
                <div class="mono calc-math-kicker">WEEKEND</div>
                <div class="calc-math-val">
                  {weEval.hEff !== null ? `${weEval.hEff.toFixed(1)} min` : '—'}{' '}
                  ({weEval.displayGrade})
                </div>
                <div class="mono calc-math-sub">
                  {weEval.countActive} active / {weEval.countRaw} total · W=
                  {weEval.wMin}m
                </div>
              </div>
            </div>

            {/* 24h Schedule Bar */}
            <div>
              <div class="calc-sched-head calc-sched-head--compact">
                <span class="calc-sched-title calc-sched-title--sm">
                  24h Departure Strip{' '}
                  {customFirstLast
                    ? `(${customFirstLast[0]}–${customFirstLast[1]})`
                    : ''}
                </span>
                <div class="calc-day-pills">
                  <button
                    type="button"
                    onClick={() => setCustomSchedDay('weekday')}
                    class={`calc-day-pill calc-day-pill--sm${customSchedDay === 'weekday' ? ' is-active' : ''}`}
                  >
                    Weekday
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomSchedDay('weekend')}
                    class={`calc-day-pill calc-day-pill--sm${customSchedDay === 'weekend' ? ' is-active' : ''}`}
                  >
                    Weekend
                  </button>
                </div>
              </div>
              <div
                dangerouslySetInnerHTML={{
                  __html: riderScheduleBarSvg(
                    customSchedDay === 'weekday'
                      ? wdEval.departuresMod1440
                      : weEval.departuresMod1440,
                    {uid: `custom_${customSchedDay}`, width: 520},
                  ),
                }}
              />
            </div>

            {/* Share & Send to Print Studio */}
            <div class="calc-share-row">
              <button
                type="button"
                id="calc-copy-hash"
                onClick={() => void handleCopyShareHash()}
                class="soft-chip calc-copy-btn"
              >
                {shareMsg || 'Copy Shareable URL (#cfg=...)'}
              </button>
              <button
                type="button"
                id="calc-open-studio"
                onClick={handleOpenCustomInStudio}
                class="calc-studio-primary-btn"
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

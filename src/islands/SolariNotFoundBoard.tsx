/**
 * Interactive WaitGrade 404 split-flap (Solari) departure board island.
 * Displays four real stations around a middle Track 404 row showing the
 * missing pathname.
 */

import {useEffect, useRef, useState} from 'preact/hooks';
import {waitgradeLogoSvg} from '../design-system/logo.js';
import {
  advanceTrainQueue,
  buildSolariRoster,
  createInitialTrainQueue,
  formatMinuteClock,
  formatPathForSolari,
  getTrack404Status,
  INITIAL_TRAIN_OFFSETS,
  SOLARI_DEST_LEN,
  SOLARI_STATUS_LEN,
  SOLARI_TRACK_LEN,
  type SolariStationSeed,
  type SolariTrack404Status,
  type SolariTrainSlot,
  type SolariTrainStatus,
  rolloverDepartedTrains,
} from './solari-board-logic.js';
import {
  applyFlapGroup,
  CELL_STAGGER_MS,
  collectFlapControllers,
  fitTextToLength,
  type FlapController,
} from './solari-flap-dom.js';
import './SolariNotFoundBoard.css';

const CLOCK_POLL_MS = 15_000;
const DEPARTED_DWELL_MS = 1_600;
const GRADE_FLAP_LEN = 1;
const MISSING_TIME_TEXT = '--:--';
const MISSING_GRADE_TEXT = '—';
const TRACK_404_TEXT = '404';
const TRACK_404_INSERT_INDEX = 2;
// Fixed initial minute keeps SSR markup deterministic until the mount effect reads wall time.
const INITIAL_FALLBACK_MINUTE = 9 * 60;
const LOGO_SVG = waitgradeLogoSvg(18, {darkBg: true});

/** Props accepted by {@link SolariNotFoundBoard}. */
export interface SolariNotFoundBoardProps {
  readonly roster: readonly SolariStationSeed[];
}

interface FlapGroupProps {
  readonly text: string;
  readonly length: number;
  readonly align?: 'left' | 'right';
  readonly groupKey: string;
  readonly variantClass?: string;
  readonly cellClass?: string;
}

interface ClockFlapGroupProps {
  readonly timeText: string;
  readonly groupKey: string;
  readonly cellClass?: string;
}

interface RowControllerSet {
  readonly time: readonly FlapController[];
  readonly dest: readonly FlapController[];
  readonly grade: readonly FlapController[];
  readonly track: readonly FlapController[];
  readonly status: readonly FlapController[];
}

const FLAP_HALVES: readonly string[] = [
  'top-static',
  'bottom-static',
  'top-flip',
  'bottom-flip',
];
const STATUS_CLASS_BY_VALUE: Readonly<Record<SolariTrainStatus, string>> = {
  DEPARTING: 'is-departing',
  BOARDING: 'is-boarding',
  'ON TIME': 'is-ontime',
  DEPARTED: 'is-departed',
};
const GRADE_CLASS_BY_LETTER: Readonly<Record<string, string>> = {
  A: 'is-grade-a',
  B: 'is-grade-b',
  C: 'is-grade-c',
  D: 'is-grade-d',
  F: 'is-grade-f',
};

function currentWallMinute(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function track404Variant(status: SolariTrack404Status): string {
  return status === 'STILL NONE' ? 'is-departed' : 'is-noservice';
}

function gradeLetter(grade: string): string {
  return grade.trim().slice(0, 1).toUpperCase();
}

function gradeVariant(grade: string): string {
  return GRADE_CLASS_BY_LETTER[gradeLetter(grade)] ?? 'is-grade-none';
}

function gradeGlyph(grade: string): string {
  const letter = gradeLetter(grade);
  return letter in GRADE_CLASS_BY_LETTER ? letter : MISSING_GRADE_TEXT;
}

function clockDigits(timeText: string): string {
  return timeText.replace(':', '').slice(0, 4);
}

function readGroupControllers(
  root: HTMLElement | null,
  groupKey: string,
): readonly FlapController[] {
  const group = root?.querySelector<HTMLElement>(
    `[data-flap-group="${groupKey}"]`,
  );
  return group ? collectFlapControllers(group) : [];
}

function readRowSet(root: HTMLElement, prefix: string): RowControllerSet {
  return {
    time: readGroupControllers(root, `${prefix}-time`),
    dest: readGroupControllers(root, `${prefix}-dest`),
    grade: readGroupControllers(root, `${prefix}-grade`),
    track: readGroupControllers(root, `${prefix}-track`),
    status: readGroupControllers(root, `${prefix}-status`),
  };
}

function cancelRowControllers(rowSet: RowControllerSet): void {
  for (const group of Object.values(rowSet)) {
    for (const ctrl of group) {
      ctrl.cancel();
    }
  }
}

function FlapCell({
  char,
  cellClass,
}: {
  readonly char: string;
  readonly cellClass?: string;
}) {
  const fullClass = cellClass
    ? `solari-cell flap-cell ${cellClass}`
    : 'solari-cell flap-cell';

  return (
    <span class={fullClass}>
      {FLAP_HALVES.map((half) => (
        <span class={`flap-half ${half}`} key={half}>
          <span class="flap-glyph">{char}</span>
        </span>
      ))}
    </span>
  );
}

function FlapGroup({
  text,
  length,
  align = 'left',
  groupKey,
  variantClass,
  cellClass,
}: FlapGroupProps) {
  const chars = fitTextToLength(text, length, align).split('');
  const groupClass = variantClass
    ? `solari-flap-group ${variantClass}`
    : 'solari-flap-group';

  return (
    <span class={groupClass} data-flap-group={groupKey} aria-hidden="true">
      {chars.map((char, idx) => (
        <FlapCell
          char={char}
          cellClass={cellClass}
          key={`${groupKey}-${idx}`}
        />
      ))}
    </span>
  );
}

function ClockFlapGroup({timeText, groupKey, cellClass}: ClockFlapGroupProps) {
  const digits = fitTextToLength(clockDigits(timeText), 4, 'right').split('');
  const sepClass = cellClass ? `flap-sep ${cellClass}` : 'flap-sep';

  return (
    <span
      class="solari-flap-group solari-clock-group"
      data-flap-group={groupKey}
      aria-hidden="true"
    >
      <FlapCell char={digits[0]} cellClass={cellClass} />
      <FlapCell char={digits[1]} cellClass={cellClass} />
      <span class={sepClass} aria-hidden="true">
        :
      </span>
      <FlapCell char={digits[2]} cellClass={cellClass} />
      <FlapCell char={digits[3]} cellClass={cellClass} />
    </span>
  );
}

function buildRowSummary(slot: SolariTrainSlot): string {
  return `${formatMinuteClock(slot.departMinute)} — ${slot.destination} — Grade ${slot.grade}, Track ${slot.track}, ${slot.status}`;
}

function renderTrainRow(
  slot: SolariTrainSlot,
  initialSlot: SolariTrainSlot,
  idx: number,
) {
  return (
    <a class="solari-row solari-row-link" href={slot.href} key={idx}>
      <span class="sr-only">{buildRowSummary(slot)}</span>
      <span class="solari-field solari-field-time">
        <ClockFlapGroup
          timeText={formatMinuteClock(initialSlot.departMinute)}
          groupKey={`row-${idx}-time`}
        />
      </span>
      <span class="solari-field solari-field-dest">
        <FlapGroup
          text={initialSlot.destination}
          length={SOLARI_DEST_LEN}
          groupKey={`row-${idx}-dest`}
        />
      </span>
      <span class="solari-field solari-field-grade">
        <FlapGroup
          text={gradeGlyph(initialSlot.grade)}
          length={GRADE_FLAP_LEN}
          groupKey={`row-${idx}-grade`}
          variantClass={gradeVariant(slot.grade)}
          cellClass="is-wide"
        />
      </span>
      <span class="solari-field solari-field-track">
        <FlapGroup
          text={initialSlot.track}
          length={SOLARI_TRACK_LEN}
          align="right"
          groupKey={`row-${idx}-track`}
        />
      </span>
      <span class="solari-field solari-field-status solari-cell-status">
        <FlapGroup
          text={initialSlot.status}
          length={SOLARI_STATUS_LEN}
          groupKey={`row-${idx}-status`}
          variantClass={STATUS_CLASS_BY_VALUE[slot.status]}
        />
      </span>
    </a>
  );
}

/**
 * Renders the machined beveled dark-steel WaitGrade split-flap departure board
 * with four clickable real stations and Track 404 anchored in the middle row.
 */
export function SolariNotFoundBoard({roster}: SolariNotFoundBoardProps) {
  const safeRoster = roster.length > 0 ? roster : buildSolariRoster([]);
  // Frozen initial strings keep Preact from overwriting imperative flap glyphs or .is-flipping mid-flip.
  const [initialBoard] = useState(() => ({
    clockText: formatMinuteClock(INITIAL_FALLBACK_MINUTE),
    trains: createInitialTrainQueue(safeRoster, INITIAL_FALLBACK_MINUTE),
    pathLabel: formatPathForSolari('/'),
    track404Status: getTrack404Status(0),
  }));

  const boardRef = useRef<HTMLDivElement | null>(null);
  const nextRosterIndexRef = useRef<number>(INITIAL_TRAIN_OFFSETS.length);
  const nextIdRef = useRef<number>(INITIAL_TRAIN_OFFSETS.length + 1);
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef<boolean>(false);
  const lastMinuteRef = useRef<number>(INITIAL_FALLBACK_MINUTE);
  const trainsRef = useRef<readonly SolariTrainSlot[]>(initialBoard.trains);

  const [nowMinute, setNowMinute] = useState<number>(INITIAL_FALLBACK_MINUTE);
  const [trains, setTrains] = useState<readonly SolariTrainSlot[]>(
    initialBoard.trains,
  );
  const [pathLabel, setPathLabel] = useState<string>(initialBoard.pathLabel);
  const [departureCycles, setDepartureCycles] = useState<number>(0);

  const clockText = formatMinuteClock(nowMinute);
  const track404Status = getTrack404Status(departureCycles);
  const leadingTrains = trains.slice(0, TRACK_404_INSERT_INDEX);
  const trailingTrains = trains.slice(TRACK_404_INSERT_INDEX);

  const controllersRef = useRef<{
    clock: readonly FlapController[];
    rows: readonly RowControllerSet[];
    row404: RowControllerSet;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const root = boardRef.current;
    if (root === null) {
      return;
    }

    const rowSets: RowControllerSet[] = INITIAL_TRAIN_OFFSETS.map((_, idx) =>
      readRowSet(root, `row-${idx}`),
    );
    const controllerBundle = {
      clock: readGroupControllers(root, 'clock'),
      rows: rowSets,
      row404: readRowSet(root, 'row-404'),
    };
    controllersRef.current = controllerBundle;

    const liveMinute = currentWallMinute();
    const initialPath = formatPathForSolari(
      typeof window === 'undefined' ? '/' : window.location.pathname,
    );
    const liveQueue = createInitialTrainQueue(safeRoster, liveMinute);
    nextRosterIndexRef.current = INITIAL_TRAIN_OFFSETS.length;
    nextIdRef.current = INITIAL_TRAIN_OFFSETS.length + 1;
    lastMinuteRef.current = liveMinute;
    trainsRef.current = liveQueue;

    setNowMinute(liveMinute);
    setPathLabel(initialPath);
    setTrains(liveQueue);

    const pollInterval = setInterval(() => {
      if (!mountedRef.current) {
        return;
      }
      const tickMinute = currentWallMinute();
      if (tickMinute === lastMinuteRef.current) {
        return;
      }
      lastMinuteRef.current = tickMinute;
      const advanced = advanceTrainQueue(trainsRef.current, tickMinute);
      trainsRef.current = advanced.trains;
      setNowMinute(tickMinute);
      setTrains(advanced.trains);

      if (advanced.departedCount > 0 && dwellTimerRef.current === null) {
        dwellTimerRef.current = setTimeout(() => {
          dwellTimerRef.current = null;
          if (!mountedRef.current) {
            return;
          }
          const next = rolloverDepartedTrains(
            trainsRef.current,
            safeRoster,
            lastMinuteRef.current,
            nextRosterIndexRef.current,
            nextIdRef.current,
          );
          nextRosterIndexRef.current = next.nextRosterIndex;
          nextIdRef.current = next.nextId;
          trainsRef.current = next.trains;
          setTrains(next.trains);
          if (next.rolledOver > 0) {
            setDepartureCycles((cycles) => cycles + next.rolledOver);
          }
        }, DEPARTED_DWELL_MS);
      }
    }, CLOCK_POLL_MS);

    return () => {
      mountedRef.current = false;
      clearInterval(pollInterval);
      if (dwellTimerRef.current !== null) {
        clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = null;
      }
      for (const ctrl of controllerBundle.clock) {
        ctrl.cancel();
      }
      for (const set of controllerBundle.rows) {
        cancelRowControllers(set);
      }
      cancelRowControllers(controllerBundle.row404);
      controllersRef.current = null;
    };
  }, []);

  useEffect(() => {
    const bundle = controllersRef.current;
    if (bundle === null) {
      return;
    }
    const reduced = prefersReducedMotion();

    const halfStagger = Math.round(CELL_STAGGER_MS / 2);
    applyFlapGroup(bundle.clock, clockDigits(clockText), {
      reduced,
      staggerMs: CELL_STAGGER_MS,
    });

    for (let idx = 0; idx < bundle.rows.length; idx += 1) {
      const slot = trains[idx];
      const rowSet = bundle.rows[idx];
      if (slot === undefined || rowSet === undefined) {
        continue;
      }
      const depart = clockDigits(formatMinuteClock(slot.departMinute));
      applyFlapGroup(rowSet.time, depart, {reduced, staggerMs: halfStagger});
      applyFlapGroup(rowSet.dest, slot.destination, {reduced});
      applyFlapGroup(rowSet.grade, gradeGlyph(slot.grade), {
        reduced,
        staggerMs: 0,
      });
      applyFlapGroup(rowSet.track, slot.track, {
        reduced,
        align: 'right',
        staggerMs: halfStagger,
      });
      applyFlapGroup(rowSet.status, slot.status, {reduced});
    }

    applyFlapGroup(bundle.row404.time, clockDigits(MISSING_TIME_TEXT), {
      reduced,
    });
    applyFlapGroup(bundle.row404.dest, pathLabel, {reduced});
    applyFlapGroup(bundle.row404.grade, MISSING_GRADE_TEXT, {reduced});
    applyFlapGroup(bundle.row404.track, TRACK_404_TEXT, {
      reduced,
      align: 'right',
    });
    applyFlapGroup(bundle.row404.status, track404Status, {reduced});
  }, [clockText, trains, pathLabel, track404Status]);

  return (
    <div
      class="solari-board solari-housing"
      ref={boardRef}
      role="region"
      aria-label="WaitGrade departure board"
    >
      <span class="solari-bolt is-tl" aria-hidden="true" />
      <span class="solari-bolt is-tr" aria-hidden="true" />
      <span class="solari-bolt is-bl" aria-hidden="true" />
      <span class="solari-bolt is-br" aria-hidden="true" />

      <div class="solari-topbar">
        <div class="solari-brand">
          <span
            class="solari-brand-logo"
            aria-hidden="true"
            dangerouslySetInnerHTML={{__html: LOGO_SVG}}
          />
          <span class="solari-brand-title">WAITGRADE · DEPARTURES</span>
        </div>
        <div class="solari-clock-wrap">
          <ClockFlapGroup
            timeText={initialBoard.clockText}
            groupKey="clock"
            cellClass="is-amber"
          />
          <span class="sr-only">Current time {clockText}</span>
        </div>
      </div>

      <div class="solari-col-head" aria-hidden="true">
        <span class="solari-col-time">TIME</span>
        <span class="solari-col-dest">DESTINATION</span>
        <span class="solari-col-grade">GRD</span>
        <span class="solari-col-track">TRK</span>
        <span class="solari-col-status">STATUS</span>
      </div>

      <div class="solari-rows">
        {leadingTrains.map((slot, idx) =>
          renderTrainRow(slot, initialBoard.trains[idx] ?? slot, idx),
        )}

        <div class="solari-row is-404">
          <span class="sr-only">
            Track 404 — {pathLabel} — {track404Status}
          </span>
          <span class="solari-field solari-field-time">
            <ClockFlapGroup
              timeText={MISSING_TIME_TEXT}
              groupKey="row-404-time"
              cellClass="is-amber"
            />
          </span>
          <span class="solari-field solari-field-dest">
            <FlapGroup
              text={initialBoard.pathLabel}
              length={SOLARI_DEST_LEN}
              groupKey="row-404-dest"
              cellClass="is-amber"
            />
          </span>
          <span class="solari-field solari-field-grade">
            <FlapGroup
              text={MISSING_GRADE_TEXT}
              length={GRADE_FLAP_LEN}
              groupKey="row-404-grade"
              variantClass="is-grade-none"
              cellClass="is-wide"
            />
          </span>
          <span class="solari-field solari-field-track">
            <FlapGroup
              text={TRACK_404_TEXT}
              length={SOLARI_TRACK_LEN}
              align="right"
              groupKey="row-404-track"
              cellClass="is-red"
            />
          </span>
          <span class="solari-field solari-field-status solari-cell-status">
            <FlapGroup
              text={initialBoard.track404Status}
              length={SOLARI_STATUS_LEN}
              groupKey="row-404-status"
              variantClass={track404Variant(track404Status)}
            />
          </span>
        </div>

        {trailingTrains.map((slot, idx) => {
          const slotIdx = idx + TRACK_404_INSERT_INDEX;
          return renderTrainRow(
            slot,
            initialBoard.trains[slotIdx] ?? slot,
            slotIdx,
          );
        })}
      </div>
    </div>
  );
}

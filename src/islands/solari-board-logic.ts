/**
 * Pure state, formatting, roster curation, and drum-sequencing
 * logic for the WaitGrade 404 split-flap departure board.
 */

/** Character order printed on the physical split-flap drum. */
export const SOLARI_DRUM = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/:.…∞—';

/** Fixed character width for destination flaps. */
export const SOLARI_DEST_LEN = 20;

/** Fixed character width for service status flaps. */
export const SOLARI_STATUS_LEN = 10;

/** Fixed character width for track number flaps. */
export const SOLARI_TRACK_LEN = 3;

/**
 * Minute offsets applied to the four initial scheduled departures so initial
 * load displays lively `DEPARTING`, `BOARDING`, `ON TIME`, and `ON TIME` rows.
 */
export const INITIAL_TRAIN_OFFSETS: readonly number[] = [0, 1, 4, 7];

/** Headway in minutes appended when rolling over departed rows. */
export const ROLLOVER_HEADWAY_MIN = 3;

/** Departed-cycle count after which Track 404 updates to `STILL NONE`. */
export const STILL_NONE_THRESHOLD = 3;

/** Minimum number of stations required to populate the four-row board. */
export const MIN_ROSTER_SIZE = 4;

/** Maximum curated stations kept in the live rotation roster. */
export const MAX_ROSTER_SIZE = 12;

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = MINUTES_PER_HOUR * HOURS_PER_DAY;
const DEFAULT_DRUM_STEPS = 6;
const EMPTY_PATH_LABEL = 'NOT FOUND';
const DEFAULT_GRADE = '--';
const UNKNOWN_CHAR = ' ';
const ELLIPSIS_CHAR = '…';
const STATION_CODE_LEN = 3;
const STATION_CODE_PAD = 'X';
const LABEL_SEPARATORS: readonly string[] = [' ', '-', '/'];
const TRAILING_SEPARATOR_RE = /[- /]+$/;

const CURATED_TRACKS: readonly string[] = [
  '01',
  '07',
  '12',
  '03',
  '05',
  '09',
  '14',
  '02',
  '06',
  '11',
  '08',
  '10',
];

/** Live status text displayed on station departure rows. */
export type SolariTrainStatus =
  'DEPARTING' | 'BOARDING' | 'ON TIME' | 'DEPARTED';

/** Status text displayed on the fixed Track 404 row. */
export type SolariTrack404Status = 'NO SERVICE' | 'STILL NONE';

/** Raw station input accepted by {@link buildSolariRoster}. */
export interface SolariStationInput {
  readonly name: string;
  readonly href?: string;
  readonly id?: string;
  readonly slug?: string;
  readonly code?: string;
  readonly wdGrade?: string;
  readonly isFeatured?: boolean;
}

/** Normalized station entry used by the split-flap board rotation. */
export interface SolariStationSeed {
  readonly name: string;
  readonly href: string;
  readonly grade: string;
  readonly code: string;
}

/** One scheduled departure slot rendered in the four-row queue. */
export interface SolariTrainSlot {
  readonly id: number;
  readonly departMinute: number;
  readonly destination: string;
  readonly href: string;
  readonly grade: string;
  readonly track: string;
  readonly status: SolariTrainStatus;
}

/** Result of advancing train statuses against the current wall-clock minute. */
export interface AdvanceQueueResult {
  readonly trains: readonly SolariTrainSlot[];
  readonly departedCount: number;
}

/** Result of rolling departed trains out and appending fresh hub departures. */
export interface RolloverQueueResult {
  readonly trains: readonly SolariTrainSlot[];
  readonly nextRosterIndex: number;
  readonly nextId: number;
  readonly rolledOver: number;
}

const ICONIC_HUB_PATTERNS: readonly RegExp[] = [
  /grand central/i,
  /tokyo station/i,
  /z[uü]rich hb/i,
  /embarcadero/i,
  /gare de lyon/i,
  /times sq.*42/i,
  /chicago union/i,
  /washington union/i,
  /toronto union/i,
  /berlin hbf/i,
  /shin-?osaka/i,
  /los angeles union|la union/i,
];

const FALLBACK_ROSTER: readonly SolariStationSeed[] = [
  {name: 'GRAND CENTRAL', href: '/explore', grade: 'A', code: 'GCT'},
  {name: 'TOKYO STATION', href: '/explore', grade: 'A', code: 'TYO'},
  {name: 'ZURICH HB', href: '/explore', grade: 'A', code: 'ZRH'},
  {name: 'SF EMBARCADERO', href: '/explore', grade: 'A', code: 'EMB'},
  {name: 'PARIS GARE DE LYON', href: '/explore', grade: 'A', code: 'PLY'},
  {name: 'TIMES SQ-42 ST', href: '/explore', grade: 'A', code: 'TSQ'},
];

const ALLOWED_CHAR_SET = new Set(SOLARI_DRUM.split(''));

/** Wraps an arbitrary integer minute value into `[0, 1439]`. */
function normalizeMinute(totalMinutes: number): number {
  const truncated = Math.trunc(totalMinutes);
  return ((truncated % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/**
 * Signed minute delta `(departMinute - nowMinute)` across midnight rollover.
 * Values in `(-720, 720]` preserve shortest circular clock distance.
 */
function signedClockDelta(nowMinute: number, departMinute: number): number {
  const raw = normalizeMinute(departMinute) - normalizeMinute(nowMinute);
  if (raw <= -MINUTES_PER_DAY / 2) {
    return raw + MINUTES_PER_DAY;
  }
  if (raw > MINUTES_PER_DAY / 2) {
    return raw - MINUTES_PER_DAY;
  }
  return raw;
}

/** Maps a single character to uppercase if present on {@link SOLARI_DRUM}. */
function toDrumChar(char: string): string {
  const upper = char.slice(0, 1).toUpperCase();
  return ALLOWED_CHAR_SET.has(upper) ? upper : UNKNOWN_CHAR;
}

/** Normalizes arbitrary text into uppercase drum-safe characters. */
function sanitizeToDrum(raw: string): string {
  const folded = raw.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  let out = '';
  for (const ch of folded.toUpperCase()) {
    out += ALLOWED_CHAR_SET.has(ch) ? ch : '-';
  }
  return out
    .replace(/-{2,}/g, '-')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[- ]+|[- ]+$/g, '');
}

/** Picks a curated two-digit track number for the given queue index. */
function deriveTrackCode(index: number): string {
  const len = CURATED_TRACKS.length;
  const wrapped = ((Math.trunc(index) % len) + len) % len;
  return CURATED_TRACKS[wrapped];
}

/** Derives a compact uppercase station code from a normalized station name. */
function deriveStationCode(name: string): string {
  const letters = name.replace(/[^A-Z0-9]/g, '');
  return letters
    .slice(0, STATION_CODE_LEN)
    .padEnd(STATION_CODE_LEN, STATION_CODE_PAD);
}

/** Computes train status from signed minutes remaining until departure. */
function statusForDelta(deltaMinutes: number): SolariTrainStatus {
  if (deltaMinutes < 0) {
    return 'DEPARTED';
  }
  if (deltaMinutes === 0) {
    return 'DEPARTING';
  }
  if (deltaMinutes === 1) {
    return 'BOARDING';
  }
  return 'ON TIME';
}

/**
 * Truncates `text` to `length` characters using a word-friendly trailing `…`
 * so long station names like `MILLBRAE TRANSIT CENTER` become
 * `MILLBRAE TRANSIT…` instead of cutting mid-word.
 */
export function truncateSolariLabel(
  text: string,
  length = SOLARI_DEST_LEN,
): string {
  if (length <= 0) {
    return '';
  }
  if (text.length <= length) {
    return text;
  }
  if (length === 1) {
    return ELLIPSIS_CHAR;
  }

  const budget = length - 1;
  const nextChar = text[budget];
  const candidate = text.slice(0, budget);

  if (LABEL_SEPARATORS.includes(nextChar)) {
    const trimmed = candidate.replace(TRAILING_SEPARATOR_RE, '');
    return `${trimmed}${ELLIPSIS_CHAR}`;
  }

  let lastBreak = -1;
  for (const sep of LABEL_SEPARATORS) {
    const idx = candidate.lastIndexOf(sep);
    if (idx > lastBreak) {
      lastBreak = idx;
    }
  }

  if (lastBreak > 0) {
    const trimmed = candidate
      .slice(0, lastBreak)
      .replace(TRAILING_SEPARATOR_RE, '');
    if (trimmed.length > 0) {
      return `${trimmed}${ELLIPSIS_CHAR}`;
    }
  }

  return `${candidate.replace(TRAILING_SEPARATOR_RE, '')}${ELLIPSIS_CHAR}`;
}

/** Formats a minute-of-day integer as zero-padded `HH:MM` (wraps at midnight). */
export function formatMinuteClock(totalMinutes: number): string {
  const wrapped = normalizeMinute(totalMinutes);
  const hours = Math.floor(wrapped / MINUTES_PER_HOUR);
  const minutes = wrapped % MINUTES_PER_HOUR;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Formats a URL pathname for the fixed Track 404 split-flap destination field.
 * Decodes valid percent-encoding, folds diacritics, strips outer slashes,
 * substitutes drum-safe characters, and truncates cleanly with `…`.
 */
export function formatPathForSolari(
  rawPath: string,
  length = SOLARI_DEST_LEN,
): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    decoded = rawPath;
  }
  const stripped = decoded.replace(/^\/+|\/+$/g, '').trim();
  const sanitized = sanitizeToDrum(stripped);
  if (sanitized.length === 0) {
    return truncateSolariLabel(EMPTY_PATH_LABEL, length);
  }
  return truncateSolariLabel(sanitized, length);
}

/**
 * Computes the intermediate drum characters stepped when flipping from
 * `fromChar` to `toChar`. Returns an empty array when already aligned.
 */
export function computeDrumSequence(
  fromChar: string,
  toChar: string,
  maxSteps = DEFAULT_DRUM_STEPS,
): readonly string[] {
  const start = toDrumChar(fromChar);
  const end = toDrumChar(toChar);
  if (start === end || maxSteps <= 0) {
    return [];
  }
  const drumLen = SOLARI_DRUM.length;
  const fromIdx = SOLARI_DRUM.indexOf(start);
  const toIdx = SOLARI_DRUM.indexOf(end);
  const distance = (toIdx - fromIdx + drumLen) % drumLen;

  if (distance <= maxSteps) {
    const seq: string[] = [];
    for (let step = 1; step <= distance; step += 1) {
      seq.push(SOLARI_DRUM[(fromIdx + step) % drumLen]);
    }
    return seq;
  }

  const seq: string[] = [];
  for (let step = 1; step <= maxSteps; step += 1) {
    const offset = Math.round((step * distance) / maxSteps);
    seq.push(SOLARI_DRUM[(fromIdx + offset) % drumLen]);
  }
  seq[seq.length - 1] = end;
  return seq;
}

function resolveStationHref(entry: SolariStationInput): string {
  if (entry.href !== undefined && entry.href.length > 0) {
    return entry.href;
  }
  if (entry.id !== undefined && entry.id.length > 0) {
    return `/station/${entry.id}`;
  }
  if (entry.slug !== undefined && entry.slug.length > 0) {
    return `/station/${entry.slug}`;
  }
  return '/explore';
}

/**
 * Curates an ordered split-flap rotation roster preferring iconic global hubs,
 * then featured stations, then remaining entries up to {@link MAX_ROSTER_SIZE}.
 * Falls back to safe `/explore` defaults when input is empty.
 */
export function buildSolariRoster(
  stations: readonly SolariStationInput[],
): readonly SolariStationSeed[] {
  if (stations.length === 0) {
    return FALLBACK_ROSTER;
  }

  const seenHrefs = new Set<string>();
  const picked: SolariStationSeed[] = [];

  const tryAdd = (entry: SolariStationInput): void => {
    const href = resolveStationHref(entry);
    if (picked.length >= MAX_ROSTER_SIZE || seenHrefs.has(href)) {
      return;
    }
    const cleanName = sanitizeToDrum(entry.name);
    if (cleanName.length === 0) {
      return;
    }
    seenHrefs.add(href);
    picked.push({
      name: truncateSolariLabel(cleanName, SOLARI_DEST_LEN),
      href,
      grade: (entry.wdGrade ?? DEFAULT_GRADE).toUpperCase().slice(0, 2),
      code:
        entry.code !== undefined && entry.code.length > 0
          ? entry.code.toUpperCase().slice(0, STATION_CODE_LEN)
          : deriveStationCode(cleanName),
    });
  };

  for (const pattern of ICONIC_HUB_PATTERNS) {
    const match = stations.find((station) => pattern.test(station.name));
    if (match !== undefined) {
      tryAdd(match);
    }
  }

  for (const station of stations) {
    if (station.isFeatured === true) {
      tryAdd(station);
    }
  }

  for (const station of stations) {
    tryAdd(station);
  }

  if (picked.length === 0) {
    return FALLBACK_ROSTER;
  }

  if (picked.length < MIN_ROSTER_SIZE) {
    const base = [...picked];
    let idx = 0;
    while (picked.length < MIN_ROSTER_SIZE) {
      picked.push(base[idx % base.length]);
      idx += 1;
    }
  }

  return picked;
}

/** Creates the initial four-row departure queue anchored to `nowMinute`. */
export function createInitialTrainQueue(
  roster: readonly SolariStationSeed[],
  nowMinute: number,
): readonly SolariTrainSlot[] {
  const safeRoster = roster.length > 0 ? roster : FALLBACK_ROSTER;
  return INITIAL_TRAIN_OFFSETS.map((offset, idx) => {
    const seed = safeRoster[idx % safeRoster.length];
    const departMinute = normalizeMinute(nowMinute + offset);
    return {
      id: idx + 1,
      departMinute,
      destination: truncateSolariLabel(seed.name, SOLARI_DEST_LEN),
      href: seed.href,
      grade: seed.grade,
      track: deriveTrackCode(idx),
      status: statusForDelta(signedClockDelta(nowMinute, departMinute)),
    };
  });
}

/** Re-evaluates each slot's status against `nowMinute`. */
export function advanceTrainQueue(
  queue: readonly SolariTrainSlot[],
  nowMinute: number,
): AdvanceQueueResult {
  let departedCount = 0;
  const trains = queue.map((slot) => {
    const status = statusForDelta(
      signedClockDelta(nowMinute, slot.departMinute),
    );
    if (status === 'DEPARTED') {
      departedCount += 1;
    }
    if (status === slot.status) {
      return slot;
    }
    return {...slot, status};
  });
  return {trains, departedCount};
}

/**
 * Drops departed trains, shifts remaining rows up, and appends new departures
 * from `roster` spaced by {@link ROLLOVER_HEADWAY_MIN} after the latest
 * remaining future departure (or `nowMinute` after multi-minute sleep).
 */
export function rolloverDepartedTrains(
  queue: readonly SolariTrainSlot[],
  roster: readonly SolariStationSeed[],
  nowMinute: number,
  nextRosterIndex: number,
  nextId: number,
): RolloverQueueResult {
  const safeRoster = roster.length > 0 ? roster : FALLBACK_ROSTER;
  const targetSize = INITIAL_TRAIN_OFFSETS.length;
  const surviving = queue.filter((slot) => slot.status !== 'DEPARTED');
  const rolledOver = queue.length - surviving.length;

  if (rolledOver === 0 && surviving.length >= targetSize) {
    return {
      trains: surviving,
      nextRosterIndex,
      nextId,
      rolledOver: 0,
    };
  }

  let anchorDelta = 0;
  for (const slot of surviving) {
    const delta = signedClockDelta(nowMinute, slot.departMinute);
    if (delta > anchorDelta) {
      anchorDelta = delta;
    }
  }

  const nextTrains: SolariTrainSlot[] = [...surviving];
  let cursorRoster = nextRosterIndex;
  let cursorId = nextId;
  while (nextTrains.length < targetSize) {
    anchorDelta += ROLLOVER_HEADWAY_MIN;
    const departMinute = normalizeMinute(nowMinute + anchorDelta);
    const seed = safeRoster[cursorRoster % safeRoster.length];
    nextTrains.push({
      id: cursorId,
      departMinute,
      destination: truncateSolariLabel(seed.name, SOLARI_DEST_LEN),
      href: seed.href,
      grade: seed.grade,
      track: deriveTrackCode(cursorId - 1),
      status: statusForDelta(anchorDelta),
    });
    cursorRoster += 1;
    cursorId += 1;
  }

  return {
    trains: nextTrains,
    nextRosterIndex: cursorRoster,
    nextId: cursorId,
    rolledOver,
  };
}

/** Returns the Track 404 status label after `departureCycles` rollovers. */
export function getTrack404Status(
  departureCycles: number,
): SolariTrack404Status {
  return departureCycles >= STILL_NONE_THRESHOLD ? 'STILL NONE' : 'NO SERVICE';
}

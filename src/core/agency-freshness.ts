import type {AgencyDirectoryEntry} from './types.js';

/** Visual freshness severity tier for an agency feed or snapshot. */
export type FreshnessTier = 'fresh' | 'aging' | 'stale';

/** Schedule calendar expiration window classification derived from GTFS `calendarEndDate`. */
export type CalendarWindowStatus = 'ok' | 'expiring' | 'expired' | 'unknown';

/** Derived rider-facing freshness badge state for a single agency feed. */
export interface FeedFreshnessStatus {
  tier: FreshnessTier;
  label: 'Fresh' | 'Aging' | 'Stale';
  detail: string;
  ageDays: number | null;
  referenceDate: string;
  calendarStatus: CalendarWindowStatus;
  daysUntilCalendarEnd: number | null;
  hasFetchError: boolean;
}

const MS_PER_DAY = 86_400_000;

/**
 * Parse a YYYY-MM-DD or ISO-8601 timestamp string into epoch milliseconds,
 * interpreting bare YYYY-MM-DD dates as UTC midnight (`endOfDay` optional).
 */
function parseDateMs(raw: string | undefined, endOfDay = false): number | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T${endOfDay ? '23:59:59' : '00:00:00'}Z`
    : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Format YYYY-MM-DD or ISO-8601 timestamp concisely as `YYYY-MM-DD`.
 */
export function formatDateYmd(raw: string | undefined): string {
  if (!raw) {
    return '—';
  }
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : raw;
}

/**
 * Compute days remaining until a feed's GTFS calendar window expires.
 * Negative values indicate an already expired schedule window.
 */
export function computeCalendarDaysRemaining(
  calendarEndDate: string | undefined,
  nowMs: number = Date.now(),
): number | null {
  const endMs = parseDateMs(calendarEndDate, true);
  if (endMs === null) {
    return null;
  }
  return Math.floor((endMs - nowMs) / MS_PER_DAY);
}

/**
 * Compute a feed's freshness pill classification (`Fresh <=14d`, `Aging 15-45d`, `Stale >45d`,
 * expired/expiring `calendarEndDate`, or pipeline fetch error).
 */
export function computeFeedFreshness(
  entry: Pick<AgencyDirectoryEntry, 'repDates' | 'calendarEndDate' | 'health'>,
  nowMs: number = Date.now(),
): FeedFreshnessStatus {
  const checkedAt = entry.health?.checkedAt;
  const updatedAt = entry.health?.updatedAt;
  const compiledAt = entry.health?.compiledAt;
  const freshnessIso =
    checkedAt ?? updatedAt ?? compiledAt ?? entry.repDates.weekday;
  const refMs = parseDateMs(freshnessIso, false);
  const ageDays =
    refMs === null
      ? null
      : Math.max(0, Math.floor((nowMs - refMs) / MS_PER_DAY));
  const referenceDate = formatDateYmd(
    updatedAt ?? compiledAt ?? checkedAt ?? entry.repDates.weekday,
  );

  const daysUntilCalendarEnd = computeCalendarDaysRemaining(
    entry.calendarEndDate,
    nowMs,
  );
  let calendarStatus: CalendarWindowStatus = 'unknown';
  if (daysUntilCalendarEnd !== null) {
    if (daysUntilCalendarEnd < 0) {
      calendarStatus = 'expired';
    } else if (daysUntilCalendarEnd <= 14) {
      calendarStatus = 'expiring';
    } else {
      calendarStatus = 'ok';
    }
  }

  const consecutiveFailures = entry.health?.consecutiveFailures ?? 0;
  const hasFetchError =
    entry.health?.status === 'error' || consecutiveFailures > 0;

  let tier: FreshnessTier = 'fresh';
  if (
    hasFetchError ||
    calendarStatus === 'expired' ||
    (daysUntilCalendarEnd !== null && daysUntilCalendarEnd <= 7) ||
    (ageDays !== null && ageDays > 45)
  ) {
    tier = 'stale';
  } else if (
    (ageDays !== null && ageDays > 14) ||
    calendarStatus === 'expiring'
  ) {
    tier = 'aging';
  }

  const label =
    tier === 'fresh' ? 'Fresh' : tier === 'aging' ? 'Aging' : 'Stale';

  let detail: string;
  if (hasFetchError) {
    detail =
      consecutiveFailures > 1
        ? `Feed refresh failing (${consecutiveFailures}x) · last snapshot ${referenceDate}`
        : `Last feed refresh failed · snapshot ${referenceDate}`;
  } else if (calendarStatus === 'expired') {
    detail = `Published GTFS calendar ended ${formatDateYmd(entry.calendarEndDate)}`;
  } else if (calendarStatus === 'expiring' && daysUntilCalendarEnd !== null) {
    detail = `Schedule expires in ${daysUntilCalendarEnd}d (${formatDateYmd(entry.calendarEndDate)})`;
  } else if (ageDays === 0) {
    detail =
      checkedAt || updatedAt
        ? `Verified today (${referenceDate})`
        : `Schedule date ${referenceDate}`;
  } else if (ageDays !== null) {
    detail =
      checkedAt || updatedAt
        ? `Verified ${ageDays}d ago (${referenceDate})`
        : `Snapshot ${ageDays}d old (${referenceDate})`;
  } else {
    detail = `Schedule date ${referenceDate}`;
  }

  return {
    tier,
    label,
    detail,
    ageDays,
    referenceDate,
    calendarStatus,
    daysUntilCalendarEnd,
    hasFetchError,
  };
}

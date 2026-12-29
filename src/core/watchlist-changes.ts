import type {
  ChangeDirection,
  ChangelogData,
  RecentChangedBadge,
} from './types.js';
import type {WatchlistItem} from './watchlist.js';

/** Matched 7-day grade or schedule change metadata for a pinned watchlist card. */
export interface WatchlistChangeHint {
  readonly dir: ChangeDirection;
  readonly date: string;
  readonly period?: 'wd' | 'we';
  readonly label: string;
  readonly href: string;
}

function stripHrefQuery(href: string): string {
  const qIdx = href.indexOf('?');
  const hIdx = href.indexOf('#');
  const cut =
    qIdx >= 0 && hIdx >= 0 ? Math.min(qIdx, hIdx) : qIdx >= 0 ? qIdx : hIdx;
  return (cut >= 0 ? href.slice(0, cut) : href).trim().toLowerCase();
}

function extractTripChangeKey(item: WatchlistItem): string | null {
  if (item.changeKey) {
    const clean = item.changeKey.trim().toLowerCase().replace('/', '__');
    if (clean.includes('__')) {
      return clean;
    }
  }
  const path = stripHrefQuery(item.href);
  const pathMatch = path.match(/^\/trip\/([^/]+)\/([^/]+)$/);
  if (pathMatch) {
    return `${pathMatch[1]}__${pathMatch[2]}`;
  }
  const idClean = item.id
    .trim()
    .toLowerCase()
    .replace(/^trip:/, '');
  const colonIdx = idClean.indexOf(':');
  const baseId = colonIdx >= 0 ? idClean.slice(0, colonIdx) : idClean;
  if (baseId.includes('__')) {
    return baseId;
  }
  if (baseId.includes('/')) {
    return baseId.replace('/', '__');
  }
  return null;
}

function extractStationChangeKey(item: WatchlistItem): string | null {
  if (item.changeKey) {
    return item.changeKey.trim().toLowerCase();
  }
  const path = stripHrefQuery(item.href);
  const pathMatch = path.match(/^\/station\/([^/]+)$/);
  if (pathMatch) {
    return pathMatch[1];
  }
  const idClean = item.id
    .trim()
    .toLowerCase()
    .replace(/^station:/, '');
  const colonIdx = idClean.indexOf(':');
  const baseId = colonIdx >= 0 ? idClean.slice(0, colonIdx) : idClean;
  return baseId || null;
}

function matchesBadgeDirection(kind: string, dir: ChangeDirection): boolean {
  if (dir === 'up') {
    return kind === 'grade-up' || kind === 'headway-up';
  }
  if (dir === 'down') {
    return kind === 'grade-down' || kind === 'headway-down';
  }
  return true;
}

function resolveChangePeriod(
  dayEvents: ReadonlyArray<{
    kind: string;
    date: string;
    period?: 'wd' | 'we';
  }>,
  category: 'corridor' | 'station',
  hrefPath: string,
  badge: RecentChangedBadge,
  changelog: ChangelogData,
): 'wd' | 'we' | undefined {
  const dirEvents = dayEvents.filter((ev) =>
    matchesBadgeDirection(ev.kind, badge.dir),
  );
  const datedEvents = dirEvents.filter((ev) => ev.date === badge.date);
  const pool =
    datedEvents.length > 0
      ? datedEvents
      : dirEvents.length > 0
        ? dirEvents
        : dayEvents;

  const periods = new Set<'wd' | 'we'>();
  for (const ev of pool) {
    if (ev.period === 'wd' || ev.period === 'we') {
      periods.add(ev.period);
    }
  }
  if (periods.size === 0) {
    const highlights = (changelog.recentHighlights ?? []).filter(
      (h) =>
        h.category === category &&
        stripHrefQuery(h.href) === hrefPath &&
        matchesBadgeDirection(h.kind, badge.dir),
    );
    for (const h of highlights) {
      if (h.period === 'wd' || h.period === 'we') {
        periods.add(h.period);
      }
    }
  }
  return periods.size === 1 ? Array.from(periods)[0] : undefined;
}

function resolveTripPeriod(
  tripKey: string,
  badge: RecentChangedBadge,
  changelog: ChangelogData,
): 'wd' | 'we' | undefined {
  const slashSlug = tripKey.replace('__', '/');
  const dayEvents = (changelog.days ?? []).flatMap((day) =>
    (day.corridorChanges ?? []).filter(
      (ev) =>
        ev.tripKey.toLowerCase() === tripKey ||
        ev.tripSlug.toLowerCase() === slashSlug,
    ),
  );
  return resolveChangePeriod(
    dayEvents,
    'corridor',
    `/trip/${slashSlug}`,
    badge,
    changelog,
  );
}

function resolveStationPeriod(
  stationSlug: string,
  badge: RecentChangedBadge,
  changelog: ChangelogData,
): 'wd' | 'we' | undefined {
  const dayEvents = (changelog.days ?? []).flatMap((day) =>
    (day.stationChanges ?? []).filter(
      (ev) => ev.slug.toLowerCase() === stationSlug,
    ),
  );
  return resolveChangePeriod(
    dayEvents,
    'station',
    `/station/${stationSlug}`,
    badge,
    changelog,
  );
}

function formatChangeLabel(
  dir: ChangeDirection,
  period: 'wd' | 'we' | undefined,
): string {
  const prefix = period === 'we' ? 'WE ' : period === 'wd' ? 'WD ' : '';
  if (dir === 'down') {
    return `${prefix}Grade ↓ this week`;
  }
  if (dir === 'up') {
    return `${prefix}Grade ↑ this week`;
  }
  return 'Updated this week';
}

/**
 * Matches pinned `trip` and `station` watchlist entries against `/api/v1/changes`
 * (`recentChangedSlugs`, `days`, and `recentHighlights`). Never emits synthetic
 * change hints for `near` area pins.
 */
export function matchWatchlistChanges(
  items: readonly WatchlistItem[],
  changelog: ChangelogData | null | undefined,
): Record<string, WatchlistChangeHint> {
  const hints: Record<string, WatchlistChangeHint> = {};
  if (!changelog || !changelog.recentChangedSlugs || items.length === 0) {
    return hints;
  }

  for (const item of items) {
    if (item.kind === 'near') {
      continue;
    }
    if (item.kind === 'trip') {
      const tripKey = extractTripChangeKey(item);
      if (!tripKey) {
        continue;
      }
      const badge = changelog.recentChangedSlugs.trips?.[tripKey];
      if (!badge) {
        continue;
      }
      const period = resolveTripPeriod(tripKey, badge, changelog);
      hints[item.id] = {
        dir: badge.dir,
        date: badge.date,
        ...(period ? {period} : {}),
        label: formatChangeLabel(badge.dir, period),
        href: `/changes?q=${encodeURIComponent(item.title)}`,
      };
      continue;
    }

    if (item.kind === 'station') {
      const stationSlug = extractStationChangeKey(item);
      if (!stationSlug) {
        continue;
      }
      const badge = changelog.recentChangedSlugs.stations?.[stationSlug];
      if (!badge) {
        continue;
      }
      const period = resolveStationPeriod(stationSlug, badge, changelog);
      hints[item.id] = {
        dir: badge.dir,
        date: badge.date,
        ...(period ? {period} : {}),
        label: formatChangeLabel(badge.dir, period),
        href: `/changes?q=${encodeURIComponent(item.title)}`,
      };
    }
  }

  return hints;
}

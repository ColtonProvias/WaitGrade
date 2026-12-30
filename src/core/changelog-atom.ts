import {Feed} from 'feed';
import {xmlEsc} from './xml-escape.js';
import {SITE_ORIGIN} from './constants.js';
import {formatDeltaMinutes} from './units.js';
import type {
  ChangelogData,
  ChangelogDayBucket,
  CorridorChangeEvent,
  CoverageChangeEvent,
  StationChangeEvent,
} from './types.js';

/** Hard byte cap (`50 KB`) enforced on served `/changes.xml` Atom feeds. */
export const CHANGES_XML_MAX_BYTES = 50 * 1024;

const ALLOWED_ATOM_KINDS = new Set<string>([
  'grade-up',
  'grade-down',
  'line-removed',
  'agency-removed',
]);

interface AtomEntryRecord {
  id: string;
  title: string;
  link: string;
  updatedIso: string;
  category: string;
  summary: string;
}

/**
 * Escapes `&`, `<`, `>`, `"`, and `'` and strips illegal XML 1.0 control characters.
 */
export function escapeXml(value: string): string {
  return xmlEsc(value);
}

function formatCorridorEntry(
  c: CorridorChangeEvent,
  updatedIso: string,
  siteOrigin: string,
): AtomEntryRecord {
  const periodLabel = c.period === 'wd' ? 'Weekday' : 'Weekend';
  const beforeLabel = c.before247 ? `${c.before} (24/7)` : c.before;
  const afterLabel = c.after247 ? `${c.after} (24/7)` : c.after;
  const ops = c.operators.join(' & ');
  const prefix = c.kind === 'grade-up' ? '[↑ Upgrade]' : '[↓ Downgrade]';
  const title = `${prefix} ${ops} ${c.originName} → ${c.destName}: ${periodLabel} ${beforeLabel} → ${afterLabel}`;
  const dateNote =
    c.prevDate && c.nextDate && c.prevDate !== c.nextDate
      ? ` Dates: ${c.prevDate} → ${c.nextDate}.`
      : '';
  const deltaNote =
    c.deltaHEff !== null
      ? ` Effective spacing Δ ${formatDeltaMinutes(c.deltaHEff)} (${c.driverDay}).`
      : '';
  const triggerNote =
    c.trigger === 'spec-update'
      ? ' Trigger: WaitGrade grading method update.'
      : c.trigger === 'config-update'
        ? ' Trigger: WaitGrade feed config update.'
        : c.trigger === 'compiler-update'
          ? ' Trigger: WaitGrade data processing update.'
          : ' Trigger: upstream GTFS refresh.';
  return {
    id: `tag:waitgrade.org,${c.date}:${c.id}`,
    title,
    link: `${siteOrigin}/trip/${c.tripSlug}`,
    updatedIso,
    category: c.kind,
    summary: `${title}.${deltaNote}${dateNote}${triggerNote}`,
  };
}

function formatStationEntry(
  s: StationChangeEvent,
  updatedIso: string,
  siteOrigin: string,
): AtomEntryRecord {
  const services = s.services.join(' & ');
  const prefix = s.kind === 'grade-up' ? '[↑ Upgrade]' : '[↓ Downgrade]';
  const periodLabel = s.period === 'we' ? 'Weekend' : 'Weekday';
  const beforeVal = s.before ?? '—';
  const afterVal = s.after ?? '—';
  const beforeLabel = s.before247 ? `${beforeVal} (24/7)` : beforeVal;
  const afterLabel = s.after247 ? `${afterVal} (24/7)` : afterVal;
  const detail = `: ${periodLabel} ${beforeLabel} → ${afterLabel}`;
  const title = `${prefix} ${services} ${s.name}${detail}`;
  return {
    id: `tag:waitgrade.org,${s.date}:${s.id}`,
    title,
    link: `${siteOrigin}/station/${s.slug}`,
    updatedIso,
    category: s.kind,
    summary: `${title}. Station ${s.code}. Trigger: ${s.trigger}.`,
  };
}

function formatCoverageEntry(
  l: CoverageChangeEvent,
  updatedIso: string,
  siteOrigin: string,
  feedEntityIdById?: ReadonlyMap<string, string>,
): AtomEntryRecord {
  const subject =
    l.kind === 'agency-removed'
      ? `${l.feedName} agency feed`
      : `${l.feedName} ${l.routeShortName ?? l.routeId ?? 'line'}`;
  const title = `[− Removed] ${subject}`;
  const link =
    l.kind === 'agency-removed'
      ? `${siteOrigin}/agencies`
      : `${siteOrigin}/agency/${encodeURIComponent(feedEntityIdById?.get(l.feedId) ?? l.feedId)}`;
  return {
    id: `tag:waitgrade.org,${l.date}:${l.id}`,
    title,
    link,
    updatedIso,
    category: l.kind,
    summary: `${title}. Trigger: ${l.trigger}.`,
  };
}

function collectEntriesFromBucket(
  bucket: ChangelogDayBucket,
  siteOrigin: string,
  feedEntityIdById?: ReadonlyMap<string, string>,
): AtomEntryRecord[] {
  const out: AtomEntryRecord[] = [];
  for (const c of bucket.corridorChanges) {
    if (c.kind === 'grade-up' || c.kind === 'grade-down') {
      out.push(formatCorridorEntry(c, bucket.updatedAt, siteOrigin));
    }
  }
  for (const s of bucket.stationChanges) {
    if (s.kind === 'grade-up' || s.kind === 'grade-down') {
      out.push(formatStationEntry(s, bucket.updatedAt, siteOrigin));
    }
  }
  for (const l of bucket.lineChanges) {
    if (l.kind === 'line-removed' || l.kind === 'agency-removed') {
      out.push(
        formatCoverageEntry(l, bucket.updatedAt, siteOrigin, feedEntityIdById),
      );
    }
  }
  return out;
}

/**
 * Parses an ISO timestamp, falling back to `fallback` when it is missing or invalid so a
 * malformed changelog date cannot make `feed` throw while rendering.
 */
function toValidDate(value: string | undefined, fallback: Date): Date {
  const parsed = value ? new Date(value) : fallback;
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

/**
 * Serializes the feed with `feed`. Entry titles and summaries are emitted by `feed` as
 * `type="html"`, so they are escaped first (which also strips illegal XML 1.0 characters)
 * and therefore still display as plain text.
 */
function renderFeedXmlWithEntries(
  changelog: ChangelogData,
  entries: readonly AtomEntryRecord[],
  siteOrigin: string,
): string {
  const now = new Date();
  const feed = new Feed({
    id: `${siteOrigin}/changes.xml`,
    title: 'WaitGrade Recent Schedule & Grade Changes',
    description:
      'Rolling 7-day WaitGrade letter-grade changes and service removals across fixed-route GTFS feeds.',
    link: `${siteOrigin}/changes`,
    feedLinks: {atom: `${siteOrigin}/changes.xml`},
    updated: toValidDate(changelog.lastCheckedAt, now),
    author: {name: 'WaitGrade', link: siteOrigin},
    copyright: '',
  });
  for (const e of entries) {
    feed.addItem({
      id: e.id,
      title: escapeXml(e.title),
      link: e.link,
      date: toValidDate(e.updatedIso, now),
      description: escapeXml(e.summary),
      category: [{term: e.category}],
    });
  }
  return `${feed.atom1()}\n`;
}

/**
 * Generates a strictly `< 50 KB` valid Atom 1.0 XML feed containing only letter-grade
 * changes and service removals (falling back to 30-day `recentHighlights` on quiet 7-day windows).
 * Pass `feedEntityIdById` to link `line-removed` entries via canonical agency entity IDs
 * instead of raw feed IDs.
 */
export function renderChangelogAtomXml(
  changelog: ChangelogData,
  siteOrigin = SITE_ORIGIN,
  feedEntityIdById?: ReadonlyMap<string, string>,
): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  const entries: AtomEntryRecord[] = [];
  for (const day of changelog.days) {
    entries.push(
      ...collectEntriesFromBucket(day, cleanOrigin, feedEntityIdById),
    );
  }

  if (entries.length === 0 && changelog.recentHighlights.length > 0) {
    for (const h of changelog.recentHighlights) {
      if (!ALLOWED_ATOM_KINDS.has(h.kind)) {
        continue;
      }
      const prefix =
        h.kind === 'grade-up'
          ? '[↑ Upgrade]'
          : h.kind === 'grade-down'
            ? '[↓ Downgrade]'
            : '[− Removed]';
      entries.push({
        id: `tag:waitgrade.org,${h.date}:${h.id}`,
        title: `${prefix} ${h.title} (${h.subtitle})`,
        link: h.href.startsWith('http') ? h.href : `${cleanOrigin}${h.href}`,
        updatedIso: `${h.date}T09:00:00.000Z`,
        category: h.kind,
        summary: `${h.title} — ${h.subtitle}`,
      });
    }
  }

  const encoder = new TextEncoder();
  const capped = entries.slice(0, 60);
  let xml = renderFeedXmlWithEntries(changelog, capped, cleanOrigin);
  while (
    encoder.encode(xml).byteLength >= CHANGES_XML_MAX_BYTES &&
    capped.length > 0
  ) {
    capped.pop();
    xml = renderFeedXmlWithEntries(changelog, capped, cleanOrigin);
  }
  return xml;
}

import {xmlEsc} from '../design-system/tokens.js';
import {SITE_ORIGIN} from './constants.js';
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
  const periodLabel = c.period === 'wd' ? 'WD' : 'WE';
  const ops = c.operators.join(' & ');
  const prefix = c.kind === 'grade-up' ? '[↑ Upgrade]' : '[↓ Downgrade]';
  const title = `${prefix} ${ops} ${c.originName} → ${c.destName}: ${periodLabel} ${c.before} → ${c.after}`;
  const dateNote =
    c.prevDate && c.nextDate && c.prevDate !== c.nextDate
      ? ` Dates: ${c.prevDate} → ${c.nextDate}.`
      : '';
  const deltaNote =
    c.deltaHEff !== null
      ? ` Effective wait spacing Δ ${c.deltaHEff > 0 ? '+' : ''}${c.deltaHEff.toFixed(1)}m (${c.driverDay}).`
      : '';
  const triggerNote =
    c.trigger === 'config-update'
      ? ' Trigger: WaitGrade configuration update.'
      : c.trigger === 'compiler-update'
        ? ' Trigger: WaitGrade compiler update.'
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
  const periodLabel = s.period === 'we' ? 'WE' : 'WD';
  const detail = `: ${periodLabel} ${s.before ?? '—'} → ${s.after ?? '—'}`;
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
): AtomEntryRecord {
  const subject =
    l.kind === 'agency-removed'
      ? `${l.feedName} agency feed`
      : `${l.feedName} ${l.routeShortName ?? l.routeId ?? 'line'}`;
  const title = `[− Removed] ${subject}`;
  return {
    id: `tag:waitgrade.org,${l.date}:${l.id}`,
    title,
    link: `${siteOrigin}/agencies#${l.feedId}`,
    updatedIso,
    category: l.kind,
    summary: `${title}. Trigger: ${l.trigger}.`,
  };
}

function collectEntriesFromBucket(
  bucket: ChangelogDayBucket,
  siteOrigin: string,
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
      out.push(formatCoverageEntry(l, bucket.updatedAt, siteOrigin));
    }
  }
  return out;
}

function renderFeedXmlWithEntries(
  changelog: ChangelogData,
  entries: readonly AtomEntryRecord[],
  siteOrigin: string,
): string {
  const updated = changelog.lastCheckedAt || new Date().toISOString();
  const entryXml = entries
    .map(
      (e) =>
        `  <entry>\n` +
        `    <id>${escapeXml(e.id)}</id>\n` +
        `    <title>${escapeXml(e.title)}</title>\n` +
        `    <link href="${escapeXml(e.link)}" rel="alternate" type="text/html" />\n` +
        `    <updated>${escapeXml(e.updatedIso)}</updated>\n` +
        `    <category term="${escapeXml(e.category)}" />\n` +
        `    <summary>${escapeXml(e.summary)}</summary>\n` +
        `  </entry>`,
    )
    .join('\n');

  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<feed xmlns="http://www.w3.org/2005/Atom">\n` +
    `  <id>${escapeXml(`${siteOrigin}/changes.xml`)}</id>\n` +
    `  <title>WaitGrade Recent Schedule &amp; Grade Changes</title>\n` +
    `  <subtitle>Rolling 7-day WaitGrade letter-grade changes and service removals across fixed-route GTFS feeds.</subtitle>\n` +
    `  <link href="${escapeXml(`${siteOrigin}/changes`)}" rel="alternate" type="text/html" />\n` +
    `  <link href="${escapeXml(`${siteOrigin}/changes.xml`)}" rel="self" type="application/atom+xml" />\n` +
    `  <updated>${escapeXml(updated)}</updated>\n` +
    `  <author>\n` +
    `    <name>WaitGrade</name>\n` +
    `    <uri>${escapeXml(siteOrigin)}</uri>\n` +
    `  </author>\n` +
    (entryXml ? `${entryXml}\n` : '') +
    `</feed>\n`
  );
}

/**
 * Generates a strictly `< 50 KB` valid Atom 1.0 XML feed containing only letter-grade
 * changes and service removals (falling back to 30-day `recentHighlights` on quiet 7-day windows).
 */
export function renderChangelogAtomXml(
  changelog: ChangelogData,
  siteOrigin = SITE_ORIGIN,
): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  const entries: AtomEntryRecord[] = [];
  for (const day of changelog.days) {
    entries.push(...collectEntriesFromBucket(day, cleanOrigin));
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

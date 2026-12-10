import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {SITE_ORIGIN} from '../src/core/constants.js';
import type {
  ChangelogData,
  ChangelogDayBucket,
  CorridorChangeEvent,
  CoverageChangeEvent,
  StationChangeEvent,
} from '../src/core/types.js';
import {xmlEsc} from '../src/design-system/tokens.js';
import {ensureBaselineChangelog} from './changelog-diff.js';
import {DEFAULT_DATA_V1_DIR, REPO_ROOT, takeArg} from './lib/cli-utils.js';

/** Hard byte cap (`50 KB`) enforced on generated `public/changes.xml`. */
export const CHANGES_XML_MAX_BYTES = 50 * 1024;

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
  const prefix =
    c.kind === 'grade-up'
      ? '[↑ Upgrade]'
      : c.kind === 'grade-down'
        ? '[↓ Downgrade]'
        : c.kind === 'headway-up'
          ? '[↑ Faster]'
          : '[↓ Slower]';
  const title =
    c.tier === 1
      ? `${prefix} ${ops} ${c.originName} → ${c.destName}: ${periodLabel} ${c.before} → ${c.after}`
      : `${prefix} ${ops} ${c.originName} → ${c.destName}: ${periodLabel} ${c.prevHEff?.toFixed(1) ?? '—'}m → ${c.nextHEff?.toFixed(1) ?? '—'}m eff.`;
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
  let prefix = '[Changed]';
  let detail = '';
  if (s.kind === 'grade-up') {
    prefix = '[↑ Upgrade]';
    const p = s.period === 'we' ? 'WE' : 'WD';
    detail = `: ${p} ${s.before ?? '—'} → ${s.after ?? '—'}`;
  } else if (s.kind === 'grade-down') {
    prefix = '[↓ Downgrade]';
    const p = s.period === 'we' ? 'WE' : 'WD';
    detail = `: ${p} ${s.before ?? '—'} → ${s.after ?? '—'}`;
  } else if (s.kind === 'headway-up') {
    prefix = '[↑ Faster]';
    const p = s.period === 'we' ? 'WE' : 'WD';
    detail = `: ${p} ${s.prevHEff?.toFixed(1) ?? '—'}m → ${s.nextHEff?.toFixed(1) ?? '—'}m`;
  } else if (s.kind === 'headway-down') {
    prefix = '[↓ Slower]';
    const p = s.period === 'we' ? 'WE' : 'WD';
    detail = `: ${p} ${s.prevHEff?.toFixed(1) ?? '—'}m → ${s.nextHEff?.toFixed(1) ?? '—'}m`;
  } else if (s.kind === 'station-added') {
    prefix = '[+ Added]';
    detail = ` (${s.city})`;
  } else if (s.kind === 'station-removed') {
    prefix = '[− Removed]';
    detail = ` (${s.city})`;
  }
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
  const isAdd = l.kind === 'agency-added' || l.kind === 'line-added';
  const prefix = isAdd ? '[+ Added]' : '[− Removed]';
  const subject =
    l.kind === 'agency-added' || l.kind === 'agency-removed'
      ? `${l.feedName} agency feed`
      : `${l.feedName} ${l.routeShortName ?? l.routeId ?? 'line'}`;
  const title = `${prefix} ${subject}`;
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
    out.push(formatCorridorEntry(c, bucket.updatedAt, siteOrigin));
  }
  for (const s of bucket.stationChanges) {
    out.push(formatStationEntry(s, bucket.updatedAt, siteOrigin));
  }
  for (const l of bucket.lineChanges) {
    out.push(formatCoverageEntry(l, bucket.updatedAt, siteOrigin));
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
    `  <subtitle>Rolling 7-day transit frequency, grade, and network coverage changes across WaitGrade fixed-route GTFS feeds.</subtitle>\n` +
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
 * Generates a strictly `< 50 KB` valid Atom 1.0 XML feed for Tier 1–3 changelog events
 * (falling back to 30-day `recentHighlights` on quiet 7-day windows).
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
      const prefix =
        h.kind === 'grade-up'
          ? '[↑ Upgrade]'
          : h.kind === 'grade-down'
            ? '[↓ Downgrade]'
            : h.kind === 'headway-up'
              ? '[↑ Faster]'
              : h.kind === 'headway-down'
                ? '[↓ Slower]'
                : h.kind === 'station-added' ||
                    h.kind === 'agency-added' ||
                    h.kind === 'line-added'
                  ? '[+ Added]'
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

  const capped = entries.slice(0, 60);
  let xml = renderFeedXmlWithEntries(changelog, capped, cleanOrigin);
  while (
    Buffer.byteLength(xml, 'utf-8') >= CHANGES_XML_MAX_BYTES &&
    capped.length > 0
  ) {
    capped.pop();
    xml = renderFeedXmlWithEntries(changelog, capped, cleanOrigin);
  }
  return xml;
}

/**
 * Reads `changelog.json` from `dataDir` (optionally creating a baseline first) and
 * writes Atom 1.0 XML atomically to `outPath`.
 */
export function writeChangelogAtomXml(
  dataDir: string,
  outPath: string,
  ensureBaseline = false,
): {bytes: number; entries: number} {
  const changelog = ensureBaseline
    ? ensureBaselineChangelog(dataDir)
    : (JSON.parse(
        readFileSync(join(dataDir, 'changelog.json'), 'utf-8'),
      ) as ChangelogData);
  const xml = renderChangelogAtomXml(changelog);
  mkdirSync(dirname(outPath), {recursive: true});
  const tmpPath = `${outPath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, xml, 'utf-8');
    renameSync(tmpPath, outPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
  const entryCount = (xml.match(/<entry>/g) ?? []).length;
  return {
    bytes: Buffer.byteLength(xml, 'utf-8'),
    entries: entryCount,
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  const ensure = argv.includes('--ensure');
  const dataDirArg = takeArg(argv, '--data-dir');
  const outArg = takeArg(argv, '--out');
  const dataDir = dataDirArg ? resolve(dataDirArg) : DEFAULT_DATA_V1_DIR;
  const outPath = outArg
    ? resolve(outArg)
    : join(REPO_ROOT, 'public', 'changes.xml');
  const res = writeChangelogAtomXml(dataDir, outPath, ensure);
  console.log(
    `[changelog-rss] Wrote ${outPath} (${res.entries} entries, ${(res.bytes / 1024).toFixed(1)} KB)`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main();
}

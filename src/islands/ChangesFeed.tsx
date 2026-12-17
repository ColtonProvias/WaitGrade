import {useEffect, useMemo, useState} from 'preact/hooks';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {
  type ChangesCsvRow,
  buildChangesCsv,
  triggerFileDownload,
} from '../core/export.js';
import type {
  AgencyRegionSummary,
  ChangelogData,
  ChangelogDayBucket,
  ChangelogHighlight,
  ChangelogTrigger,
  CorridorChangeEvent,
  CoverageChangeEvent,
  RegionId,
  StationChangeEvent,
} from '../core/types.js';
import {baseGradeKey} from '../design-system/tokens.js';

/** Minimal agency metadata entry passed to {@link ChangesFeed}. */
export interface ChangesFeedOption {
  id: string;
  name: string;
  region: RegionId;
}

/** Props for the interactive rolling 7-day changelog feed island. */
export interface ChangesFeedProps {
  changelog: ChangelogData;
  regions: readonly AgencyRegionSummary[];
  feeds: readonly ChangesFeedOption[];
}

type DirectionFilter = 'all' | 'up' | 'down' | 'removed';
type TypeFilter = 'all' | 'grades' | 'removals';

const DIR_OPTIONS: ReadonlyArray<{id: DirectionFilter; label: string}> = [
  {id: 'all', label: 'All changes'},
  {id: 'up', label: 'Upgrades ↑'},
  {id: 'down', label: 'Downgrades ↓'},
  {id: 'removed', label: 'Service removals'},
];

const TYPE_OPTIONS: ReadonlyArray<{id: TypeFilter; label: string}> = [
  {id: 'all', label: 'All types'},
  {id: 'grades', label: 'Grade changes'},
  {id: 'removals', label: 'Service removals'},
];

const ALLOWED_GRADE_KINDS = new Set<string>(['grade-up', 'grade-down']);
const ALLOWED_COVERAGE_KINDS = new Set<string>([
  'line-removed',
  'agency-removed',
]);
const ALLOWED_HIGHLIGHT_KINDS = new Set<string>([
  'grade-up',
  'grade-down',
  'line-removed',
  'agency-removed',
]);

function hasLegacyDayNoise(day: ChangelogDayBucket): boolean {
  return (
    day.feedRefreshes.length > 0 ||
    day.totals.headwayShifts > 0 ||
    day.totals.feedRefreshes > 0 ||
    day.totals.feedErrors > 0 ||
    day.corridorChanges.some((c) => !ALLOWED_GRADE_KINDS.has(c.kind)) ||
    day.stationChanges.some((s) => !ALLOWED_GRADE_KINDS.has(s.kind)) ||
    day.lineChanges.some((l) => !ALLOWED_COVERAGE_KINDS.has(l.kind))
  );
}

function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const m = iso.trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (m) {
    return `${m[1]} ${m[2]} UTC`;
  }
  return iso.slice(0, 10);
}

function formatTriggerLabel(trigger: ChangelogTrigger): string | null {
  if (trigger === 'config-update') {
    return 'WaitGrade config update';
  }
  if (trigger === 'compiler-update') {
    return 'WaitGrade compiler update';
  }
  return null;
}

function formatDriverDay(day?: string): string {
  if (day === 'weekday') {
    return 'Weekday';
  }
  if (day === 'saturday') {
    return 'Saturday';
  }
  if (day === 'sunday') {
    return 'Sunday';
  }
  return '';
}

function formatDeltaHEff(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return null;
  }
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}m eff.`;
}

function matchesSearchText(
  parts: Array<string | undefined>,
  qLow: string,
): boolean {
  if (!qLow) {
    return true;
  }
  return parts.filter(Boolean).join(' ').toLowerCase().includes(qLow);
}

function kindBadgeMeta(kind: string): {
  label: string;
  tone: 'up' | 'down' | 'remove' | 'neutral';
} {
  switch (kind) {
    case 'grade-up':
      return {label: '↑ Upgrade', tone: 'up'};
    case 'grade-down':
      return {label: '↓ Downgrade', tone: 'down'};
    case 'agency-removed':
    case 'line-removed':
      return {label: '− Removed', tone: 'remove'};
    default:
      return {label: 'Changed', tone: 'neutral'};
  }
}

function GradePair({before, after}: {before?: string; after?: string}) {
  if (!before && !after) {
    return null;
  }
  const bKey = baseGradeKey(before);
  const aKey = baseGradeKey(after);
  const bAttr = bKey === '—' ? 'none' : bKey.toLowerCase();
  const aAttr = aKey === '—' ? 'none' : aKey.toLowerCase();
  return (
    <span class="changes-grade-pair">
      <span class="sr-only">
        Grade changed from {before ?? 'none'} to {after ?? 'none'}
      </span>
      <span
        class="grade-tile grade-tile--mini"
        data-grade={bAttr}
        aria-hidden="true"
      >
        {before ?? '—'}
      </span>
      <span class="changes-grade-arrow" aria-hidden="true">
        →
      </span>
      <span
        class="grade-tile grade-tile--mini"
        data-grade={aAttr}
        aria-hidden="true"
      >
        {after ?? '—'}
      </span>
    </span>
  );
}

function TriggerPill({trigger}: {trigger: ChangelogTrigger}) {
  const label = formatTriggerLabel(trigger);
  if (!label) {
    return null;
  }
  return <span class="changes-trigger-pill">{label}</span>;
}

/**
 * Interactive, URL-synced rolling 7-day changelog viewer with region, agency, direction,
 * type, keyword search, CSV export, citation copying, and quiet-week 30-day highlights fallback.
 */
export function ChangesFeed({changelog, regions, feeds}: ChangesFeedProps) {
  const [liveData, setLiveData] = useState<ChangelogData>(changelog);
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [agencyFilter, setAgencyFilter] = useState<string>('ALL');
  const [dirFilter, setDirFilter] = useState<DirectionFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [query, setQuery] = useState<string>('');
  const [urlHydrated, setUrlHydrated] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string>('');

  const activeRegions = useMemo(
    () => regions.filter((r) => r.feedCount > 0 || r.curatedCount > 0),
    [regions],
  );

  const feedNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of feeds) {
      map.set(f.id, f.name);
    }
    map.set('curated', 'Curated Benchmark');
    return map;
  }, [feeds]);

  const regionLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of regions) {
      map.set(r.id, r.label);
    }
    return map;
  }, [regions]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/changes', {cache: 'no-store'})
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        return (await res.json()) as ChangelogData;
      })
      .then((payload) => {
        if (
          active &&
          payload &&
          payload.schemaVersion === 1 &&
          Array.isArray(payload.days)
        ) {
          setLiveData(payload);
        }
      })
      .catch(() => {
        // Silently retain build-time snapshot when offline or unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    const rParam = sp.get('region')?.trim().toLowerCase();
    const aParam = sp.get('agency')?.trim().toLowerCase();
    const dParam = sp.get('dir')?.trim().toLowerCase();
    const tParam = sp.get('type')?.trim().toLowerCase();
    const qParam = sp.get('q') ?? '';

    if (
      rParam &&
      (rParam === 'all' || activeRegions.some((r) => r.id === rParam))
    ) {
      setRegionFilter(rParam === 'all' ? 'ALL' : rParam);
    }
    if (aParam && aParam !== 'all') {
      if (aParam === 'curated' || feeds.some((f) => f.id === aParam)) {
        setAgencyFilter(aParam);
      }
    }
    if (dParam === 'up' || dParam === 'down' || dParam === 'all') {
      setDirFilter(dParam);
    } else if (dParam === 'removed' || dParam === 'coverage') {
      setDirFilter('removed');
    }
    if (tParam === 'grades' || tParam === 'all') {
      setTypeFilter(tParam);
    } else if (tParam === 'removals' || tParam === 'coverage') {
      setTypeFilter('removals');
    }
    if (qParam.trim()) {
      setQuery(qParam);
    }
    setUrlHydrated(true);
  }, [activeRegions, feeds]);

  useEffect(() => {
    if (!urlHydrated || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (regionFilter !== 'ALL') {
      params.set('region', regionFilter);
    } else {
      params.delete('region');
    }
    if (agencyFilter !== 'ALL') {
      params.set('agency', agencyFilter);
    } else {
      params.delete('agency');
    }
    if (dirFilter !== 'all') {
      params.set('dir', dirFilter);
    } else {
      params.delete('dir');
    }
    if (typeFilter !== 'all') {
      params.set('type', typeFilter);
    } else {
      params.delete('type');
    }
    if (query.trim()) {
      params.set('q', query.trim());
    } else {
      params.delete('q');
    }
    window.history.replaceState(null, '', url.toString());
  }, [urlHydrated, regionFilter, agencyFilter, dirFilter, typeFilter, query]);

  const qLow = query.trim().toLowerCase();

  const agencySelectOptions = useMemo(() => {
    return feeds
      .filter((f) => regionFilter === 'ALL' || f.region === regionFilter)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [feeds, regionFilter]);

  const sanitizedDays = useMemo(() => {
    const out: ChangelogDayBucket[] = [];
    for (const day of liveData.days) {
      const corridorChanges = day.corridorChanges.filter((c) =>
        ALLOWED_GRADE_KINDS.has(c.kind),
      );
      const stationChanges = day.stationChanges.filter((s) =>
        ALLOWED_GRADE_KINDS.has(s.kind),
      );
      const lineChanges = day.lineChanges.filter((l) =>
        ALLOWED_COVERAGE_KINDS.has(l.kind),
      );
      if (
        corridorChanges.length === 0 &&
        stationChanges.length === 0 &&
        lineChanges.length === 0
      ) {
        continue;
      }
      const totals = hasLegacyDayNoise(day)
        ? {
            ...day.totals,
            upgrades:
              corridorChanges.filter((c) => c.kind === 'grade-up').length +
              stationChanges.filter((s) => s.kind === 'grade-up').length,
            downgrades:
              corridorChanges.filter((c) => c.kind === 'grade-down').length +
              stationChanges.filter((s) => s.kind === 'grade-down').length,
            headwayShifts: 0,
            corridorChanges: corridorChanges.length,
            stationChanges: stationChanges.length,
            coverageChanges: lineChanges.length,
            feedRefreshes: 0,
            feedErrors: 0,
            quietUpdates: 0,
          }
        : day.totals;
      out.push({
        ...day,
        totals,
        corridorChanges,
        stationChanges,
        lineChanges,
        feedRefreshes: [],
      });
    }
    return out;
  }, [liveData.days]);

  const displaySummary = useMemo(() => {
    const summaryDirty =
      liveData.summary.headwayShifts > 0 ||
      liveData.summary.feedRefreshes > 0 ||
      liveData.summary.feedErrors > 0 ||
      liveData.days.some(hasLegacyDayNoise);
    if (!summaryDirty) {
      return liveData.summary;
    }
    let upgrades = 0;
    let downgrades = 0;
    let coverageChanges = 0;
    for (const d of sanitizedDays) {
      upgrades += d.totals.upgrades;
      downgrades += d.totals.downgrades;
      coverageChanges += d.totals.coverageChanges;
    }
    return {
      ...liveData.summary,
      upgrades,
      downgrades,
      headwayShifts: 0,
      coverageChanges,
      feedRefreshes: 0,
      feedErrors: 0,
    };
  }, [liveData.days, liveData.summary, sanitizedDays]);

  const hasAnySevenDayChanges = sanitizedDays.length > 0;

  const matchesDir = (kind: string): boolean => {
    if (dirFilter === 'all') {
      return true;
    }
    if (dirFilter === 'up') {
      return kind === 'grade-up';
    }
    if (dirFilter === 'down') {
      return kind === 'grade-down';
    }
    return kind === 'agency-removed' || kind === 'line-removed';
  };

  const matchesType = (kind: string): boolean => {
    if (typeFilter === 'all') {
      return true;
    }
    if (typeFilter === 'grades') {
      return ALLOWED_GRADE_KINDS.has(kind);
    }
    return ALLOWED_COVERAGE_KINDS.has(kind);
  };

  const matchesRegionAndAgency = (
    region: string | undefined,
    feedIds: readonly string[],
  ): boolean => {
    if (regionFilter !== 'ALL' && region !== regionFilter) {
      return false;
    }
    if (agencyFilter !== 'ALL' && !feedIds.includes(agencyFilter)) {
      return false;
    }
    return true;
  };

  const filteredDays = useMemo(() => {
    const out: ChangelogDayBucket[] = [];
    for (const day of sanitizedDays) {
      const corridorChanges = day.corridorChanges.filter(
        (c) =>
          matchesDir(c.kind) &&
          matchesType(c.kind) &&
          matchesRegionAndAgency(c.region, c.feedIds) &&
          matchesSearchText(
            [
              c.originName,
              c.destName,
              c.tripSlug,
              ...c.operators,
              ...c.feedIds,
              c.region ? regionLabelById.get(c.region) : '',
            ],
            qLow,
          ),
      );
      const stationChanges = day.stationChanges.filter(
        (s) =>
          matchesDir(s.kind) &&
          matchesType(s.kind) &&
          matchesRegionAndAgency(s.region, s.feedIds) &&
          matchesSearchText(
            [
              s.name,
              s.code,
              s.slug,
              s.city,
              ...s.services,
              ...s.feedIds,
              s.region ? regionLabelById.get(s.region) : '',
            ],
            qLow,
          ),
      );
      const lineChanges = day.lineChanges.filter(
        (l) =>
          matchesDir(l.kind) &&
          matchesType(l.kind) &&
          matchesRegionAndAgency(l.region, [l.feedId]) &&
          matchesSearchText(
            [
              l.feedName,
              l.feedId,
              l.routeShortName,
              l.routeId,
              l.region ? regionLabelById.get(l.region) : '',
            ],
            qLow,
          ),
      );
      if (
        corridorChanges.length > 0 ||
        stationChanges.length > 0 ||
        lineChanges.length > 0
      ) {
        out.push({
          ...day,
          corridorChanges,
          stationChanges,
          lineChanges,
          feedRefreshes: [],
        });
      }
    }
    return out;
  }, [
    sanitizedDays,
    regionFilter,
    agencyFilter,
    dirFilter,
    typeFilter,
    qLow,
    regionLabelById,
  ]);

  const filteredHighlights = useMemo(() => {
    return liveData.recentHighlights.filter(
      (h) =>
        ALLOWED_HIGHLIGHT_KINDS.has(h.kind) &&
        matchesDir(h.kind) &&
        matchesType(h.kind) &&
        matchesRegionAndAgency(h.region, h.feedIds) &&
        matchesSearchText(
          [
            h.title,
            h.subtitle,
            ...h.feedIds,
            h.feedIds.map((id) => feedNameById.get(id)).join(' '),
            h.region ? regionLabelById.get(h.region) : '',
          ],
          qLow,
        ),
    );
  }, [
    liveData.recentHighlights,
    regionFilter,
    agencyFilter,
    dirFilter,
    typeFilter,
    qLow,
    feedNameById,
    regionLabelById,
  ]);

  const visibleEventCount = useMemo(() => {
    let total = 0;
    for (const d of filteredDays) {
      total +=
        d.corridorChanges.length +
        d.stationChanges.length +
        d.lineChanges.length;
    }
    return total;
  }, [filteredDays]);

  const hasActiveFilter =
    regionFilter !== 'ALL' ||
    agencyFilter !== 'ALL' ||
    dirFilter !== 'all' ||
    typeFilter !== 'all' ||
    qLow.length > 0;

  const resetFilters = () => {
    setRegionFilter('ALL');
    setAgencyFilter('ALL');
    setDirFilter('all');
    setTypeFilter('all');
    setQuery('');
    setLiveStatus('Reset all changelog filters.');
  };

  const handleCopyCitation = (id: string, citation: string) => {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      navigator.clipboard.writeText(citation).catch(() => {
        // Ignore clipboard errors in headless tests
      });
    }
    setCopiedId(id);
    setLiveStatus('Copied changelog citation to clipboard.');
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 2000);
    }
  };

  const buildCsvRows = (): ChangesCsvRow[] => {
    const rows: ChangesCsvRow[] = [];
    for (const d of filteredDays) {
      for (const c of d.corridorChanges) {
        rows.push({
          date: c.date,
          tier: c.tier,
          category: 'corridor',
          kind: c.kind,
          title: `${c.originName} → ${c.destName}`,
          agency: c.operators.join(' & '),
          region: c.region,
          period: c.period.toUpperCase(),
          driverDay: c.driverDay,
          before: c.before,
          after: c.after,
          prevHEff: c.prevHEff,
          nextHEff: c.nextHEff,
          deltaHEff: c.deltaHEff,
          prevDate: c.prevDate,
          nextDate: c.nextDate,
          trigger: c.trigger,
          href: `/trip/${c.tripSlug}`,
        });
      }
      for (const s of d.stationChanges) {
        rows.push({
          date: s.date,
          tier: s.tier,
          category: 'station',
          kind: s.kind,
          title: `${s.name} (${s.code})`,
          agency: s.services.join(' & '),
          region: s.region,
          period: s.period ? s.period.toUpperCase() : '',
          driverDay: s.driverDay,
          before: s.before,
          after: s.after,
          prevHEff: s.prevHEff,
          nextHEff: s.nextHEff,
          deltaHEff: s.deltaHEff,
          prevDate: s.prevDate,
          nextDate: s.nextDate,
          trigger: s.trigger,
          href: `/station/${s.slug}`,
        });
      }
      for (const l of d.lineChanges) {
        rows.push({
          date: l.date,
          tier: 3,
          category: 'coverage',
          kind: l.kind,
          title: l.routeShortName
            ? `${l.feedName} ${l.routeShortName}`
            : l.feedName,
          agency: l.feedName,
          region: l.region,
          trigger: l.trigger,
          href: `/agencies#${l.feedId}`,
        });
      }
    }
    if (rows.length === 0 && !hasAnySevenDayChanges) {
      for (const h of filteredHighlights) {
        rows.push({
          date: h.date,
          tier: h.tier,
          category: h.category,
          kind: h.kind,
          title: h.title,
          agency: h.feedIds.map((id) => feedNameById.get(id) ?? id).join(' & '),
          region: h.region,
          period: h.period ? h.period.toUpperCase() : '',
          driverDay: h.driverDay,
          before: h.before,
          after: h.after,
          deltaHEff: h.deltaHEff,
          prevDate: h.prevDate,
          nextDate: h.nextDate,
          trigger: h.trigger,
          href: h.href,
        });
      }
    }
    return rows;
  };

  const handleExportCsv = () => {
    const csv = buildChangesCsv(buildCsvRows());
    triggerFileDownload(
      csv,
      'waitgrade-changes-7d.csv',
      'text/csv;charset=utf-8',
    );
    setLiveStatus('Exported WaitGrade changelog CSV.');
  };

  const renderCorridorCard = (c: CorridorChangeEvent) => {
    const badge = kindBadgeMeta(c.kind);
    const periodLabel = c.period === 'wd' ? 'WD' : 'WE';
    const deltaText = formatDeltaHEff(c.deltaHEff);
    const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${c.date}, ${c.trigger}), ${c.operators.join(' & ')} ${c.originName} → ${c.destName} changed ${periodLabel} ${c.before} → ${c.after}${c.prevHEff !== null && c.nextHEff !== null ? ` (~${c.prevHEff.toFixed(1)}m → ~${c.nextHEff.toFixed(1)}m eff., ${c.driverDay})` : ''}${c.prevDate && c.nextDate ? ` [GTFS ${c.prevDate} → ${c.nextDate}]` : ''}. Source: ${SITE_ORIGIN}/trip/${c.tripSlug}`;

    return (
      <article key={c.id} class="web-card changes-event-card">
        <div class="changes-card-top">
          <div class="changes-card-badges">
            <span class={`changes-kind-pill is-${badge.tone}`}>
              {badge.label}
            </span>
            <span class="station-code-pill">
              {c.distanceTier} · {periodLabel}
            </span>
            <TriggerPill trigger={c.trigger} />
          </div>
          <GradePair before={c.before} after={c.after} />
        </div>

        <div class="changes-card-main">
          <h3 class="changes-card-title">
            <a href={`/trip/${c.tripSlug}`} class="changes-card-link">
              {c.originName} <span aria-hidden="true">→</span> {c.destName}
            </a>
          </h3>
          <div class="changes-card-metrics">
            {c.prevHEff !== null && c.nextHEff !== null && (
              <span class="mono">
                {c.prevHEff.toFixed(1)}m → {c.nextHEff.toFixed(1)}m eff.
                {deltaText ? ` (${deltaText})` : ''}
              </span>
            )}
            {c.driverDay && <span>Driver: {formatDriverDay(c.driverDay)}</span>}
            {c.prevDate && c.nextDate && c.prevDate !== c.nextDate && (
              <span class="mono">
                Dates: {c.prevDate} → {c.nextDate}
              </span>
            )}
          </div>
        </div>

        <div class="changes-card-foot">
          <div class="changes-card-agencies">
            {c.feedIds.map((fid) => (
              <a
                key={fid}
                href={
                  fid === 'curated'
                    ? '/agencies#curated-benchmarks'
                    : `/agencies#${fid}`
                }
                class="changes-agency-link"
              >
                {feedNameById.get(fid) ?? fid}
              </a>
            ))}
          </div>
          <button
            type="button"
            class="changes-copy-btn"
            onClick={() => handleCopyCitation(c.id, citation)}
          >
            {copiedId === c.id ? 'Copied citation ✓' : 'Copy citation'}
          </button>
        </div>
      </article>
    );
  };

  const renderStationCard = (s: StationChangeEvent) => {
    const badge = kindBadgeMeta(s.kind);
    const periodLabel = s.period === 'we' ? 'WE' : 'WD';
    const deltaText = formatDeltaHEff(s.deltaHEff);
    const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${s.date}, ${s.trigger}), ${s.name} (${s.code}) changed ${periodLabel} ${s.before ?? '—'} → ${s.after ?? '—'}${s.prevHEff !== null && s.prevHEff !== undefined && s.nextHEff !== null && s.nextHEff !== undefined ? ` (~${s.prevHEff.toFixed(1)}m → ~${s.nextHEff.toFixed(1)}m eff., ${s.driverDay ?? 'weekday'})` : ''}. Source: ${SITE_ORIGIN}/station/${s.slug}`;

    return (
      <article key={s.id} class="web-card changes-event-card">
        <div class="changes-card-top">
          <div class="changes-card-badges">
            <span class={`changes-kind-pill is-${badge.tone}`}>
              {badge.label}
            </span>
            <span class="station-code-pill">
              {s.code}
              {s.period ? ` · ${periodLabel}` : ''}
            </span>
            <TriggerPill trigger={s.trigger} />
          </div>
          {s.before && s.after && (
            <GradePair before={s.before} after={s.after} />
          )}
        </div>

        <div class="changes-card-main">
          <h3 class="changes-card-title">
            <a href={`/station/${s.slug}`} class="changes-card-link">
              {s.name}
            </a>
          </h3>
          <div class="changes-card-metrics">
            <span>{s.city}</span>
            {s.prevHEff !== null &&
              s.prevHEff !== undefined &&
              s.nextHEff !== null &&
              s.nextHEff !== undefined && (
                <span class="mono">
                  {s.prevHEff.toFixed(1)}m → {s.nextHEff.toFixed(1)}m eff.
                  {deltaText ? ` (${deltaText})` : ''}
                </span>
              )}
            {s.driverDay && <span>Driver: {formatDriverDay(s.driverDay)}</span>}
            {s.prevDate && s.nextDate && s.prevDate !== s.nextDate && (
              <span class="mono">
                Dates: {s.prevDate} → {s.nextDate}
              </span>
            )}
          </div>
        </div>

        <div class="changes-card-foot">
          <div class="changes-card-agencies">
            {s.feedIds.map((fid) => (
              <a
                key={fid}
                href={
                  fid === 'curated'
                    ? '/agencies#curated-benchmarks'
                    : `/agencies#${fid}`
                }
                class="changes-agency-link"
              >
                {feedNameById.get(fid) ?? fid}
              </a>
            ))}
          </div>
          <button
            type="button"
            class="changes-copy-btn"
            onClick={() => handleCopyCitation(s.id, citation)}
          >
            {copiedId === s.id ? 'Copied citation ✓' : 'Copy citation'}
          </button>
        </div>
      </article>
    );
  };

  const renderCoverageCard = (l: CoverageChangeEvent) => {
    const badge = kindBadgeMeta(l.kind);
    const title =
      l.kind === 'agency-removed'
        ? l.feedName
        : `${l.feedName} ${l.routeShortName ?? l.routeId ?? ''}`.trim();
    const detail =
      l.kind === 'agency-removed'
        ? `Agency feed removed (${l.stationCount ?? 0} prior stations)`
        : `Transit line removed${l.mode ? ` · ${l.mode}` : ''}`;
    const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${l.date}, ${l.trigger}), ${title}: ${detail}. Source: ${SITE_ORIGIN}/agencies#${l.feedId}`;

    return (
      <article key={l.id} class="web-card changes-event-card">
        <div class="changes-card-top">
          <div class="changes-card-badges">
            <span class={`changes-kind-pill is-${badge.tone}`}>
              {badge.label}
            </span>
            {l.mode && <span class="station-code-pill">{l.mode}</span>}
            <TriggerPill trigger={l.trigger} />
          </div>
        </div>

        <div class="changes-card-main">
          <h3 class="changes-card-title">
            <a href={`/agencies#${l.feedId}`} class="changes-card-link">
              {title}
            </a>
          </h3>
          <div class="changes-card-metrics">
            <span>{detail}</span>
            {l.region && (
              <span>{regionLabelById.get(l.region) ?? l.region}</span>
            )}
          </div>
        </div>

        <div class="changes-card-foot">
          <div class="changes-card-agencies">
            <a href={`/agencies#${l.feedId}`} class="changes-agency-link">
              {l.feedName}
            </a>
          </div>
          <button
            type="button"
            class="changes-copy-btn"
            onClick={() => handleCopyCitation(l.id, citation)}
          >
            {copiedId === l.id ? 'Copied citation ✓' : 'Copy citation'}
          </button>
        </div>
      </article>
    );
  };

  const renderHighlightCard = (h: ChangelogHighlight) => {
    const badge = kindBadgeMeta(h.kind);
    const deltaText = formatDeltaHEff(h.deltaHEff);
    const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${h.date}, ${h.trigger}), ${h.title}: ${h.subtitle}. Source: ${SITE_ORIGIN}${h.href}`;

    return (
      <article key={h.id} class="web-card changes-event-card">
        <div class="changes-card-top">
          <div class="changes-card-badges">
            <span class={`changes-kind-pill is-${badge.tone}`}>
              {badge.label}
            </span>
            <span class="mono station-code-pill">{h.date}</span>
            <TriggerPill trigger={h.trigger} />
          </div>
          {h.before && h.after && (
            <GradePair before={h.before} after={h.after} />
          )}
        </div>

        <div class="changes-card-main">
          <h3 class="changes-card-title">
            <a href={h.href} class="changes-card-link">
              {h.title}
            </a>
          </h3>
          <div class="changes-card-metrics">
            <span>{h.subtitle}</span>
            {deltaText && <span class="mono">({deltaText})</span>}
          </div>
        </div>

        <div class="changes-card-foot">
          <div class="changes-card-agencies">
            {h.feedIds.map((fid) => (
              <a
                key={fid}
                href={
                  fid === 'curated'
                    ? '/agencies#curated-benchmarks'
                    : `/agencies#${fid}`
                }
                class="changes-agency-link"
              >
                {feedNameById.get(fid) ?? fid}
              </a>
            ))}
          </div>
          <button
            type="button"
            class="changes-copy-btn"
            onClick={() => handleCopyCitation(h.id, citation)}
          >
            {copiedId === h.id ? 'Copied citation ✓' : 'Copy citation'}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div class="changes-feed">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Quiet Trust Header */}
      <section
        class="web-card changes-trust-bar"
        aria-label="Verification status and 7-day summary"
      >
        <div class="changes-trust-meta">
          <div class="changes-trust-line">
            <span class="changes-verified-dot" aria-hidden="true" />
            <span>
              Last verified:{' '}
              <strong class="mono">
                {formatUtcTimestamp(liveData.lastCheckedAt)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong>{liveData.feedsCheckedCount}</strong> feeds checked
            </span>
          </div>
          <div class="mono changes-summary-pills">
            <span class="changes-summary-pill">
              <strong>{displaySummary.upgrades}</strong>{' '}
              {displaySummary.upgrades === 1 ? 'upgrade' : 'upgrades'}
            </span>
            <span class="changes-summary-pill">
              <strong>{displaySummary.downgrades}</strong>{' '}
              {displaySummary.downgrades === 1 ? 'downgrade' : 'downgrades'}
            </span>
            <span class="changes-summary-pill">
              <strong>{displaySummary.coverageChanges}</strong>{' '}
              {displaySummary.coverageChanges === 1
                ? 'service removal'
                : 'service removals'}
            </span>
          </div>
        </div>

        <div class="changes-trust-actions">
          <a
            href="/changes.xml"
            class="soft-chip chip-action changes-action-btn"
          >
            Atom / RSS
          </a>
          <a
            href="/api/v1/changes"
            class="soft-chip chip-action changes-action-btn"
          >
            JSON API
          </a>
          <button
            type="button"
            class="soft-chip chip-action changes-action-btn"
            onClick={handleExportCsv}
          >
            Export CSV
          </button>
        </div>
      </section>

      {/* URL-Synced Filters */}
      <section
        class="web-card changes-controls"
        aria-label="Filter changelog events"
      >
        <div class="agencies-control-block">
          <span class="agencies-control-label" id="changes-region-label">
            Metro or network
          </span>
          <div
            class="changes-region-rail"
            role="group"
            aria-labelledby="changes-region-label"
          >
            <button
              type="button"
              class={`agency-chip${regionFilter === 'ALL' ? ' is-active' : ''}`}
              aria-pressed={regionFilter === 'ALL'}
              onClick={() => {
                setRegionFilter('ALL');
                setAgencyFilter('ALL');
              }}
            >
              All metros
            </button>
            {activeRegions.map((reg) => {
              const active = regionFilter === reg.id;
              return (
                <button
                  key={reg.id}
                  type="button"
                  class={`agency-chip${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    const next = regionFilter === reg.id ? 'ALL' : reg.id;
                    setRegionFilter(next);
                    if (
                      next !== 'ALL' &&
                      agencyFilter !== 'ALL' &&
                      !feeds.some(
                        (f) => f.id === agencyFilter && f.region === next,
                      )
                    ) {
                      setAgencyFilter('ALL');
                    }
                  }}
                >
                  {reg.label}
                </button>
              );
            })}
          </div>
        </div>

        <div class="changes-filter-row">
          <div class="changes-select-wrap">
            <label for="changes-agency-select" class="agencies-control-label">
              Agency
            </label>
            <select
              id="changes-agency-select"
              aria-label="Filter by agency"
              class="changes-select"
              value={agencyFilter}
              onChange={(e) => setAgencyFilter(e.currentTarget.value)}
            >
              <option value="ALL">
                All agencies ({agencySelectOptions.length})
              </option>
              {agencySelectOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="curated">Curated Benchmarks</option>
            </select>
          </div>

          <div class="agencies-search-wrap">
            <label for="changes-search-input" class="agencies-control-label">
              Search corridor, station, or line
            </label>
            <div class="agencies-search-box">
              <input
                id="changes-search-input"
                type="search"
                class="agencies-search-input"
                value={query}
                placeholder="e.g. BART, Caltrain, Millbrae, Red Line..."
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  class="agencies-search-clear"
                  aria-label="Clear changelog search"
                  onClick={() => setQuery('')}
                >
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div class="changes-pill-groups">
          <div class="agencies-control-block">
            <span class="agencies-control-label" id="changes-dir-label">
              Direction
            </span>
            <div
              class="changes-chip-rail"
              role="group"
              aria-labelledby="changes-dir-label"
            >
              {DIR_OPTIONS.map((opt) => {
                const active = dirFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    class={`agency-chip${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() =>
                      setDirFilter((prev) =>
                        prev === opt.id && opt.id !== 'all' ? 'all' : opt.id,
                      )
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div class="agencies-control-block">
            <span class="agencies-control-label" id="changes-type-label">
              Event type
            </span>
            <div
              class="changes-chip-rail"
              role="group"
              aria-labelledby="changes-type-label"
            >
              {TYPE_OPTIONS.map((opt) => {
                const active = typeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    class={`agency-chip${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() =>
                      setTypeFilter((prev) =>
                        prev === opt.id && opt.id !== 'all' ? 'all' : opt.id,
                      )
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div class="agencies-status-row">
          <p role="status" aria-live="polite" class="agencies-status-text">
            {hasAnySevenDayChanges || filteredDays.length > 0 ? (
              <>
                Showing <strong>{visibleEventCount}</strong>{' '}
                {visibleEventCount === 1 ? 'event' : 'events'} across{' '}
                <strong>{filteredDays.length}</strong>{' '}
                {filteredDays.length === 1 ? 'UTC day' : 'UTC days'}
              </>
            ) : (
              <>
                No 7-day events · Showing{' '}
                <strong>{filteredHighlights.length}</strong> prior 30-day{' '}
                {filteredHighlights.length === 1 ? 'highlight' : 'highlights'}
              </>
            )}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              class="agency-reset-btn"
              onClick={resetFilters}
            >
              Reset filters
            </button>
          )}
        </div>
      </section>

      {/* Quiet-Week Banner when 0 grade changes or service removals occurred in the past 7 days */}
      {!hasAnySevenDayChanges && (
        <section
          class="web-card changes-quiet-banner"
          aria-labelledby="quiet-week-heading"
        >
          <h2 id="quiet-week-heading" class="spec-h2">
            No grade changes or service removals in the last 7 days
          </h2>
          <p class="spec-copy">
            All {liveData.feedsCheckedCount} transit schedules verified{' '}
            <span class="mono">
              {formatUtcTimestamp(liveData.lastCheckedAt)}
            </span>
            . No routes or stations changed letter grades or ended service this
            week.
          </p>
        </section>
      )}

      {/* Rolling 7-Day UTC Day Buckets */}
      {filteredDays.length > 0 ? (
        <div class="changes-days-list">
          {filteredDays.map((day) => {
            const triggerLabels = day.triggers
              .map(formatTriggerLabel)
              .filter((v): v is string => v !== null);
            return (
              <section
                key={day.date}
                id={`day-${day.date}`}
                class="changes-day-section"
                aria-labelledby={`heading-day-${day.date}`}
              >
                <div class="changes-day-head">
                  <div class="changes-day-title-wrap">
                    <h2
                      id={`heading-day-${day.date}`}
                      class="changes-day-title"
                    >
                      {day.date}
                    </h2>
                    {triggerLabels.map((lbl) => (
                      <span key={lbl} class="changes-trigger-pill">
                        {lbl}
                      </span>
                    ))}
                  </div>
                  <span class="mono changes-day-meta">
                    {day.totals.upgrades}↑ · {day.totals.downgrades}↓ ·{' '}
                    {day.totals.coverageChanges}{' '}
                    {day.totals.coverageChanges === 1 ? 'removal' : 'removals'}
                  </span>
                </div>

                {(day.corridorChanges.length > 0 ||
                  day.stationChanges.length > 0 ||
                  day.lineChanges.length > 0) && (
                  <div class="changes-card-list">
                    {day.corridorChanges.map(renderCorridorCard)}
                    {day.stationChanges.map(renderStationCard)}
                    {day.lineChanges.map(renderCoverageCard)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        hasAnySevenDayChanges && (
          <div class="web-card agencies-empty">
            <p class="agencies-empty-title">
              No changes matched these filters.
            </p>
            <p class="agencies-empty-copy">
              Try clearing your search or switching back to all regions and
              event types.
            </p>
            <button
              type="button"
              class="agency-primary-btn"
              onClick={resetFilters}
            >
              Reset filters
            </button>
          </div>
        )
      )}

      {/* Quiet-Week 30-Day Highlights Fallback */}
      {!hasAnySevenDayChanges && (
        <section
          class="changes-highlights-section"
          aria-labelledby="recent-highlights-heading"
        >
          <h2 id="recent-highlights-heading" class="changes-section-heading">
            Latest notable changes — prior 30 days
          </h2>
          {filteredHighlights.length > 0 ? (
            <div class="changes-card-list">
              {filteredHighlights.map(renderHighlightCard)}
            </div>
          ) : (
            <div class="web-card changes-empty-card">
              <p class="spec-copy">
                {hasActiveFilter
                  ? 'No prior 30-day highlights matched these filters.'
                  : 'No grade changes or service removals have been recorded in the prior 30 days.'}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

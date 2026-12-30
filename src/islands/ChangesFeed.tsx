import {useEffect, useMemo, useState} from 'preact/hooks';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {type ChangesCsvRow, buildChangesCsv} from '../core/export.js';
import {triggerFileDownload} from './file-download.js';
import type {
  AgencyRegionSummary,
  ChangelogData,
  ChangelogDayBucket,
  CoverageChangeEvent,
  RegionId,
} from '../core/types.js';
import {formatDeltaMinutes, formatMinutes} from '../core/units.js';
import {DataExportBar} from '../components/ui/DataExportBar.tsx';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import type {SortState} from '../components/ui/SortableTable.tsx';
import {
  ChangesTable,
  type ChangeTableRow,
  periodLabelWord,
  withTriggerLabel,
} from './ChangesTable.tsx';
import {useClipboardFeedback} from './use-clipboard.js';
import './ChangesFeed.css';

/** Minimal agency metadata entry passed to {@link ChangesFeed}. */
export interface ChangesFeedOption {
  id: string;
  entityId?: string;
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
  const m = iso?.trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]} UTC` : (iso?.slice(0, 10) ?? '—');
}

function formatDeltaEffectiveSpacing(d?: number | null): string | null {
  return typeof d === 'number' && Number.isFinite(d)
    ? `${formatDeltaMinutes(d)} effective`
    : null;
}

function formatEffectiveSpacingTransition(
  prev: number,
  next: number,
  delta?: number | null,
): string {
  const dt = formatDeltaEffectiveSpacing(delta);
  return `${formatMinutes(prev)} → ${formatMinutes(next)}${dt ? ` (${dt})` : ''}`;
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
  const {
    copied: copiedId,
    copyError,
    copyText,
  } = useClipboardFeedback('Copy failed — copy the citation manually.');
  const [liveStatus, setLiveStatus] = useState<string>('');
  const [sort, setSort] = useState<SortState>({col: 'date', dir: 'desc'});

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

  const feedEntityIdById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of feeds) {
      if (f.entityId) {
        map.set(f.id, f.entityId);
      }
    }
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
    void copyText(id, citation);
  };

  const agencyLinksFor = (feedIds: readonly string[], removedAgency = false) =>
    feedIds.map((fid) => ({
      key: fid,
      label: feedNameById.get(fid) ?? fid,
      href:
        fid === 'curated'
          ? '/agencies#curated-benchmarks'
          : removedAgency
            ? '/agencies'
            : `/agency/${encodeURIComponent(feedEntityIdById.get(fid) ?? fid)}`,
    }));

  const coverageHref = (kind: CoverageChangeEvent['kind'], feedId: string) =>
    agencyLinksFor([feedId], kind === 'agency-removed')[0]?.href ?? '/agencies';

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
          title: s.name,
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
          href: coverageHref(l.kind, l.feedId),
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

  const sortChangeRows = (rows: ChangeTableRow[]): ChangeTableRow[] => {
    const mul = sort.dir === 'asc' ? 1 : -1;
    return rows.slice().sort((a, b) => {
      if (sort.col === 'kind') {
        return a.kindLabel.localeCompare(b.kindLabel) * mul;
      }
      if (sort.col === 'agency') {
        const aa = a.agencies[0]?.label ?? '';
        const ba = b.agencies[0]?.label ?? '';
        return aa.localeCompare(ba) * mul || b.date.localeCompare(a.date);
      }
      if (sort.col === 'entity') {
        return (
          a.entityLabel.localeCompare(b.entityLabel) * mul ||
          b.date.localeCompare(a.date)
        );
      }
      return (
        a.date.localeCompare(b.date) * mul ||
        a.entityLabel.localeCompare(b.entityLabel)
      );
    });
  };

  const dayTableRows = useMemo<ChangeTableRow[]>(() => {
    const rows: ChangeTableRow[] = [];
    for (const day of filteredDays) {
      for (const c of day.corridorChanges) {
        const badge = kindBadgeMeta(c.kind);
        const pLabel = c.period === 'wd' ? 'Weekday' : 'Weekend';
        const baseDetail =
          c.prevHEff !== null && c.nextHEff !== null
            ? formatEffectiveSpacingTransition(
                c.prevHEff,
                c.nextHEff,
                c.deltaHEff,
              )
            : c.distanceTier;
        const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${c.date}, ${c.trigger}), ${c.operators.join(' & ')} ${c.originName} → ${c.destName} changed ${pLabel} ${c.before} → ${c.after}. Source: ${SITE_ORIGIN}/trip/${c.tripSlug}`;
        rows.push({
          id: c.id,
          date: c.date,
          kindLabel: badge.label,
          kindTone: badge.tone,
          entityLabel: `${c.originName} → ${c.destName}`,
          entityHref: `/trip/${c.tripSlug}`,
          detail: withTriggerLabel(baseDetail, c.trigger),
          periodLabel: pLabel,
          before: c.before,
          after: c.after,
          before247: c.before247,
          after247: c.after247,
          agencies: agencyLinksFor(c.feedIds),
          citation,
        });
      }
      for (const s of day.stationChanges) {
        const badge = kindBadgeMeta(s.kind);
        const pLabel = s.period === 'we' ? 'Weekend' : 'Weekday';
        const baseDetail =
          typeof s.prevHEff === 'number' && typeof s.nextHEff === 'number'
            ? `${s.city} · ${formatEffectiveSpacingTransition(s.prevHEff, s.nextHEff, s.deltaHEff)}`
            : s.city;
        const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${s.date}, ${s.trigger}), ${s.name} changed ${pLabel} ${s.before ?? '—'} → ${s.after ?? '—'}. Source: ${SITE_ORIGIN}/station/${s.slug}`;
        rows.push({
          id: s.id,
          date: s.date,
          kindLabel: badge.label,
          kindTone: badge.tone,
          entityLabel: s.name,
          entityHref: `/station/${s.slug}`,
          detail: withTriggerLabel(baseDetail, s.trigger),
          periodLabel: pLabel,
          before: s.before,
          after: s.after,
          before247: s.before247,
          after247: s.after247,
          agencies: agencyLinksFor(s.feedIds),
          citation,
        });
      }
      for (const l of day.lineChanges) {
        const badge = kindBadgeMeta(l.kind);
        const title =
          l.kind === 'agency-removed'
            ? l.feedName
            : `${l.feedName} ${l.routeShortName ?? l.routeId ?? ''}`.trim();
        const baseDetail =
          l.kind === 'agency-removed'
            ? `Agency feed removed (${l.stationCount ?? 0} prior stations)`
            : `Transit line removed${l.mode ? ` · ${l.mode}` : ''}`;
        const href = coverageHref(l.kind, l.feedId);
        const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${l.date}, ${l.trigger}), ${title}: ${baseDetail}. Source: ${SITE_ORIGIN}${href}`;
        rows.push({
          id: l.id,
          date: l.date,
          kindLabel: badge.label,
          kindTone: badge.tone,
          entityLabel: title,
          entityHref: href,
          detail: withTriggerLabel(baseDetail, l.trigger),
          periodLabel: '',
          agencies: agencyLinksFor([l.feedId], l.kind === 'agency-removed'),
          citation,
        });
      }
    }
    return sortChangeRows(rows);
  }, [filteredDays, feedEntityIdById, feedNameById, sort]);

  const highlightTableRows = useMemo<ChangeTableRow[]>(() => {
    const rows: ChangeTableRow[] = filteredHighlights.map((h) => {
      const badge = kindBadgeMeta(h.kind);
      const deltaText = formatDeltaEffectiveSpacing(h.deltaHEff);
      const hasInlineDelta = h.subtitle.includes('effective)');
      const citation = `Per WaitGrade Spec v${SPEC_VERSION} (${h.date}, ${h.trigger}), ${h.title}: ${h.subtitle}. Source: ${SITE_ORIGIN}${h.href}`;
      return {
        id: h.id,
        date: h.date,
        kindLabel: badge.label,
        kindTone: badge.tone,
        entityLabel: h.title,
        entityHref: h.href,
        detail: withTriggerLabel(
          `${h.subtitle}${deltaText && !hasInlineDelta ? ` (${deltaText})` : ''}`,
          h.trigger,
        ),
        periodLabel: periodLabelWord(h.period),
        before: h.before,
        after: h.after,
        before247: h.before247,
        after247: h.after247,
        agencies: agencyLinksFor(h.feedIds, h.kind === 'agency-removed'),
        citation,
      };
    });
    return sortChangeRows(rows);
  }, [filteredHighlights, feedEntityIdById, feedNameById, sort]);

  return (
    <div class="wg-stack wg-stack--lg">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Quiet Trust Header */}
      <section
        class="wg-panel wg-panel--compact changes-trust-bar"
        aria-label="Verification status and 7-day summary"
      >
        <div class="wg-stack wg-stack--sm">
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
              <strong>{liveData.feedsCheckedCount}</strong> schedules checked
            </span>
          </div>
          <div class="mono changes-summary-row">
            <span>
              <strong class="changes-summary-num">
                {displaySummary.upgrades}
              </strong>{' '}
              {displaySummary.upgrades === 1 ? 'upgrade' : 'upgrades'}
            </span>
            <span>
              <strong class="changes-summary-num">
                {displaySummary.downgrades}
              </strong>{' '}
              {displaySummary.downgrades === 1 ? 'downgrade' : 'downgrades'}
            </span>
            <span>
              <strong class="changes-summary-num">
                {displaySummary.coverageChanges}
              </strong>{' '}
              {displaySummary.coverageChanges === 1
                ? 'service removal'
                : 'service removals'}
            </span>
          </div>
        </div>
      </section>

      {/* URL-Synced Filters */}
      <section
        class="wg-panel wg-panel--compact wg-stack"
        aria-label="Filter changelog events"
      >
        <div class="wg-stack wg-stack--sm">
          <span class="wg-field-label" id="changes-region-label">
            Metro or network
          </span>
          <SegmentedControl
            ariaLabel="Metro or network"
            className="changes-seg-wrap"
            value={regionFilter}
            options={[
              {value: 'ALL', label: 'All metros'},
              ...activeRegions.map((reg) => ({
                value: reg.id,
                label: reg.label,
              })),
            ]}
            onChange={(next) => {
              setRegionFilter(next);
              if (
                next !== 'ALL' &&
                agencyFilter !== 'ALL' &&
                !feeds.some((f) => f.id === agencyFilter && f.region === next)
              ) {
                setAgencyFilter('ALL');
              }
            }}
          />
        </div>

        <div class="changes-filter-row">
          <div class="wg-stack wg-stack--sm">
            <label for="changes-agency-select" class="wg-field-label">
              Agency
            </label>
            <select
              id="changes-agency-select"
              aria-label="Filter by agency"
              class="select select-bordered select-sm"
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

          <div class="wg-stack wg-stack--sm">
            <label for="changes-search-input" class="wg-field-label">
              Search route, station, or line
            </label>
            <div class="changes-search-box">
              <input
                id="changes-search-input"
                type="search"
                class="input input-bordered input-sm"
                value={query}
                placeholder="e.g. BART, Caltrain, Millbrae, Red Line..."
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  aria-label="Clear changelog search"
                  onClick={() => setQuery('')}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        <div class="changes-pill-groups">
          <div class="wg-stack wg-stack--sm">
            <span class="wg-field-label" id="changes-dir-label">
              Direction
            </span>
            <SegmentedControl
              ariaLabel="Direction"
              className="changes-seg-wrap"
              value={dirFilter}
              options={DIR_OPTIONS.map((opt) => ({
                value: opt.id,
                label: opt.label,
              }))}
              onChange={(next) => setDirFilter(next as DirectionFilter)}
            />
          </div>

          <div class="wg-stack wg-stack--sm">
            <span class="wg-field-label" id="changes-type-label">
              Event type
            </span>
            <SegmentedControl
              ariaLabel="Event type"
              className="changes-seg-wrap"
              value={typeFilter}
              options={TYPE_OPTIONS.map((opt) => ({
                value: opt.id,
                label: opt.label,
              }))}
              onChange={(next) => setTypeFilter(next as TypeFilter)}
            />
          </div>
        </div>

        <div class="changes-status-row">
          <p role="status" aria-live="polite" class="changes-status-text">
            {hasAnySevenDayChanges || filteredDays.length > 0 ? (
              <>
                Showing <strong>{visibleEventCount}</strong>{' '}
                {visibleEventCount === 1 ? 'event' : 'events'} across{' '}
                <strong>{filteredDays.length}</strong>{' '}
                {filteredDays.length === 1 ? 'day' : 'days'}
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
              class="btn btn-outline btn-sm"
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
          class="wg-panel wg-panel--compact"
          aria-labelledby="quiet-week-heading"
        >
          <h2 id="quiet-week-heading" class="changes-card-title">
            No grade changes or service removals in the last 7 days
          </h2>
          <p class="wg-muted">
            All {liveData.feedsCheckedCount} transit schedules verified{' '}
            <span class="mono">
              {formatUtcTimestamp(liveData.lastCheckedAt)}
            </span>
            . No routes or stations changed letter grades or ended service this
            week.
          </p>
        </section>
      )}

      <div
        aria-live="polite"
        class={copyError ? 'changes-copy-error' : 'sr-only'}
      >
        {copyError ??
          (copiedId ? 'Copied changelog citation to clipboard.' : '')}
      </div>

      {/* Rolling 7-Day Changes Table */}
      {dayTableRows.length > 0 ? (
        <ChangesTable
          rows={dayTableRows}
          sort={sort}
          onSortChange={setSort}
          copiedId={copiedId}
          onCopyCitation={handleCopyCitation}
        />
      ) : (
        hasAnySevenDayChanges && (
          <div class="wg-panel changes-empty">
            <p class="changes-empty-title">No changes matched these filters.</p>
            <p class="changes-empty-copy">
              Try clearing your search or switching back to all regions and
              event types.
            </p>
            <button
              type="button"
              class="btn btn-primary btn-sm"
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
          class="wg-stack wg-stack--sm"
          aria-labelledby="recent-highlights-heading"
        >
          <h2
            id="recent-highlights-heading"
            class="changes-day-head changes-day-title"
          >
            Latest notable changes — prior 30 days
          </h2>
          {highlightTableRows.length > 0 ? (
            <ChangesTable
              rows={highlightTableRows}
              sort={sort}
              onSortChange={setSort}
              copiedId={copiedId}
              onCopyCitation={handleCopyCitation}
            />
          ) : (
            <div class="wg-panel changes-empty">
              <p class="changes-empty-copy">
                {hasActiveFilter
                  ? 'No prior 30-day highlights matched these filters.'
                  : 'No grade changes or service removals have been recorded in the prior 30 days.'}
              </p>
            </div>
          )}
        </section>
      )}

      <DataExportBar
        items={[
          {format: 'rss', label: 'RSS', href: '/changes.xml'},
          {format: 'json', label: 'JSON', href: '/api/v1/changes'},
          {format: 'csv', label: 'CSV', onClick: handleExportCsv},
        ]}
      />
    </div>
  );
}

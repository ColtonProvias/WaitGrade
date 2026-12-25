import {z} from 'zod/mini';
import {normalizeSearchText, scoreStationSearch} from './search.js';
import type {
  ClientSiteStation,
  CuratedMetaEntry,
  FeedMetaEntry,
  ModeCode,
  RegionId,
  SpecVersioned,
} from './types.js';

const MAX_PARAM_LEN = 128;
const SLUG_RE = /^[a-z0-9-]+$/;
const INT_RE = /^\d+$/;
const CURSOR_RE = /^o:(\d+)$/;

const VALID_MODES = new Set('ALL HSR RAIL METRO LRT BRT BUS FERRY'.split(' '));
const VALID_SORTS = new Set<StationsSortMode>([
  'trips',
  'destinations',
  'alpha',
  'grade',
]);
const GRADE_RANK: Readonly<Record<string, number>> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
  F: 1,
};

/** Supported sort columns for `GET /api/v1/stations`. */
export type StationsSortMode = 'trips' | 'destinations' | 'alpha' | 'grade';

/** Validated query parameters parsed from `GET /api/v1/stations`. */
export interface StationsSearchParams {
  region?: RegionId;
  q: string;
  mode?: ModeCode;
  agency?: string;
  sort: StationsSortMode;
  sortExplicit: boolean;
  dir: 'asc' | 'desc';
  limit: number;
  offset: number;
}

/** Discriminated parse result for `parseStationsSearchParams`. */
export type StationsSearchParamResult =
  ({ok: true} & StationsSearchParams) | {ok: false; error: string};

/** Paginated JSON envelope returned by `GET /api/v1/stations`. */
export interface StationsSearchResponse extends SpecVersioned {
  generatedAt: string;
  region: RegionId | null;
  query: string;
  mode: ModeCode | null;
  agency: string | null;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextCursor: string | null;
  feedMeta: Record<string, FeedMetaEntry>;
  curatedMeta: CuratedMetaEntry[];
  stations: ClientSiteStation[];
}

/** Returns `true` when `value` contains ASCII control characters (`0x00–0x1F` or `0x7F`). */
export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const slugSchema = z
  .string()
  .check(z.minLength(1), z.maxLength(MAX_PARAM_LEN), z.regex(SLUG_RE));
const queryTextSchema = z.string().check(
  z.maxLength(MAX_PARAM_LEN),
  z.refine((v) => !hasControlChar(v), 'Control characters not allowed'),
);
const limitSchema = z.number().check(z.int(), z.gte(1), z.lte(100));
const offsetSchema = z.number().check(z.int(), z.gte(0), z.lte(1_000_000));

function parseOptionalSlug(
  raw: string | null,
  name: string,
): {ok: true; value?: string} | {ok: false; error: string} {
  if (raw === null) {
    return {ok: true};
  }
  if (hasControlChar(raw)) {
    return {ok: false, error: `Invalid ${name} parameter`};
  }
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === 'all') {
    return {ok: true};
  }
  return slugSchema.safeParse(clean).success
    ? {ok: true, value: clean}
    : {ok: false, error: `Invalid ${name} parameter`};
}

function parseBoundedInt(
  raw: string | null,
  fallback: number,
  schema: {safeParse: (v: unknown) => {success: boolean}},
  name: string,
): {ok: true; value: number} | {ok: false; error: string} {
  if (raw === null) {
    return {ok: true, value: fallback};
  }
  const clean = raw.trim();
  if (!INT_RE.test(clean)) {
    return {ok: false, error: `Invalid ${name} parameter`};
  }
  const parsed = Number.parseInt(clean, 10);
  return schema.safeParse(parsed).success
    ? {ok: true, value: parsed}
    : {ok: false, error: `Invalid ${name} parameter`};
}

/** Encodes a non-negative pagination offset into an opaque station search cursor. */
export function encodeStationsCursor(offset: number): string {
  return `o:${Math.max(0, Math.floor(offset))}`;
}

/** Decodes an opaque station search cursor (`o:<n>`), returning `null` if invalid. */
export function decodeStationsCursor(cursor: string): number | null {
  const match = CURSOR_RE.exec(cursor.trim());
  if (!match) {
    return null;
  }
  const value = Number.parseInt(match[1], 10);
  return offsetSchema.safeParse(value).success ? value : null;
}

function parseOptionalEnum<T extends string>(
  raw: string | null,
  allowed: ReadonlySet<string>,
  normalize: (s: string) => string,
  name: string,
  ignoreAll = false,
): {ok: true; value?: T; explicit: boolean} | {ok: false; error: string} {
  if (raw === null) {
    return {ok: true, explicit: false};
  }
  if (hasControlChar(raw)) {
    return {ok: false, error: `Invalid ${name} parameter`};
  }
  const clean = normalize(raw.trim());
  if (!clean || (ignoreAll && clean === 'ALL')) {
    return {ok: true, explicit: false};
  }
  return allowed.has(clean)
    ? {ok: true, value: clean as T, explicit: true}
    : {ok: false, error: `Invalid ${name} parameter`};
}

/** Validates and normalizes all query parameters for `GET /api/v1/stations`. */
export function parseStationsSearchParams(url: URL): StationsSearchParamResult {
  const sp = url.searchParams;
  const regionRes = parseOptionalSlug(sp.get('region'), 'region');
  if (!regionRes.ok) {
    return regionRes;
  }
  const agencyRes = parseOptionalSlug(sp.get('agency'), 'agency');
  if (!agencyRes.ok) {
    return agencyRes;
  }

  let q = '';
  const rawQ = sp.get('q');
  if (rawQ !== null) {
    if (!queryTextSchema.safeParse(rawQ).success) {
      return {ok: false, error: 'Invalid q parameter'};
    }
    q = rawQ.trim();
  }

  const modeRes = parseOptionalEnum<ModeCode>(
    sp.get('mode'),
    VALID_MODES,
    (s) => s.toUpperCase(),
    'mode',
    true,
  );
  if (!modeRes.ok) {
    return modeRes;
  }

  const sortRes = parseOptionalEnum<StationsSortMode>(
    sp.get('sort'),
    VALID_SORTS,
    (s) => s.toLowerCase(),
    'sort',
  );
  if (!sortRes.ok) {
    return sortRes;
  }
  const sort = sortRes.value ?? 'trips';

  const dirRes = parseOptionalEnum<'asc' | 'desc'>(
    sp.get('dir'),
    new Set(['asc', 'desc']),
    (s) => s.toLowerCase(),
    'dir',
  );
  if (!dirRes.ok) {
    return dirRes;
  }
  const dir = dirRes.value ?? (sort === 'alpha' ? 'asc' : 'desc');

  const limitRes = parseBoundedInt(sp.get('limit'), 50, limitSchema, 'limit');
  if (!limitRes.ok) {
    return limitRes;
  }
  const offsetRes = parseBoundedInt(
    sp.get('offset'),
    0,
    offsetSchema,
    'offset',
  );
  if (!offsetRes.ok) {
    return offsetRes;
  }
  let offset = offsetRes.value;

  const rawCursor = sp.get('cursor');
  if (rawCursor !== null) {
    if (hasControlChar(rawCursor)) {
      return {ok: false, error: 'Invalid cursor parameter'};
    }
    const clean = rawCursor.trim();
    if (clean) {
      const decoded = decodeStationsCursor(clean);
      if (decoded === null) {
        return {ok: false, error: 'Invalid cursor parameter'};
      }
      offset = decoded;
    }
  }

  return {
    ok: true,
    region: regionRes.value,
    q,
    mode: modeRes.value,
    agency: agencyRes.value,
    sort,
    sortExplicit: sortRes.explicit,
    dir,
    limit: limitRes.value,
    offset,
  };
}

/** Normalizes an agency display name into a hyphenated lowercase slug. */
export function toAgencyFilterSlug(name: string): string {
  return normalizeSearchText(name).replace(/\s+/g, '-');
}

/** Resolves an agency query slug against `feedMeta` keys or normalized display names. */
export function resolveAgencyFilterKey(
  rawAgency: string | undefined,
  feedMeta?: Record<string, FeedMetaEntry>,
): string | undefined {
  if (!rawAgency) {
    return undefined;
  }
  const clean = rawAgency.trim().toLowerCase();
  if (!clean || clean === 'all') {
    return undefined;
  }
  if (feedMeta?.[clean]) {
    return clean;
  }
  const slug = toAgencyFilterSlug(clean);
  if (feedMeta) {
    for (const [fid, meta] of Object.entries(feedMeta)) {
      if (toAgencyFilterSlug(meta.name) === slug) {
        return fid;
      }
    }
  }
  return slug;
}

function stationMatchesMode(
  modes: readonly ModeCode[],
  mode: ModeCode | undefined,
): boolean {
  if (!mode) {
    return true;
  }
  return mode === 'RAIL'
    ? modes.some((m) => m === 'RAIL' || m === 'HSR')
    : modes.some((m) => m === mode);
}

function gradeRank(grade: string | null | undefined): number {
  return GRADE_RANK[(grade ?? '').trim().charAt(0).toUpperCase()] ?? 0;
}

/** Filters and sorts a bounded station pool according to validated search parameters. */
export function filterAndSortStations(
  pool: readonly ClientSiteStation[],
  params: StationsSearchParams,
  feedMeta?: Record<string, FeedMetaEntry>,
): ClientSiteStation[] {
  const canonicalAgency = resolveAgencyFilterKey(params.agency, feedMeta);
  const activeFeedName = canonicalAgency
    ? feedMeta?.[canonicalAgency]?.name
    : undefined;

  const scored: Array<{st: ClientSiteStation; score: number}> = [];
  for (const st of pool) {
    if (params.region && st.region !== params.region) {
      continue;
    }
    if (!stationMatchesMode(st.modes, params.mode)) {
      continue;
    }
    if (canonicalAgency) {
      const hasFeed = Boolean(st.feeds?.includes(canonicalAgency));
      const hasService = st.services.some(
        (svc) =>
          toAgencyFilterSlug(svc) === canonicalAgency ||
          (activeFeedName ? svc === activeFeedName : false),
      );
      if (!hasFeed && !hasService) {
        continue;
      }
    }
    const score = params.q ? scoreStationSearch(st, params.q) : 1;
    if (score > 0) {
      scored.push({st, score});
    }
  }

  const mul = params.dir === 'asc' ? 1 : -1;
  const relevanceFirst =
    Boolean(params.q) &&
    (!params.sortExplicit ||
      (params.sort === 'trips' && params.dir === 'desc'));
  const tripTie = (a: ClientSiteStation, b: ClientSiteStation) =>
    (b.weekdayTrips ?? 0) - (a.weekdayTrips ?? 0) ||
    a.name.localeCompare(b.name);

  scored.sort((a, b) => {
    if (relevanceFirst && b.score !== a.score) {
      return b.score - a.score;
    }
    if (params.sort === 'alpha') {
      return a.st.name.localeCompare(b.st.name) * mul;
    }
    if (params.sort === 'grade') {
      return (
        (gradeRank(a.st.wdGrade) - gradeRank(b.st.wdGrade)) * mul ||
        (gradeRank(a.st.weGrade) - gradeRank(b.st.weGrade)) * mul ||
        tripTie(a.st, b.st)
      );
    }
    if (params.sort === 'destinations') {
      return (
        (a.st.destinationCount - b.st.destinationCount) * mul ||
        tripTie(a.st, b.st)
      );
    }
    return (
      ((a.st.weekdayTrips ?? 0) - (b.st.weekdayTrips ?? 0)) * mul ||
      (b.st.weekendTrips ?? 0) - (a.st.weekendTrips ?? 0) ||
      b.score - a.score ||
      a.st.name.localeCompare(b.st.name)
    );
  });

  return scored.map((entry) => entry.st);
}

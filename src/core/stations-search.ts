import {z} from 'zod/mini';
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

export {
  type IndexedStationEntry,
  compareStationsByTripsDesc,
  filterAndSortIndexedStations,
  filterAndSortStations,
  indexStationsForSearch,
  resolveAgencyFilterKey,
  toAgencyFilterSlug,
} from './stations-search-filter.js';

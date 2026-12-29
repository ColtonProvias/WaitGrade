import {z} from 'zod/mini';

import {hasControlChar} from './stations-search.js';

const MAX_PARAM_LEN = 128;
const SLUG_RE = /^[a-z0-9-]+$/;

function safeDecode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return '';
  }
  if (hasControlChar(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const decoded = decodeURIComponent(trimmed);
    if (hasControlChar(decoded)) {
      return null;
    }
    return decoded.trim();
  } catch {
    return null;
  }
}

const strictSlugSchema = z
  .string()
  .check(z.minLength(1), z.maxLength(MAX_PARAM_LEN), z.regex(SLUG_RE));

/**
 * Validates that a station, agency, or feed slug contains only lowercase ASCII
 * alphanumerics and hyphens (`<= 128` chars), preventing path traversal in R2/asset keys.
 */
export function isValidSlug(value: string): boolean {
  return strictSlugSchema.safeParse(value).success;
}

const safeTokenSchema = z.string().check(
  z.minLength(1),
  z.maxLength(MAX_PARAM_LEN),
  z.refine((v) => !hasControlChar(v), 'Control characters not allowed'),
  z.refine(
    (v) => !v.includes('/') && !v.includes('\\') && !v.includes('..'),
    'Invalid path segment characters',
  ),
);

const optionalServiceSchema = z.optional(
  z.string().check(
    z.maxLength(MAX_PARAM_LEN),
    z.refine((v) => !hasControlChar(v), 'Control characters not allowed'),
  ),
);

/** Discriminated result returned by API parameter parsers. */
export type ParamParseResult<T> = ({ok: true} & T) | {ok: false; error: string};

function normalizeOptionalService(
  raw: string | null | undefined,
): ParamParseResult<{service: string}> {
  if (raw === null || raw === undefined) {
    return {ok: true, service: ''};
  }
  const decoded = safeDecode(raw);
  if (decoded === null) {
    return {ok: false, error: 'Malformed service query parameter'};
  }
  const clean = decoded.toLowerCase();
  const parsed = optionalServiceSchema.safeParse(clean || undefined);
  if (!parsed.success) {
    return {ok: false, error: 'Invalid service query parameter'};
  }
  return {ok: true, service: clean};
}

/** Validates path and query parameters for `/api/v1/station/[stationSlug]`. */
export function parseStationApiParams(
  rawStationSlug: string | undefined,
  rawService?: string | null,
): ParamParseResult<{stationSlug: string; service: string}> {
  const decoded = safeDecode(rawStationSlug);
  if (decoded === null) {
    return {ok: false, error: 'Malformed station identifier'};
  }
  const stationSlug = decoded.toLowerCase();
  if (!safeTokenSchema.safeParse(stationSlug).success) {
    return {ok: false, error: 'Invalid station identifier'};
  }
  const svc = normalizeOptionalService(rawService);
  if (!svc.ok) {
    return svc;
  }
  return {ok: true, stationSlug, service: svc.service};
}

/** Validates path and query parameters for `/api/v1/trip/[originSlug]/[destSlug]`. */
export function parseTripApiParams(
  rawOriginSlug: string | undefined,
  rawDestSlug: string | undefined,
  rawService?: string | null,
): ParamParseResult<{originSlug: string; destSlug: string; service: string}> {
  const decodedOrig = safeDecode(rawOriginSlug);
  const decodedDest = safeDecode(rawDestSlug);
  if (decodedOrig === null || decodedDest === null) {
    return {ok: false, error: 'Malformed origin or destination identifier'};
  }
  const originSlug = decodedOrig.toLowerCase();
  const destSlug = decodedDest.toLowerCase();
  if (!safeTokenSchema.safeParse(originSlug).success) {
    return {ok: false, error: 'Invalid origin station identifier'};
  }
  if (!safeTokenSchema.safeParse(destSlug).success) {
    return {ok: false, error: 'Invalid destination station identifier'};
  }
  const svc = normalizeOptionalService(rawService);
  if (!svc.ok) {
    return svc;
  }
  return {ok: true, originSlug, destSlug, service: svc.service};
}

/** Validates path and query parameters for `/api/v1/od/[agency]/[origin]/[dest]`. */
export function parseOdApiParams(
  rawAgency: string | undefined,
  rawOrigin: string | undefined,
  rawDest: string | undefined,
  rawService?: string | null,
): ParamParseResult<{
  agency: string;
  origin: string;
  dest: string;
  service: string;
}> {
  const decodedAgency = safeDecode(rawAgency);
  const decodedOrigin = safeDecode(rawOrigin);
  const decodedDest = safeDecode(rawDest);
  if (
    decodedAgency === null ||
    decodedOrigin === null ||
    decodedDest === null
  ) {
    return {ok: false, error: 'Malformed OD path parameter'};
  }
  const agency = decodedAgency.toLowerCase();
  if (!strictSlugSchema.safeParse(agency).success) {
    return {ok: false, error: 'Invalid agency identifier'};
  }
  if (!safeTokenSchema.safeParse(decodedOrigin).success) {
    return {ok: false, error: 'Invalid origin stop identifier'};
  }
  if (!safeTokenSchema.safeParse(decodedDest).success) {
    return {ok: false, error: 'Invalid destination stop identifier'};
  }
  const svc = normalizeOptionalService(rawService);
  if (!svc.ok) {
    return svc;
  }
  return {
    ok: true,
    agency,
    origin: decodedOrigin,
    dest: decodedDest,
    service: svc.service,
  };
}

/** Validates path parameters for `/api/v1/agency/[feedId]`. */
export function parseAgencyApiParams(
  rawFeedId: string | undefined,
): ParamParseResult<{feedId: string}> {
  const decoded = safeDecode(rawFeedId);
  if (decoded === null) {
    return {ok: false, error: 'Malformed agency identifier'};
  }
  const feedId = decoded.toLowerCase();
  if (!strictSlugSchema.safeParse(feedId).success) {
    return {ok: false, error: 'Invalid agency identifier'};
  }
  return {ok: true, feedId};
}

/** Validates path parameters for `/api/v1/line/[lineId]`. */
export function parseLineApiParams(
  rawLineId: string | undefined,
): ParamParseResult<{lineId: string}> {
  const decoded = safeDecode(rawLineId);
  if (decoded === null) {
    return {ok: false, error: 'Malformed line identifier'};
  }
  const lineId = decoded.toLowerCase();
  if (!safeTokenSchema.safeParse(lineId).success) {
    return {ok: false, error: 'Invalid line identifier'};
  }
  return {ok: true, lineId};
}

/** Validates path parameters for `/api/v1/line/[feedId]/[lineSlug]`. */
export function parseLinePairApiParams(
  rawFeedId: string | undefined,
  rawLineSlug: string | undefined,
): ParamParseResult<{feedId: string; lineSlug: string}> {
  const decodedFeed = safeDecode(rawFeedId);
  const decodedLine = safeDecode(rawLineSlug);
  if (decodedFeed === null || decodedLine === null) {
    return {ok: false, error: 'Malformed line path parameter'};
  }
  const feedId = decodedFeed.toLowerCase();
  const lineSlug = decodedLine.toLowerCase();
  if (!safeTokenSchema.safeParse(feedId).success) {
    return {ok: false, error: 'Invalid feed identifier'};
  }
  if (!safeTokenSchema.safeParse(lineSlug).success) {
    return {ok: false, error: 'Invalid line slug'};
  }
  return {ok: true, feedId, lineSlug};
}

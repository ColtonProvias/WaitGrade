import {normalizeSearchText} from './search.js';
import type {GeoIndex, RegionId} from './types.js';

const US_ZIP_RE = /^\d{5}(?:-\d{4})?$/;
const JP_POSTAL_RE = /^(?:〒\s*)?\d{3}-\d{4}$/;
const CA_POSTAL_RE = /^[A-Za-z]\d[A-Za-z](?:[\s-]?\d[A-Za-z]\d)?$/;
const UK_FULL_POSTAL_RE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/;
const UK_OUTWARD_RE = /^(?:[A-Za-z]{2}\d[A-Za-z\d]?|[A-Za-z]\d[A-Za-z])$/;
const NL_POSTAL_RE = /^\d{4}\s?[A-Za-z]{2}$/;
const EU_NUMERIC_POSTAL_RE = /^\d{4,5}$/;

const JP_EMBEDDED_RE = /(?:^|[\s(〒])(\d{3})-(\d{4})(?:$|[\s),])/;
const NL_EMBEDDED_RE = /(?:^|[\s(])(\d{4})\s?([A-Za-z]{2})(?:$|[\s),])/;
const UK_FULL_EMBEDDED_RE =
  /(?:^|[\s(])([A-Za-z]{1,2}\d[A-Za-z\d]?)\s*(\d[A-Za-z]{2})(?:$|[\s),])/;
const CA_EMBEDDED_RE =
  /(?:^|[\s(])([A-Za-z]\d[A-Za-z])(?:[\s-]?(\d[A-Za-z]\d))?(?:$|[\s),])/;
const UK_OUTWARD_EMBEDDED_RE =
  /(?:^|[\s(])([A-Za-z]{2}\d[A-Za-z\d]?)(?:$|[\s),])/;

function lookupPostalPrefixes(
  prefixes: readonly string[],
  postalMap?: Record<string, RegionId[]>,
): RegionId[] | null {
  if (!postalMap) {
    return null;
  }
  for (const rawKey of prefixes) {
    if (!rawKey) {
      continue;
    }
    const hits =
      postalMap[rawKey] ??
      postalMap[rawKey.toUpperCase()] ??
      postalMap[rawKey.toLowerCase()];
    if (hits && hits.length > 0) {
      return Array.from(new Set(hits));
    }
  }
  return null;
}

/**
 * Returns `true` when `query` is a standalone postal code across supported formats:
 * US 5-digit ZIP/ZIP+4, Canadian FSA/postal code, Japan `NNN-NNNN`, UK outward/full
 * postcode, Netherlands `NNNN AA`, and European 4–5 digit postal codes.
 */
export function isPostalCodeQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) {
    return false;
  }
  return (
    US_ZIP_RE.test(trimmed) ||
    JP_POSTAL_RE.test(trimmed) ||
    CA_POSTAL_RE.test(trimmed) ||
    UK_FULL_POSTAL_RE.test(trimmed) ||
    UK_OUTWARD_RE.test(trimmed) ||
    NL_POSTAL_RE.test(trimmed) ||
    EU_NUMERIC_POSTAL_RE.test(trimmed)
  );
}

/**
 * Extracts a normalized standalone or embedded postal token for gazetteer matching.
 */
export function extractPostalCodeToken(query: string): string | undefined {
  const jp = JP_EMBEDDED_RE.exec(query);
  if (jp) {
    return normalizeSearchText(`${jp[1]}-${jp[2]}`);
  }
  const nl = NL_EMBEDDED_RE.exec(query);
  if (nl) {
    return normalizeSearchText(`${nl[1]} ${nl[2]}`);
  }
  const ukFull = UK_FULL_EMBEDDED_RE.exec(query);
  if (ukFull) {
    return normalizeSearchText(`${ukFull[1]} ${ukFull[2]}`);
  }
  const zip5 = /\b(\d{5})\b/.exec(query);
  if (zip5) {
    return zip5[1];
  }
  const ca = CA_EMBEDDED_RE.exec(query);
  if (ca) {
    return normalizeSearchText(ca[1]);
  }
  const ukOut = UK_OUTWARD_EMBEDDED_RE.exec(query);
  if (ukOut) {
    return normalizeSearchText(ukOut[1]);
  }
  const trimmed = query.trim();
  if (/^\d{4}$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

/**
 * Infers candidate region IDs to fetch `<region>.places.json` for a user's location query.
 * Recognizes international postal codes (JP, UK, NL, EU 4–5 digit, US ZIP, CA FSA) and
 * consults `geoIndex.postalPrefixToRegions` before falling back to `zip3ToRegion` / `fsa1ToRegions`.
 */
export function inferGeoRegionsForQuery(
  query: string,
  geoIndex: GeoIndex,
): RegionId[] {
  const trimmed = query.trim();
  const allRegions = Object.keys(geoIndex.regions) as RegionId[];
  if (!trimmed) {
    return allRegions;
  }
  const postalMap = geoIndex.postalPrefixToRegions;

  const jpMatch = JP_EMBEDDED_RE.exec(trimmed);
  if (jpMatch) {
    const p3 = jpMatch[1];
    const p4 = jpMatch[2];
    const hit = lookupPostalPrefixes(
      [`${p3}-${p4}`, `${p3}-`, `JP:${p3}`, p3, p3.slice(0, 2)],
      postalMap,
    );
    return hit ?? [];
  }

  const nlMatch = NL_EMBEDDED_RE.exec(trimmed);
  if (nlMatch) {
    const digits = nlMatch[1];
    const letters = nlMatch[2].toUpperCase();
    const hit = lookupPostalPrefixes(
      [
        `${digits}${letters}`,
        `${digits} ${letters}`,
        `NL:${digits}`,
        digits,
        digits.slice(0, 3),
        digits.slice(0, 2),
      ],
      postalMap,
    );
    return hit ?? [];
  }

  const ukFullMatch = UK_FULL_EMBEDDED_RE.exec(trimmed);
  if (ukFullMatch) {
    const outward = ukFullMatch[1].toUpperCase();
    const inward = ukFullMatch[2].toUpperCase();
    const area = /^[A-Z]{1,2}/.exec(outward)?.[0] ?? '';
    const district = outward.replace(/[A-Z]$/, '');
    const hit = lookupPostalPrefixes(
      [
        `${outward} ${inward}`,
        `${outward}${inward}`,
        outward,
        district,
        `UK:${outward}`,
        `GB:${outward}`,
        area,
        `UK:${area}`,
        `GB:${area}`,
      ],
      postalMap,
    );
    return hit ?? [];
  }

  const caMatch =
    CA_EMBEDDED_RE.exec(trimmed) ?? /^\s*([A-Za-z]\d)/.exec(trimmed);
  if (caMatch) {
    const token = caMatch[1].toUpperCase();
    const inward = caMatch[2]?.toUpperCase();
    const fsa1 = token.charAt(0);
    const district = token.length >= 3 ? token.slice(0, 2) : token;
    const hit = lookupPostalPrefixes(
      [
        inward ? `${token} ${inward}` : '',
        inward ? `${token}${inward}` : '',
        token,
        district,
        `CA:${token}`,
        `UK:${token}`,
        `GB:${token}`,
        fsa1,
      ],
      postalMap,
    );
    if (hit) {
      return hit;
    }
    const fsaHits = geoIndex.fsa1ToRegions?.[fsa1];
    return fsaHits && fsaHits.length > 0 ? [...fsaHits] : [];
  }

  const ukOutMatch = UK_OUTWARD_EMBEDDED_RE.exec(trimmed);
  if (ukOutMatch) {
    const outward = ukOutMatch[1].toUpperCase();
    const area = /^[A-Z]{2}/.exec(outward)?.[0] ?? '';
    const district = outward.replace(/[A-Z]$/, '');
    const hit = lookupPostalPrefixes(
      [
        outward,
        district,
        `UK:${outward}`,
        `GB:${outward}`,
        area,
        `UK:${area}`,
        `GB:${area}`,
      ],
      postalMap,
    );
    if (hit) {
      return hit;
    }
    if (isPostalCodeQuery(trimmed)) {
      return [];
    }
  }

  if (/^\d{4}$/.test(trimmed)) {
    const hit = lookupPostalPrefixes(
      [trimmed, trimmed.slice(0, 3), trimmed.slice(0, 2)],
      postalMap,
    );
    return hit ?? [];
  }

  const fiveOrThreeMatch =
    /\b(\d{5})\b/.exec(trimmed) ?? /^\s*(\d{3})$/.exec(trimmed);
  if (fiveOrThreeMatch) {
    const code = fiveOrThreeMatch[1];
    const p3 = code.slice(0, 3);
    const p2 = code.slice(0, 2);
    const hit = lookupPostalPrefixes([code, p3, p2], postalMap);
    if (hit) {
      return hit;
    }
    const zipHit = geoIndex.zip3ToRegion[p3];
    return zipHit ? [zipHit] : [];
  }

  return allRegions;
}

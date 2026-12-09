import type {SiteIndex} from '../core/types.js';
import {safeDecodeParam} from './edge-http.js';

/** Legacy GTFS stop ID and operator shorthand aliases mapped to canonical station slugs. */
export const STOP_ALIAS_MAP: Readonly<Record<string, string>> = {
  // BART
  mlbr: 'millbrae',
  embr: 'sf-embarcadero',
  daly: 'daly-city',
  sfia: 'sfo-airport',
  '12th': '12th-st-oakland',
  rich: 'richmond',
  bery: 'berryessa',
  antc: 'antioch',
  sbrn: 'san-bruno',
  // Caltrain
  place_mlbr: 'millbrae',
  san_francisco: 'san-francisco-4th-king',
  san_bruno: 'san-bruno',
  broadway: 'broadway',
  palo_alto: 'palo-alto',
  sunnyvale: 'sunnyvale',
  sj_diridon: 'san-jose-diridon',
  gilroy: 'gilroy',
  // VTA
  ps_drdn: 'san-jose-diridon',
  ps_dird: 'san-jose-diridon',
  ps_berr: 'berryessa',
  ps_brrs: 'berryessa',
  ps_winc: 'winchester',
  ps_oldi: 'old-ironsides',
  '4036': 'mckee-white',
  ps_gilr: 'gilroy',
  // Amtrak
  nyp: 'ny-moynihan',
  phl: 'philadelphia-30th',
  was: 'washington-union',
  bos: 'boston-south',
  sjc: 'san-jose-diridon',
  sac: 'sacramento',
  lax: 'los-angeles-union',
  san: 'san-diego',
  chi: 'chicago-union',
  mke: 'milwaukee',
  stl: 'st-louis',
  // NYC & Chicago Regional Shorthands
  gct: 'grand-central',
  'times-sq': 'times-sq-42-st',
  times_sq: 'times-sq-42-st',
  '127': 'times-sq-42-st',
  '631': 'grand-central',
  '635': '14-st-union-sq',
  wtc: 'world-trade-center',
  '26734': 'world-trade-center',
  cus: 'chicago-union',
  otc: 'ogilvie-center',
  'clark-lake': 'clark-lake',
  '40380': 'clark-lake',
  ohare: 'ohare',
  '40890': 'ohare',
  ord: 'ohare',
  mdw: 'midway',
  // Curated
  tokyo: 'tokyo',
  shin_osaka: 'shin-osaka',
  'shin-osaka': 'shin-osaka',
};

/**
 * Resolves a station slug, station code alias, legacy shorthand, or unambiguous `-<suffix>`
 * match against `SiteIndex`. Returns `null` when empty, malformed, ambiguous, or missing.
 */
export function resolveStationInIndex(
  index: SiteIndex,
  raw: string,
): SiteIndex['stations'][number] | null {
  const clean = safeDecodeParam(raw).toLowerCase();
  if (!clean) {
    return null;
  }
  const exact = index.stations.find((s) => s.slug === clean);
  if (exact) {
    return exact;
  }
  const byAlias = index.stations.find((s) => s.aliases?.includes(clean));
  if (byAlias) {
    return byAlias;
  }
  const legacySlug = STOP_ALIAS_MAP[clean];
  if (legacySlug) {
    const mapped = index.stations.find(
      (s) => s.slug === legacySlug || s.aliases?.includes(legacySlug),
    );
    if (mapped) {
      return mapped;
    }
  }
  const suffixMatches = index.stations.filter((s) =>
    s.slug.endsWith(`-${clean}`),
  );
  if (suffixMatches.length === 1) {
    return suffixMatches[0];
  }
  return null;
}

/**
 * Normalizes agency OD route tokens into lowercase slugs, expanding known legacy stop IDs
 * and station codes via `STOP_ALIAS_MAP` while preserving unmapped tokens as lowercase strings.
 */
export function resolveAgencyOdAlias(
  _agency: string,
  origin: string,
  dest: string,
): {originSlug: string; destSlug: string} {
  const norm = (v: string) => {
    const clean = safeDecodeParam(v);
    return STOP_ALIAS_MAP[clean.toLowerCase()] ?? clean.toLowerCase();
  };
  return {originSlug: norm(origin), destSlug: norm(dest)};
}

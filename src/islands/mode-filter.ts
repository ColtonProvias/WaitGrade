/** Descriptor for a transit mode directory filter pill. */
export interface ModeFilterOption {
  /** Filter bucket key (`'ALL'`, `'METRO'`, `'RAIL'`, `'LRT'`, `'BRT'`, `'BUS'`, `'FERRY'`). */
  readonly id: string;
  /** Descriptive filter chip label for broad directory views. */
  readonly label: string;
  /** Concise filter chip label for compact city views. */
  readonly shortLabel: string;
}

/** Ordered canonical list of transit mode filter buckets shared by station directories. */
export const MODE_FILTER_OPTIONS: readonly ModeFilterOption[] = [
  {id: 'ALL', label: 'All modes', shortLabel: 'All'},
  {id: 'METRO', label: 'Subway / Metro', shortLabel: 'Subway'},
  {id: 'RAIL', label: 'Commuter & Rail', shortLabel: 'Rail'},
  {id: 'LRT', label: 'Light Rail', shortLabel: 'Light Rail'},
  {id: 'BRT', label: 'BRT', shortLabel: 'BRT'},
  {id: 'BUS', label: 'Bus', shortLabel: 'Bus'},
  {id: 'FERRY', label: 'Ferry', shortLabel: 'Ferry'},
];

const SHORT_LABEL_BY_MODE = new Map(
  MODE_FILTER_OPTIONS.map((opt) => [opt.id, opt.shortLabel]),
);

/**
 * Normalizes a raw station `TransitMode` into its directory filter bucket key.
 * Groups high-speed rail (`'HSR'`) under `'RAIL'`.
 */
export function normalizeModeFilterKey(mode: string): string {
  const upper = mode.trim().toUpperCase();
  return upper === 'HSR' ? 'RAIL' : upper;
}

/**
 * Returns `true` when a station's mode list matches `modeFilter`.
 * Filter `'RAIL'` matches both `'RAIL'` and `'HSR'`; `'ALL'` matches unconditionally.
 */
export function stationMatchesModeFilter(
  modes: readonly string[],
  modeFilter: string,
): boolean {
  if (modeFilter === 'ALL') {
    return true;
  }
  if (modeFilter === 'RAIL') {
    return modes.some((m) => m === 'RAIL' || m === 'HSR');
  }
  return modes.some((m) => m === modeFilter);
}

/** Returns the concise UI label for a normalized mode filter key. */
export function modeFilterShortLabel(mode: string): string {
  return SHORT_LABEL_BY_MODE.get(mode) ?? mode;
}

import type {TripSnapshot} from '../../src/core/types.js';

/** Shared representative dates reused across visual trip fixtures. */
export const VISUAL_DATES = {
  weekday: '2026-06-10',
  saturday: '2026-06-13',
  sunday: '2026-06-14',
};

/** Builds a synthetic Zürich HB → Bern Inter-City trip fixture for visual/a11y builds. */
export function buildZurichBernFixture(base: TripSnapshot): TripSnapshot {
  return {
    ...base,
    originCode: 'CHZRH-HB',
    originSlug: 'chzrh-hb',
    originName: 'Zürich HB',
    destCode: 'CHBRN-BRN',
    destSlug: 'chbrn-brn',
    destName: 'Bern',
    distanceKm: 115.2,
    distanceSource: 'gtfs_haversine',
    operators: ['SBB CFF FFS'],
    feedIds: ['ch-sbb'],
    modes: ['RAIL'],
    fastestDurMin: 56,
    medianDurMin: 59,
    source: 'Swiss Open Transport Data (opentransportdata.swiss)',
    sourceKind: 'gtfs',
  };
}

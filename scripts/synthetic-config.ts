/**
 * CUE-compatible `exportedConfig` generator for the fictional synthetic PR
 * fixture suite (`syn-rail`, `syn-metro`, `syn-bus` under `syn-region`).
 */

/** Default service date (`YYYY-MM-DD`) covered by synthetic schedules. */
export const SYNTHETIC_TARGET_DATE = '2026-12-09';

/** Region ID for all synthetic fixture feeds. */
export const SYNTHETIC_REGION_ID = 'syn-region';

/** Ordered list of fictional GTFS feed IDs generated for PR CI. */
export const SYNTHETIC_FEED_IDS = ['syn-rail', 'syn-metro', 'syn-bus'] as const;

/** Union of fictional synthetic feed identifiers. */
export type SyntheticFeedId = (typeof SYNTHETIC_FEED_IDS)[number];

function makeFeedConfig(
  id: SyntheticFeedId,
  name: string,
  mode: 'RAIL' | 'METRO' | 'BUS',
  codePrefix: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    agency: id,
    file: `${id}.zip`,
    name,
    mode,
    region: SYNTHETIC_REGION_ID,
    defaultCity: 'Alpha City, XX',
    defaultLocode: 'USALP',
    tzOffsetMin: -480,
    codePrefix,
    railOnly: mode !== 'BUS',
    autoIndexRail: mode !== 'BUS',
    defaultAllowTransfers: true,
    termsUrl: `https://example.invalid/${id}/terms`,
    licenseName: 'CC0 Synthetic Fixture',
    attributionText: `Synthetic test schedule for ${name}.`,
    feedKind: 'gtfs-static-regular',
    coverage: {
      includedSummary: `Synthetic ${mode} fixture corridor.`,
      excludedSummary: 'None (synthetic fixture).',
      excludesLocalBus: mode !== 'BUS',
    },
    ...extra,
  };
}

function makeAgencyConfig(
  id: SyntheticFeedId,
  name: string,
): Record<string, unknown> {
  return {
    id,
    name,
    region: SYNTHETIC_REGION_ID,
    websiteUrl: `https://example.invalid/${id}`,
    agencyUrl: `https://example.invalid/${id}`,
  };
}

/** Builds a CUE-compatible `exportedConfig` payload for the synthetic fixture suite. */
export function buildSyntheticExportedConfig(
  targetDate = SYNTHETIC_TARGET_DATE,
): Record<string, unknown> {
  return {
    targetDate,
    regionMeta: {
      [SYNTHETIC_REGION_ID]: {
        label: 'Synthetic Metro',
        country: 'US',
        order: 1,
      },
    },
    cityLocodeMap: {
      'Alpha City, XX': 'USALP',
      'Beta Town, XX': 'USBET',
    },
    countryFallbackCities: ['United States'],
    agencies: [
      makeAgencyConfig('syn-rail', 'Synthetic Regional Rail'),
      makeAgencyConfig('syn-metro', 'Synthetic Rapid Metro'),
      makeAgencyConfig('syn-bus', 'Synthetic Local Bus'),
    ],
    feeds: [
      makeFeedConfig('syn-rail', 'Synthetic Rail', 'RAIL', 'SR', {
        stopCities: {SR3: 'Beta Town, XX', SR4: 'Alpha City, XX'},
        stopLocodes: {SR3: 'USBET', SR4: 'USALP'},
      }),
      makeFeedConfig('syn-metro', 'Synthetic Metro', 'METRO', 'SM'),
      makeFeedConfig('syn-bus', 'Synthetic Bus', 'BUS', 'SB', {
        frequentBuses: {
          enabled: true,
          minWeekdayTripsPerDir: 45,
          maxDaytimeHeadwayMin: 15,
          daytimeStartMin: 420,
          daytimeEndMin: 1140,
          oppositeSidePairMaxMeters: 75,
        },
      }),
    ],
    regions: [
      {
        region: SYNTHETIC_REGION_ID,
        crosswalks: [
          {
            code: 'USALP-CENT',
            name: 'Alpha Central',
            city: 'Alpha City, XX',
            subtitle: 'Rail, Metro & Bus Hub',
            aliases: ['alpha-central', 'cent'],
            isFeatured: true,
            feedStops: {
              'syn-rail': 'SR1',
              'syn-metro': 'SM1',
              'syn-bus': 'SB1',
            },
          },
          {
            code: 'USBET-JUNC',
            name: 'Beta Junction',
            city: 'Beta Town, XX',
            subtitle: 'Regional Rail Junction',
            aliases: ['beta-junction', 'beta-legacy'],
            isFeatured: true,
            feedStops: {'syn-rail': 'SR3'},
          },
        ],
        featuredTrips: [{origin: 'USALP-CENT', dest: 'USBET-JUNC'}],
      },
    ],
    curated: [],
    transfers: [
      {
        fromFeed: 'syn-rail',
        fromStopId: 'SR1',
        toFeed: 'syn-metro',
        toStopId: 'SM1',
        walkMin: 4,
        kind: 'same-complex',
        label: 'Central concourse walkway',
        bidirectional: true,
      },
    ],
  };
}

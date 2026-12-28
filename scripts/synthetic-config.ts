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

/** Canonical 26-char Crockford Base32 UUIDv4 for the synthetic metro entity. */
export const SYNTHETIC_METRO_ID = '00000000010010000000000000';

/** Canonical 26-char Crockford Base32 UUIDv4s for synthetic agency entities. */
export const SYNTHETIC_AGENCY_IDS: Readonly<Record<SyntheticFeedId, string>> = {
  'syn-rail': '00000000010010000000000004',
  'syn-metro': '00000000010010000000000008',
  'syn-bus': '0000000001001000000000000c',
};

function makeFeedConfig(
  id: SyntheticFeedId,
  name: string,
  mode: 'RAIL' | 'METRO' | 'BUS',
  codePrefix: string,
  agencyName: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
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
    agencyName,
    agencyUrl: `https://example.invalid/${id}`,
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
    feeds: [
      makeFeedConfig(
        'syn-rail',
        'Synthetic Rail',
        'RAIL',
        'SR',
        'Synthetic Regional Rail',
        {
          stopCities: {SR3: 'Beta Town, XX', SR4: 'Alpha City, XX'},
          stopLocodes: {SR3: 'USBET', SR4: 'USALP'},
        },
      ),
      makeFeedConfig(
        'syn-metro',
        'Synthetic Metro',
        'METRO',
        'SM',
        'Synthetic Rapid Metro',
      ),
      makeFeedConfig(
        'syn-bus',
        'Synthetic Bus',
        'BUS',
        'SB',
        'Synthetic Local Bus',
        {
          frequentBuses: {
            enabled: true,
            minWeekdayTripsPerDir: 45,
            maxDaytimeHeadwayMin: 15,
            daytimeStartMin: 420,
            daytimeEndMin: 1140,
            oppositeSidePairMaxMeters: 75,
          },
        },
      ),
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
    registryMetros: [
      {
        id: SYNTHETIC_METRO_ID,
        kind: 'metro',
        name: 'Synthetic Metro',
        region: SYNTHETIC_REGION_ID,
        aliases: [{namespace: 'legacy_slug', value: SYNTHETIC_REGION_ID}],
      },
    ],
    registryAgencies: SYNTHETIC_FEED_IDS.map((feedId) => ({
      id: SYNTHETIC_AGENCY_IDS[feedId],
      kind: 'agency',
      name: feedId,
      region: SYNTHETIC_REGION_ID,
      aliases: [
        {namespace: 'legacy_slug', value: feedId},
        {namespace: 'gtfs_feed', value: feedId},
      ],
    })),
  };
}

import {formatUuidAsEntityId} from '../../src/core/ids.js';
import type {EntityIndexLocationEntry, RegionId} from '../../src/core/types.js';

/** Deterministic canonical Location UUIDv4 fixtures keyed by legacy visual citySlug. */
export const VISUAL_LOCATION_IDS: Readonly<Record<string, string>> = {
  usoak: formatUuidAsEntityId('00000000-0000-4000-8000-000000000101'),
  ussfo: formatUuidAsEntityId('00000000-0000-4000-8000-000000000102'),
  'daly-city-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000103'),
  'millbrae-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000104'),
  'palo-alto-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000105'),
  'sunnyvale-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000106'),
  'san-jose-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000107'),
  'burlingame-ca': formatUuidAsEntityId('00000000-0000-4000-8000-000000000108'),
  'new-york-ny': formatUuidAsEntityId('00000000-0000-4000-8000-000000000109'),
  'philadelphia-pa': formatUuidAsEntityId(
    '00000000-0000-4000-8000-000000000110',
  ),
  'greensburg-pa': formatUuidAsEntityId('00000000-0000-4000-8000-000000000111'),
  'tokyo-jp': formatUuidAsEntityId('00000000-0000-4000-8000-000000000112'),
  'osaka-jp': formatUuidAsEntityId('00000000-0000-4000-8000-000000000113'),
};

interface VisualLocationMeta {
  city: string;
  locode?: string;
  region?: RegionId;
  aliases: string[];
}

const VISUAL_LOCATION_META: Readonly<Record<string, VisualLocationMeta>> = {
  usoak: {
    city: 'Oakland, CA',
    locode: 'usoak',
    region: 'bay-area',
    aliases: ['usoak', 'oakland-ca'],
  },
  ussfo: {
    city: 'San Francisco, CA',
    locode: 'ussfo',
    region: 'bay-area',
    aliases: ['ussfo', 'san-francisco-ca'],
  },
  'daly-city-ca': {
    city: 'Daly City, CA',
    region: 'bay-area',
    aliases: ['daly-city-ca'],
  },
  'millbrae-ca': {
    city: 'Millbrae, CA',
    locode: 'usmlb',
    region: 'bay-area',
    aliases: ['millbrae-ca', 'usmlb'],
  },
  'palo-alto-ca': {
    city: 'Palo Alto, CA',
    region: 'bay-area',
    aliases: ['palo-alto-ca'],
  },
  'sunnyvale-ca': {
    city: 'Sunnyvale, CA',
    region: 'bay-area',
    aliases: ['sunnyvale-ca'],
  },
  'san-jose-ca': {
    city: 'San Jose, CA',
    region: 'bay-area',
    aliases: ['san-jose-ca'],
  },
  'burlingame-ca': {
    city: 'Burlingame, CA',
    region: 'bay-area',
    aliases: ['burlingame-ca'],
  },
  'new-york-ny': {
    city: 'New York, NY',
    region: 'nyc',
    aliases: ['new-york-ny'],
  },
  'philadelphia-pa': {
    city: 'Philadelphia, PA',
    region: 'philadelphia',
    aliases: ['philadelphia-pa'],
  },
  'greensburg-pa': {
    city: 'Greensburg, PA',
    region: 'national',
    aliases: ['greensburg-pa'],
  },
  'tokyo-jp': {city: 'Tokyo, JP', region: 'national', aliases: ['tokyo-jp']},
  'osaka-jp': {city: 'Osaka, JP', region: 'national', aliases: ['osaka-jp']},
};

/** Maps canonical Location UUIDv4 to metadata for `VISUAL_ENTITY_INDEX`. */
export const VISUAL_ENTITY_LOCATIONS: Record<string, EntityIndexLocationEntry> =
  Object.fromEntries(
    Object.entries(VISUAL_LOCATION_META).map(([key, meta]) => [
      VISUAL_LOCATION_IDS[key],
      {
        city: meta.city,
        ...(meta.locode ? {locode: meta.locode} : {}),
        ...(meta.region ? {region: meta.region} : {}),
        aliases: meta.aliases,
      },
    ]),
  );

/** Maps legacy city slugs and UN/LOCODEs to canonical Location UUIDv4s. */
export const VISUAL_LOCATION_ALIASES: Record<string, string> =
  Object.fromEntries(
    Object.entries(VISUAL_LOCATION_META).flatMap(([key, meta]) =>
      meta.aliases.map((alias) => [alias, VISUAL_LOCATION_IDS[key]]),
    ),
  );

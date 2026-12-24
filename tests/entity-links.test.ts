import {describe, expect, it} from 'vitest';
import {
  canonicalAgencyHref,
  canonicalLineHref,
  canonicalStationHref,
  resolveAgencyEntityId,
  resolveStationLineEntityId,
} from '../src/core/entity-links.js';
import type {EntityIndex} from '../src/core/types.js';

const MOCK_INDEX: EntityIndex = {
  schemaVersion: 1,
  agencies: {
    'ag-caltrain': {
      feedId: 'caltrain',
      aliases: ['caltrain', 'caltrain-rail'],
    },
    'ag-bart': {
      feedId: 'bart',
      aliases: ['bart'],
    },
    'ag-metro': {
      feedId: 'lametro-rail',
      aliases: ['lametro-rail', 'la-metro'],
    },
  },
  agencyAliases: {
    caltrain: 'ag-caltrain',
    'caltrain-rail': 'ag-caltrain',
    bart: 'ag-bart',
    'lametro-rail': 'ag-metro',
    'la-metro': 'ag-metro',
  },
  lines: {
    'ln-cal-main': {
      feedId: 'caltrain',
      lineSlug: 'mainline',
      agencyId: 'ag-caltrain',
      aliases: ['caltrain/mainline', 'mainline'],
    },
    'ln-bart-red': {
      feedId: 'bart',
      lineSlug: 'red',
      agencyId: 'ag-bart',
      aliases: ['bart/red', 'red-line'],
    },
    'ln-bart-blue': {
      feedId: 'bart',
      lineSlug: 'blue',
      agencyId: 'ag-bart',
      aliases: ['bart/blue'],
    },
    'ln-metro-804': {
      feedId: 'lametro-rail',
      lineSlug: '804',
      agencyId: 'ag-metro',
      aliases: ['lametro-rail/804', 'e-line'],
    },
    'ln-metro-802': {
      feedId: 'lametro-rail',
      lineSlug: '802',
      agencyId: 'ag-metro',
      aliases: ['lametro-rail/802', 'b-line'],
    },
  },
  lineAliases: {
    'caltrain/mainline': 'ln-cal-main',
    'bart/red': 'ln-bart-red',
    'bart/blue': 'ln-bart-blue',
    'lametro-rail/804': 'ln-metro-804',
    'lametro-rail/802': 'ln-metro-802',
  },
};

describe('entity-links', () => {
  it('resolves agency entity IDs by canonical ID, feedId, and alias', () => {
    expect(resolveAgencyEntityId(MOCK_INDEX, 'ag-caltrain')).toBe(
      'ag-caltrain',
    );
    expect(resolveAgencyEntityId(MOCK_INDEX, 'caltrain')).toBe('ag-caltrain');
    expect(resolveAgencyEntityId(MOCK_INDEX, 'LA-Metro')).toBe('ag-metro');
    expect(resolveAgencyEntityId(MOCK_INDEX, 'unknown')).toBeNull();
    expect(resolveAgencyEntityId(null, 'caltrain')).toBeNull();
  });

  it('resolves station line IDs from prefixed IDs, shortName, longName, and aliases', () => {
    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'bart', {
        id: 'bart__red',
      }),
    ).toBe('ln-bart-red');

    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'bart', {
        id: 'bart-blue',
      }),
    ).toBe('ln-bart-blue');

    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'lametro-rail', {
        id: 'route-x',
        shortName: '804',
      }),
    ).toBe('ln-metro-804');

    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'lametro-rail', {
        id: 'route-y',
        longName: 'B Line',
      }),
    ).toBe('ln-metro-802');

    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'bart', {
        id: 'ln-bart-red',
      }),
    ).toBe('ln-bart-red');
  });

  it('falls back to sole line only when an operator has exactly one line', () => {
    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'caltrain', {
        id: 'caltrain__local-bullet',
        shortName: 'Local',
      }),
    ).toBe('ln-cal-main');

    expect(
      resolveStationLineEntityId(MOCK_INDEX, 'bart', {
        id: 'bart__unknown-line',
        shortName: 'Mystery',
      }),
    ).toBeNull();
  });

  it('builds canonical entity hrefs', () => {
    expect(canonicalAgencyHref('caltrain', MOCK_INDEX)).toBe(
      '/agency/ag-caltrain',
    );
    expect(canonicalAgencyHref('fallback-slug', MOCK_INDEX)).toBe(
      '/agency/fallback-slug',
    );
    expect(canonicalLineHref('ln-bart-red')).toBe('/line/ln-bart-red');
    expect(canonicalStationHref('ussfo-mlbr')).toBe('/station/ussfo-mlbr');
  });
});

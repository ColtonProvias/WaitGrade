import {beforeEach, describe, expect, it, vi} from 'vitest';
import {isLocalBusOnlyStation} from '../src/core/station-indexing.js';
import type {ModeCode} from '../src/core/types.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

const mockGetSiteIndex = vi.fn();
const mockGetAgenciesDirectory = vi.fn();
const mockGetAgencyReport = vi.fn();

vi.mock('../src/data/local.js', () => ({
  getSiteIndex: () => mockGetSiteIndex(),
  getAgenciesDirectory: () => mockGetAgenciesDirectory(),
  getAgencyReport: (id: string) => mockGetAgencyReport(id),
}));

import {applyEdgePageHeaders} from '../src/data/edge-http.js';
import {buildSitemapXml} from '../src/pages/sitemap.xml.js';

describe('isLocalBusOnlyStation', () => {
  const cases: Array<{
    label: string;
    modes: readonly ModeCode[];
    isFeatured?: boolean;
    expected: boolean;
  }> = [
    {
      label: 'non-featured BUS-only',
      modes: ['BUS'],
      isFeatured: false,
      expected: true,
    },
    {label: 'omitted isFeatured BUS-only', modes: ['BUS'], expected: true},
    {
      label: 'featured BUS-only',
      modes: ['BUS'],
      isFeatured: true,
      expected: false,
    },
    {
      label: 'multimodal BUS+METRO',
      modes: ['BUS', 'METRO'],
      isFeatured: false,
      expected: false,
    },
    {label: 'BRT-only', modes: ['BRT'], isFeatured: false, expected: false},
    {label: 'RAIL-only', modes: ['RAIL'], isFeatured: false, expected: false},
    {label: 'empty modes', modes: [], isFeatured: false, expected: false},
  ];

  for (const {label, modes, isFeatured, expected} of cases) {
    it(`returns ${expected} for ${label}`, () => {
      expect(isLocalBusOnlyStation({modes, isFeatured})).toBe(expected);
    });
  }
});

describe('buildSitemapXml station filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAgenciesDirectory.mockReturnValue({feeds: []});
    mockGetAgencyReport.mockReturnValue(null);
  });

  it('excludes non-featured local bus-only stops and keeps rail, BRT, featured bus, and multimodal hubs', () => {
    mockGetSiteIndex.mockReturnValue({
      generatedAt: '2026-12-25T00:00:00.000Z',
      stations: [
        {
          slug: 'bus-local-stop',
          citySlug: 'ussfo',
          modes: ['BUS'],
          isFeatured: false,
        },
        {
          slug: 'bus-featured-hub',
          citySlug: 'ussfo',
          modes: ['BUS'],
          isFeatured: true,
        },
        {
          slug: 'multimodal-hub',
          citySlug: 'ussfo',
          modes: ['BUS', 'METRO'],
          isFeatured: false,
        },
        {
          slug: 'brt-station',
          citySlug: 'ussfo',
          modes: ['BRT'],
          isFeatured: false,
        },
        {
          slug: 'rail-station',
          citySlug: 'ussfo',
          modes: ['RAIL'],
          isFeatured: false,
        },
      ],
      featuredTrips: [],
    });

    const xml = buildSitemapXml('https://waitgrade.com');

    expect(xml).not.toContain('/station/bus-local-stop');
    expect(xml).toContain('/station/bus-featured-hub');
    expect(xml).toContain('/station/multimodal-hub');
    expect(xml).toContain('/station/brt-station');
    expect(xml).toContain('/station/rail-station');
  });
});

describe('applyEdgePageHeaders noindex option', () => {
  it('emits X-Robots-Tag: noindex, follow when noindex is true', () => {
    const res = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(res, true, false, {noindex: true});
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, follow');
  });

  it('omits X-Robots-Tag when noindex is false', () => {
    const res = {
      status: 200,
      headers: new Headers({'X-Robots-Tag': 'noindex, follow'}),
    };
    applyEdgePageHeaders(res, true, false, {noindex: false});
    expect(res.headers.get('X-Robots-Tag')).toBeNull();
  });
});

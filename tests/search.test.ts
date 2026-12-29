import {describe, expect, it} from 'vitest';

import {
  type SearchableStation,
  compileStationQuery,
  computeReachableFeeds,
  expandTokenSynonyms,
  findUnambiguousStationMatch,
  normalizeSearchText,
  normalizeStationSearchFields,
  scoreCompiledStationSearch,
  scoreStationSearch,
} from '../src/core/search.js';

const NY_PENN: SearchableStation = {
  code: 'USNYC-NYP',
  slug: 'usnyc-nyp',
  name: 'NY Moynihan Train Hall',
  shortName: 'NY PENN',
  city: 'New York, NY',
  location: 'New York, NY · Manhattan',
  subtitle: 'Amtrak, LIRR, NJ Transit & Subway',
  aliases: ['ny-moynihan', 'penn-station', 'ny-penn', 'new-york-penn'],
  services: ['Amtrak', 'LIRR', 'NJ Transit'],
  isFeatured: true,
  weekdayTrips: 1400,
};

const TIMES_SQ: SearchableStation = {
  code: 'USNYC-TSQ',
  slug: 'usnyc-tsq',
  name: 'Times Sq–42 St',
  shortName: 'TIMES SQ',
  city: 'New York, NY',
  location: 'New York, NY · Manhattan',
  subtitle: 'MTA Subway Hub',
  aliases: ['times-sq-42-st', 'times-square'],
  services: ['NYC Subway'],
  isFeatured: true,
  weekdayTrips: 3200,
};

const SF_4TH_KING: SearchableStation = {
  code: 'USSFO-4THK',
  slug: 'ussfo-4thk',
  name: 'San Francisco 4th & King',
  shortName: 'SAN FRANCISCO',
  city: 'San Francisco, CA',
  location: 'San Francisco, CA · SoMa',
  subtitle: 'Caltrain Terminus & Muni N/T',
  aliases: ['san-francisco-4th-king'],
  services: ['Caltrain', 'Muni Metro'],
  isFeatured: true,
  weekdayTrips: 180,
};

const OHARE: SearchableStation = {
  code: 'USCHI-ORD',
  slug: 'uschi-ord',
  name: "O'Hare",
  shortName: "O'HARE",
  city: 'Chicago, IL',
  location: 'Chicago, IL · Northwest',
  subtitle: 'CTA Blue Line Airport Terminus',
  aliases: ['ohare', 'o-hare', 'ord-airport'],
  services: ["CTA 'L'"],
  isFeatured: true,
  weekdayTrips: 260,
};

const NEWARK: SearchableStation = {
  code: 'USNWK-NWK',
  slug: 'usnwk-nwk',
  name: 'Newark Penn Station',
  city: 'Newark, NJ',
  location: 'Newark, NJ · Downtown',
  aliases: ['newark-penn'],
  services: ['Amtrak', 'NJ Transit', 'PATH'],
  isFeatured: true,
  weekdayTrips: 600,
};

const UNION_NAME_MATCH: SearchableStation = {
  code: 'USLAX-LAX',
  slug: 'uslax-lax',
  name: 'Union Station',
  city: 'Los Angeles, CA',
  location: 'Los Angeles, CA',
  aliases: ['los-angeles-union'],
  isFeatured: true,
  weekdayTrips: 200,
};

const CODE_ONLY_UNIO: SearchableStation = {
  code: 'USXXX-UNIO',
  slug: 'usxxx-unio',
  name: 'Example Parkway Stop',
  city: 'Example, US',
  location: 'Example, US',
  aliases: ['example-parkway'],
  isFeatured: true,
  weekdayTrips: 900,
};

describe('search helpers', () => {
  it('normalizes accents, apostrophes, dashes, and ampersands', () => {
    expect(normalizeSearchText("O'Hare International")).toBe(
      'ohare international',
    );
    expect(normalizeSearchText('San Francisco 4th & King')).toBe(
      'san francisco 4th and king',
    );
    expect(normalizeSearchText('Times Sq–42 St')).toBe('times sq 42 st');
  });

  it('preserves Japanese/CJK and accented European characters', () => {
    expect(normalizeSearchText('東京駅')).toBe('東京駅');
    expect(normalizeSearchText('新大阪・Shinkansen')).toBe('新大阪 shinkansen');
    expect(normalizeSearchText('Gare de Lyon — Café')).toBe(
      'gare de lyon cafe',
    );
    expect(normalizeSearchText('München Hbf')).toBe('munchen hbf');
  });

  it('expands transit token synonyms and ordinals', () => {
    expect(expandTokenSynonyms('Square')).toContain('sq');
    expect(expandTokenSynonyms('st')).toContain('street');
    expect(expandTokenSynonyms('4')).toContain('4th');
    expect(expandTokenSynonyms('4th')).toContain('4');
  });

  it('ranks common rider queries and aliases reliably', () => {
    const pool = [NY_PENN, TIMES_SQ, SF_4TH_KING, OHARE, NEWARK];

    const bestFor = (q: string) =>
      pool
        .map((st) => ({st, score: scoreStationSearch(st, q)}))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)[0]?.st.code;

    expect(bestFor('Penn Station')).toBe('USNYC-NYP');
    expect(bestFor('Times Square')).toBe('USNYC-TSQ');
    expect(bestFor('4th and King')).toBe('USSFO-4THK');
    expect(bestFor('4th & King')).toBe('USSFO-4THK');
    expect(bestFor('O Hare')).toBe('USCHI-ORD');
    expect(bestFor("O'Hare")).toBe('USCHI-ORD');
  });

  it('ranks name word-prefix matches above code-prefix matches', () => {
    const unionScore = scoreStationSearch(UNION_NAME_MATCH, 'Union');
    const codeOnlyScore = scoreStationSearch(CODE_ONLY_UNIO, 'UNIO');
    const unionVsCodeScore = scoreStationSearch(
      {...CODE_ONLY_UNIO, code: 'UNION-01'},
      'Union',
    );

    expect(unionScore).toBeGreaterThan(unionVsCodeScore);
    expect(unionScore).toBeGreaterThan(codeOnlyScore);
  });

  it('does not let single-letter North synonym match Newark by prefix', () => {
    expect(scoreStationSearch(NEWARK, 'North')).toBe(0);
  });

  it('expands reachable feeds via BFS up to maxHops with case normalization', () => {
    const graph = {
      bart: ['Caltrain', 'muni'],
      caltrain: ['vta', 'amtrak'],
      amtrak: ['njt-rail'],
      'njt-rail': ['lirr'],
    };

    const twoHops = computeReachableFeeds(['BART'], graph, 2);
    expect(twoHops.has('bart')).toBe(true);
    expect(twoHops.has('caltrain')).toBe(true);
    expect(twoHops.has('muni')).toBe(true);
    expect(twoHops.has('vta')).toBe(true);
    expect(twoHops.has('amtrak')).toBe(true);
    expect(twoHops.has('njt-rail')).toBe(false);

    const threeHops = computeReachableFeeds(['BART'], graph, 3);
    expect(threeHops.has('njt-rail')).toBe(true);
    expect(threeHops.has('lirr')).toBe(false);
  });

  it('requires dropdown selection for multi-metro ambiguous names while matching unique hubs/aliases', () => {
    const hubs: SearchableStation[] = [
      NY_PENN,
      {
        code: 'USWAS-WAS',
        slug: 'uswas-was',
        name: 'Washington Union Station',
        city: 'Washington, DC',
        location: 'Washington, DC',
        aliases: ['union-station', 'dc-union'],
        services: ['WMATA', 'MARC', 'VRE', 'Amtrak'],
        isFeatured: true,
        weekdayTrips: 600,
      },
      {
        code: 'CATOR-UN',
        slug: 'cator-un',
        name: 'Toronto Union Station',
        city: 'Toronto, ON',
        location: 'Toronto, ON',
        aliases: ['union-station', 'toronto-union'],
        services: ['TTC', 'GO Transit', 'UP Express'],
        isFeatured: true,
        weekdayTrips: 900,
      },
      {
        code: 'USLAX-LAX',
        slug: 'uslax-lax',
        name: 'Los Angeles Union Station',
        city: 'Los Angeles, CA',
        location: 'Los Angeles, CA',
        aliases: ['union-station', 'la-union'],
        services: ['LA Metro', 'Metrolink', 'Amtrak'],
        isFeatured: true,
        weekdayTrips: 500,
      },
      {
        code: 'USBAL-BAL',
        slug: 'usbal-bal',
        name: 'Baltimore Penn Station',
        city: 'Baltimore, MD',
        location: 'Baltimore, MD',
        aliases: ['penn-station', 'baltimore-penn'],
        services: ['MARC', 'Amtrak'],
        isFeatured: true,
        weekdayTrips: 200,
      },
      {
        code: 'USSEA-BWW',
        slug: 'ussea-bww',
        name: 'Broadway',
        city: 'Seattle, WA',
        location: 'Seattle, WA',
        aliases: [],
        services: ['Sound Transit'],
        isFeatured: false,
        weekdayTrips: 120,
      },
      {
        code: 'USNYC-BDWY',
        slug: 'usnyc-bdwy',
        name: 'Broadway',
        city: 'New York, NY',
        location: 'New York, NY',
        aliases: [],
        services: ['NYC Subway'],
        isFeatured: false,
        weekdayTrips: 180,
      },
    ];

    expect(
      findUnambiguousStationMatch(hubs, normalizeSearchText('Union Station')),
    ).toBeNull();
    expect(
      findUnambiguousStationMatch(hubs, normalizeSearchText('Penn Station')),
    ).toBeNull();
    expect(
      findUnambiguousStationMatch(hubs, normalizeSearchText('Broadway')),
    ).toBeNull();

    expect(
      findUnambiguousStationMatch(
        hubs,
        normalizeSearchText('Toronto Union Station'),
      )?.slug,
    ).toBe('cator-un');
    expect(
      findUnambiguousStationMatch(hubs, normalizeSearchText('ny-penn'))?.slug,
    ).toBe('usnyc-nyp');
    expect(
      findUnambiguousStationMatch(hubs, normalizeSearchText('USWAS-WAS'))?.slug,
    ).toBe('uswas-was');
  });

  it('expands all 10-metro and major airport synonyms', () => {
    expect(expandTokenSynonyms('la')).toContain('los angeles');
    expect(expandTokenSynonyms('bos')).toContain('boston');
    expect(expandTokenSynonyms('sea')).toContain('seattle');
    expect(expandTokenSynonyms('seatac')).toContain('airport');
    expect(expandTokenSynonyms('tor')).toContain('toronto');
    expect(expandTokenSynonyms('mtl')).toContain('montreal');
    expect(expandTokenSynonyms('baltimore')).toContain('bwi');

    for (const [abbr, expected] of [
      ['lax', 'los angeles'],
      ['yyz', 'pearson'],
      ['pearson', 'airport'],
      ['dca', 'reagan'],
      ['iad', 'dulles'],
      ['bwi', 'baltimore'],
      ['phl', 'philadelphia'],
      ['yul', 'montreal'],
    ] as const) {
      expect(expandTokenSynonyms(abbr)).toContain(expected);
    }

    const pearson: SearchableStation = {
      code: 'CATOR-YYZ',
      slug: 'cator-yyz',
      name: 'Pearson Airport Terminal 1',
      city: 'Toronto, ON',
      location: 'Mississauga, ON · UP Express',
      aliases: ['yyz', 'toronto-pearson'],
      services: ['UP Express'],
      isFeatured: true,
      weekdayTrips: 140,
    };
    expect(scoreStationSearch(pearson, 'tor yyz')).toBeGreaterThan(0);
  });

  it('matches scoreStationSearch identically with precompiled queries and fields', () => {
    const diacriticStation: SearchableStation = {
      code: 'DEMUC-HBF',
      slug: 'demuc-hbf',
      name: 'München Hbf',
      shortName: 'MUNCHEN',
      city: 'München, DE',
      location: 'Bavaria',
      subtitle: 'Hauptbahnhof regional rail hub',
      aliases: ['munich-central', 'muenchen-hbf'],
      services: ['DB Fernverkehr'],
      isFeatured: false,
      weekdayTrips: 450,
    };
    const pool = [
      NY_PENN,
      TIMES_SQ,
      SF_4TH_KING,
      OHARE,
      NEWARK,
      UNION_NAME_MATCH,
      CODE_ONLY_UNIO,
      diacriticStation,
    ];
    const queries = [
      'NY Moynihan Train Hall',
      'USNYC-NYP',
      'ussfo-4thk',
      'penn-station',
      'NY Moy',
      '4th & King',
      'times square',
      'USXXX',
      'san francisco king',
      'caltrain terminus',
      'newark path',
      'ord airport',
      'munchen',
      'hauptbahnhof',
      'hbf',
      'train hall',
      'nyp',
      'nonexistent-query',
      '!!!',
      '   ',
    ];
    for (const station of pool) {
      const fields = normalizeStationSearchFields(station);
      for (const query of queries) {
        const compiled = compileStationQuery(query);
        const compiledScore = compiled
          ? scoreCompiledStationSearch(fields, compiled)
          : 0;
        expect(compiledScore).toBe(scoreStationSearch(station, query));
      }
    }
    expect(compileStationQuery('!!!')).toBeNull();
    expect(compileStationQuery('   ')).toBeNull();
  });
});

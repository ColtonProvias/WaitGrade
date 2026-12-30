import {describe, expect, it} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  CHANGES_XML_MAX_BYTES,
  renderChangelogAtomXml,
} from '../src/core/changelog-atom.js';
import type {
  ChangelogData,
  ChangelogDayBucket,
  CorridorChangeEvent,
  CoverageChangeEvent,
  StationChangeEvent,
} from '../src/core/types.js';

const DATE = '2026-12-17';
const UPDATED_AT = '2026-12-17T15:39:14.478Z';

function corridor(
  overrides: Partial<CorridorChangeEvent> = {},
): CorridorChangeEvent {
  return {
    id: 'corridor-1',
    tier: 1,
    kind: 'grade-up',
    tripKey: 'ussfo-embr|usoak-12th',
    tripSlug: 'ussfo-embr/usoak-12th',
    originName: 'Embarcadero',
    destName: '12th St',
    distanceTier: 'Urban',
    feedIds: ['bart'],
    operators: ['BART'],
    modes: ['METRO'],
    period: 'we',
    driverDay: 'sunday',
    before: 'F',
    after: 'D',
    prevHEff: 40,
    nextHEff: 25.5,
    deltaHEff: -14.5,
    trigger: 'gtfs-refresh',
    date: DATE,
    ...overrides,
  };
}

function station(
  overrides: Partial<StationChangeEvent> = {},
): StationChangeEvent {
  return {
    id: 'station-1',
    tier: 1,
    kind: 'grade-down',
    code: 'USSFO-EMBR',
    slug: 'ussfo-embr',
    name: 'Embarcadero',
    city: 'San Francisco, CA',
    feedIds: ['bart'],
    services: ['BART'],
    modes: ['METRO'],
    period: 'wd',
    before: 'B',
    after: 'C',
    trigger: 'gtfs-refresh',
    date: DATE,
    ...overrides,
  };
}

function coverage(
  overrides: Partial<CoverageChangeEvent> = {},
): CoverageChangeEvent {
  return {
    id: 'coverage-1',
    tier: 3,
    kind: 'line-removed',
    feedId: 'bart',
    feedName: 'BART',
    routeShortName: 'Yellow',
    trigger: 'gtfs-refresh',
    date: DATE,
    ...overrides,
  };
}

function day(overrides: Partial<ChangelogDayBucket> = {}): ChangelogDayBucket {
  return {
    date: DATE,
    updatedAt: UPDATED_AT,
    triggers: ['gtfs-refresh'],
    totals: {
      upgrades: 0,
      downgrades: 0,
      headwayShifts: 0,
      corridorChanges: 0,
      stationChanges: 0,
      coverageChanges: 0,
      feedRefreshes: 0,
      feedErrors: 0,
      quietUpdates: 0,
    },
    corridorChanges: [],
    stationChanges: [],
    lineChanges: [],
    feedRefreshes: [],
    ...overrides,
  };
}

function changelog(days: ChangelogDayBucket[]): ChangelogData {
  return {
    schemaVersion: 1,
    specVersion: SPEC_VERSION,
    lastCheckedAt: UPDATED_AT,
    lastChangedAt: UPDATED_AT,
    feedsCheckedCount: 1,
    quietUpdatesCount: 0,
    windowDays: 7,
    summary: {
      upgrades: 0,
      downgrades: 0,
      headwayShifts: 0,
      coverageChanges: 0,
      feedRefreshes: 0,
      feedErrors: 0,
      activeFeedIds: ['bart'],
    },
    days,
    recentHighlights: [],
    recentChangedSlugs: {stations: {}, trips: {}},
  };
}

/** Reports whether `text` contains a character that is not allowed in an XML 1.0 document. */
function hasIllegalXmlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (
      (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) ||
      c === 0xfffe ||
      c === 0xffff
    ) {
      return true;
    }
  }
  return false;
}

/** Matches an `&` that does not start a valid entity or character reference. */
const RAW_AMPERSAND = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

describe('renderChangelogAtomXml output safety', () => {
  it('escapes XML metacharacters in corridor, station, and coverage entries', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          corridorChanges: [
            corridor({
              originName: `Market & 4th <West>`,
              destName: `"Civic" Center`,
            }),
          ],
          stationChanges: [station({name: `O'Hare & "Blue"`})],
          lineChanges: [coverage({routeShortName: '<Yellow>'})],
        }),
      ]),
    );

    expect(xml).toContain('Market &amp; 4th &lt;West&gt;');
    expect(xml).toContain('&quot;Civic&quot; Center');
    expect(xml).toContain('O&#39;Hare &amp; &quot;Blue&quot;');
    expect(xml).toContain('BART &lt;Yellow&gt;');
    expect(xml).not.toMatch(RAW_AMPERSAND);
  });

  it('strips characters that are illegal in XML 1.0', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          corridorChanges: [
            corridor({originName: 'Bad\u0001Name\u000B\uFFFE'}),
          ],
          stationChanges: [station({name: 'Ctrl\u001FStation'})],
        }),
      ]),
    );

    expect(hasIllegalXmlChar(xml)).toBe(false);
    expect(xml).toContain('BadName');
    expect(xml).toContain('CtrlStation');
  });

  it('escapes CDATA terminators and keeps non-ASCII text intact', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          corridorChanges: [
            corridor({originName: 'Saint-Jérôme ]]> 🚆', destName: 'Montréal'}),
          ],
        }),
      ]),
    );

    // Every `]]>` left in the output must be a CDATA terminator written by the serializer.
    expect(xml.split(']]>').length).toBe(xml.split('<![CDATA[').length);
    expect(xml).toContain('Saint-Jérôme ]]&gt; 🚆');
    expect(xml).toContain('Montréal');
  });

  it('escapes HTML-typed titles and summaries so they display as plain text', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({corridorChanges: [corridor({originName: 'Market <West> & Co'})]}),
      ]),
    );

    expect(xml).toContain(
      '<title type="html"><![CDATA[[↑ Upgrade] BART Market &lt;West&gt; &amp; Co',
    );
    expect(xml).toContain(
      '<summary type="html"><![CDATA[[↑ Upgrade] BART Market &lt;West&gt;',
    );
    expect(xml).not.toContain('<West>');
  });

  it('keeps entry ids unchanged so feed readers do not see duplicates', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({corridorChanges: [corridor()], stationChanges: [station()]}),
      ]),
    );

    expect(xml).toContain('<id>tag:waitgrade.org,2026-12-17:corridor-1</id>');
    expect(xml).toContain('<id>tag:waitgrade.org,2026-12-17:station-1</id>');
  });

  it('falls back to a valid timestamp when changelog dates are malformed', () => {
    const data = changelog([
      day({updatedAt: 'not-a-date', corridorChanges: [corridor()]}),
    ]);
    data.lastCheckedAt = 'also-not-a-date';

    const xml = renderChangelogAtomXml(data);
    const updated = [...xml.matchAll(/<updated>([^<]+)<\/updated>/g)].map(
      (m) => m[1],
    );

    expect(updated.length).toBe(2);
    for (const value of updated) {
      expect(Number.isNaN(new Date(value).getTime())).toBe(false);
    }
  });

  it('drops entries to stay under the byte cap', () => {
    const longName = 'Very Long Station Name '.repeat(40);
    const corridors = Array.from({length: 60}, (_, i) =>
      corridor({id: `corridor-${i}`, originName: `${longName}${i}`}),
    );
    const xml = renderChangelogAtomXml(
      changelog([day({corridorChanges: corridors})]),
    );

    expect(new TextEncoder().encode(xml).byteLength).toBeLessThan(
      CHANGES_XML_MAX_BYTES,
    );
    const entryCount = xml.split('<entry>').length - 1;
    expect(entryCount).toBeGreaterThan(0);
    expect(entryCount).toBeLessThan(60);
    expect(xml.endsWith('</feed>\n')).toBe(true);
  });

  it('matches the golden Atom output byte for byte', async () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          corridorChanges: [
            corridor(),
            corridor({
              id: 'corridor-2',
              kind: 'grade-down',
              period: 'wd',
              driverDay: 'weekday',
              before: 'C',
              after: 'D',
              prevHEff: 12,
              nextHEff: 18,
              deltaHEff: 6,
            }),
          ],
          stationChanges: [station()],
          lineChanges: [
            coverage(),
            coverage({id: 'coverage-2', kind: 'agency-removed'}),
          ],
        }),
      ]),
    );

    await expect(xml).toMatchFileSnapshot(
      '../testing/fixtures/changes-atom.golden.xml',
    );
  });

  it('links line-removed via feedEntityIdById (URI-encoded) and agency-removed to /agencies', () => {
    const feedEntityIdById = new Map<string, string>([
      ['bart', '0000000001001000000000000w'],
    ]);
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          lineChanges: [
            coverage({id: 'line-mapped', feedId: 'bart'}),
            coverage({id: 'line-encoded', feedId: 'la metro/bus'}),
            coverage({
              id: 'agency-drop',
              kind: 'agency-removed',
              feedId: 'bart',
            }),
          ],
        }),
      ]),
      'https://waitgrade.org',
      feedEntityIdById,
    );

    expect(xml).toContain(
      '<link href="https://waitgrade.org/agency/0000000001001000000000000w"/>',
    );
    expect(xml).toContain(
      '<link href="https://waitgrade.org/agency/la%20metro%2Fbus"/>',
    );
    expect(xml).toContain('<link href="https://waitgrade.org/agencies"/>');
    expect(xml).not.toContain('/agencies#');
  });

  it('renders accurate trigger notes for spec, config, compiler, and GTFS corridor events', () => {
    const xml = renderChangelogAtomXml(
      changelog([
        day({
          corridorChanges: [
            corridor({id: 'c-spec', trigger: 'spec-update'}),
            corridor({id: 'c-cfg', trigger: 'config-update'}),
            corridor({id: 'c-comp', trigger: 'compiler-update'}),
            corridor({id: 'c-gtfs', trigger: 'gtfs-refresh'}),
          ],
        }),
      ]),
      'https://waitgrade.org',
    );

    expect(xml).toContain('Trigger: WaitGrade grading method update.');
    expect(xml).toContain('Trigger: WaitGrade feed config update.');
    expect(xml).toContain('Trigger: WaitGrade data processing update.');
    expect(xml).toContain('Trigger: upstream GTFS refresh.');
  });
});

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {StationDestinationRow} from '../src/core/types.js';
import {formatWaitDisplay} from '../src/islands/StationLineCard.js';

const ROOT = process.cwd();
const CARD_TSX = readFileSync(
  join(ROOT, 'src', 'islands', 'StationLineCard.tsx'),
  'utf8',
);
const GROUPS_CSS = readFileSync(
  join(ROOT, 'src', 'islands', 'StationLineGroups.css'),
  'utf8',
);

function makeRow(
  overrides: Partial<StationDestinationRow> = {},
): StationDestinationRow {
  return {
    destSlug: 'ussfo-pao',
    destName: 'Palo Alto',
    tier: 'Regional',
    distanceKm: 29,
    durMin: 26,
    operator: 'Caltrain',
    operatorSlug: 'caltrain',
    mode: 'RAIL',
    wdGrade: 'C',
    weGrade: 'F',
    wdHEff: 18.4,
    weHEff: 60,
    wdCount: 40,
    weCount: 18,
    isPartWeek: false,
    ...overrides,
  };
}

describe('formatWaitDisplay', () => {
  it('formats normal weekday and weekend service with avg-wait cue', () => {
    const result = formatWaitDisplay(makeRow());
    expect(result).toEqual({
      primary: 'Every ~18m',
      secondary: '~9.2m avg wait',
      inline: 'Every ~18m (~9.2m avg wait)',
    });
  });

  it('formats weekend-only service with and without effective headway', () => {
    expect(
      formatWaitDisplay(
        makeRow({wdGrade: '—', weGrade: 'F', wdHEff: null, weHEff: 48}),
      ),
    ).toEqual({
      primary: 'Weekends · ~48m',
      secondary: '~24m avg wait',
      inline: 'Weekends every ~48m (~24m avg wait)',
    });

    expect(
      formatWaitDisplay(
        makeRow({wdGrade: '—', weGrade: 'F', wdHEff: null, weHEff: null}),
      ),
    ).toEqual({
      primary: 'Weekends only',
      secondary: null,
      inline: 'Weekends only',
    });
  });

  it('formats weekday-only service with and without effective headway', () => {
    expect(
      formatWaitDisplay(
        makeRow({wdGrade: 'D', weGrade: '—', wdHEff: 20, weHEff: null}),
      ),
    ).toEqual({
      primary: 'Weekdays · ~20m',
      secondary: '~10m avg wait',
      inline: 'Weekdays every ~20m (~10m avg wait)',
    });

    expect(
      formatWaitDisplay(
        makeRow({wdGrade: 'D', weGrade: '—', wdHEff: null, weHEff: null}),
      ),
    ).toEqual({
      primary: 'Weekdays only',
      secondary: null,
      inline: 'Weekdays only',
    });
  });

  it('formats zero-service rows as No service and missing wdHEff as em dash', () => {
    expect(
      formatWaitDisplay(
        makeRow({wdGrade: '—', weGrade: '—', wdHEff: null, weHEff: null}),
      ),
    ).toEqual({
      primary: 'No service',
      secondary: null,
      inline: 'No service',
    });

    expect(formatWaitDisplay(makeRow({wdHEff: null}))).toEqual({
      primary: '—',
      secondary: null,
      inline: '—',
    });
  });

  it('never emits Wknd abbreviations or eff. jargon', () => {
    const cases: StationDestinationRow[] = [
      makeRow(),
      makeRow({wdGrade: '—', weGrade: 'F', wdHEff: null, weHEff: 48}),
      makeRow({wdGrade: '—', weGrade: 'F', wdHEff: null, weHEff: null}),
      makeRow({wdGrade: 'D', weGrade: '—', wdHEff: 20, weHEff: null}),
      makeRow({wdGrade: 'D', weGrade: '—', wdHEff: null, weHEff: null}),
      makeRow({wdGrade: '—', weGrade: '—', wdHEff: null, weHEff: null}),
      makeRow({wdHEff: null}),
    ];
    for (const row of cases) {
      const display = formatWaitDisplay(row);
      const joined = `${display.primary} ${display.secondary ?? ''} ${display.inline}`;
      expect(joined).not.toMatch(/\bWknd\b/i);
      expect(joined).not.toMatch(/\beff\./i);
    }
  });
});

describe('StationLineCard markup and CSS contract', () => {
  it('imports StationLineGroups.css and renders plain-English 4-column headers without mono', () => {
    expect(CARD_TSX).toContain("import './StationLineGroups.css';");
    expect(CARD_TSX).toContain('<span class="sb-col-dest">Destination</span>');
    expect(CARD_TSX).toContain('<span class="sb-col-ride">Ride</span>');
    expect(CARD_TSX).toContain('<span class="sb-col-wait">Frequency</span>');
    expect(CARD_TSX).toContain('<span class="sb-col-grade">WaitGrade</span>');
    expect(CARD_TSX).not.toMatch(
      /\bmono\b[^"]*sb-(col|cell)-(ride|wait|grade)/,
    );
    expect(CARD_TSX).not.toMatch(
      /sb-(col|cell)-(ride|wait|grade)[^"]*\bmono\b/,
    );
    expect(CARD_TSX).not.toMatch(/EFF\. SPACING/i);
    expect(CARD_TSX).toContain("{'\\u00A0→'}");
  });

  it('uses mutually exclusive desktop and mobile media queries scoped under .sb-branches-wrap', () => {
    expect(GROUPS_CSS).toContain('@media (min-width: 769px)');
    expect(GROUPS_CSS).toContain('@media (max-width: 768px)');
    expect(GROUPS_CSS).toContain('.sb-branches-wrap .sb-stops-head');
    expect(GROUPS_CSS).toContain('.sb-branches-wrap .line-table-row');
    expect(GROUPS_CSS).toContain('.sb-branches-wrap .sb-row-right');
    expect(GROUPS_CSS).toContain('font-variant-numeric: tabular-nums;');
  });
});

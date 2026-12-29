// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the AgencyReportView island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type * as exportModule from '../src/core/export.js';
import {triggerFileDownload} from '../src/core/export.js';
import type {
  AgencyLineSummary,
  AgencyReportSnapshot,
} from '../src/core/types.js';
import {AgencyReportView} from '../src/islands/AgencyReportView.js';
import {VISUAL_AGENCY_REPORTS} from './visual/fixtures.js';

vi.mock('../src/core/export.js', async (importOriginal) => ({
  ...(await importOriginal<typeof exportModule>()),
  triggerFileDownload: vi.fn(),
}));

const BASE_REPORT = VISUAL_AGENCY_REPORTS.caltrain;
const BASE_LINE = BASE_REPORT.lines[0];

/** A line derived from the fixture's real line, changing only what a test reads. */
function makeLine(
  id: string,
  overrides: Partial<AgencyLineSummary>,
): AgencyLineSummary {
  return {...BASE_LINE, entityId: id, lineSlug: id, ...overrides};
}

function makeReport(lines: AgencyLineSummary[]): AgencyReportSnapshot {
  return {...BASE_REPORT, lines, lineCount: lines.length};
}

/** Line titles in a mode section's table (the mobile cards repeat them). */
function titlesIn(mode: string): string[] {
  const section = screen.getByRole('region', {name: `${mode} lines`});
  return within(within(section).getByRole('table'))
    .getAllByRole('link')
    .map((a) => linkTitle(a));
}

/** A line link's title, without the trailing non-breaking space and arrow. */
function linkTitle(link: Element): string {
  return (link.textContent ?? '').replace(/\u00A0→$/, '');
}

/** Flag texts in the table row whose line title is `title`. */
function flagsFor(title: string): string[] {
  const row = screen.getAllByRole('row').find((r) =>
    within(r)
      .queryAllByRole('link')
      .some((a) => linkTitle(a) === title),
  );
  if (!row) {
    throw new Error(`no row for ${title}`);
  }
  return [...row.querySelectorAll('.agency-flag-pill')].map(
    (el) => el.textContent ?? '',
  );
}

describe('AgencyReportView', () => {
  afterEach(() => {
    cleanup();
    vi.mocked(triggerFileDownload).mockClear();
  });

  it('starts on the Lines tab and switches to Stations', async () => {
    const user = userEvent.setup();
    render(<AgencyReportView report={BASE_REPORT} />);
    const linesTab = screen.getByRole('tab', {name: /Lines/});
    const stationsTab = screen.getByRole('tab', {name: /Stations/});
    const linesPanel = document.getElementById('ag-panel-lines');
    const stationsPanel = document.getElementById('ag-panel-stations');
    expect(linesTab.getAttribute('aria-selected')).toBe('true');
    expect(linesPanel?.hasAttribute('hidden')).toBe(false);
    expect(stationsPanel?.hasAttribute('hidden')).toBe(true);

    await user.click(stationsTab);
    expect(stationsTab.getAttribute('aria-selected')).toBe('true');
    expect(linesTab.getAttribute('aria-selected')).toBe('false');
    expect(linesPanel?.hasAttribute('hidden')).toBe(true);
    expect(stationsPanel?.hasAttribute('hidden')).toBe(false);
  });

  it('groups lines by mode alphabetically, sorts them by short name, and links each to its page', () => {
    render(
      <AgencyReportView
        report={makeReport([
          BASE_LINE,
          makeLine('local', {shortName: 'Local', longName: 'Local'}),
          makeLine('red', {
            mode: 'METRO',
            shortName: 'Red',
            longName: 'Richmond – Millbrae',
          }),
          makeLine('bullet', {shortName: 'Baby Bullet', longName: 'Express'}),
        ])}
      />,
    );
    expect(
      screen
        .getAllByRole('region', {name: / lines$/})
        .map((s) => s.getAttribute('aria-label')),
    ).toEqual(['METRO lines', 'RAIL lines']);
    // Titles: "short · long", the long name alone for a short name of 4 characters
    // or fewer, and the short name alone when the long name matches it.
    expect(titlesIn('RAIL')).toEqual([
      'Baby Bullet · Express',
      'Local',
      'Mainline · SF ↔ San Jose ↔ Gilroy',
    ]);
    expect(titlesIn('METRO')).toEqual(['Richmond – Millbrae']);
    const mainline = within(screen.getByRole('region', {name: 'RAIL lines'}))
      .getAllByRole('link')
      .find((a) => linkTitle(a) === 'Mainline · SF ↔ San Jose ↔ Gilroy');
    expect(mainline?.getAttribute('href')).toBe(`/line/${BASE_LINE.entityId}`);
  });

  it('flags weekend cliffs, equity spreads, and part-week service', () => {
    render(
      <AgencyReportView
        report={makeReport([
          BASE_LINE,
          makeLine('hubs-cliff', {
            shortName: 'Hubs Cliff',
            longName: undefined,
            hubsWdGrade: 'B',
            hubsWeGrade: 'F',
            isWeekendCliff: true,
            isPartWeek: false,
            equitySpread: 0,
          }),
          makeLine('wd-spread', {
            shortName: 'Weekday Spread',
            longName: undefined,
            hubsWdGrade: 'A',
            floorWdGrade: 'C',
            hubsWeGrade: 'A',
            floorWeGrade: 'A',
            isWeekendCliff: false,
            isPartWeek: false,
            equitySpread: 2,
          }),
          makeLine('we-spread', {
            shortName: 'Weekend Spread',
            longName: undefined,
            hubsWdGrade: 'A',
            floorWdGrade: 'A',
            hubsWeGrade: 'B',
            floorWeGrade: 'D',
            isWeekendCliff: false,
            isPartWeek: false,
            equitySpread: 2,
          }),
          makeLine('weekends', {
            shortName: 'Weekends',
            longName: undefined,
            hubsWdGrade: '—',
            hubsWeGrade: 'B',
            isWeekendCliff: false,
            isPartWeek: true,
            equitySpread: 0,
          }),
          makeLine('partweek', {
            shortName: 'Partial',
            longName: undefined,
            hubsWdGrade: 'B',
            hubsWeGrade: 'C',
            floorWdGrade: 'C',
            floorWeGrade: 'C',
            isWeekendCliff: false,
            isPartWeek: true,
            equitySpread: 0,
            partWeekStopCount: 3,
          }),
        ])}
      />,
    );
    // The fixture's hubs drop one grade (D to F), which isn't a cliff, so its
    // cliff flag uses the floor, and its floor has no weekend service.
    expect(flagsFor('Mainline · SF ↔ San Jose ↔ Gilroy')).toEqual([
      'Weekend Cliff · Floor F→—',
      'No WE service',
    ]);
    expect(flagsFor('Hubs Cliff')).toEqual(['Weekend Cliff · B→F']);
    expect(flagsFor('Weekday Spread')).toEqual(['Equity Spread · A→C']);
    expect(flagsFor('Weekend Spread')).toEqual(['WE Spread · B→D']);
    expect(flagsFor('Weekends')).toEqual(['Weekends only']);
    expect(flagsFor('Partial')).toEqual(['Part-week (3)']);
  });

  it('shows the empty state when no lines were evaluated', () => {
    render(<AgencyReportView report={makeReport([])} />);
    expect(screen.getByText('No evaluated lines available.')).toBeTruthy();
  });

  it('exports the lines as a CSV named for the feed', async () => {
    const user = userEvent.setup();
    render(<AgencyReportView report={BASE_REPORT} />);
    // The share drawer has its own CSV button, so use the export bar's.
    const exportBar = document.querySelector('.wg-export-bar') as HTMLElement;
    await user.click(within(exportBar).getByRole('button', {name: 'CSV'}));
    const [, filename, mime] = vi.mocked(triggerFileDownload).mock.calls[0];
    expect(filename).toBe('waitgrade-caltrain-lines.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
  });

  it('links to Explore with the region, except for national agencies', () => {
    const exploreHref = () =>
      within(
        document.querySelector(
          'footer[aria-label="Agency coverage and data provenance"]',
        ) as HTMLElement,
      )
        .getAllByRole('link')
        .map((a) => a.getAttribute('href') ?? '')
        .find((href) => href.startsWith('/explore'));
    render(<AgencyReportView report={BASE_REPORT} />);
    expect(exploreHref()).toBe('/explore?region=bay-area&agency=caltrain');
    cleanup();
    render(<AgencyReportView report={{...BASE_REPORT, region: 'national'}} />);
    expect(exploreHref()).toBe('/explore?agency=caltrain');
  });
});

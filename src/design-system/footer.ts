import {GRADE_META, xmlEsc} from './tokens.js';

/**
 * Renders the HTML grade legend footer banner for station and line cards.
 *
 * @param wide Whether to use wide poster sizing and extended grade descriptions.
 * @param extraNote Optional trailing note appended after the service cadence summary.
 * @returns An HTML string containing the legend banner.
 */
export function riderFooterHtml(wide = false, extraNote = ''): string {
  const grades = ['A', 'B', 'C', 'D', 'F'] as const;
  const chips: string[] = grades.map((g) => {
    const c = GRADE_META[g];
    const txt = wide
      ? `<b>${c.word}</b> (${c.feel.toLowerCase()})`
      : `<b>${c.word}</b>`;
    return (
      `<span class="rider-footer-chip">` +
      `<span class="rider-footer-tile" data-grade="${g.toLowerCase()}">${g}</span>` +
      `${txt}</span>`
    );
  });

  const noSvcTxt = wide ? '<b>No service</b> (0 trains)' : '<b>No service</b>';
  chips.push(
    `<span class="rider-footer-chip">` +
      `<span class="rider-footer-tile" data-grade="none">—</span>` +
      `${noSvcTxt}</span>`,
  );

  const extra = extraNote ? ` · ${xmlEsc(extraNote)}` : '';
  const noteLine =
    `Grades reflect typical waits across the day, adjusted for trip distance—longer trips allow slightly longer waits. ` +
    `WD = Weekday · WE = Weekend · DAILY = Same both${wide ? ' · ★ = 24/7' : ''}${extra}`;

  return (
    `<div class="rider-footer${wide ? ' rider-footer--wide' : ''}">` +
    `<div class="rider-footer-top">` +
    `<div class="rider-footer-chips">${chips.join('')}</div>` +
    `<span class="mono rider-footer-brand">WAITGRADE.ORG</span>` +
    `</div>` +
    `<div class="rider-footer-note">${noteLine}</div>` +
    `</div>`
  );
}

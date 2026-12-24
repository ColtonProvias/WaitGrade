import {describe, expect, it} from 'vitest';
import {
  is247Grade,
  renderGradePairHtml,
  renderGradeTileHtml,
  renderGradeTileSvg,
  underlineThicknessPx,
} from '../src/design-system/grade-tile.js';

describe('Canonical 1:1 square grade tile (ADR 0014)', () => {
  it('computes exact proportional 1C-Underline thicknesses', () => {
    expect(underlineThicknessPx(20)).toBe(2);
    expect(underlineThicknessPx(24)).toBe(2.5);
    expect(underlineThicknessPx(30)).toBe(3);
    expect(underlineThicknessPx(44)).toBe(4);
    expect(underlineThicknessPx(56)).toBe(5);
    expect(underlineThicknessPx(12)).toBeGreaterThanOrEqual(2);
  });

  it('detects 24/7 grades from DisplayGrade strings', () => {
    expect(is247Grade('A★')).toBe(true);
    expect(is247Grade('f★')).toBe(true);
    expect(is247Grade('A*')).toBe(true);
    expect(is247Grade('B')).toBe(false);
    expect(is247Grade('—')).toBe(false);
    expect(is247Grade(null)).toBe(false);
  });

  it('renders strict 1:1 square HTML tiles with semantic classes and zero inline style=', () => {
    for (const size of [20, 24, 30, 44, 56] as const) {
      const html = renderGradeTileHtml('A★', {size});
      expect(html).toContain(`grade-tile--${size}`);
      expect(html).toContain('is-247');
      expect(html).toContain('data-grade="a"');
      expect(html).toContain('grade-tile-glyph');
      expect(html).toContain('grade-tile-underline');
      expect(html).toContain('24/7');
      expect(html).not.toContain('style=');
      expect(html).not.toContain('★');
      expect(html).not.toContain('<div');
    }

    const hero = renderGradeTileHtml('B★', {size: 56, subCaption: '~4.2m avg'});
    expect(hero).toContain('has-sub');
    expect(hero).toContain('~4.2m avg');
    expect(hero).toContain('grade-tile-sub');
    expect(hero).not.toContain('style=');

    const heroWord = renderGradeTileHtml('A★', {size: 56, showWord: true});
    expect(heroWord).toContain('has-word');
    expect(heroWord).toContain('grade-tile-desc');
    expect(heroWord).toContain('Great');
    expect(heroWord).not.toContain('style=');

    const empty = renderGradeTileHtml('—', {size: 24, surface: 'dark'});
    expect(empty).toContain('is-empty');
    expect(empty).toContain('data-grade="none"');
    expect(empty).toContain('data-surface="dark"');
    expect(empty).toContain('No service');
    expect(empty).not.toContain('style=');
  });

  it('renders strict 1:1 square SVG tiles with alphabetic baseline and zero ★ glyphs', () => {
    for (const size of [20, 24, 30, 44, 56] as const) {
      const svg = renderGradeTileSvg('F★', {size, x: 10, y: 12});
      expect(svg).toContain(`width="${size}" height="${size}" rx="3"`);
      expect(svg).toContain('dominant-baseline="alphabetic"');
      expect(svg).toContain(`height="${underlineThicknessPx(size)}"`);
      expect(svg).toContain('24/7');
      expect(svg).not.toContain('★');
    }

    const heroSvg = renderGradeTileSvg('A★', {
      size: 56,
      subCaption: '~4.2m avg',
      surface: 'light',
    });
    expect(heroSvg).toContain('~4.2m avg');
    expect(heroSvg).toContain('#00723A');
  });

  it('renders paired Weekday/Weekend and condensed Daily tiles cleanly', () => {
    const split = renderGradePairHtml({
      wd: 'A',
      we: 'B',
      condense: true,
    });
    expect(split).toContain('role="group"');
    expect(split).toContain('aria-label="Weekday A, Weekend B"');
    expect(split).toContain('wg-grade-pair-lbl" aria-hidden="true">Weekday');
    expect(split).toContain('wg-grade-pair-lbl" aria-hidden="true">Weekend');
    expect(split).not.toContain('Daily');
    expect(split).toContain('grade-tile--24');
    expect(split).not.toContain('data-surface=');
    expect(split).not.toContain('style=');

    const condensed = renderGradePairHtml({
      wd: 'B★',
      we: 'B*',
      condense: true,
      layout: 'inline',
      size: 30,
      fixedWidth: true,
    });
    expect(condensed).toContain('wg-grade-pair--inline');
    expect(condensed).toContain('wg-grade-pair--table');
    expect(condensed).toContain('grade-tile--30');
    expect(condensed).toContain('aria-label="Daily B 24/7"');
    expect(condensed).toContain('>Daily<');
    expect(condensed).toContain('grade-tile-underline');
    expect(condensed).not.toContain('style=');
    expect(condensed).not.toContain('★');
    expect(condensed).not.toContain('Weekday');
    expect(condensed).not.toContain('Weekend');

    const noService = renderGradePairHtml({
      wd: '—',
      we: null,
      condense: true,
    });
    expect(noService).not.toContain('Daily');
    expect(noService).toContain(
      'aria-label="Weekday No service, Weekend No service"',
    );
    expect(noService).toContain('>Weekday<');
    expect(noService).toContain('>Weekend<');
    expect(noService).toContain('data-grade="none"');
    expect(noService).not.toContain('style=');

    const light = renderGradePairHtml({
      wd: 'A',
      we: 'A',
      condense: true,
      surface: 'light',
    });
    expect(light).toContain('data-surface="light"');
    expect(light).not.toContain('style=');

    const dark = renderGradePairHtml({
      wd: 'A',
      we: 'A',
      condense: true,
      surface: 'dark',
    });
    expect(dark).toContain('data-surface="dark"');
    expect(dark).not.toContain('style=');
  });

  it('renders single-day stacked grade column when only is wd or we', () => {
    const wdOnly = renderGradePairHtml({
      wd: 'B',
      we: null,
      only: 'wd',
      size: 20,
      condense: true,
    });
    expect(wdOnly).toContain('role="group"');
    expect(wdOnly).toContain('aria-label="Weekday B"');
    expect(wdOnly).toContain('wg-grade-pair-lbl" aria-hidden="true">Weekday');
    expect(wdOnly).toContain('grade-tile--20');
    expect(wdOnly).not.toContain('Weekend');
    expect(wdOnly).not.toContain('Daily');
    expect(wdOnly).not.toContain('data-surface=');
    expect(wdOnly).not.toContain('style=');

    const we247 = renderGradePairHtml({
      wd: null,
      we: 'A★',
      only: 'we',
      size: 20,
    });
    expect(we247).toContain('aria-label="Weekend A 24/7"');
    expect(we247).toContain('>Weekend<');
    expect(we247).toContain('grade-tile-underline');
    expect(we247).not.toContain('Weekday');
    expect(we247).not.toContain('★');

    const wdNone = renderGradePairHtml({
      wd: '—',
      we: 'F',
      only: 'wd',
      size: 20,
    });
    expect(wdNone).toContain('aria-label="Weekday No service"');
    expect(wdNone).toContain('is-empty');
  });
});

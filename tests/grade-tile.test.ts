import {describe, expect, it} from 'vitest';
import {
  is247Grade,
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

  it('renders strict 1:1 square HTML tiles with 1C-Underline and zero ★ glyphs', () => {
    for (const size of [20, 24, 30, 44, 56] as const) {
      const html = renderGradeTileHtml('A★', {size});
      expect(html).toContain(`width:${size}px;height:${size}px;`);
      expect(html).toContain('border-radius:3px;');
      expect(html).toContain('grade-tile-glyph');
      expect(html).toContain('grade-tile-underline');
      expect(html).toContain('height:' + underlineThicknessPx(size) + 'px');
      expect(html).toContain('24/7');
      expect(html).not.toContain('★');
      expect(html).not.toContain('<div');
    }

    const hero = renderGradeTileHtml('B★', {size: 56, subCaption: '~4.2m avg'});
    expect(hero).toContain('~4.2m avg');
    expect(hero).toContain('grade-tile-sub');

    const empty = renderGradeTileHtml('—', {size: 24, surface: 'dark'});
    expect(empty).toContain('is-empty');
    expect(empty).toContain('dashed');
    expect(empty).toContain('No service');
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
});

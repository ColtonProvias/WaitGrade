import {describe, expect, it} from 'vitest';
import {
  HEADWAY_SCALE_SPECS,
  renderHeadwayScaleHtml,
  renderHeadwayScaleSvg,
} from '../src/design-system/headway-scale.js';

describe('Linear headway scale track (ADR 0014)', () => {
  it('defines exact tier scale labels, ceilings, and cutoffs', () => {
    expect(HEADWAY_SCALE_SPECS.Urban.label).toBe(
      'Urban scale · < 20 km · effective spacing (min)',
    );
    expect(HEADWAY_SCALE_SPECS.Urban.maxMin).toBe(30);
    expect(HEADWAY_SCALE_SPECS.Urban.maxLabel).toBe('30+');
    expect(HEADWAY_SCALE_SPECS.Urban.cutoffs).toEqual([4, 7, 10, 15]);

    expect(HEADWAY_SCALE_SPECS.Regional.label).toBe(
      'Regional scale · 20–100 km · effective spacing (min)',
    );
    expect(HEADWAY_SCALE_SPECS.Regional.maxMin).toBe(45);
    expect(HEADWAY_SCALE_SPECS.Regional.maxLabel).toBe('45+');
    expect(HEADWAY_SCALE_SPECS.Regional.cutoffs).toEqual([8, 15, 20, 30]);

    expect(HEADWAY_SCALE_SPECS['Inter-City'].label).toBe(
      'Inter-City scale · 100–550 km · effective spacing (min)',
    );
    expect(HEADWAY_SCALE_SPECS['Inter-City'].maxMin).toBe(120);
    expect(HEADWAY_SCALE_SPECS['Inter-City'].maxLabel).toBe('120+');
    expect(HEADWAY_SCALE_SPECS['Inter-City'].cutoffs).toEqual([15, 30, 45, 90]);

    expect(HEADWAY_SCALE_SPECS['Long-Distance'].label).toBe(
      'Long-Distance scale · > 550 km · effective spacing (min)',
    );
    expect(HEADWAY_SCALE_SPECS['Long-Distance'].maxMin).toBe(240);
    expect(HEADWAY_SCALE_SPECS['Long-Distance'].maxLabel).toBe('240+');
    expect(HEADWAY_SCALE_SPECS['Long-Distance'].cutoffs).toEqual([
      30, 60, 90, 180,
    ]);
  });

  it('renders single-row callouts above bar and cutoff ticks strictly below bar', () => {
    const svg = renderHeadwayScaleSvg({
      tier: 'Urban',
      weekdayHEff: 4.5,
      weekendHEff: 5.2,
      surface: 'light',
      width: 520,
    });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('Urban scale · &lt; 20 km · effective spacing (min)');
    expect(svg).toContain('Weekday 4.5 min');
    expect(svg).toContain('Weekend 5.2 min');
    expect(svg).toContain('>30+<');
    expect(svg).not.toContain('30m+');
    expect(svg).not.toContain('NaN');

    // All callout pill rects must share the same single top row y="22" (never stacked vertically)
    const calloutRects =
      svg.match(/<rect x="[^"]+" y="22" width="[^"]+" height="17"/g) ?? [];
    expect(calloutRects.length).toBe(2);

    // Must not use purple for callouts
    expect(svg.toLowerCase()).not.toContain('#7c3aed');
    expect(svg.toLowerCase()).not.toContain('#9333ea');

    const html = renderHeadwayScaleHtml({
      tier: 'Regional',
      weekdayHEff: 12,
      weekendHEff: 24,
    });
    expect(html).toContain('class="headway-scale"');
    expect(html).toContain('class="headway-scale-head"');
    expect(html).toContain('class="headway-scale-tier"');
    expect(html).toContain('class="headway-scale-svg"');
    expect(html).toContain('width="420" height="74" viewBox="0 0 420 74"');
    expect(html).toContain(
      'Regional scale · 20–100 km · effective spacing (min)',
    );
    expect(html).toContain('>45+<');
    expect(html).not.toContain('45m+');
    expect(html).toContain('var(--ink-muted, #4B5563)');
    expect(html).toContain('var(--wg-b-bg,');
    expect(html).toContain('var(--wg-b-fg,');
    const htmlCallouts =
      html.match(/<rect x="[^"]+" y="6" width="[^"]+" height="17"/g) ?? [];
    expect(htmlCallouts.length).toBe(2);
    expect(html.toLowerCase()).not.toContain('#7c3aed');
    expect(html.toLowerCase()).not.toContain('#9333ea');
  });

  interface ParsedCallout {
    pillX: number;
    pillY: number;
    pillW: number;
    pillH: number;
    triTopY: number;
    triBotY: number;
    triTipX: number;
  }

  function parseCallouts(svg: string): ParsedCallout[] {
    const groups = svg.match(/<g>.*?<\/g>/g) ?? [];
    return groups.map((group) => {
      const rectMatch = group.match(
        /<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/,
      );
      const polyMatch = group.match(
        /<polygon points="[^,]+,([^ ]+) [^,]+,[^ ]+ ([^,]+),([^"]+)"/,
      );
      if (!rectMatch || !polyMatch) {
        throw new Error(`Unexpected callout SVG markup: ${group}`);
      }
      return {
        pillX: Number(rectMatch[1]),
        pillY: Number(rectMatch[2]),
        pillW: Number(rectMatch[3]),
        pillH: Number(rectMatch[4]),
        triTopY: Number(polyMatch[1]),
        triTipX: Number(polyMatch[2]),
        triBotY: Number(polyMatch[3]),
      };
    });
  }

  function expectNonOverlappingBoundedPillsWithGap(
    callouts: ParsedCallout[],
    width: number,
  ): void {
    expect(callouts).toHaveLength(2);
    const [left, right] = [...callouts].sort((a, b) => a.pillX - b.pillX);
    expect(left.pillX + left.pillW + 6).toBeLessThanOrEqual(right.pillX);
    for (const callout of [left, right]) {
      expect(callout.pillX).toBeGreaterThanOrEqual(10);
      expect(callout.pillX + callout.pillW).toBeLessThanOrEqual(width - 10);
      expect(callout.triTopY).toBe(callout.pillY + callout.pillH + 2);
      expect(callout.triBotY).toBe(46);
    }
  }

  it('separates identical right-edge Long-Distance pills and anchors both pointers at right track bound', () => {
    const width = 420;
    const svg = renderHeadwayScaleSvg({
      tier: 'Long-Distance',
      weekdayHEff: 720,
      weekendHEff: 720,
      width,
    });
    const callouts = parseCallouts(svg);

    expect(svg).not.toContain('NaN');
    expectNonOverlappingBoundedPillsWithGap(callouts, width);
    expect(callouts[0].triTipX).toBeCloseTo(406, 2);
    expect(callouts[1].triTipX).toBeCloseTo(406, 2);
  });

  it('separates staggered right-edge Long-Distance pills and keeps Weekday pointer at xm(220)', () => {
    const width = 420;
    const padL = 10;
    const plotW = width - 20;
    const expectedWeekdayX =
      padL + (220 / HEADWAY_SCALE_SPECS['Long-Distance'].maxMin) * plotW;

    const svg = renderHeadwayScaleSvg({
      tier: 'Long-Distance',
      weekdayHEff: 220,
      weekendHEff: 720,
      width,
    });
    const callouts = parseCallouts(svg);

    expect(svg).not.toContain('NaN');
    expectNonOverlappingBoundedPillsWithGap(callouts, width);
    expect(callouts[0].triTipX).toBeCloseTo(expectedWeekdayX, 2);
    expect(callouts[1].triTipX).toBeCloseTo(406, 2);
  });

  it('separates colliding left-edge Urban pills and keeps both pointers at xm(1)', () => {
    const width = 420;
    const padL = 10;
    const plotW = width - 20;
    const expectedX = padL + (1 / HEADWAY_SCALE_SPECS.Urban.maxMin) * plotW;

    const svg = renderHeadwayScaleSvg({
      tier: 'Urban',
      weekdayHEff: 1,
      weekendHEff: 1,
      width,
    });
    const callouts = parseCallouts(svg);

    expect(svg).not.toContain('NaN');
    expectNonOverlappingBoundedPillsWithGap(callouts, width);
    expect(callouts[0].triTipX).toBeCloseTo(expectedX, 2);
    expect(callouts[1].triTipX).toBeCloseTo(expectedX, 2);
  });

  it('keeps right-edge pills bounded and pointers at 266 at narrow 280px width', () => {
    const width = 280;
    const svg = renderHeadwayScaleSvg({
      tier: 'Long-Distance',
      weekdayHEff: 720,
      weekendHEff: 720,
      width,
    });
    const callouts = parseCallouts(svg);

    expect(svg).not.toContain('NaN');
    expectNonOverlappingBoundedPillsWithGap(callouts, width);
    expect(callouts[0].triTipX).toBeCloseTo(266, 2);
    expect(callouts[1].triTipX).toBeCloseTo(266, 2);
  });

  it('keeps triangle tips anchored to anchorX with 2px pill gap for non-colliding mid-track callouts', () => {
    const width = 420;
    const padL = 10;
    const plotW = width - 20;
    const maxMin = HEADWAY_SCALE_SPECS['Inter-City'].maxMin;
    const weekdayHEff = 30;
    const weekendHEff = 90;
    const expectedWeekdayX = padL + (weekdayHEff / maxMin) * plotW;
    const expectedWeekendX = padL + (weekendHEff / maxMin) * plotW;

    const svg = renderHeadwayScaleSvg({
      tier: 'Inter-City',
      weekdayHEff,
      weekendHEff,
      width,
    });
    const callouts = parseCallouts(svg);

    expectNonOverlappingBoundedPillsWithGap(callouts, width);
    expect(callouts[0].triTipX).toBeCloseTo(expectedWeekdayX, 2);
    expect(callouts[1].triTipX).toBeCloseTo(expectedWeekendX, 2);
  });
});

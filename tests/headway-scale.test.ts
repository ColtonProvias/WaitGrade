import {describe, expect, it} from 'vitest';
import {
  HEADWAY_SCALE_SPECS,
  renderHeadwayScaleHtml,
  renderHeadwayScaleSvg,
} from '../src/design-system/headway-scale.js';

describe('Linear headway scale track (ADR 0014)', () => {
  it('defines exact tier scale labels, ceilings, and cutoffs', () => {
    expect(HEADWAY_SCALE_SPECS.Urban.label).toBe('Urban scale · < 20 km');
    expect(HEADWAY_SCALE_SPECS.Urban.maxMin).toBe(30);
    expect(HEADWAY_SCALE_SPECS.Urban.cutoffs).toEqual([4, 7, 10, 15]);

    expect(HEADWAY_SCALE_SPECS.Regional.label).toBe(
      'Regional scale · 20–100 km',
    );
    expect(HEADWAY_SCALE_SPECS.Regional.maxMin).toBe(45);
    expect(HEADWAY_SCALE_SPECS.Regional.cutoffs).toEqual([8, 15, 20, 30]);

    expect(HEADWAY_SCALE_SPECS['Inter-City'].label).toBe(
      'Inter-City scale · 100–550 km',
    );
    expect(HEADWAY_SCALE_SPECS['Inter-City'].maxMin).toBe(120);
    expect(HEADWAY_SCALE_SPECS['Inter-City'].cutoffs).toEqual([15, 30, 45, 90]);

    expect(HEADWAY_SCALE_SPECS['Long-Distance'].label).toBe('Long-Distance');
    expect(HEADWAY_SCALE_SPECS['Long-Distance'].maxMin).toBe(240);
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
    expect(svg).toContain('Urban scale · &lt; 20 km');
    expect(svg).toContain('Weekday 4.5m');
    expect(svg).toContain('Weekend 5.2m');
    expect(svg).toContain('30m+');
    expect(svg).not.toContain('NaN');

    // All callout pill rects must share the same single top row y="22" (never stacked vertically)
    const calloutRects =
      svg.match(/<rect x="[^"]+" y="22" width="[^"]+" height="22"/g) ?? [];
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
    expect(html).toContain('Regional scale · 20–100 km');
    expect(html).toContain('45m+');
    expect(html).toContain('var(--ink-muted, #4B5563)');
  });
});

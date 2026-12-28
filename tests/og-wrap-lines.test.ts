import {describe, expect, it, vi} from 'vitest';
import {
  CANVAS_BG,
  OgCanvas,
  truncateToWidth,
  wrapLines,
} from '../src/design-system/og-card-draw.js';

describe('wrapLines', () => {
  const canvas = new OgCanvas(CANVAS_BG);

  it('omits empty titles and respects a zero line budget', () => {
    expect(wrapLines(canvas, '', 'r24', 100)).toEqual([]);
    expect(wrapLines(canvas, '   ', 'r24', 100)).toEqual([]);
    expect(wrapLines(canvas, 'xyz', 'b96', 100)).toEqual([]);
    expect(wrapLines(canvas, 'Longword', 'r24', 50, 0)).toEqual([]);
  });

  it('caps consecutive oversized words, including one after a short word', () => {
    const word = 'Station'.repeat(10);
    const clipped = truncateToWidth(canvas, word, 'r24', 140);
    expect(wrapLines(canvas, `${word} ${word} ${word}`, 'r24', 140, 2)).toEqual(
      [clipped, clipped],
    );
    expect(wrapLines(canvas, `A ${word}`, 'r24', 140, 2)).toEqual([
      'A',
      clipped,
    ]);
    expect(canvas.measureText(clipped, 'r24')).toBeLessThanOrEqual(140);
  });

  it('keeps exact fits and uses the next word to fill the final line', () => {
    const width = canvas.measureText('Union Station', 'r24');
    const text = 'Union Station North Boulevard ' + 'West '.repeat(1000);
    expect(wrapLines(canvas, text, 'r24', width, 2)).toEqual([
      'Union Station',
      truncateToWidth(canvas, 'North Boulevard', 'r24', width),
    ]);
  });

  it('does not remeasure a growing line for each word', () => {
    const text = 'West '.repeat(1000).trim();
    const width = canvas.measureText(text, 'r24');
    const target = new OgCanvas(CANVAS_BG);
    const measure = vi.spyOn(target, 'measureText');
    expect(wrapLines(target, text, 'r24', width)).toEqual([text]);
    const work = measure.mock.calls.reduce(
      (sum, [word]) => sum + word.length,
      0,
    );
    expect(work).toBeLessThanOrEqual(text.length * 2);
  });
});

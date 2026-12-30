import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  escapeHtmlAttr,
  escapeMarkdownAlt,
  escapeMarkdownUrl,
  formatGradeFilenamePart,
} from '../src/core/export.js';
import {triggerFileDownload} from '../src/islands/file-download.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Export citation escaping & download lifecycle', () => {
  it('escapes HTML attributes, Markdown alt/URL text, and grade filenames', () => {
    expect(escapeHtmlAttr('A & B "quoted" <tag> \'ok\'')).toBe(
      'A &amp; B &quot;quoted&quot; &lt;tag&gt; &#39;ok&#39;',
    );
    expect(escapeMarkdownAlt('Line [1]\nLine \\2')).toBe(
      'Line \\[1\\] Line \\\\2',
    );
    expect(escapeMarkdownUrl('https://waitgrade.org/a (b) c')).toBe(
      'https://waitgrade.org/a%20%28b%29%20c',
    );
    expect(formatGradeFilenamePart('A', true)).toBe('A-247');
    expect(formatGradeFilenamePart('F', true)).toBe('F-247');
    expect(formatGradeFilenamePart('—', false)).toBe('none');
  });

  it('defers URL.revokeObjectURL by 1000ms after triggerFileDownload', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const anchor = {href: '', download: '', click};
    const createElement = vi.fn(() => anchor);
    const createObjectURL = vi.fn(() => 'blob:waitgrade-test');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });
    vi.stubGlobal('document', {
      createElement,
      body: {appendChild, removeChild},
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    triggerFileDownload('a,b\n', 'test.csv', 'text/csv');
    expect(click).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe('test.csv');
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:waitgrade-test');
  });
});

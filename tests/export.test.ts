import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  buildCsv,
  escapeCsvCell,
  escapeHtmlAttr,
  escapeMarkdownAlt,
  escapeMarkdownUrl,
  formatGradeFilenamePart,
  triggerFileDownload,
} from '../src/core/export.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CSV and embed export helpers', () => {
  it('escapes commas, embedded quotes, newlines, and nullish values per RFC 4180', () => {
    expect(escapeCsvCell('Millbrae')).toBe('Millbrae');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(-3.5)).toBe('-3.5');
    expect(escapeCsvCell('—')).toBe('—');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell('New York, NY')).toBe('"New York, NY"');
    expect(escapeCsvCell('She said "Hi"')).toBe('"She said ""Hi"""');
    expect(escapeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
  });

  it('neutralizes spreadsheet formula prefixes on strings without mutating numbers', () => {
    expect(escapeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-foo')).toBe("'-foo");
    expect(escapeCsvCell('-1+2')).toBe("'-1+2");
    expect(escapeCsvCell(-3.5)).toBe('-3.5');
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell('=HYPERLINK("a","b")')).toBe(
      '"\'=HYPERLINK(""a"",""b"")"',
    );
    expect(escapeCsvCell('\t=CMD()')).toBe("'\t=CMD()");
  });

  it('serializes BOM-prefixed header and body rows with trailing newline and Unicode text', () => {
    const csv = buildCsv(
      ['Station', 'Code', 'Grade', 'Headway'],
      [
        ['SF 4th & King', 'USSFO-4THK', 'B', 11.4],
        ['Montréal', 'CAMTL-BER', 'A★', 5.2],
        ['Newark, NJ', 'USNWK-NWK', '—', null],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe(
      '\uFEFFStation,Code,Grade,Headway\n' +
        'SF 4th & King,USSFO-4THK,B,11.4\n' +
        'Montréal,CAMTL-BER,A★,5.2\n' +
        '"Newark, NJ",USNWK-NWK,—,\n',
    );
  });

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
    expect(formatGradeFilenamePart('A★')).toBe('A-247');
    expect(formatGradeFilenamePart('F★')).toBe('F-247');
    expect(formatGradeFilenamePart('—')).toBe('none');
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

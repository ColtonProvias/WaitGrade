/**
 * Escapes a single CSV cell per RFC 4180 while prefixing leading spreadsheet formula
 * characters (`=`, `+`, `-`, `@`, `\t`, `\r`) on string values with a leading apostrophe
 * to prevent formula execution without altering numeric cells.
 * Converts `null` and `undefined` to an empty string.
 */
export function escapeCsvCell(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Serializes header columns and data rows into an RFC 4180 LF-delimited CSV document
 * prefixed with a UTF-8 BOM (`\uFEFF`) for Windows Excel compatibility and ending with
 * a trailing newline, neutralizing formula injection in every string cell.
 */
export function buildCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const headLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headLine, ...bodyLines].join('\n')}\n`;
}

/**
 * Escapes `&`, `<`, `>`, `"`, and `'` for safe HTML attribute interpolation.
 */
export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapes `\`, `[`, and `]` and normalizes newlines inside Markdown image alt text.
 */
export function escapeMarkdownAlt(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Percent-encodes parentheses and whitespace so URLs remain valid inside Markdown `(...)` targets.
 */
export function escapeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s+/g, '%20');
}

/**
 * Formats a display grade (`'A'`, `'F★'`, `'—'`) into a clean ASCII filename segment.
 */
export function formatGradeFilenamePart(grade: string): string {
  return (
    grade
      .replace(/—/g, 'none')
      .replace(/★/g, '-247')
      .replace(/[^a-zA-Z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'none'
  );
}

/**
 * Triggers an immediate client-side file download of `content` via a temporary object URL.
 * Defers revocation by 1 second so iOS Safari does not abort blob downloads before reading.
 * Safe no-op when invoked during SSR or outside a browser `Blob`/`window` environment.
 */
export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

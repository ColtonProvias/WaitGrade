/**
 * Escapes a single CSV cell per RFC 4180 while prefixing leading spreadsheet formula
 * characters (`=`, `+`, `@`, `\t`, `\r`) with a leading apostrophe to prevent formula execution.
 * Converts `null` and `undefined` to an empty string.
 */
export function escapeCsvCell(
  value: string | number | null | undefined,
): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Serializes header columns and data rows into an RFC 4180 LF-delimited CSV document
 * ending with a trailing newline, neutralizing formula injection in every cell.
 */
export function buildCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const headLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `${[headLine, ...bodyLines].join('\n')}\n`;
}

/**
 * Triggers an immediate client-side file download of `content` via a temporary object URL.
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
  URL.revokeObjectURL(url);
}

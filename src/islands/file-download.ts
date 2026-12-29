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

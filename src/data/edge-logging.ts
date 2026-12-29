/**
 * Emits a structured single-line JSON log record to Workers stdout/stderr for observability.
 * Events ending in or containing `'error'` log to `console.error`; all others use `console.log`.
 */
export function logEdgeEvent(
  event: string,
  fields: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    event,
    ...fields,
  });
  if (event.includes('error')) {
    console.error(line);
  } else {
    console.log(line);
  }
}

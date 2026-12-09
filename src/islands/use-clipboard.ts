import {useEffect, useRef, useState} from 'preact/hooks';

/** Return contract for {@link useClipboardFeedback}. */
export interface ClipboardFeedbackState {
  /** Key of the snippet last copied successfully; cleared automatically after ~1.8s. */
  readonly copied: string | null;
  /** Fallback error message when `navigator.clipboard.writeText` fails or is unavailable. */
  readonly copyError: string | null;
  /** Attempts to copy `text` under tracking key `key`, resetting pending status timers safely. */
  readonly copyText: (key: string, text: string) => Promise<void>;
}

/**
 * Provides asynchronous clipboard write handling with auto-clearing success/error status
 * and automatic timer cleanup on component unmount.
 */
export function useClipboardFeedback(
  errorMessage = 'Copy failed — select the snippet and copy manually.',
): ClipboardFeedbackState {
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const scheduleReset = (ms: number, fn: () => void) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      fn();
    }, ms);
  };

  const copyText = async (key: string, text: string) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(text);
      setCopyError(null);
      setCopied(key);
      scheduleReset(1800, () => setCopied(null));
    } catch {
      setCopied(null);
      setCopyError(errorMessage);
      scheduleReset(3200, () => setCopyError(null));
    }
  };

  return {copied, copyError, copyText};
}

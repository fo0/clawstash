import { useState, useCallback, useRef, useEffect } from 'react';
import { copyToClipboard } from '../../utils/clipboard';
import { COPY_TOAST_DURATION_MS } from '../../utils/constants';

/**
 * Hook for copy-to-clipboard with auto-dismissing toast notification.
 * Cleans up timer on unmount to prevent state updates on dead components.
 */
export function useCopyToast() {
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  // The toast used to be one green, check-marked box for both outcomes, so a
  // refused clipboard write looked like a success at a glance — and "Copy
  // failed" did not say which of the tab's many copy buttons it was about.
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async (value: string, label: string) => {
    await copyToClipboard(value, {
      onCurrentResult: (success) => {
        setCopyNotice(success ? `"${label}" copied` : `Copying "${label}" failed`);
        setCopyFailed(!success);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopyNotice(null), COPY_TOAST_DURATION_MS);
      },
    });
  }, []);

  return { copyNotice, copyFailed, handleCopy };
}

/**
 * Hook for toggling expandable spec preview sections.
 */
export function useExpandableSpecs() {
  const [expandedSpecs, setExpandedSpecs] = useState<Set<string>>(new Set());

  const toggleSpecPreview = useCallback((id: string) => {
    setExpandedSpecs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return { expandedSpecs, toggleSpecPreview };
}

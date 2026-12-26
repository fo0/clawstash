import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

/**
 * Ctrl+S on the whole screen. What is still being typed into a field, a file
 * name, a tag, a key of the metadata, is taken over when the field is left, so
 * it is left first, as a click on Save would do.
 */
export function useSaveKey(ready: boolean, save: () => Promise<void>): void {
  const latest = useRef({ ready, save });
  useLayoutEffect(() => {
    latest.current = { ready, save };
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's')
        return;
      // Never the page of the browser, also when there is nothing to save.
      event.preventDefault();
      const field = document.activeElement;
      if (field instanceof HTMLInputElement) {
        flushSync(() => field.blur());
        if (field.isConnected) field.focus({ preventScroll: true });
      }
      if (latest.current.ready) void latest.current.save();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

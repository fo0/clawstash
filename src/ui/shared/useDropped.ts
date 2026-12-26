import { useEffect, useRef, useState, type RefObject } from 'react';

const withFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files');

/** Files dropped `within` an element, else anywhere on the window. True while some are held there. */
export function useDropped(
  take: (files: File[]) => void,
  within?: RefObject<HTMLElement | null>,
): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  useEffect(() => {
    const area: HTMLElement | Document = within?.current ?? document;
    const stop = new AbortController();
    const on = (type: 'dragover' | 'dragleave' | 'drop', run: (event: DragEvent) => void) =>
      area.addEventListener(type, run as EventListener, { signal: stop.signal });
    on('dragover', (event) => {
      if (!withFiles(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
      setOver(true);
    });
    // Without a target the pointer has left the window.
    on('dragleave', (event) => {
      if (!area.contains(event.relatedTarget as Node | null)) setOver(false);
    });
    on('drop', (event) => {
      if (!withFiles(event)) return;
      // Otherwise the browser opens the file in place of the page.
      event.preventDefault();
      setOver(false);
      const files = [...event.dataTransfer!.files];
      if (files.length) latest.current(files);
    });
    return () => stop.abort();
  }, [within]);
  return over;
}

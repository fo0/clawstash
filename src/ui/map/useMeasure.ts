import { useEffect, useMemo, useState } from 'react';
import type { Measure } from './words';

/** The font is on this host; whoever waits longer sees the map in another one first. */
const WAIT_MS = 400;

/** Widths as the browser draws them, each text measured once. */
function measureIn(family: string): Measure {
  const context = document.createElement('canvas').getContext('2d');
  const known = new Map<string, number>();
  return (text, { size, weight, tight = 0 }) => {
    if (!text) return 0;
    const font = `${weight} ${size}px ${family}`;
    const key = `${font}|${tight}|${text}`;
    let width = known.get(key);
    if (width === undefined) {
      if (context) context.font = font;
      const plain = context?.measureText(text).width ?? text.length * size * 0.54;
      width = plain + Array.from(text).length * tight * size;
      known.set(key, width);
    }
    return width;
  };
}

const family = () =>
  getComputedStyle(document.querySelector('.t-root') ?? document.body).fontFamily;

/**
 * Undefined until the font is there. A new function when another part of it
 * arrives (letters of other languages), so everything is measured again.
 */
export function useMeasure(): Measure | undefined {
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    const { fonts } = document;
    const again = () => setFonts((count) => count + 1);
    const late = new Promise((done) => setTimeout(done, WAIT_MS));
    void Promise.race([fonts?.load(`700 16px ${family()}`), late]).then(again, again);
    fonts?.addEventListener('loadingdone', again);
    return () => fonts?.removeEventListener('loadingdone', again);
  }, []);
  return useMemo(() => (fonts ? measureIn(family()) : undefined), [fonts]);
}

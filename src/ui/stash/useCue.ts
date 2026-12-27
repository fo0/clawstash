import { useEffect, useRef, type RefObject } from 'react';

/** A file has to stay in front this long: who races past many sees only the last one lit. */
const STAY_MS = 200;
/** So long it stands in full light before it fades (`cue.css`); without motion there is no fade. */
const LIT_MS = 250;
const LIT_CALM_MS = 900;

/**
 * One column runs from one file into the next. When another file comes to the
 * front, its head lights up for a moment: `data-lit` on the file, only colours
 * change. `file` is empty while nothing is read; the first one is no change.
 * `wish` counts the clicks on names of files: also the one in front answers.
 */
export function useCue(sheet: RefObject<HTMLElement | null>, file: string, wish: number): void {
  const last = useRef({ file: '', wish });
  useEffect(() => {
    const before = last.current;
    last.current = { file, wish };
    if (!file || !before.file) return;
    if (file === before.file && wish === before.wish) return;
    let lit: HTMLElement | undefined;
    const light = () => {
      const files = sheet.current?.querySelectorAll<HTMLElement>('.sp-file') ?? [];
      lit = [...files].find((it) => it.dataset.file === file);
      if (!lit) return;
      lit.dataset.lit = '';
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      timer = window.setTimeout(() => delete lit?.dataset.lit, calm ? LIT_CALM_MS : LIT_MS);
    };
    let timer = window.setTimeout(light, STAY_MS);
    return () => {
      clearTimeout(timer);
      delete lit?.dataset.lit;
    };
  }, [sheet, file, wish]);
}

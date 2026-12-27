import { useEffect, useState, type RefObject } from 'react';
import type { Book } from './layout';
import type { Place } from './place';
import type { Section } from './SectionMenu';
import { pageOf } from './spots';

interface Spots {
  /** Page of each section, from 0; its height in the window while the page scrolls. */
  at: number[];
  /** Index of the section the reader is in. */
  now: number;
}

/** A heading counts as read once it is this far from the upper edge. */
const UPPER = 80;

/** Where the sections stand. Known only once the page is laid out, and again after every move. */
export function useSpots(
  view: RefObject<HTMLElement | null>,
  book: Book | null,
  page: number,
  moved: number,
  sections: readonly Section[],
  /** The place asked for, null once the reader has moved. */
  asked: () => Place | null,
): Spots {
  const [spots, setSpots] = useState<Spots>({ at: [], now: 0 });
  useEffect(() => {
    const box = view.current;
    if (!box || !book) return;
    const roll = book.mode === 'roll';
    const { top } = box.getBoundingClientRect();
    const under: number[] = [];
    const at = sections.map(({ id, file }, i) => {
      const el = box.querySelector(id ? `#${CSS.escape(id)}` : `[data-file="${CSS.escape(file)}"]`);
      const rect = el?.getClientRects()[0];
      under[i] = rect ? rect.top - top : Infinity;
      if (!rect || roll) return under[i];
      return pageOf(box, book, rect.left);
    });
    // The page is a very long file, which scrolls.
    const sheet = [...box.querySelectorAll("[data-part='long']")].some(
      (el) => pageOf(box, book, el.getBoundingClientRect().left) === page,
    );
    // The first section that begins on this page, else the one that still goes on.
    let now = roll || sheet ? -1 : at.indexOf(page);
    if (now < 0) {
      const passed = (i: number) => (roll || at[i] === page ? under[i] < UPPER : at[i] < page);
      at.forEach((_, i) => void (passed(i) && (now = i)));
    }
    // A short file at the end does not get to the top; who asked for it is in it.
    const place = roll ? asked() : null;
    if (place?.file && sections[now]?.file !== place.file) {
      sections.forEach((it, i) => {
        if (it.file === place.file && it.line <= place.line) now = i;
      });
    }
    // A file and its first heading on one page: the heading says more, the file is marked above.
    const next = sections[now + 1];
    if (!roll && !sheet && !sections[now]?.id && next?.id && at[now + 1] === page) now++;
    setSpots({ at, now: Math.max(0, now) });
  }, [view, book, page, moved, sections, asked]);
  return spots;
}

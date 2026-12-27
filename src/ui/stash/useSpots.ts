import { useEffect, useState, type RefObject } from 'react';
import type { Book } from './layout';
import type { Section } from './SectionMenu';
import { pageOf } from './spots';

interface Spots {
  /** Page of each section, from 0; its height in the window while a file scrolls. */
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
): Spots {
  const [spots, setSpots] = useState<Spots>({ at: [], now: 0 });
  useEffect(() => {
    const box = view.current;
    if (!box || !book) return;
    const roll = book.mode === 'roll';
    const { top } = box.getBoundingClientRect();
    const under: number[] = [];
    const at = sections.map(({ id, file }, i) => {
      // Only inside its own file: the ids of one that is not mounted may be those of another by now.
      const own = box.querySelector(`[data-file="${CSS.escape(file)}"]`);
      const el = id ? own?.querySelector(`#${CSS.escape(id)}`) : own;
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
    // A file and its first heading on one page: the heading says more, the file is marked above.
    const next = sections[now + 1];
    if (!roll && !sheet && !sections[now]?.id && next?.id && at[now + 1] === page) now++;
    setSpots({ at, now: Math.max(0, now) });
  }, [view, book, page, moved, sections]);
  return spots;
}

import { useState, type RefObject } from 'react';
import { count as written, some } from '../shared/count';
import { Icon } from '../shared/icons';

/** Lines that changed side by side are one stop, a changed field and a file not drawn yet too. */
const LINE = '.t-add, .t-del';
/** Below the name of the file, which stays at the top. */
const TOP = 60;

function stopsOf(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(`${LINE}, [data-change]`)].filter(
    (it) => it.matches('[data-change]') || !it.previousElementSibling?.matches(LINE),
  );
}

interface Props {
  /** The box that scrolls. */
  box: RefObject<HTMLElement | null>;
  count: number;
}

/** From one change to the next: "⌃ 10 changes ⌄". */
export function Steps({ box, count }: Props) {
  const [at, setAt] = useState(-1);
  const step = (by: 1 | -1) => {
    const all = box.current;
    if (!all) return;
    const stops = stopsOf(all);
    const top = all.getBoundingClientRect().top;
    const y = (it: HTMLElement) => it.getBoundingClientRect().top - top;
    const marked = stops.findIndex((it) => it.dataset.at !== undefined);
    const seen = marked >= 0 && y(stops[marked]!) >= 0 && y(stops[marked]!) < all.clientHeight;
    // The reader may have scrolled away from the last stop.
    const first = stops.findIndex((it) => y(it) >= 0);
    const near = by > 0 ? first : (first < 0 ? stops.length : first) - 1;
    const next = seen ? marked + by : near;
    const target = stops[next];
    if (!target) return;
    delete stops[marked]?.dataset.at;
    target.dataset.at = '';
    // What stands in the upper part already stays where it is.
    if (y(target) < TOP || y(target) > all.clientHeight * 0.7) all.scrollTop += y(target) - TOP;
    setAt(next);
  };
  if (count < 2) return null;
  return (
    <span className="sv-steps">
      <button
        type="button"
        className="t-ib"
        aria-label="Previous change"
        title="Previous change"
        onClick={() => step(-1)}
      >
        <Icon name="up" />
      </button>
      <b role="status">
        {at < 0 ? some(count, 'change') : `${written(at + 1)} / ${written(count)}`}
      </b>
      <button
        type="button"
        className="t-ib"
        aria-label="Next change"
        title="Next change"
        onClick={() => step(1)}
      >
        <Icon name="down" />
      </button>
    </span>
  );
}

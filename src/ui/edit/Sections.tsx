import { useEffect, useRef } from 'react';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import type { Heading } from './names';

interface Props {
  headings: readonly Heading[];
  /** First line in view. */
  top: number;
  onJump: (line: number) => void;
}

/** The title of the file says nothing in a list of its parts; below the third level it gets long. */
function partsOf(headings: readonly Heading[]): Heading[] {
  const least = Math.min(...headings.map((it) => it.level));
  const tops = headings.filter((it) => it.level === least);
  const inside =
    tops.length === 1 && headings.length > 1 ? headings.filter((it) => it !== tops[0]) : headings;
  const first = Math.min(...inside.map((it) => it.level));
  return inside
    .filter((it) => it.level < first + 2)
    .map((it) => ({ ...it, level: it.level - first }));
}

/** Two lines of grace: a heading that is just coming in counts as the one being read. */
const GRACE = 2;
const nowIn = (parts: readonly Heading[], top: number) =>
  parts.filter((it) => it.line <= top + GRACE).at(-1);

/** The headings beside the text. */
export function SectionList({ headings, top, onJump }: Props) {
  const parts = partsOf(headings);
  const now = nowIn(parts, top);
  // A long list goes along, without moving anything else.
  const box = useRef<HTMLElement>(null);
  const line = now?.line;
  useEffect(() => {
    const item = box.current?.querySelector<HTMLElement>('[aria-current]');
    if (!item || !box.current) return;
    const { scrollTop, clientHeight } = box.current;
    const at = item.offsetTop;
    if (at < scrollTop || at + item.offsetHeight > scrollTop + clientHeight) {
      box.current.scrollTop = at - clientHeight / 3;
    }
  }, [line]);
  if (parts.length < 2) return null;
  return (
    <nav ref={box} className="ed-sections t-scroll" aria-label="Sections">
      {parts.map((it) => (
        <button
          key={it.line}
          type="button"
          className={`t-cut ed-section ${it.level ? 'ed-inner' : ''} ${it === now ? 'on' : ''}`}
          aria-current={it === now || undefined}
          title={it.text}
          onClick={() => onJump(it.line)}
        >
          {it.text}
        </button>
      ))}
    </nav>
  );
}

/** The same where there is no room beside the text. */
export function SectionMenu({ headings, top, onJump }: Props) {
  const parts = partsOf(headings);
  if (parts.length < 2) return null;
  const now = nowIn(parts, top);
  return (
    <Menu
      label="Sections"
      worded
      side="right"
      className="ed-section-menu"
      button={(props) => (
        <button {...props} className="t-btn ghost ed-pick">
          Sections <Icon name="down" size={14} />
        </button>
      )}
    >
      {parts.map((it) => (
        <MenuItem
          key={it.line}
          className={it.level ? 'ed-inner' : ''}
          on={it === now}
          title={it.text}
          onSelect={() => onJump(it.line)}
        >
          {it.text}
        </MenuItem>
      ))}
    </Menu>
  );
}

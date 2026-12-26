import type { MouseEvent, ReactNode } from 'react';
import { Link } from '../app/Link';
import { to, type Area } from '../app/route';
import type { Loaded } from '../app/useLoad';
import { Icon } from '../shared/icons';
import { copy } from '../shared/copy';
import { AREA_NAMES } from './names';

/**
 * One area on the board. A click anywhere on it opens the area; what is a
 * button or a link in it keeps its own meaning.
 *
 *     <Tile area="mcp" note="16 tools">…</Tile>
 *
 * `se-foot` on the last child holds it at the bottom of the tile.
 */
interface Props {
  area: Area;
  /** A few words behind the name. */
  note?: ReactNode;
  /** Nothing to open for this reader. */
  locked?: boolean;
  children: ReactNode;
}

export function Tile({ area, note, locked, children }: Props) {
  const name = AREA_NAMES[area];
  const open = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest('a, button, input, label')) return;
    // Somebody marks a number to copy it.
    if (getSelection()?.isCollapsed === false) return;
    event.currentTarget.querySelector<HTMLElement>('.se-corner')?.click();
  };
  return (
    // The keyboard has the link in the corner; the rest of the tile is a larger target for it.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <section
      aria-label={name}
      className={`se-tile se-at-${area} ${locked ? 'off' : ''}`}
      onClick={open}
    >
      <h2>
        {name}
        {note && <span className="se-note">{note}</span>}
      </h2>
      {children}
      {!locked && (
        <Link
          to={to.settings(area)}
          className="t-ib se-corner"
          aria-label={`Open ${name}`}
          title={`Open ${name}`}
        >
          <Icon name="max" />
        </Link>
      )}
    </section>
  );
}

/** Large number with its word: 89 stashes. */
export function Figure({ value, children }: { value: string; children: ReactNode }) {
  return (
    <p className="se-fig">
      <b>{value}</b> <span>{children}</span>
    </p>
  );
}

/** An address or a command: the whole field copies it. */
export function CopyField(props: { text: string; show?: string; what: string }) {
  const { text, show = text, what } = props;
  return (
    <button
      type="button"
      className="se-copy"
      title={`Copy ${what}`}
      aria-label={`Copy ${what}: ${show}`}
      onClick={() => copy(text, what)}
    >
      <span>{show}</span>
      <Icon name="copy" size={14} />
    </button>
  );
}

/** In place of what could not be loaded. Nothing while the first answer is on its way. */
export function Missing({ of }: { of: Pick<Loaded<unknown>, 'data' | 'error' | 'reload'> }) {
  if (of.data !== undefined || !of.error) return null;
  return (
    <div className="se-missing" role="alert">
      <span title={of.error.message}>Could not load</span>
      <button type="button" className="t-btn" onClick={of.reload}>
        Try again
      </button>
    </div>
  );
}

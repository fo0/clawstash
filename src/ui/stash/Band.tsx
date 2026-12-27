import type { StashContext, Tie } from '../../knowledge-types';
import { Link } from '../app/Link';
import { to } from '../app/useRoute';
import { count } from '../shared/count';
import { useSize } from '../shared/useSize';
import { agoText } from '../shared/when';

const MOST = 5;
/** Widths in pixels; a field may be wider or narrower, this is one that still says something. */
const LABEL = 126;
const FIELD = 178;
const GAP = 6;
const MORE = 50;
const NOTE = 116;

/** The one it hangs on first, ended ones last; else in the order of the server, the closest first. */
export function inOrder({ related, belongs }: StashContext): Tie[] {
  const rank = (tie: Tie) => (tie.id === belongs?.id ? 0 : tie.ended ? 2 : 1);
  return [...related].sort((a, b) => rank(a) - rank(b));
}

interface Props {
  /** Null while it loads: the band keeps its place, so the page under it does not jump. */
  context: StashContext | null;
  onMore: () => void;
}

/** What belongs together with this stash and why; the way to it is one click. */
export function Band({ context, onMore }: Props) {
  const [ref, size] = useSize<HTMLElement>();
  const ties = context ? inOrder(context) : [];
  const total = context?.total ?? 0;
  const building = context?.ready === false;
  const fits = (room: number) => Math.floor((room - LABEL + GAP) / (FIELD + GAP));
  const width = (size?.width ?? 0) - (building && total > 0 ? NOTE : 0);
  const all = Math.min(MOST, Math.max(1, fits(width)));
  const shown = total <= all ? ties : ties.slice(0, Math.max(1, Math.min(all, fits(width - MORE))));
  const more = total - shown.length;
  return (
    <nav className="sp-band" aria-label="Belongs together" ref={ref}>
      {size && context && (
        <>
          <span className="sp-band-label" aria-hidden="true">
            Belongs together
          </span>
          {shown.map((tie) => {
            const changed = tie.changed && !tie.ended;
            const why = tie.id === context.belongs?.id ? context.belongs.why : tie.why;
            return (
              <Link
                key={tie.id}
                to={to.stash(tie.id)}
                className={`sp-tie ${changed ? 'hot' : ''} ${tie.ended ? 'dim' : ''}`}
                title={[
                  tie.name,
                  tie.state,
                  changed && `Changed ${agoText(tie.updated)}`,
                  tie.ended && 'Ended',
                ]
                  .filter(Boolean)
                  .join('\n')}
              >
                <b className="t-cut" dir="auto">
                  {tie.sign || tie.name}
                </b>
                <small className="t-cut" dir="auto">
                  {why}
                  {tie.ended && ' · ended'}
                </small>
              </Link>
            );
          })}
          {more > 0 && (
            <button
              type="button"
              className="sp-tie sp-more"
              aria-label={`${count(more)} more that belong together`}
              title="All that belong together"
              onClick={onMore}
            >
              +{count(more)}
            </button>
          )}
          {building && <span className="sp-band-note">Still being built</span>}
          {!building && total === 0 && <span className="sp-band-note">Nothing yet</span>}
        </>
      )}
    </nav>
  );
}

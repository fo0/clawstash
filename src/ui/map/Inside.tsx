import { count, some } from '../shared/count';
import { nameOf, spanOf } from './span';
import type { BarProps } from './view';

/** How many stashes are within the time the map looks at; without a time how many there are. */
export function Inside({ overview, zooms }: BarProps) {
  const { total = 0, ended = 0, ready, window: time } = overview ?? {};
  const inside = time ? time.inside : total - ended;
  const word = <span>{total === 1 ? 'stash' : 'stashes'}</span>;
  if (ready && zooms) {
    return (
      <div className="mp-count mp-inside">
        {/* Runs while the map zooms (`zoom/engine.ts`); said once it is there. */}
        <span aria-hidden="true">
          <b data-t="inside" style={{ minWidth: `${count(total).length}ch` }}>
            {count(inside)}
          </b>{' '}
          <span className="mp-of">of {count(total)}</span> {word}
        </span>
        <p className="t-hide" aria-live="polite">
          {nameOf(spanOf(time ?? null))}: {count(inside)} of {some(total, 'stash', 'stashes')}
        </p>
      </div>
    );
  }
  if (total === 0) return null;
  return (
    <p className="mp-count mp-inside">
      <b>{count(total)}</b> {word}
    </p>
  );
}

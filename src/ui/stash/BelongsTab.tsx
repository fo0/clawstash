import { api } from '../../api';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { to } from '../app/useRoute';
import { ago, full, useMinute } from '../shared/when';
import { inOrder } from './Band';
import { Foot } from './Foot';
import { whyOf } from './ties';
import { fileOf, type TabProps } from './useStash';
import './belongs.css';

/** All that belong together with this stash: the reason, how each stands, what changed. */
export function BelongsTab({ stash, context, route }: TabProps) {
  const phone = useApp().width === 'phone';
  const now = useMinute();
  // The same key as the head of the page, for the reason when it did not load.
  const { error, reload } = useLoad(`stash/${stash.id}/related`, () => api.getRelated(stash.id));
  const ties = context ? inOrder(context) : [];
  const building = context?.ready === false;
  return (
    <div className="sp-page">
      {!context && error && (
        <div className="t-none" role="alert">
          <span>{error.message}</span>
          <button type="button" className="t-btn main" onClick={reload}>
            Try again
          </button>
        </div>
      )}
      {context && ties.length === 0 && (
        <p className="t-none">
          {building ? 'Still being built' : 'Nothing belongs to this stash yet'}
        </p>
      )}
      {ties.length > 0 && (
        <ul className="sd-belongs t-scroll" data-scroll="belongs" aria-label="Belongs together">
          {ties.map((tie) => {
            const changed = tie.changed && !tie.ended;
            return (
              <li key={tie.id}>
                <Link
                  className={`sd-other ${changed ? 'hot' : ''} ${tie.ended ? 'dim' : ''}`}
                  to={to.stash(tie.id)}
                  title={tie.name}
                >
                  <b className="t-cut" dir="auto">
                    {tie.sign || tie.name}
                  </b>
                  <small className="t-cut" dir="auto">
                    {whyOf(tie, context?.belongs)}
                  </small>
                  <span className="sd-says" dir="auto">
                    {tie.state}
                  </span>
                  <em title={full(tie.updated)}>
                    {tie.ended ? 'ended' : `${changed ? 'changed ' : ''}${ago(tie.updated, now)}`}
                  </em>
                </Link>
              </li>
            );
          })}
          {building && <li className="sd-building">Still being built</li>}
        </ul>
      )}
      <Foot pages={null} phone={phone} id={stash.id} front={fileOf(stash, route)}>
        {null}
      </Foot>
    </div>
  );
}

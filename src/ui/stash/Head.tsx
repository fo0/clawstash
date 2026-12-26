import type { StashContext } from '../../knowledge-types';
import type { Stash, StashFile } from '../../types';
import { fileDataSize } from '../../utils/binary';
import { formatBytes, pluralize } from '../../utils/format';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { back, to } from '../app/useRoute';
import { copy } from '../shared/copy';
import { Icon } from '../shared/icons';
import { ago, full, useMinute } from '../shared/when';
import { CopyMenu } from './CopyMenu';
import { EditLink } from './EditLink';
import { MoreMenu } from './MoreMenu';
import { splitName, successorOf } from './name';
import { titleOf } from './useStash';

interface Props {
  stash: Stash;
  context: StashContext | null;
  /** The file the reader has in front. */
  file: StashFile | undefined;
}

/** What it is, what is true now, and what one does with it: one line. */
export function Head({ stash, context, file }: Props) {
  const { width, favorites, toggleFavorite } = useApp();
  useMinute();
  const { id, updated_at: updated, files } = stash;
  const title = titleOf(stash);
  const { lead, rest } = splitName(title);
  const starred = favorites.has(id);
  const says = stash.state?.trim() || stash.description.trim();
  const next = successorOf(context);
  const size = formatBytes(files.reduce((sum, it) => sum + fileDataSize(it), 0));
  const facts = `v${stash.version}, ${full(updated)}\n${pluralize(files.length, 'file')}, ${size}`;

  return (
    <div className="sp-head">
      <button type="button" className="t-ib" aria-label="Back" title="Back (Esc)" onClick={back}>
        <Icon name="back" size={16} />
      </button>
      <button
        type="button"
        className="sp-name"
        title={`${title}\nClick to copy the name`}
        onClick={() => copy(title, 'name')}
      >
        <b dir="auto">{lead}</b>
        {rest && ' '}
        {rest && <span dir="auto">{rest}</span>}
      </button>
      <button
        type="button"
        className={starred ? 't-ib on' : 't-ib'}
        aria-label="Favorite"
        aria-pressed={starred}
        title={starred ? 'Remove from favorites (f)' : 'Add to favorites (f)'}
        onClick={() => toggleFavorite(id)}
      >
        <Icon name={starred ? 'star-on' : 'star'} size={17} />
      </button>
      {next ? (
        <Link className="sp-badge" to={to.stash(next.id)} title={next.name}>
          Replaced by <bdi>{next.sign}</bdi>
        </Link>
      ) : (
        stash.archived && <span className="sp-badge">Archived</span>
      )}
      <span className="sp-says t-cut" dir="auto" title={says}>
        {says}
      </span>
      {width !== 'phone' && (
        <>
          <span className="t-quiet sp-age" title={facts}>
            {ago(updated)}
            {ago(updated) !== 'now' && ' ago'}
          </span>
          <EditLink id={id} title="Edit (e)" />
          <CopyMenu stash={stash} file={file} />
        </>
      )}
      <MoreMenu stash={stash} file={file} />
    </div>
  );
}

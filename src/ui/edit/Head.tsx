import type { Stash, StashFile } from '../../types';
import { useApp } from '../app/store';
import { back } from '../app/useRoute';
import { Icon } from '../shared/icons';
import { Menu } from '../shared/Menu';
import { ago, full, useMinute } from '../shared/when';
import { CopyItems, CopyMenu } from '../stash/CopyMenu';
import { splitName } from '../stash/name';
import { MAX_NAME, type Row } from './form';
import type { Editor } from './useEditor';

/** What "Copy" takes: the text as it is typed now. */
function asTyped(base: Stash, rows: readonly Row[]): Stash {
  const files = rows.map((row, i): StashFile => {
    const { filename, content, language, attachment, encoding } = row;
    return {
      ...{ filename, content, language, attachment, encoding },
      ...{ id: String(row.id), stash_id: base.id, sort_order: i, updated_at: '' },
    };
  });
  return { ...base, files };
}

/** The line every stash page has; the name of a new stash is written here. */
export function Head({ editor }: { editor: Editor }) {
  const { base, form, name, draftAt, front } = editor;
  const { width, favorites, toggleFavorite } = useApp();
  useMinute();
  const arrow = (
    <button type="button" className="t-ib" aria-label="Back" title="Back" onClick={back}>
      <Icon name="back" size={16} />
    </button>
  );
  const written = draftAt ? new Date(draftAt).toISOString() : '';
  const age = written && ago(written);
  const draft = written && (
    <span className="ed-draft" title={full(written)}>
      Draft · {age === 'now' ? age : `${age} ago`}
    </span>
  );
  if (!base) {
    return (
      <div className="ed-head">
        {arrow}
        <input
          className="ed-name"
          dir="auto"
          aria-label="Name"
          placeholder={name || 'Name'}
          maxLength={MAX_NAME}
          value={form.name}
          onChange={(event) => editor.setName(event.target.value)}
        />
        {draft}
      </div>
    );
  }
  const title = form.name || form.files[0]?.filename || 'Untitled';
  const { lead, rest } = splitName(title);
  const starred = favorites.has(base.id);
  const stash = asTyped(base, form.files);
  const file = stash.files.find((it) => it.id === String(front));
  return (
    <div className="ed-head">
      {arrow}
      <span className="ed-title" title={title}>
        <b dir="auto">{lead}</b>
        {rest && <span dir="auto">{` ${rest}`}</span>}
      </span>
      <button
        type="button"
        className={starred ? 't-ib on' : 't-ib'}
        aria-label="Favorite"
        aria-pressed={starred}
        title={starred ? 'Remove from favorites' : 'Add to favorites'}
        onClick={() => toggleFavorite(base.id)}
      >
        <Icon name={starred ? 'star-on' : 'star'} size={17} />
      </button>
      <span className="ed-says t-cut" dir="auto" title={form.description}>
        {form.description}
      </span>
      {draft}
      {width === 'phone' ? (
        <Menu
          label="More"
          side="right"
          button={(props) => (
            <button {...props} className="t-ib">
              <Icon name="dots" />
            </button>
          )}
        >
          <CopyItems stash={stash} file={file} />
        </Menu>
      ) : (
        <CopyMenu stash={stash} file={file} />
      )}
    </div>
  );
}

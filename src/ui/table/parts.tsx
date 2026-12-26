import type { StashRow } from '../../types';
import { draftKey, loadDraft } from '../../utils/editor-draft';
import { to } from '../app/route';
import { Values } from '../shared/Values';

/** What one row of the table and one of the phone have in common. */
export interface RowProps {
  row: StashRow;
  /** The one Tab leads to. */
  tab: boolean;
  favorite: boolean;
  /** A text that was not saved lies in this browser. */
  unsaved: boolean;
  now: number;
}

const VALUES = 3;

/** Opens where it changed, else at the beginning. */
export const pageOf = ({ id, change }: StashRow) =>
  to.stash(id, change?.file ? { file: change.file, line: change.line ?? 0 } : {});

export const nameTip = ({ name, tags }: StashRow): string =>
  tags.length ? `${name}\n${tags.join(', ')}` : name;

export const saysOf = ({ state, description }: StashRow): string => state || description;

export const saysTip = (row: StashRow): string =>
  row.state && row.state_by === 'page' ? `${row.state}\nFirst sentence of the page` : saysOf(row);

/** Nobody has said how it stands, and nothing changed: the text steps back. */
export const isQuiet = ({ state_by, change }: StashRow): boolean => state_by !== 'agent' && !change;

/** How it stands: what changed since the last visit, else the sentence. */
export function Says({ row }: { row: StashRow }) {
  const { change } = row;
  if (change?.values.length) {
    const more = change.values.length + change.more - VALUES;
    return (
      <>
        <Values values={change.values.slice(0, VALUES)} />
        {more > 0 && <span className="t-quiet"> +{more}</span>}
      </>
    );
  }
  return (
    <>
      {change?.kind === 'new' && (
        // The gap goes by the direction of the sentence, the word by its own.
        <span className="tb-fresh">
          <bdi>New</bdi>
        </span>
      )}
      {saysOf(row)}
    </>
  );
}

/** "unsaved", "archived", "ended": quiet words behind the name. */
export function Marks({ row, unsaved }: Pick<RowProps, 'row' | 'unsaved'>) {
  const word = row.archived ? 'archived' : row.ended ? 'ended' : '';
  return (
    <>
      {word && <em className="tb-mark">{word}</em>}
      {unsaved && <em className="tb-mark tb-unsaved">unsaved</em>}
    </>
  );
}

/** Stashes with a text that was not saved. */
export function unsavedIds(): ReadonlySet<string> {
  const start = draftKey('');
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(start));
    const kept = keys.map((key) => key.slice(start.length)).filter((key) => key && loadDraft(key));
    // A stash may have several drafts: `<id>`, `<id>#2` and on.
    return new Set(kept.map((key) => key.replace(/#\d+$/, '')));
  } catch {
    return new Set();
  }
}

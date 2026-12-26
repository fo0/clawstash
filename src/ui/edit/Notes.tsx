import type { ReactNode } from 'react';
import { Icon } from '../shared/icons';
import { ago, full, useMinute } from '../shared/when';
import type { Editor } from './useEditor';

function Note({
  title,
  children,
  lines,
}: {
  title?: string;
  children?: ReactNode;
  lines: ReactNode;
}) {
  return (
    <div className="ed-note" title={title}>
      <span>{lines}</span>
      {children && <span className="t-acts">{children}</span>}
    </div>
  );
}

const when = (time: string) => (ago(time) === 'now' ? 'just now' : `${ago(time)} ago`);

interface Props {
  editor: Editor;
  /** The name of a file is being written: what is wrong with it stands there. */
  naming: boolean;
  onSee: () => void;
}

/** What needs a decision before one goes on, above every tab; it stays until it is made. */
export function Notes({ editor, naming, onSee }: Props) {
  const { base, offer, theirs, gone, notes, problem } = editor;
  useMinute();
  const draftTime = offer ? new Date(offer.draft.savedAt).toISOString() : '';
  const older = offer && base && offer.draft.baseVersion !== base.version;
  return (
    <div role="status" className="ed-notes">
      {theirs && (
        <Note
          title={full(theirs.updated_at)}
          lines={
            <>
              <b>
                {theirs.version > (base?.version ?? 0)
                  ? `v${theirs.version} was saved meanwhile`
                  : 'The notes beside the text were changed meanwhile'}
              </b>{' '}
              <small>{when(theirs.updated_at)}</small>
            </>
          }
        >
          <button type="button" className="t-btn ghost" onClick={onSee}>
            Show changes
          </button>
          <button
            type="button"
            className="t-btn"
            title="Drops what you typed; Undo brings it back"
            onClick={editor.takeTheirs}
          >
            Take theirs
          </button>
          <button
            type="button"
            className="t-btn"
            title="Puts your changes on top. Where both changed the same lines, yours stay"
            onClick={editor.keepMine}
          >
            Keep mine
          </button>
        </Note>
      )}
      {gone && (
        <Note lines={<b>This stash was deleted meanwhile</b>}>
          <button type="button" className="t-btn" onClick={editor.asNew}>
            Go on as a new stash
          </button>
        </Note>
      )}
      {offer && (
        <Note
          title={full(draftTime)}
          lines={
            <>
              <b>Unsaved draft</b> <small>{when(draftTime)}</small>
              {older && offer.draft.baseVersion !== undefined && (
                <small>
                  , written on v{offer.draft.baseVersion}, now v{base.version}
                </small>
              )}
            </>
          }
        >
          <button type="button" className="t-btn ghost" onClick={() => editor.discard(offer)}>
            Discard
          </button>
          <button type="button" className="t-btn" onClick={() => void editor.restore(offer)}>
            Restore
          </button>
        </Note>
      )}
      {problem && !naming && <Note lines={<b dir="auto">{problem}</b>} />}
      {notes.length > 0 && (
        <Note
          lines={notes.map((note) => (
            <p key={note} dir="auto">
              {note}
            </p>
          ))}
        >
          <button
            type="button"
            className="t-ib"
            aria-label="Close"
            title="Close"
            onClick={() => editor.setNotes([])}
          >
            <Icon name="x" />
          </button>
        </Note>
      )}
    </div>
  );
}

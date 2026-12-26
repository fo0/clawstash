import { Sure } from '../shared/Sure';
import type { Editor } from './useEditor';

interface Props {
  editor: Editor;
  /** What changed, in words. */
  words: readonly string[];
  /** Names of the files that changed. */
  files: readonly string[];
  onSave: () => void;
}

const FEW = 3;

export function SaveBar({ editor, words, files, onSave }: Props) {
  const { base, dirty, version, busy, ready, theirs, gone, cancel, name } = editor;
  const more = words.length - FEW;
  const told = words.slice(0, FEW).join(', ') + (more > 0 ? ` and ${more} more` : '');
  const label = !base ? 'Create' : version ? `Save v${version}` : 'Save';
  const why = theirs
    ? 'Decide above whose text goes on'
    : gone
      ? 'The stash is gone: see above'
      : !base
        ? name && `As "${name}" (Ctrl+S)`
        : version
          ? 'Ctrl+S'
          : dirty
            ? 'Writes no new version (Ctrl+S)'
            : 'Nothing changed';
  return (
    <footer className="ed-bar">
      <span className="t-cut" dir="auto" title={[told, ...files].join('\n')} role="status">
        {base ? told : ''}
      </span>
      {dirty ? (
        <Sure className="t-btn ghost" asking="Click again to discard" onSure={cancel}>
          Cancel
        </Sure>
      ) : (
        <button type="button" className="t-btn ghost" onClick={cancel}>
          Cancel
        </button>
      )}
      <button
        type="button"
        className="t-btn main"
        disabled={!ready}
        title={why || undefined}
        onClick={onSave}
      >
        {busy ? 'Saving…' : label}
      </button>
    </footer>
  );
}

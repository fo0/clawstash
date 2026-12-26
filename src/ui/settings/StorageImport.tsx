import { useRef, useState } from 'react';
import { api } from '../../api';
import type { ImportResult, Stats } from '../../types';
import { formatBytes } from '../../utils/format';
import { refresh } from '../app/useLoad';
import { cell, job, reason } from './cell';
import { some } from '../shared/count';
import { importedLines } from './storageWords';
import { ExportButton } from './ExportButton';

/** Mirror of the server's `MAX_IMPORT_SIZE`. */
const MAX_BYTES = 100 * 1024 * 1024;

/** How the last import went; stays while the reader looks at something else. */
const outcome = cell<{ result?: ImportResult; error?: string }>({});

const importing = job(async (file: File) => {
  outcome.set({});
  try {
    outcome.set({ result: await api.importData(file) });
    // Every other answer is of the store that was replaced.
    refresh();
  } catch (error) {
    outcome.set({ error: reason(error) });
  }
});

const faultOf = (file: File) => {
  if (!/\.zip$/i.test(file.name)) return 'Not a ZIP file';
  if (file.size > MAX_BYTES) return `Larger than ${formatBytes(MAX_BYTES)}`;
  return file.size ? '' : 'The file is empty';
};

/**
 * Export, and import in two steps: choose a file, see what it replaces, then
 * replace. There is no way back, so the export is offered right there.
 */
export function StorageImport({ stats }: { stats: Stats }) {
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const busy = importing.useBusy();
  const { result, error } = outcome.use();
  const lines = result && importedLines(result);
  const fault = file ? faultOf(file) : '';

  const close = () => {
    setFile(null);
    button.current?.focus();
  };
  const replace = async () => {
    if (!file || fault) return;
    await importing.start(file);
    close();
  };
  return (
    <>
      <div className="se-acts">
        <ExportButton>Export</ExportButton>
        <button
          ref={button}
          type="button"
          className="t-btn"
          title="Replaces everything here with the content of an export"
          aria-disabled={busy}
          onClick={() => !busy && input.current?.click()}
        >
          Import
        </button>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          className="t-hide"
          tabIndex={-1}
          aria-label="Export to import"
          onChange={(event) => {
            const [chosen] = event.target.files ?? [];
            // The same file can be chosen again.
            event.target.value = '';
            if (!chosen) return;
            outcome.set({});
            setFile(chosen);
          }}
        />
      </div>
      {file && (
        <div className="se-form se-box" role="group" aria-label="Import">
          <p className="se-file">
            <b title={file.name}>{file.name}</b> <span>{formatBytes(file.size)}</span>
          </p>
          <p role="alert" className={fault ? 'se-fault' : undefined}>
            {fault ||
              `Replaces all ${some(stats.totalStashes, 'stash', 'stashes')} with their versions and the activity. There is no undo.`}
          </p>
          <div className="t-foot">
            {!fault && <ExportButton>Export first</ExportButton>}
            <button type="button" className="t-btn t-end" disabled={busy} onClick={close}>
              Cancel
            </button>
            {!fault && (
              <button
                type="button"
                className="t-btn main"
                aria-disabled={busy}
                onClick={() => void replace()}
              >
                {busy ? 'Replacing' : 'Replace all'}
              </button>
            )}
          </div>
        </div>
      )}
      {!file && busy && <p role="status">Replacing</p>}
      {lines && (
        <div role="status" className="se-result">
          <p>
            <b>Imported</b> {lines.done}
          </p>
          {lines.left && <p className="se-hint">{lines.left}</p>}
        </div>
      )}
      {error && (
        <p role="alert" className="se-fault">
          {error}
        </p>
      )}
    </>
  );
}

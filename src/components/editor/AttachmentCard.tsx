import type { FileEncoding } from '../../types';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { DownloadIcon } from '../shared/icons';

interface Props {
  /** Id of the region, so the row's collapse toggle can point at it. */
  id: string;
  file: { filename: string; content: string; encoding: FileEncoding };
  /** The row's name for accessible labels ("logo.png", or "file 3" while unnamed). */
  label: string;
  /** True while another pick is being read. */
  disabled?: boolean;
  onReplace: () => void;
}

/**
 * Body of a base64 file row in the editor. Base64 text is not something anyone
 * edits by hand, so the row shows the decoded size and offers what one does
 * with a binary file instead: swap it for another one, or save it. The
 * filename stays editable in the row header; Remove stays there too.
 */
export default function AttachmentCard({ id, file, label, disabled, onReplace }: Props) {
  const size = formatBytes(fileDataSize(file));
  return (
    <div className="editor-attachment-card" id={id} role="group" aria-label={`${label} (binary)`}>
      <svg
        className="editor-attachment-icon"
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="currentColor"
      >
        <path d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z" />
      </svg>
      <span className="editor-attachment-meta">
        Binary · <span className="editor-attachment-size">{size}</span>
      </span>
      <span className="editor-attachment-actions">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onReplace}
          disabled={disabled}
          title={`Replace the content of ${label} with another file — the name stays`}
          aria-label={`Replace file ${label}`}
        >
          Replace file…
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => downloadStashFile({ ...file, filename: file.filename.trim() })}
          // An unnamed row would save as an empty filename.
          disabled={!file.filename.trim()}
          title={`Download ${label}`}
          aria-label={`Download ${label}`}
        >
          <DownloadIcon size={12} /> Download
        </button>
      </span>
    </div>
  );
}

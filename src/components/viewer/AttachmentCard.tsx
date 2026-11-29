import type { StashFile } from '../../types';
import { attachmentTypeHint } from '../../utils/attachment';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { DownloadIcon } from '../shared/icons';

/**
 * Shown in place of an attachment's content in the viewer: the file as a
 * file — icon, name, size, type — with one Download. Deliberately smaller
 * than a code or Markdown block, so an attachment reads as "a file you can
 * take", not as content cut short.
 */
export default function AttachmentCard({ file }: { file: StashFile }) {
  const size = formatBytes(fileDataSize(file));
  const hint = attachmentTypeHint(file);
  return (
    <div className="attachment-card" data-testid="attachment-card">
      <span className="attachment-card-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z" />
        </svg>
      </span>
      <span className="attachment-card-text">
        <span className="attachment-card-name" title={file.filename}>
          {file.filename}
        </span>
        <span className="attachment-card-meta">
          {size} · {hint}
        </span>
      </span>
      <button
        type="button"
        className="btn btn-sm btn-secondary attachment-card-download"
        onClick={() => downloadStashFile(file)}
        title={`Download ${file.filename} (${size})`}
        aria-label={`Download ${file.filename}`}
      >
        <DownloadIcon />
        Download
      </button>
    </div>
  );
}

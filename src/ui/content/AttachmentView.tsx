import { useMemo } from 'react';
import { DownloadIcon } from '../../components/shared/icons';
import { attachmentTypeHint } from '../../utils/attachment';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import type { ContentFile } from './kind';

/** A file to take, not to read: name, size, type. Its content is never drawn. */
export function AttachmentView({ file }: { file: ContentFile }) {
  const size = useMemo(() => formatBytes(fileDataSize(file)), [file]);
  return (
    <div className="in-bin">
      <span className="in-name">
        <b title={file.filename}>{file.filename}</b>
        <small>
          {size} · {attachmentTypeHint(file)}
        </small>
      </span>
      <button
        type="button"
        className="in-get"
        onClick={() => downloadStashFile(file)}
        aria-label={`Download ${file.filename}`}
        title="Download"
      >
        <DownloadIcon size={16} />
      </button>
    </div>
  );
}

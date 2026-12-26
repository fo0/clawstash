import type { StashVersion } from '../types';
import { fileDataSize } from '../utils/binary';
import { formatBytes } from '../utils/format';

/**
 * A version file as the server sends it. `attachment` / `encoding` (#802) are
 * optional: a server older than the feature omits them, and absent means a
 * plain `utf8` text file.
 */
export type VersionFile = StashVersion['files'][number];

/** How a binary (base64) file changed. */
export interface FileDiff {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'unchanged';
  /** The decoded sizes; `null` for the side the file does not exist on. */
  binary: { oldSize: number | null; newSize: number | null };
}

/**
 * Diff of a file that is binary on at least one side. Sizes only — a line
 * diff of base64 would be noise. A text↔binary switch counts as modified.
 */
export function diffBinaryFile(
  filename: string,
  oldFile: VersionFile | undefined,
  newFile: VersionFile | undefined,
): FileDiff {
  const status: FileDiff['status'] = !oldFile
    ? 'added'
    : !newFile
      ? 'removed'
      : oldFile.content === newFile.content && oldFile.encoding === newFile.encoding
        ? 'unchanged'
        : 'modified';
  return {
    filename,
    status,
    binary: {
      oldSize: oldFile ? fileDataSize(oldFile) : null,
      newSize: newFile ? fileDataSize(newFile) : null,
    },
  };
}

/**
 * The one line a binary file gets instead of a line diff: its size, or the
 * size on both sides for a change.
 */
export function describeBinaryChange(fd: FileDiff): string {
  const { oldSize, newSize } = fd.binary;
  if (fd.status === 'modified') {
    return `Binary file changed (old ${formatBytes(oldSize ?? 0)} → new ${formatBytes(newSize ?? 0)})`;
  }
  return `Binary file (${formatBytes((fd.status === 'removed' ? oldSize : newSize) ?? 0)})`;
}

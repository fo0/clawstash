import type { Stash, StashFile } from '../../types';
import { isBinaryFile } from '../../utils/attachment';
import { buildAllFilesText, bundleFilename } from '../../utils/stash-bundle';
import { downloadTextFile } from '../../utils/download';
import { buildCurlCommand, buildStashUrl } from '../../utils/stash-url';
import { copy } from '../settings/copy';
import { titleOf } from './useStash';

/** What can be taken out of a stash, each thing with the words that name it. */

export const rawPath = (id: string, filename: string): string =>
  `/api/stashes/${id}/files/${encodeURIComponent(filename)}/raw`;

export const copyFile = (file: StashFile): void => copy(file.content, file.filename);

export const copyAll = (stash: Stash): void =>
  copy(buildAllFilesText(stash.files), `all ${stash.files.length} files`);

export const downloadAll = (stash: Stash): void =>
  downloadTextFile(bundleFilename(stash), buildAllFilesText(stash.files));

export const copyLink = ({ id }: Stash): void => copy(buildStashUrl(location.origin, id), 'link');

export const copyRaw = ({ id }: Stash, file: StashFile): void =>
  copy(location.origin + rawPath(id, file.filename), 'raw link');

export const copyCurl = ({ id }: Stash): void =>
  copy(buildCurlCommand(location.origin, `/api/stashes/${id}`), 'cURL command');

/** One sentence an agent can work with. */
export const copyForAgent = (stash: Stash): void =>
  copy(
    `Read the stash "${titleOf(stash)}" with read_stash, id ${stash.id}.`,
    'the line for an agent',
  );

/** The file the Copy button takes: the one the reader has in front, unless it is no text. */
export const copyable = (file: StashFile | undefined): StashFile | undefined =>
  file && !isBinaryFile(file) ? file : undefined;

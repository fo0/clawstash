import type { StashFile } from '../../types';
import { kindOf, languageOf } from '../content/kind';
import type { PageView } from './useStash';

/**
 * How the files of a stash share its page. Texts flow one behind the other
 * through the columns; a report and a drawing get a sheet of their own, wide
 * enough to be read; a very long file scrolls on a page of its own.
 */
export type PartKind = 'flow' | 'html' | 'draw' | 'long';
export interface Part {
  kind: PartKind;
  files: StashFile[];
}

/** Longest text that is laid out in columns, in characters and in lines. */
export const FLOW_CHARS = 120_000;
export const FLOW_LINES = 2_000;

/** Counts up to `most` line breaks, so a file of 10 MB costs no more than its start. */
function linesOf(text: string, most: number): number {
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0 && count <= most; at = text.indexOf('\n', at + 1)) {
    count++;
  }
  return count;
}

export function partsOf(files: readonly StashFile[]): Part[] {
  const parts: Part[] = [];
  let chars = 0;
  let lines = 0;
  for (const file of files) {
    const kind = kindOf(file, languageOf(file));
    const empty = !file.content.trim();
    if (!empty && (kind === 'html' || kind === 'mermaid')) {
      parts.push({ kind: kind === 'html' ? 'html' : 'draw', files: [file] });
      continue;
    }
    if (kind !== 'attachment') {
      const more = linesOf(file.content, FLOW_LINES);
      // All texts together: forty long files cost as much as one very long one.
      if (chars + file.content.length > FLOW_CHARS || lines + more > FLOW_LINES) {
        parts.push({ kind: 'long', files: [file] });
        continue;
      }
      chars += file.content.length;
      lines += more;
    }
    const last = parts[parts.length - 1];
    if (last?.kind === 'flow') last.files.push(file);
    else parts.push({ kind: 'flow', files: [file] });
  }
  return parts;
}

/**
 * How wide the one file is that scrolls (`page.css`): `edge` a report up to the
 * edges of the sheet, `whole` the width there is, `wide` a text that is read,
 * `sheet` and `text` the narrow column of Single.
 */
export type Fit = 'edge' | 'whole' | 'wide' | 'sheet' | 'text';

export function fitOf(file: StashFile, view: PageView): Fit {
  const kind = kindOf(file, languageOf(file));
  const drawn = !!file.content.trim() && (kind === 'html' || kind === 'mermaid');
  if (view === 'single') return drawn ? 'sheet' : 'text';
  // Split keeps its margins when it has to scroll: the window is as high as with pages, or it would flip.
  if (drawn && kind === 'html') return view === 'split' ? 'whole' : 'edge';
  const read = kind === 'markdown' || kind === 'attachment';
  return read && view !== 'full' ? 'wide' : 'whole';
}

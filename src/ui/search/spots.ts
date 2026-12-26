import type { StashFile } from '../../types';
import { isAttachmentFile } from '../../utils/attachment';
import { plain, reach } from './passage';
import { patternIn } from '../shared/words';

/** A line of a file, counted from 1; 0 is the file as a whole. */
export interface Spot {
  file: string;
  line: number;
}
export interface Place extends Spot {
  /** Where the word stands in the file. Absent: the line was named by the server. */
  at?: number;
}

export const isSame = (a: Spot | null | undefined, b: Spot | null | undefined): boolean =>
  !!a && !!b && a.file === b.file && a.line === b.line;

type Text = Pick<StashFile, 'filename' | 'content'> &
  Partial<Pick<StashFile, 'attachment' | 'encoding'>>;

/**
 * Every line of a stash that holds a word of the search, in the order of its
 * files. The search itself names three at most; `known` are those, which stay
 * places also where the server is broader (a word of the heading above).
 */
export function findPlaces(
  files: readonly Text[],
  query: string,
  known: readonly Spot[] = [],
): Place[] {
  return files.flatMap((file) => {
    const places: Place[] = [];
    const { filename, content } = file;
    const pattern = isAttachmentFile(file) ? undefined : patternIn(content, query);
    if (pattern) {
      let line = 1;
      let end = content.indexOf('\n');
      let last = 0;
      for (const { index } of content.matchAll(pattern)) {
        while (end >= 0 && end < index) {
          line++;
          end = content.indexOf('\n', end + 1);
        }
        if (line !== last) places.push({ file: filename, line, at: index });
        last = line;
      }
    }
    const lines = new Set(places.map(({ line }) => line));
    const more = known.filter((it) => it.file === filename && it.line > 0 && !lines.has(it.line));
    if (more.length === 0) return places;
    const once = new Map(more.map(({ line }) => [line, { file: filename, line }]));
    return [...places, ...once.values()].sort((a, b) => a.line - b.line);
  });
}

/** Where line `line` starts, or the end of the text. */
function startOf(content: string, line: number): number {
  let at = 0;
  for (let n = 1; n < line; n++) {
    const next = content.indexOf('\n', at);
    if (next < 0) return content.length;
    at = next + 1;
  }
  return at;
}

/** A line may be megabytes long: only this much around the word is read. */
const AROUND = 400;

export function passageOf(files: readonly Text[], place: Place, query: string): string {
  const content = files.find(({ filename }) => filename === place.file)?.content ?? '';
  const at = place.at ?? startOf(content, place.line);
  const before = content.lastIndexOf('\n', at - 1) + 1;
  const start = at === 0 ? 0 : Math.max(before, at - AROUND);
  const next = content.indexOf('\n', at);
  const end = Math.min(next < 0 ? content.length : next, at + AROUND);
  return reach(plain(content.slice(start, end), place.file), query);
}

/** The places shown under a hit: some around the current one, or all. */
export function around<T>(places: readonly T[], at: number, most: number): readonly T[] {
  if (places.length <= most) return places;
  const from = Math.max(0, Math.min(at - (most >> 1), places.length - most));
  return places.slice(from, from + most);
}

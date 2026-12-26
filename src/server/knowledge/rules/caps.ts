/**
 * Raise when an extraction or tie rule changes: every stash whose index was
 * written with another number is read again in the background.
 */
export const RULES = 1;

/** How much of a stash the rules read. Characters, unless the name says otherwise. */
export const CAPS = {
  /** Text whose words count, per file and per stash. */
  wordsPerFile: 200_000,
  wordsPerStash: 400_000,
  /** HTML read for that text: pages often start with long styles. */
  htmlPerFile: 400_000,
  /** Most frequent words of a stash that can become its index words. */
  terms: 300,
  addresses: 60,
  /** Text read for table rows, per file. */
  tableText: 1_000_000,
  /** Read by one rule from all files of a stash, whatever comes out of it. */
  readPerStash: 2_000_000,
  rowsPerFile: 400,
  rowsPerStash: 1_000,
  cellsPerRow: 12,
  cell: 300,
  keysPerCell: 6,
  /** Text searched for the first sentence, per file. */
  sentenceText: 20_000,
  sentence: 300,
  /** Compared for changed values. */
  changedFiles: 20,
  changedText: 200_000,
  /** Over all files, so that no stash holds up a request. */
  changedLines: 20_000,
  changedLine: 400,
  changedValue: 40,
  changedLabel: 48,
} as const;

/** What the rules need of a stored file. */
export interface RuleFile {
  filename: string;
  content: string;
  language?: string;
  encoding?: string;
  attachment?: boolean;
}

/** Attachments are kept, not read. */
export function isReadable(file: RuleFile): boolean {
  return file.encoding !== 'base64' && !file.attachment;
}

/** The first `max` characters, never half of a surrogate pair. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

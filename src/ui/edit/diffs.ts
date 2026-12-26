import { pluralize } from '../../utils/format';
import { withPlainEnds } from '../shared/lines';
import { fieldsChanged, sameFile, type Field, type Form, type Row } from './form';
import { blocksOf, countOf, linesChanged, linesOf, type Block, type Count } from '../diff/blocks';

/** One file on both sides. */
export interface FileDiff {
  /** Of the row; for a deleted file that of the stored one. */
  id: number;
  name: string;
  /** Its name before, when that was another one. */
  was: string;
  kind: 'new' | 'gone' | 'changed' | 'same';
  old: Row | undefined;
  now: Row | undefined;
  /** The lines the blocks count in. */
  before: string[];
  after: string[];
  blocks: Block[];
  count: Count;
}

const isText = (row: Row | undefined) => row?.encoding !== 'base64';
const NONE: Count = { plus: 0, less: 0 };

/** Lines as the field shows them; other line ends alone are no other lines. */
const shown = (row: Row | undefined) => withPlainEnds(row?.content ?? '');
/** The empty line behind the last break is a place for the caret, no line of a new file. */
const whole = (row: Row | undefined) => linesOf(shown(row).replace(/\n$/, ''));

function diffOf(old: Row | undefined, now: Row | undefined): FileDiff {
  const row = (now ?? old)!;
  const lines = isText(old) && isText(now) && old?.content !== now?.content;
  const [before, after] =
    old && now ? [linesOf(shown(old)), linesOf(shown(now))] : [whole(old), whole(now)];
  const blocks = lines ? blocksOf(before, after) : [];
  return {
    id: row.id,
    name: row.filename.trim(),
    was: old && now && old.filename !== now.filename.trim() ? old.filename : '',
    kind: !old ? 'new' : !now ? 'gone' : sameFile(old, now) ? 'same' : 'changed',
    old,
    now,
    before,
    after,
    blocks,
    count: lines ? countOf(blocks) : NONE,
  };
}

// Rows are never changed in place, so a file nobody typed in is compared once.
const known = new WeakMap<Row, FileDiff>();

export function diffFiles(form: Form, start: Form): FileDiff[] {
  const kept = form.files.map((now) => {
    const old = now.was ? start.files.find((row) => row.was === now.was) : undefined;
    const before = known.get(now);
    if (before && before.old === old) return before;
    const diff = diffOf(old, now);
    known.set(now, diff);
    return diff;
  });
  const gone = start.files.filter((old) => !form.files.some((row) => row.was === old.was));
  return [...kept, ...gone.map((old) => diffOf(old, undefined))];
}

export const LABELS: Record<Exclude<Field, 'files'>, string> = {
  name: 'Name',
  description: 'Description',
  state: 'How it stands',
  tags: 'Tags',
  metadata: 'Metadata',
  links: 'Links',
};

/** What changed in words: "2 lines changed", "How it stands". */
export function wordsFor(form: Form, start: Form, diffs: readonly FileDiff[]): string[] {
  const fields = fieldsChanged(form, start);
  const words: string[] = [];
  if (fields.includes('files')) {
    const changed = diffs.filter((it) => it.kind === 'changed');
    const lines = changed.reduce((sum, it) => sum + linesChanged(it.blocks), 0);
    if (lines > 0) words.push(`${pluralize(lines, 'line')} changed`);
    for (const { name, was, kind } of diffs) {
      if (kind === 'new' && name) words.push(`${name} added`);
      if (kind === 'gone') words.push(`${name} deleted`);
      if (was) words.push(`${was} renamed`);
    }
    if (words.length === 0)
      words.push(changed.length > 0 ? changed[0]!.name : 'Order of the files');
  }
  return [...words, ...fields.flatMap((field) => (field === 'files' ? [] : LABELS[field]))];
}

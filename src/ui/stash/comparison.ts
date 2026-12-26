import {
  describeBinaryChange,
  diffBinaryFile,
  type VersionFile,
} from '../../components/version-diff-utils';
import type { Stash, StashVersion } from '../../types';
import { kindOf, languageOf } from '../content/kind';
import { blocksOf, countOf, linesOf, type Block, type Count } from '../diff/blocks';

/** What differs between two versions of a stash, without a browser. */

export interface FieldChange {
  label: string;
  old: string;
  now: string;
}
export interface FileChange {
  name: string;
  /** Its name before, when that was another one. */
  was: string;
  kind: 'new' | 'gone' | 'changed';
  /** In a few words what the lines do not say: "new", "was notes.md", "language yaml". */
  facts: string[];
  /** Both texts in lines, without the break at the end. */
  before: string[];
  after: string[];
  blocks: Block[];
  count: Count;
  /** A file that is no text: its sizes instead of lines. */
  binary: string;
  /** Markdown: the change can be shown inside the finished page. */
  page: boolean;
  /** A side that does not end in a line break, for the copied diff. */
  open: { old: boolean; now: boolean };
}
export interface Comparison {
  fields: FieldChange[];
  files: FileChange[];
}
export interface Pair {
  old?: VersionFile;
  now?: VersionFile;
}

/** Longer lists of old and new names are not searched for renamed files. */
const MOST_PAIRS = 400;
/** Longer texts count as the same file only when they are equal. */
const MOST_LINES = 5000;
const NONE: Count = { plus: 0, less: 0 };

/** The stash as it is now, in the shape of a version. */
export const versionOf = (stash: Stash): StashVersion => ({
  id: stash.id,
  stash_id: stash.id,
  name: stash.name,
  description: stash.description,
  tags: stash.tags,
  metadata: stash.metadata,
  version: stash.version,
  created_by: '',
  created_at: stash.updated_at,
  files: stash.files,
});

/** What the first version is compared with. */
export const NOTHING: StashVersion = {
  id: '',
  stash_id: '',
  name: '',
  description: '',
  tags: [],
  metadata: {},
  version: 0,
  created_by: '',
  created_at: '',
  files: [],
};

const isText = (file: VersionFile | undefined) => file?.encoding !== 'base64';
const isPage = (file: VersionFile) => kindOf(file, languageOf(file)) === 'markdown';

/** How much of two texts is the same, 0 to 1, by whole lines wherever they stand. */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  const [one, two] = [linesOf(a), linesOf(b)].map((all) => all.filter((line) => line.trim()));
  const most = Math.max(one!.length, two!.length);
  if (most === 0 || most > MOST_LINES) return 0;
  const left = new Map<string, number>();
  for (const line of one!) left.set(line, (left.get(line) ?? 0) + 1);
  let same = 0;
  for (const line of two!) {
    const n = left.get(line) ?? 0;
    if (n > 0) same++;
    left.set(line, n - 1);
  }
  return same / most;
}

/** The files side by side. A file that went and one that came with the same text are one. */
export function pairsOf(old: StashVersion, now: StashVersion): Pair[] {
  const before = new Map(old.files.map((file) => [file.filename, file]));
  const names = new Set(now.files.map((file) => file.filename));
  const gone = old.files.filter((file) => !names.has(file.filename));
  const came = now.files.filter((file) => !before.has(file.filename));
  const was = new Map<VersionFile, VersionFile>();
  if (gone.length * came.length <= MOST_PAIRS) {
    came
      .flatMap((file) =>
        gone.map((from) => {
          const both = isText(from) && isText(file);
          const equal = from.content === file.content && from.encoding === file.encoding;
          const how = both ? alike(from.content, file.content) : equal ? 1 : 0;
          return { file, from, how: file.content ? how : 0 };
        }),
      )
      .filter(({ how }) => how > 0.5)
      .sort((a, b) => b.how - a.how)
      .forEach(({ file, from }) => {
        if (!was.has(file) && ![...was.values()].includes(from)) was.set(file, from);
      });
  }
  const renamed = new Set(was.values());
  return [
    ...now.files.map((file) => ({ old: before.get(file.filename) ?? was.get(file), now: file })),
    ...gone.filter((file) => !renamed.has(file)).map((file) => ({ old: file })),
  ];
}

const closed = (text: string) => text === '' || text.endsWith('\n');
/** A break ends a line: a text of nothing else is one empty line. */
const whole = ({ content }: VersionFile) =>
  linesOf(content).slice(0, content.endsWith('\n') ? -1 : undefined);
const plain = (text: string) => text.replaceAll('\r\n', '\n');

/** Null when the file is the same on both sides. */
export function changeOf({ old, now }: Pair): FileChange | null {
  const name = (now ?? old)!.filename;
  const was = old && old.filename !== name ? old.filename : '';
  const facts: string[] = [];
  if (!old) facts.push('new');
  if (!now) facts.push('deleted');
  let [before, after, blocks]: [string[], string[], Block[]] = [[], [], []];
  let binary = '';
  if (!isText(old) || !isText(now)) {
    if (old?.content !== now?.content) {
      binary = describeBinaryChange(diffBinaryFile(name, old, now));
    }
  } else if (old?.content !== now?.content) {
    [before, after] = [old ? whole(old) : [], now ? whole(now) : []];
    if (old && now && plain(old.content) === plain(now.content)) {
      facts.push('only other line breaks');
    } else {
      blocks = blocksOf(before, after);
      if (old && now && blocks.length === 0) facts.push('only the last line break');
    }
  }
  if (old && now) {
    if (was) facts.push(`was ${was}`);
    if (old.language !== now.language) facts.push(`language ${now.language || 'auto'}`);
    if (!!old.attachment !== !!now.attachment) {
      facts.push(now.attachment ? 'now an attachment' : 'now shown as text');
    }
  }
  if (blocks.length === 0 && facts.length === 0 && !binary) return null;
  return {
    name,
    was,
    kind: !old ? 'new' : !now ? 'gone' : 'changed',
    facts,
    before,
    after,
    blocks,
    count: blocks.length > 0 ? countOf(blocks) : NONE,
    binary,
    page: blocks.length > 0 && isPage((now ?? old)!),
    open: { old: !closed(old?.content ?? ''), now: !closed(now?.content ?? '') },
  };
}

const words = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** What came and what went of a list. */
function listChange(label: string, old: string[], now: string[], mark: string): FieldChange[] {
  const less = old.filter((it) => !now.includes(it));
  const plus = now.filter((it) => !old.includes(it));
  if (less.length + plus.length === 0) return [];
  return [{ label, old: less.join(mark), now: plus.join(mark) }];
}

export function fieldsOf(old: StashVersion, now: StashVersion): FieldChange[] {
  const { state: said, ...before } = old.metadata ?? {};
  const { state: says, ...after } = now.metadata ?? {};
  const rows = (all: Record<string, unknown>) =>
    Object.entries(all).map(([key, value]) => `${key}: ${words(value)}`);
  const field = (label: string, a: string, b: string) =>
    a === b ? [] : [{ label, old: a, now: b }];
  const common = (a: StashVersion, b: StashVersion) => {
    const names = new Set(b.files.map((file) => file.filename));
    return a.files.map((file) => file.filename).filter((name) => names.has(name));
  };
  const [order, next] = [common(old, now).join(', '), common(now, old).join(', ')];
  return [
    ...field('Name', old.name, now.name),
    ...field('Description', old.description, now.description),
    ...field('How it stands', words(said ?? ''), words(says ?? '')),
    ...listChange('Tags', old.tags, now.tags, ', '),
    ...listChange('Metadata', rows(before), rows(after), '\n'),
    ...field('Order', order, next),
  ];
}

export const sizeOf = (version: StashVersion): number =>
  version.files.reduce((sum, file) => sum + file.content.length, 0);

/** Lines around a change in the copied diff, as `git diff` has them. */
const AROUND = 3;

/** Whether the copied diff has something to say about a file. */
export const hasPatch = ({ kind, was, before, after, binary }: FileChange): boolean =>
  kind !== 'changed' || !!was || !!binary || before.length + after.length > 0;

const NO_END = '\n\\ No newline at end of file';
/** The lines as a diff compares them: one without a break at its end is another line. */
const endedOf = (lines: string[], open: boolean) =>
  open ? lines.map((line, i) => (i === lines.length - 1 ? line + NO_END : line)) : lines;
/** `git` ends a bare name at the first quote. */
const named = (path: string) => (/["\\\p{Cc}]/u.test(path) ? JSON.stringify(path) : path);

/** One file as a unified diff, which `git apply` and every viewer reads. */
export function patchOf(change: FileChange): string {
  const { name, was, kind, binary, open } = change;
  const [before, after] = [endedOf(change.before, open.old), endedOf(change.after, open.now)];
  // Those on the screen leave out line breaks.
  const known = change.blocks.length > 0 && !open.old && !open.now;
  const blocks = known ? change.blocks : blocksOf(before, after);
  const [a, b] = [named(`a/${was || name}`), named(`b/${name}`)];
  const from = kind === 'new' ? '/dev/null' : a;
  const to = kind === 'gone' ? '/dev/null' : b;
  const head = [`diff --git ${a} ${b}`];
  if (kind === 'new') head.push('new file mode 100644');
  if (kind === 'gone') head.push('deleted file mode 100644');
  if (was) head.push(`rename from ${named(was)}`, `rename to ${named(name)}`);
  if (binary) head.push(`Binary files ${from} and ${to} differ`);
  if (binary || blocks.length === 0) return `${head.join('\n')}\n`;
  const out = [...head, `--- ${from}`, `+++ ${to}`];

  for (let first = 0; first < blocks.length;) {
    let last = first;
    const endOf = (at: number) => blocks[at]!.to + blocks[at]!.plus;
    while (last + 1 < blocks.length && blocks[last + 1]!.to - endOf(last) <= 2 * AROUND) last++;
    const start = Math.max(0, blocks[first]!.to - AROUND);
    const end = Math.min(after.length, endOf(last) + AROUND);
    const shift = blocks[first]!.from - blocks[first]!.to;
    const group = blocks.slice(first, last + 1);
    const { plus, less } = countOf(group);
    const [olds, news] = [end - start - plus + less, end - start];
    const range = (at: number, n: number) => `${n === 0 ? at : at + 1},${n}`;
    out.push(`@@ -${range(start + shift, olds)} +${range(start, news)} @@`);
    let at = start;
    const same = (until: number) => {
      while (at < until) out.push(` ${after[at++]}`);
    };
    for (const { from, less, to, plus } of group) {
      same(to);
      for (const line of before.slice(from, from + less)) out.push(`-${line}`);
      while (at < to + plus) out.push(`+${after[at++]}`);
    }
    same(end);
    first = last + 1;
  }
  return `${out.join('\n')}\n`;
}

/** Longer lines are cut, a changed one around the place where it changed. */
const LONG = 5000;
const WINDOW = 1900;

/** What a change takes besides its own lines: three around it on each side and the fold. */
const EXTRA = 7;

/** Lines on the screen until all of a change is shown. */
export const rowsOf = ({ blocks, count }: FileChange): number =>
  count.plus + count.less + blocks.length * EXTRA;

/** The start of a change in about `rows` lines, for `Lines`: a long one is shown bit by bit. */
export function startOf({ before, after, blocks, count }: FileChange, rows: number) {
  const part: Block[] = [];
  let left = rows;
  let end = after.length;
  for (const block of blocks) {
    left -= EXTRA;
    const less = Math.max(0, Math.min(block.less, left));
    const plus = Math.max(0, Math.min(block.plus, left - less));
    left -= less + plus;
    if (less + plus > 0) part.push({ ...block, less, plus });
    if (less < block.less || plus < block.plus) {
      end = less + plus > 0 ? block.to + plus : Math.min(block.to, end);
      break;
    }
  }
  const olds = before.slice(0, Math.max(0, ...part.map((it) => it.from + it.less)));
  const news = after.slice(0, end);
  for (const { from, less, to, plus } of part) {
    for (let i = 0; i < Math.min(less, plus); i++) {
      const [a, b] = [olds[from + i]!, news[to + i]!];
      if (Math.max(a.length, b.length) <= LONG) continue;
      let same = 0;
      while (same < a.length && a[same] === b[same]) same++;
      const start = Math.max(0, same - 200);
      const cut = (text: string) =>
        `${start ? '… ' : ''}${text.slice(start, start + WINDOW)}${text.length > start + WINDOW ? ' …' : ''}`;
      olds[from + i] = cut(a);
      news[to + i] = cut(b);
    }
  }
  const short = (text: string) => (text.length > LONG ? `${text.slice(0, LONG)} …` : text);
  return {
    before: olds.map(short),
    after: news.map(short),
    blocks: part,
    /** Changed lines that are left out. */
    over: count.plus + count.less - countOf(part).plus - countOf(part).less,
  };
}

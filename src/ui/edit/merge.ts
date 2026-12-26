import type { Stash } from '../../types';
import { fieldsChanged, formOf, orBlank, sameFile, type Form, type Row } from './form';
import { blocksOf } from '../diff/blocks';

/**
 * Both changes of a text put together, or null when they touch the same place.
 * Lines side by side count as the same place: nobody can say which goes first.
 */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  const was = base.split('\n');
  const sides = [mine.split('\n'), theirs.split('\n')] as const;
  const blocks = sides
    .flatMap((now, side) => blocksOf(was, now).map((block) => ({ ...block, now, side })))
    .sort((a, b) => a.from - b.from || a.less - b.less);
  const out: string[] = [];
  let at = 0;
  let last = { end: -1, side: -1 };
  for (const { from, less, to, plus, now, side } of blocks) {
    if (side !== last.side && from <= last.end) return null;
    out.push(...was.slice(at, from), ...now.slice(to, to + plus));
    at = from + less;
    last = { end: at, side };
  }
  return [...out, ...was.slice(at)].join('\n');
}

/** Something new was stored since `base`: another version, or other notes beside it. */
export function isNewer(theirs: Stash, base: Stash): boolean {
  if (theirs.version !== base.version) return theirs.version > base.version;
  return fieldsChanged(formOf(theirs), formOf(base)).length > 0;
}

export interface Merged {
  form: Form;
  /** What both sides changed in the same place. There mine is kept. */
  both: string[];
}

/** Mine where I changed it, theirs everywhere else. For lists of things: my additions and removals. */
function mergeList<T>(base: T[], mine: T[], theirs: T[], key: (item: T) => string): T[] {
  const has = (list: T[], item: T) => list.some((it) => key(it) === key(item));
  return [
    ...theirs.filter((it) => !has(base, it) || has(mine, it)),
    ...mine.filter((it) => !has(base, it) && !has(theirs, it)),
  ];
}

function mergeRow(base: Row, mine: Row, theirs: Row): { row: Row; clash: boolean } {
  let clash = false;
  const one = <K extends keyof Row>(field: K): Row[K] => {
    if (mine[field] === base[field]) return theirs[field];
    if (theirs[field] !== base[field] && theirs[field] !== mine[field]) clash = true;
    return mine[field];
  };
  const row = {
    ...mine,
    was: theirs.was,
    language: one('language'),
    attachment: one('attachment'),
    encoding: one('encoding'),
  };
  const texts = [base, mine, theirs].every((it) => it.encoding === 'utf8');
  const content =
    texts && mine.content !== base.content && theirs.content !== base.content
      ? mergeText(base.content, mine.content, theirs.content)
      : null;
  return { row: { ...row, content: content ?? one('content') }, clash };
}

function mergeFiles(base: Row[], mine: Row[], theirs: Row[], both: string[]): Row[] {
  const names = (rows: Row[]) => rows.map((row) => row.was).join('\n');
  const kept = new Map<string, Row>();
  for (const their of theirs) {
    const was = base.find((row) => row.was === their.was);
    const my = mine.find((row) => row.was === their.was);
    if (!was) {
      kept.set(their.was, their);
    } else if (my) {
      const { row, clash } = mergeRow(was, my, their);
      if (clash) both.push(my.filename);
      kept.set(their.was, row);
    } else if (!sameFile(was, their)) {
      // I deleted it, they wrote on it: it comes back.
      both.push(their.filename);
      kept.set(their.was, their);
    }
  }
  const mineOnly = mine.filter((row) => {
    if (kept.has(row.was)) return false;
    const was = base.find((it) => it.was === row.was);
    // They deleted a file I did not touch.
    if (was && sameFile(was, row)) return false;
    if (was) both.push(row.filename);
    return true;
  });
  // They have no file of that name any more: here it is a new one.
  const added = mineOnly.map((row) => ({ ...row, was: '' }));
  const moved = names(mine.filter((row) => row.was)) !== names(base);
  if (!moved) return [...kept.values(), ...added];
  const order = mine.flatMap(
    (row) => kept.get(row.was) ?? added.find((it) => it.id === row.id) ?? [],
  );
  return [...order, ...[...kept.values()].filter((row) => !order.includes(row))];
}

/** Puts what I typed on top of what was stored meanwhile. */
export function rebase(form: Form, start: Form, theirs: Stash): Merged {
  const next = formOf(theirs, form.files);
  const both: string[] = [];
  const text = (field: 'name' | 'description' | 'state', label: string): string => {
    if (form[field] === start[field]) return next[field];
    if (next[field] !== start[field] && next[field] !== form[field]) both.push(label);
    return form[field];
  };
  const pair = ({ key, value }: { key: string; value: string }) => `${key.trim()}\n${value}`;
  const metadata = mergeList(start.metadata, form.metadata, next.metadata, pair);
  const twice = metadata.filter((row, i) =>
    metadata.some((it, k) => k < i && it.key.trim() === row.key.trim()),
  );
  if (twice.length > 0) both.push('Metadata');
  return {
    form: {
      name: text('name', 'Name'),
      description: text('description', 'Description'),
      state: text('state', 'How it stands'),
      tags: mergeList(start.tags, form.tags, next.tags, (tag) => tag),
      // Of two values for one key mine is the later one.
      metadata: metadata.filter(
        (row, i) => !metadata.some((it, k) => k > i && it.key.trim() === row.key.trim()),
      ),
      links: mergeList(start.links, form.links, next.links, ({ to, as }) => `${as} ${to}`),
      files: orBlank(mergeFiles(start.files, form.files, next.files, both)),
    },
    both,
  };
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Stash } from '../../types';
import { moveItem } from '../../utils/array-move';
import { useBegun } from '../app/begin';
import { say } from '../app/toast';
import { keepEnds } from '../shared/lines';
import { useDraft } from './useDraft';
import { useFiles } from './useFiles';
import { useSaving } from './useSaving';
import {
  blankForm,
  copyOf,
  fieldsChanged,
  formOf,
  makesVersion,
  problemOf,
  rowOf,
  type Form,
  type Row,
} from './form';
import { newHistory, record, redo, undo, type Caret, type Edit, type History } from './history';
import { isNewer, rebase } from './merge';
import { fileNameFor, pastedName, proposedName } from './names';

export interface Session {
  form: Form;
  /** What the form was filled with: the stored version, a copy, or nothing. */
  start: Form;
  /** The stored version, null for a new stash. */
  base: Stash | null;
}

export interface EditorOptions {
  /** The stash to edit as it is stored now; a new answer comes in here, too. */
  stash?: Stash;
  /** The stash a new one is copied from. */
  template?: Stash;
  /** Where the drafts of a new stash go: each way into one has its own place. */
  slot?: string;
  /** What was left there a moment ago goes on; not when files or a pasted text come in. */
  fresh?: boolean;
  /** The stash is not there any more. */
  deleted?: boolean;
  /** Tags typed but not confirmed yet: taken over on saving. */
  pendingTags?: () => string[];
  /** Where the reader is, for the page after saving. */
  place?: () => { file: string; line: number };
}

/** The unsaved form of one stash: typing, files, drafts, saving, and what others store meanwhile. */
export function useEditor(options: EditorOptions) {
  const { stash, template, slot: way = 'new', fresh, deleted } = options;
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const [session, setSession] = useState<Session>(() => {
    const form = stash ? formOf(stash) : template ? copyOf(template) : blankForm();
    return { form, start: form, base: stash ?? null };
  });
  // For what runs later than the render it was made in: answers, timers, keys.
  const live = useRef(session);
  const put = useCallback((next: Partial<Session>) => {
    live.current = { ...live.current, ...next };
    setSession(live.current);
  }, []);
  const set = useCallback(
    (part: Partial<Form>) => put({ form: { ...live.current.form, ...part } }),
    [put],
  );
  const { form, start, base } = session;
  const fields = useMemo(() => fieldsChanged(form, start), [form, start]);
  const dirty = fields.length > 0;
  // A `state` that is no text cannot be set beside the text.
  const ownState = base?.metadata.state !== undefined && typeof base.metadata.state !== 'string';
  const writes = !!base && (makesVersion(fields) || (ownState && fields.includes('state')));

  /** Lines that stay until they are closed: files left out, things changed on both sides. */
  const [notes, setNotes] = useState<string[]>([]);

  // === Undo ===
  const histories = useRef(new Map<number, History>());
  const historyOf = (row: number) => {
    const known = histories.current.get(row) ?? newHistory();
    histories.current.set(row, known);
    return known;
  };
  /** Takes over a form that came from elsewhere: the steps of a text that is another one now are void. */
  const load = useCallback(
    (next: Partial<Session>) => {
      const before = live.current.form.files;
      put(next);
      for (const row of live.current.form.files) {
        const old = before.find((it) => it.id === row.id);
        if (old?.content !== row.content) histories.current.delete(row.id);
      }
    },
    [put],
  );

  const change = useCallback(
    (row: number, part: Partial<Row>) =>
      set({
        files: live.current.form.files.map((it) => (it.id === row ? { ...it, ...part } : it)),
      }),
    [set],
  );
  const setRow = useCallback(
    (row: number, part: Partial<Row>) => {
      // Another text altogether: the steps would cut into the wrong places.
      if ('content' in part) histories.current.delete(row);
      change(row, part);
    },
    [change],
  );
  const write = useCallback(
    (row: number, edit: Edit, before: Caret) => {
      const old = live.current.form.files.find((it) => it.id === row);
      if (!old) return;
      const content = keepEnds(old.content, edit.text);
      if (old.content === content) return;
      record(historyOf(row), old.content, content, before, { start: edit.start, end: edit.end });
      change(row, { content });
    },
    [change],
  );
  const step = useCallback(
    (row: number, way: 'undo' | 'redo'): Edit | null => {
      const old = live.current.form.files.find((it) => it.id === row);
      const edit = old && (way === 'undo' ? undo : redo)(historyOf(row), old.content);
      if (edit) change(row, { content: edit.text });
      return edit ?? null;
    },
    [change],
  );

  // === Name and first file ===
  /** Somebody chose the name of the first file; before that it follows the name of the stash. */
  const named = useRef(!!stash || !!template);
  const setName = useCallback(
    (name: string) => {
      const [first, ...others] = live.current.form.files;
      if (named.current || !first) return set({ name });
      set({ name, files: [{ ...first, filename: fileNameFor(name, first.filename) }, ...others] });
    },
    [set],
  );

  const files = useFiles({ live, set, setRow, setNotes, named });
  const { add, importFiles } = files;
  useBegun((begun) => {
    if ('files' in begun) return void importFiles(begun.files);
    add([rowOf({ filename: pastedName(begun.text), content: begun.text })]);
  });

  // === Draft ===
  /** What was stored meanwhile and does not go together with mine by itself. */
  const [theirs, setTheirs] = useState<Stash | null>(null);
  const onRestored = useCallback((since: Stash | null) => {
    named.current = true;
    if (since) setTheirs(since);
  }, []);
  const onLost = useCallback((text: string) => setNotes([text]), []);
  const draft = useDraft({ session, live, load, dirty, way, fresh, onRestored, onLost });
  const { drafts, settled } = draft;

  // === Others ===
  const [missing, setGone] = useState(false);
  const gone = !!base && (missing || !!deleted);

  /** True when nothing stands in the way of saving on top of `now`. */
  const meet = useCallback(
    (now: Stash): boolean => {
      const { form: mine, start: from, base: on } = live.current;
      if (!on || !isNewer(now, on)) return true;
      if (fieldsChanged(mine, from).length === 0) {
        const next = formOf(now, mine.files);
        load({ form: next, start: next, base: now });
        return true;
      }
      const merged = rebase(mine, from, now);
      // Only notes beside the text, and not those I wrote on.
      if (now.version === on.version && merged.both.length === 0) {
        load({ form: merged.form, start: formOf(now, mine.files), base: now });
        return true;
      }
      setTheirs(now);
      return false;
    },
    [load],
  );
  useEffect(() => {
    if (stash) meet(stash);
  }, [stash, meet, dirty]);
  // Taken over some other way, for example after everything typed was undone.
  const open = theirs && base && isNewer(theirs, base) ? theirs : null;

  const takeTheirs = useCallback(() => {
    if (!open) return;
    const before = live.current;
    const next = formOf(open, before.form.files);
    load({ form: next, start: next, base: open });
    say(`Took v${open.version}`, {
      undo: () => {
        load(before);
        setTheirs(open);
      },
    });
  }, [open, load]);
  const keepMine = useCallback(() => {
    if (!open) return;
    const { form: mine, start: from } = live.current;
    const merged = rebase(mine, from, open);
    load({ form: merged.form, start: formOf(open, mine.files), base: open });
    if (merged.both.length > 0) {
      setNotes([`Changed on both sides, yours is kept: ${merged.both.join(', ')}`]);
    }
  }, [open, load]);
  /** The stash was deleted: what is typed becomes a new one. */
  const asNew = useCallback(() => {
    const { form: mine } = live.current;
    drafts.drop();
    const rows = mine.files.map((row) => ({ ...row, was: '' }));
    load({ base: null, start: blankForm(), form: { ...mine, files: rows, links: mine.links } });
    setGone(false);
  }, [drafts, load]);

  // === Saving ===
  const version = writes ? (open ?? base).version + 1 : 0;
  const name = form.name.trim() || (base ? '' : proposedName(form.files));
  const some = form.files.some((row) => row.content.trim()) || !!form.name.trim();

  const { save, cancel, busy, asked } = useSaving({
    live,
    latest,
    meet,
    put,
    drafts,
    settled,
    onGone: () => setGone(true),
  });
  const problem = useMemo(() => (asked ? problemOf(form) : null), [asked, form]);
  const ready = !busy && !open && !gone && (base ? dirty : some && (dirty || !!template));

  const move = (row: number, by: number) => {
    const at = form.files.findIndex((it) => it.id === row);
    // A chosen order is a chosen first file.
    named.current = true;
    set({ files: moveItem(form.files, at, at + by) });
  };

  return {
    ...session,
    ...files,
    fields,
    dirty,
    /** The version saving will write; 0 when it writes none. */
    version,
    /** The name a new stash gets. */
    name,
    busy,
    ready,
    set,
    setName,
    setRow,
    write,
    step,
    move,
    problem: problem?.text ?? '',
    notes,
    setNotes,
    offer: draft.offer,
    restore: draft.restore,
    discard: draft.discard,
    draftAt: draft.draftAt,
    theirs: open,
    gone,
    takeTheirs,
    keepMine,
    asNew,
    save,
    cancel,
  };
}

export type Editor = ReturnType<typeof useEditor>;

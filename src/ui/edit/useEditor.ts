import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { Stash } from '../../types';
import { moveItem } from '../../utils/array-move';
import { useBegun } from '../app/begin';
import { say } from '../app/toast';
import { useUnsaved } from '../app/useUnsaved';
import { drop, find, fromDraft, keep, stashAt, store } from './draft';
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

const DRAFT_MS = 1000;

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
  /** A new stash that starts from nothing: an unsaved one from before goes on. */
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
  const { stash, template, fresh, deleted } = options;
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
  /** The key of the draft; null for a new stash. */
  const id = base?.id ?? null;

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
      if (!old || old.content === edit.text) return;
      record(historyOf(row), old.content, edit.text, before, { start: edit.start, end: edit.end });
      change(row, { content: edit.text });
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
  const [offer, setOffer] = useState<ReturnType<typeof find>>(null);
  /** When the text that was put back was written. */
  const [draftAt, setDraftAt] = useState(0);
  const wrote = useRef(false);

  const restore = useCallback(
    async (found: NonNullable<ReturnType<typeof find>>) => {
      const { draft } = found;
      const { base: now } = live.current;
      const before = live.current;
      let on = now;
      if (now && draft.baseVersion !== undefined && draft.baseVersion !== now.version) {
        // Compared with the version it was written on, it does not take back what came since.
        try {
          on = stashAt(await api.getVersion(now.id, draft.baseVersion), now);
        } catch {
          setNotes([`v${draft.baseVersion} is gone: the draft is compared with v${now.version}`]);
        }
      }
      const typedMeanwhile = fieldsChanged(before.form, before.start).length > 0;
      named.current = true;
      load({ base: on, start: on ? formOf(on) : before.start, form: fromDraft(draft, on) });
      if (now && on !== now) setTheirs(now);
      setOffer(null);
      setDraftAt(draft.savedAt);
      wrote.current = true;
      if (typedMeanwhile) say('Draft restored', { undo: () => load(before) });
    },
    [load],
  );
  const discard = useCallback(() => {
    drop(live.current.base?.id ?? null);
    setOffer(null);
  }, []);

  const looked = useRef(false);
  useLayoutEffect(() => {
    if (looked.current) return;
    looked.current = true;
    const { base: now } = live.current;
    const found = find(now?.id ?? null);
    if (!found) return;
    const differs = fieldsChanged(fromDraft(found.draft, now), live.current.start).length > 0;
    if (!differs) drop(now?.id ?? null);
    // Left a moment ago and nothing came since: it goes on where it was.
    else if (found.here && (now ? found.draft.baseVersion === now.version : fresh)) {
      void restore(found);
    } else setOffer(found);
  }, [fresh, restore]);

  useEffect(() => {
    if (!dirty) {
      if (wrote.current) drop(id);
      wrote.current = false;
      return;
    }
    const timer = setTimeout(() => {
      wrote.current = true;
      store(id, live.current.form, live.current.base);
    }, DRAFT_MS);
    return () => clearTimeout(timer);
  }, [dirty, form, id]);
  const saved = useUnsaved(dirty, () => keep(id, live.current.form, live.current.base));

  // === Others ===
  /** What was stored meanwhile and does not go together with mine by itself; `gone` when deleted. */
  const [theirs, setTheirs] = useState<Stash | null>(null);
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
    const { form: mine, base: on } = live.current;
    drop(on?.id ?? null);
    const rows = mine.files.map((row) => ({ ...row, was: '' }));
    load({ base: null, start: blankForm(), form: { ...mine, files: rows, links: mine.links } });
    setGone(false);
  }, [load]);

  // === Saving ===
  const version = writes ? (open ?? base).version + 1 : 0;
  const name = form.name.trim() || (base ? '' : proposedName(form.files));
  const some = form.files.some((row) => row.content.trim()) || !!form.name.trim();

  const settled = useCallback(() => {
    wrote.current = false;
    saved();
  }, [saved]);
  const { save, cancel, busy, asked } = useSaving({
    live,
    latest,
    meet,
    put,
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
    offer,
    restore,
    discard,
    draftAt: dirty ? draftAt : 0,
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

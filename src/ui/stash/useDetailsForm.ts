import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api } from '../../api';
import type { TagComboboxHandle } from '../../components/editor/TagCombobox';
import type { Stash } from '../../types';
import { go, to } from '../app/useRoute';
import { fail, say } from '../app/toast';
import { onForget } from '../app/useLoad';
import { useUnsaved } from '../app/useUnsaved';
import { fieldsChanged, formOf, updateInput, type Form } from '../edit/form';
import { isNewer, rebase } from '../edit/merge';
import { saveStash } from './useStash';

interface Session {
  form: Form;
  /** The stash the form was filled with, and what it was filled with. */
  base: Stash;
  start: Form;
}

/**
 * Forms that were left without saving, for as long as this browser tab lives.
 * Not the draft of the editor: that one holds texts of files, too.
 */
const left = new Map<string, Session>();
onForget(() => left.clear());

/** The details of a stash as a form in its place: one Save, one Cancel. */
export function useDetailsForm(stash: Stash, tags: RefObject<TagComboboxHandle | null>) {
  const { id } = stash;
  const [session, setSession] = useState<Session | null>(() => left.get(id) ?? null);
  const [busy, setBusy] = useState(false);
  /** Changed on both sides, in words; the reader's text stays in the form. */
  const [both, setBoth] = useState<readonly string[]>([]);
  // For what runs later than the render it was made in.
  const live = useRef(session);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const put = useCallback((next: Session | null) => {
    live.current = next;
    setSession(next);
  }, []);

  const fields = session ? fieldsChanged(session.form, session.start) : [];
  const saved = useUnsaved(fields.length > 0, () => {
    if (live.current) left.set(id, live.current);
  });
  const end = useCallback(() => {
    left.delete(id);
    saved();
    setBoth([]);
    put(null);
  }, [id, put, saved]);

  const begin = useCallback(() => {
    const start = formOf(stash);
    put({ form: start, start, base: stash });
  }, [stash, put]);

  const set = useCallback(
    (part: Partial<Form>) => {
      const now = live.current;
      if (now) put({ ...now, form: { ...now.form, ...part } });
    },
    [put],
  );

  const cancel = useCallback(() => {
    const before = live.current;
    if (!before) return;
    const typed = fieldsChanged(before.form, before.start).length > 0;
    end();
    if (!typed) return;
    say('Discarded', {
      undo: () => {
        if (here.current) return put(before);
        left.set(id, before);
        go(to.stash(id, { tab: 'details' }));
      },
    });
  }, [id, end, put]);

  const running = useRef(false);
  const save = async () => {
    if (running.current || !live.current) return;
    const added = tags.current?.commitPending() ?? [];
    if (added.length > 0) {
      set({ tags: [...new Set([...live.current.form.tags, ...added])] });
    }
    if (fieldsChanged(live.current.form, live.current.start).length === 0) return end();
    running.current = true;
    setBusy(true);
    try {
      // The server takes every write, so the look at what is stored now is ours.
      const now = await api.getStash(id);
      const { form, start, base } = live.current;
      if (isNewer(now, base)) {
        const merged = rebase(form, start, now);
        put({ form: merged.form, start: formOf(now), base: now });
        setBoth(merged.both);
        if (merged.both.length > 0) return;
      }
      const sent = live.current;
      const input = updateInput(sent.form, sent.start);
      if (Object.keys(input).length === 0) return end();
      const answer = await saveStash(id, input);
      say(answer.version > now.version ? `Saved v${answer.version}` : 'Saved');
      if (live.current.form === sent.form) return end();
      // Typed while the answer was on its way: that goes on, on top of what is stored now.
      const next = formOf(answer);
      put({ form: rebase(live.current.form, sent.form, answer).form, start: next, base: answer });
    } catch (error) {
      fail(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { form: session?.form, base: session?.base, fields, busy, both, begin, set, cancel, save };
}

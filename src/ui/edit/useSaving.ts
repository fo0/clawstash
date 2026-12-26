import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api, isNotFoundError } from '../../api';
import type { CheckRow, Stash } from '../../types';
import { back, getHere } from '../app/nav';
import { fail, say } from '../app/toast';
import { go, to } from '../app/useRoute';
import { showStash } from '../stash/useStash';
import { drop } from './draft';
import { createInput, fieldsChanged, formOf, problemOf, updateInput, type Form } from './form';
import { proposedName } from './names';
import type { EditorOptions, Session } from './useEditor';

/** "caddy-notes may still say 2.9.1": a hint, some of these are meant so. */
function hintOf(check: readonly CheckRow[] = []): string {
  const [first] = check;
  if (!first) return '';
  const more = check.length > 1 ? ` (and ${check.length - 1} more)` : '';
  return `. ${first.name} may still say ${first.says}${more}`;
}

/** What was typed while the answer was under way goes on, on top of what is stored now. */
function typedOn(form: Form, next: Form): Form {
  const was = new Map(next.files.map((row) => [row.id, row.was]));
  return { ...form, files: form.files.map((row) => ({ ...row, was: was.get(row.id) ?? '' })) };
}

interface Options {
  live: RefObject<Session>;
  latest: RefObject<EditorOptions>;
  /** False when somebody else's version stands in the way. */
  meet: (now: Stash) => boolean;
  put: (next: Partial<Session>) => void;
  /** Nothing is unsaved any more. */
  settled: () => void;
  onGone: () => void;
}

/** The two ways out of the editor: saved, or not. */
export function useSaving({ live, latest, meet, put, settled, onGone }: Options) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  /** From the first try on, what stands in the way is said until it is mended. */
  const [asked, setAsked] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  /** Returns the file that has to be looked at when it could not be saved. */
  const save = async (): Promise<number | undefined> => {
    if (running.current) return;
    const added = latest.current.pendingTags?.() ?? [];
    if (added.length > 0) {
      const { form } = live.current;
      put({ form: { ...form, tags: [...new Set([...form.tags, ...added])] } });
    }
    const wrong = problemOf(live.current.form);
    setAsked(true);
    if (wrong) return wrong.row;
    running.current = true;
    setBusy(true);
    try {
      const { base: on } = live.current;
      // The server takes every write, so the look at what is stored now is ours.
      if (on && !meet(await api.getStash(on.id))) return;
      const { form: mine, start: from } = live.current;
      const answer = on
        ? await api.updateStash(on.id, updateInput(mine, from))
        : await api.createStash(createInput(mine, mine.name.trim() || proposedName(mine.files)));
      showStash(answer);
      const what = !on
        ? 'Created'
        : answer.version > on.version
          ? `Saved v${answer.version}`
          : 'Saved';
      say(what + hintOf(answer.check));
      const next = formOf(answer, mine.files);
      if (live.current.form !== mine) {
        put({ base: answer, start: next, form: typedOn(live.current.form, next) });
        if (!on) drop(null);
        return;
      }
      const { file, line } = latest.current.place?.() ?? { file: '', line: 0 };
      drop(on?.id ?? null);
      settled();
      put({ base: answer, start: next, form: next });
      // Who went on to another page meanwhile stays there.
      if (here.current) go(to.stash(answer.id, { file, line }), { instead: true });
    } catch (error) {
      if (live.current.base && isNotFoundError(error)) onGone();
      else fail(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  /** Away without saving; what was typed goes for good. */
  const cancel = useCallback(() => {
    const { base: on, form: mine, start: from } = live.current;
    if (fieldsChanged(mine, from).length > 0) drop(on?.id ?? null);
    settled();
    if (getHere().from) back();
    else go(on ? to.stash(on.id) : to.start(), { instead: true });
  }, [live, settled]);

  return { save, cancel, busy, asked };
}

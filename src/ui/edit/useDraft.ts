import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api } from '../../api';
import type { Stash } from '../../types';
import { say } from '../app/toast';
import { useUnsaved } from '../app/useUnsaved';
import { fromDraft, openDrafts, stashAt, type Found } from './draft';
import { fieldsChanged, formOf } from './form';
import type { Session } from './useEditor';

const DRAFT_MS = 1000;

interface Options {
  /** The form as it is now; changes with every letter. */
  session: Session;
  live: RefObject<Session>;
  load: (next: Partial<Session>) => void;
  dirty: boolean;
  /** Where the drafts of a new stash go. */
  way: string;
  /** What was left there a moment ago goes on by itself. */
  fresh?: boolean;
  /** Put back; with the version stored since, when it was written on an older one. Stable. */
  onRestored: (since: Stash | null) => void;
  /** Something to say about a version that is gone. Stable. */
  onLost: (text: string) => void;
}

/** The drafts of one open editor: writes its own, offers those of others. */
export function useDraft(options: Options) {
  const { session, live, load, dirty, way, fresh, onRestored, onLost } = options;
  const { form } = session;
  const [drafts] = useState(openDrafts);
  // The address may change under an open editor: a file that is dropped on it.
  const [begunAs] = useState(way);
  const slotNow = useCallback(() => live.current.base?.id ?? begunAs, [begunAs, live]);
  const [offer, setOffer] = useState<Found | null>(null);
  /** When the text that was put back was written. */
  const [draftAt, setDraftAt] = useState(0);
  const nextOffer = useCallback(
    () =>
      drafts.next(slotNow(), (draft) => {
        const { base: now, start: from } = live.current;
        return fieldsChanged(fromDraft(draft, now), from).length > 0;
      }),
    [drafts, live, slotNow],
  );

  const restoring = useRef(false);
  const restore = useCallback(
    async (found: Found) => {
      // The old version may take a while: a second click means the same.
      if (restoring.current) return;
      restoring.current = true;
      const { draft } = found;
      const { base: now } = live.current;
      let on = now;
      if (now && draft.baseVersion !== undefined && draft.baseVersion !== now.version) {
        // Compared with the version it was written on, it does not take back what came since.
        try {
          on = stashAt(await api.getVersion(now.id, draft.baseVersion), now);
        } catch {
          onLost(`v${draft.baseVersion} is gone: the draft is compared with v${now.version}`);
        }
      }
      restoring.current = false;
      const before = live.current;
      const typedMeanwhile = fieldsChanged(before.form, before.start).length > 0;
      load({ base: on, start: on ? formOf(on) : before.start, form: fromDraft(draft, on) });
      onRestored(now && on !== now ? now : null);
      drafts.adopt(slotNow(), found);
      setOffer(nextOffer());
      setDraftAt(draft.savedAt);
      if (!typedMeanwhile) return;
      const undo = () => {
        load(before);
        drafts.release(found);
        setOffer(found);
      };
      say('Draft restored', { undo });
    },
    [drafts, live, load, nextOffer, onLost, onRestored, slotNow],
  );
  const discard = useCallback(
    (found: Found) => {
      drafts.discard(found);
      setOffer(nextOffer());
    },
    [drafts, nextOffer],
  );

  const looked = useRef(false);
  useLayoutEffect(() => {
    if (looked.current) return;
    looked.current = true;
    const { base: now } = live.current;
    const found = nextOffer();
    // Left a moment ago and nothing came since: it goes on where it was.
    const goesOn =
      found?.here &&
      found.slot === slotNow() &&
      (now ? found.draft.baseVersion === now.version : fresh);
    if (goesOn) void restore(found);
    else setOffer(found);
  }, [fresh, live, nextOffer, restore, slotNow]);

  useEffect(() => {
    if (!dirty) {
      // A draft that goes on is put back before this has run for the first time.
      if (fieldsChanged(live.current.form, live.current.start).length === 0) drafts.drop();
      return;
    }
    const timer = setTimeout(
      () => drafts.store(slotNow(), live.current.form, live.current.base),
      DRAFT_MS,
    );
    return () => clearTimeout(timer);
  }, [dirty, form, drafts, live, slotNow]);
  const settled = useUnsaved(dirty, () =>
    drafts.keep(slotNow(), live.current.form, live.current.base),
  );

  return { drafts, settled, offer, restore, discard, draftAt: dirty ? draftAt : 0 };
}

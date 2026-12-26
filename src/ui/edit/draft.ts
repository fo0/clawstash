import type { LinkKind, Stash, StashLink, StashVersion } from '../../types';
import {
  clearDraft,
  draftKey,
  loadDraft,
  MAX_DRAFT_CHARS,
  saveDraft,
  type EditorDraft,
} from '../../utils/editor-draft';
import { onForget } from '../app/useLoad';
import { blankForm, rowOf, stateOf, type Form } from './form';

/**
 * Unsaved text of this browser, in the shape of
 * `editor-draft.ts` with three additions. The state goes in as the metadata it is
 * stored as: a draft from before the field for it has it there, too.
 */
interface Draft extends EditorDraft {
  links?: StashLink[];
  /** The open editor that wrote it; none before #860. */
  by?: string;
  files: (EditorDraft['files'][number] & { was?: string })[];
}

const KINDS: readonly LinkKind[] = ['part_of', 'see', 'replaces'];

function linksOf(value: unknown): StashLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const good = (it: Partial<StashLink> | null) =>
    typeof it?.to === 'string' && typeof it.name === 'string' && KINDS.includes(it.as!);
  return (value as StashLink[]).filter(good).map(({ to, as, name }) => ({ to, as, name }));
}

export function toDraft(form: Form, base: Stash | null): Draft {
  const { state } = form;
  return {
    savedAt: Date.now(),
    baseVersion: base?.version,
    name: form.name,
    description: form.description,
    tags: form.tags,
    metadata: [
      ...form.metadata.map(({ key, value }) => ({ key, value })),
      ...(state.trim() ? [{ key: 'state', value: state }] : []),
    ],
    links: form.links,
    files: form.files.map(({ filename, content, language, attachment, encoding, was }) => ({
      filename,
      content,
      language,
      attachment,
      encoding,
      ...(was && { was }),
    })),
  };
}

/** The form a draft describes, on top of the version it was written on. */
export function fromDraft(draft: Draft, base: Stash | null): Form {
  // A `state` that is no text belongs to the owner and stays a row like any other.
  const own = base && base.metadata.state !== undefined && typeof base.metadata.state !== 'string';
  const state = own ? undefined : draft.metadata.find((row) => row.key === 'state');
  const files = draft.files.map((file) => {
    const known = base?.files.some((it) => it.filename === (file.was ?? file.filename));
    return rowOf({ ...file, was: known ? (file.was ?? file.filename) : '' });
  });
  return {
    name: draft.name,
    description: draft.description,
    state: state?.value ?? '',
    tags: draft.tags,
    metadata: draft.metadata
      .filter((row) => row !== state)
      // An untouched text stays a text: "123" is no number because it was in a draft.
      .map((row) =>
        base?.metadata[row.key] === row.value ? { ...row, original: row.value } : row,
      ),
    links: linksOf(draft.links) ?? base?.links ?? [],
    files: files.length > 0 ? files : blankForm().files,
  };
}

/** The stash as it was in an older version, for a draft that was written on it. */
export function stashAt(version: StashVersion, now: Stash): Stash {
  const { name, description, tags, metadata } = version;
  const files = version.files.map((file, i) => ({
    ...file,
    id: file.filename,
    stash_id: now.id,
    sort_order: i,
    attachment: file.attachment === true,
    encoding: file.encoding ?? ('utf8' as const),
    updated_at: '',
  }));
  const then = { ...now, version: version.version, name, description, tags, metadata, files };
  return { ...then, state: stateOf({ metadata, state: undefined }) };
}

// === Keeping ===

/**
 * A slot is the stash that is edited, or the way into a new one: `new`,
 * `new:file`, `new:from:<id>`. The first draft of a slot stands under its name,
 * as before #860, further ones under `<slot>#2` and on.
 */
const NEW = 'new';
export const newSlot = (from = '', as = ''): string =>
  from ? `${NEW}:from:${from}` : as ? `${NEW}:${as}` : NEW;
const slotOf = (key: string) => key.replace(/#\d+$/, '');
const isNew = (slot: string) => slot === NEW || slot.startsWith(`${NEW}:`);

/** Beyond this the oldest go; never the one on offer. */
const MAX_OF_SLOT = 5;
const MAX_DRAFTS = 40;

export interface Found {
  draft: Draft;
  slot: string;
  /** Where the browser stores it, '' when it is only in this tab. */
  key: string;
  /** It was left a moment ago in this tab, so opening the editor again means it. */
  here: boolean;
}

/**
 * What was left in this tab, by the editor that wrote it. The browser's store
 * refuses long texts (512 KB), and "Draft kept" has to be true for them, too.
 */
const left = new Map<string, { slot: string; draft: Draft }>();
onForget(() => left.clear());

const read = (key: string): Draft | null => loadDraft(key);

function keysNow(): string[] {
  const prefix = draftKey('');
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(prefix));
    return keys.map((key) => key.slice(prefix.length));
  } catch {
    return [];
  }
}

/** The stored draft is still the one that was found; another tab may have written on since. */
function isSame({ key, draft }: Found): boolean {
  const now = key ? read(key) : null;
  return !!now && now.by === draft.by && now.savedAt <= draft.savedAt;
}

function remove(found: Found): void {
  if (isSame(found)) clearDraft(found.key);
  if (found.draft.by) left.delete(found.draft.by);
}

/**
 * The draft to offer: of this slot first, then the newest. A new stash is offered
 * those of every way to one. Drafts of `by` are its own; one that says nothing
 * new goes.
 */
export function find(slot: string, by = '', isNews = (_: Draft) => true): Found | null {
  const near = (other: string) => other === slot || (isNew(slot) && isNew(other));
  const found: Found[] = [];
  for (const key of keysNow()) {
    const draft = near(slotOf(key)) ? read(key) : null;
    if (draft) found.push({ draft, slot: slotOf(key), key, here: false });
  }
  for (const [writer, { slot: from, draft }] of left) {
    if (!near(from)) continue;
    const stored = found.find((it) => it.draft.by === writer);
    if (!stored) found.push({ draft, slot: from, key: '', here: true });
    else if (stored.draft.savedAt <= draft.savedAt) Object.assign(stored, { draft, here: true });
  }
  const others = found
    .filter((it) => !by || it.draft.by !== by)
    .sort(
      (a, b) =>
        Number(b.slot === slot) - Number(a.slot === slot) || b.draft.savedAt - a.draft.savedAt,
    );
  for (const it of others) {
    if (isNews(it.draft)) return it;
    remove(it);
  }
  return null;
}

const oldest = (keys: readonly string[]) =>
  [...keys].sort((a, b) => (read(a)?.savedAt ?? 0) - (read(b)?.savedAt ?? 0))[0];

/**
 * The drafts of one open editor. It overwrites and removes only what it wrote
 * itself: the same stash may be open in another tab, and an offer stands until
 * the reader decides.
 */
export function openDrafts() {
  const by = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  /** The slot written to last, and where it stands. */
  let home = '';
  let own = '';
  let offered = '';

  const isOwn = () => own !== '' && read(own)?.by === by;
  const drop = () => {
    if (isOwn()) clearDraft(own);
    own = '';
    left.delete(by);
  };
  const placeIn = (slot: string, draft: Draft): string => {
    const names = Array.from({ length: MAX_OF_SLOT }, (_, i) => (i ? `${slot}#${i + 1}` : slot));
    const free = names.find((key) => !read(key));
    if (free) return free;
    // Nothing has to go for a text the browser will not take.
    if (JSON.stringify(draft).length > MAX_DRAFT_CHARS) return '';
    return oldest(names.filter((key) => key !== offered)) ?? '';
  };
  const put = (slot: string, draft: Draft) => {
    if (slot !== home) drop();
    home = slot;
    if (isOwn()) return void saveDraft(own, draft);
    own = placeIn(slot, draft);
    if (!own || !saveDraft(own, draft)) return;
    const all = keysNow();
    const surplus =
      all.length > MAX_DRAFTS && oldest(all.filter((it) => ![own, offered].includes(it)));
    if (surplus) clearDraft(surplus);
  };

  return {
    /** While typing: survives a crash of the tab. */
    store: (slot: string, form: Form, base: Stash | null) =>
      put(slot, { ...toDraft(form, base), by }),
    /** On the way out. */
    keep(slot: string, form: Form, base: Stash | null): void {
      const draft = { ...toDraft(form, base), by };
      put(slot, draft);
      left.set(by, { slot, draft });
    },
    /** Nothing is unsaved any more. */
    drop,
    /** The next one that waits for a decision; it stays stored until then. */
    next(slot: string, isNews: (draft: Draft) => boolean): Found | null {
      const found = find(slot, by, isNews);
      offered = found?.key ?? '';
      return found;
    },
    discard: remove,
    /** The found one goes on as the text of this editor. */
    adopt(slot: string, found: Found): void {
      drop();
      home = slot;
      const draft: Draft = { ...found.draft, by };
      if (isSame(found) && saveDraft(found.key, draft)) own = found.key;
      if (found.draft.by) left.delete(found.draft.by);
    },
    /** `adopt` taken back. */
    release(found: Found): void {
      if (isOwn()) saveDraft(own, found.draft);
      else if (found.draft.by) left.set(found.draft.by, found);
      own = '';
      offered = found.key;
    },
  };
}
export type Drafts = ReturnType<typeof openDrafts>;

import type { LinkKind, Stash, StashLink, StashVersion } from '../../types';
import { clearDraft, loadDraft, saveDraft, type EditorDraft } from '../../utils/editor-draft';
import { onForget } from '../app/useLoad';
import { blankForm, rowOf, stateOf, type Form } from './form';

/**
 * Unsaved text of this browser, under the keys and in the shape of the old GUI,
 * so either one opens what the other wrote. The state goes in as the metadata
 * it is stored as; `links` and `was` are additions the old GUI passes over.
 */
interface Draft extends EditorDraft {
  links?: StashLink[];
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
 * What was left in this tab. The browser's store refuses long texts (512 KB),
 * and "Draft kept" has to be true for them, too.
 */
const left = new Map<string, Draft>();
onForget(() => left.clear());
const keyOf = (id: string | null) => id ?? 'new';

/** While typing: survives a crash of the tab. */
export const store = (id: string | null, form: Form, base: Stash | null): boolean =>
  saveDraft(id, toDraft(form, base));

/** On the way out. */
export function keep(id: string | null, form: Form, base: Stash | null): void {
  const draft = toDraft(form, base);
  saveDraft(id, draft);
  left.set(keyOf(id), draft);
}

export function drop(id: string | null): void {
  left.delete(keyOf(id));
  clearDraft(id);
}

/** `here`: it was left a moment ago in this tab, so opening the editor again means it. */
export function find(id: string | null): { draft: Draft; here: boolean } | null {
  const mine = left.get(keyOf(id));
  const stored = loadDraft(id);
  // Another tab may have written on since.
  if (mine && (!stored || stored.savedAt <= mine.savedAt)) return { draft: mine, here: true };
  return stored && { draft: stored, here: false };
}

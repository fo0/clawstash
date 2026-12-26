import { splitName } from './rules/names';

/** Shorter names and heads stand in too many texts by chance. */
export const MIN_LENGTH = 5;
/** Signs that `digest` takes out of a text, also from within a word. */
const REMOVED_SIGNS = /[„“”‘’"'`*_]/g;
const WORD = /[\p{L}\p{M}\p{N}]+/u;
const WORDS = new RegExp(WORD, 'gu');
/** Before a head, this word says that the stash is meant and not the thing. */
const STASH = new Set(['stash', 'stashes']);

/** `full` is a whole name; `head` is what stands before its first separator. */
export type NamedBy = 'full' | 'head';

interface Node {
  next?: Map<string, Node>;
  /** Stashes whose whole name, or whose head, ends with this word. */
  full?: Set<string>;
  head?: Set<string>;
}

/** Where a stash stands, to take it out again. */
interface Place {
  unread?: Map<string, string>;
  full?: Node;
  head?: Node;
}

/** The words by which names and texts are compared: without case, signs and separators. */
export function wordsOf(text: string): string[] {
  return comparable(text).match(WORDS) ?? [];
}

function comparable(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(REMOVED_SIGNS, '');
}

/**
 * The names of all stashes as a tree of words, so that one walk through a text
 * finds every stash it names, however many there are.
 */
export class NameIndex {
  private readonly root: Node = {};
  /** Names by their first word; they go into the tree when a text has that word. */
  private readonly unread = new Map<string, Map<string, string>>();
  private readonly places = new Map<string, Place>();

  get size(): number {
    return this.places.size;
  }

  /** Adds a stash, or gives it another name. */
  set(id: string, name: string): void {
    this.delete(id);
    const first = WORD.exec(comparable(name))?.[0] ?? '';
    const unread = this.unread.get(first) ?? new Map<string, string>();
    this.unread.set(first, unread.set(id, name));
    this.places.set(id, { unread });
  }

  delete(id: string): void {
    const place = this.places.get(id);
    place?.unread?.delete(id);
    place?.full?.full!.delete(id);
    place?.head?.head!.delete(id);
    this.places.delete(id);
  }

  /** The stashes a text names. A name that several stashes have tells none of them. */
  namedIn(text: string): Map<string, NamedBy> {
    const words = wordsOf(text);
    const named = new Map<string, NamedBy>();
    for (let start = 0; start < words.length; start++) {
      this.read(words[start]);
      let node = this.root.next?.get(words[start]);
      for (let end = start + 1; node; end++) {
        if (node.full?.size === 1) named.set(only(node.full), 'full');
        if (node.head?.size === 1) {
          const id = only(node.head);
          if (STASH.has(words[start - 1])) named.set(id, 'full');
          else if (!named.has(id)) named.set(id, 'head');
        }
        node = node.next?.get(words[end]);
      }
    }
    return named;
  }

  /** Puts the names that begin with a word into the tree. */
  private read(first: string): void {
    const unread = this.unread.get(first);
    if (!unread) return;
    this.unread.delete(first);
    for (const [id, name] of unread) {
      const head = splitName(name)[0];
      const words = name.length >= MIN_LENGTH ? wordsOf(name) : [];
      const place: Place = {
        // One word is the name of a thing first, so it counts as a head only.
        full: words.length > 1 ? this.nodeAt(words) : undefined,
        head: head.length >= MIN_LENGTH ? this.nodeAt(wordsOf(head)) : undefined,
      };
      if (place.full) (place.full.full ??= new Set()).add(id);
      if (place.head) (place.head.head ??= new Set()).add(id);
      this.places.set(id, place);
    }
  }

  private nodeAt(words: readonly string[]): Node | undefined {
    if (words.length === 0) return undefined;
    let node = this.root;
    for (const word of words) {
      node.next ??= new Map();
      let next = node.next.get(word);
      if (!next) node.next.set(word, (next = {}));
      node = next;
    }
    return node;
  }
}

function only(ids: ReadonlySet<string>): string {
  return ids.values().next().value!;
}

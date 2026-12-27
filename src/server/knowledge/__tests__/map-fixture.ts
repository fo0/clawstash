import crypto from 'node:crypto';
import { expect, vi } from 'vitest';
import type { Overview, Tie } from '../../../knowledge-types';
import { ClawStashDB } from '../../db';

/**
 * A store whose ties are set by hand. Index and tie rules have their own tests;
 * here every stash counts as read, and `tie` says what belongs together.
 */
export class MapFixture {
  db: ClawStashDB;
  private readonly ties = new Map<string, Map<string, { weight: number; why: string }>>();

  constructor(readonly path = ':memory:') {
    this.db = this.open();
  }

  private open(): ClawStashDB {
    const db = new ClawStashDB(this.path);
    const { knowledge } = db;
    vi.spyOn(knowledge.index, 'write').mockImplementation(({ id, version }) => {
      knowledge.db
        .prepare(
          `INSERT OR REPLACE INTO stash_index (stash_id, version, rules, head, sentence, indexed_at, tied_n)
           VALUES (?, ?, 1, '', '', '', 1)`,
        )
        .run(id, version);
    });
    vi.spyOn(knowledge.facts, 'write').mockImplementation(() => {});
    vi.spyOn(knowledge.ties, 'compute').mockImplementation(() => {});
    vi.spyOn(knowledge.ties, 'shownFor').mockImplementation((ids) => this.shownFor(ids));
    vi.spyOn(knowledge.ties, 'linesFor').mockImplementation((ids) => this.shownFor(ids));
    return db;
  }

  /** What a new process does. */
  restart(): void {
    this.db.close();
    this.db = this.open();
  }

  add(name: string, input: object = {}): string {
    const files = [{ filename: 'README.md', content: name }];
    return this.db.createStash({ name, files, ...input }).id;
  }

  addMany(count: number, name = 'Stash'): string[] {
    return Array.from({ length: count }, (_, i) => this.add(`${name} ${i}`));
  }

  /** `why` reads from `a`, `back` from `b`. */
  tie(a: string, b: string, weight: number, why = `to ${b}`, back = `to ${a}`): void {
    const put = (from: string, to: string, text: string) => {
      const ties = this.ties.get(from) ?? new Map();
      this.ties.set(from, ties.set(to, { weight, why: text }));
    };
    put(a, b, why);
    put(b, a, back);
  }

  read(id: string, times = 1): void {
    for (let i = 0; i < times; i++) this.db.logAccess(id, 'mcp', 'read');
  }

  /** The builder's part. */
  refresh(): void {
    for (const _step of this.db.knowledge.map.refresh());
  }

  /** Cell by stash, as stored. */
  places(): Map<string, number> {
    const rows = this.db.knowledge.db.prepare('SELECT stash_id, cell FROM map_places').raw().all();
    return new Map(rows as [string, number][]);
  }

  /** The ties set here plus the links of agents, without those to deleted stashes. */
  private shownFor(ids: readonly string[]): Map<string, Tie[]> {
    const { cards, db } = this.db.knowledge;
    const links = db.prepare('SELECT stash_id, target_id, kind FROM stash_links').raw().all() as [
      string,
      string,
      string,
    ][];
    const shown = new Map<string, Tie[]>();
    for (const id of ids) {
      const found = new Map(this.ties.get(id));
      for (const [from, to, kind] of links) {
        if (from === id) found.set(to, { weight: 1, why: kind });
        if (to === id) found.set(from, { weight: 1, why: `${kind} back` });
      }
      const known = cards.read([...found.keys()]);
      const ties = [...known.values()].map((card): Tie => ({
        id: card.id,
        name: card.name,
        sign: card.sign,
        ...found.get(card.id)!,
        by: 'text',
        ended: card.ended,
        state: card.state,
        updated: card.changed_at,
        changed: false,
      }));
      if (ties.length > 0) {
        ties.sort((a, b) => b.weight - a.weight);
        shown.set(id, ties);
      }
    }
    return shown;
  }
}

/** Every running stash is a sign, a leaf, or counted in one `more`. */
export function countRunning({ mains, loose }: Overview): number {
  const hanging = mains.map((main) => main.leaves.length + main.more);
  return mains.length + hanging.reduce((a, b) => a + b, 0) + loose.items.length + loose.more;
}

/** No stash is named twice. */
export function expectNoneTwice({ mains, loose }: Overview): void {
  const named = [...mains, ...mains.flatMap((main) => main.leaves), ...loose.items];
  expect(new Set(named.map(({ id }) => id)).size).toBe(named.length);
}

/**
 * Stashes get the same ids in every run: between equal ones the id decides, so
 * with real ones a test would see another map each time.
 */
export function fixIds(seed = 7): void {
  const random = randomNumbers(seed);
  const part = (length: number) =>
    Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join('');
  vi.spyOn(crypto, 'randomUUID').mockImplementation(
    () => `${part(8)}-${part(4)}-4${part(3)}-8${part(3)}-${part(12)}`,
  );
}

/** Numbers in [0, 1), the same for the same seed. */
export function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

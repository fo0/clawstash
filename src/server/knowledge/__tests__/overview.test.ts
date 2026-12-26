import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangedStash, Overview } from '../../../knowledge-types';
import { ClawStashDB } from '../../db';
import { runBuilderToEnd } from '../builder';
import { MapFixture, randomNumbers } from './map-fixture';

const SINCE = '2026-05-01T00:00:00.000Z';

let store: MapFixture;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  store = new MapFixture();
});
afterEach(() => {
  store.db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const overview = () => store.db.knowledge.overview(SINCE);
const change = (id: string, main: string | null = null) => ({ id, main }) as ChangedStash;

/** Every running stash is a sign, a leaf, or counted in one `more`. */
function countRunning({ mains, loose }: Overview): number {
  const hanging = mains.map((main) => main.leaves.length + main.more);
  return mains.length + hanging.reduce((a, b) => a + b, 0) + loose.items.length + loose.more;
}

/** No stash is named twice. */
function expectNoneTwice({ mains, loose }: Overview): void {
  const named = [...mains, ...mains.flatMap((main) => main.leaves), ...loose.items];
  expect(new Set(named.map(({ id }) => id)).size).toBe(named.length);
}

describe('overview', () => {
  it('of an empty store is ready and empty', () => {
    store.refresh();
    expect(overview()).toEqual({
      ready: true,
      as_of: '2026-05-10T08:00:00.000Z',
      since: SINCE,
      total: 0,
      ended: 0,
      changed: [],
      changed_total: 0,
      mains: [],
      lines: [],
      loose: { items: [], more: 0 },
      tags: [],
    });
  });

  it('of a store whose stashes all ended is ready, with their number', () => {
    for (const id of store.addMany(3)) store.db.archiveStash(id, true);
    store.refresh();
    expect(overview()).toMatchObject({ ready: true, total: 3, ended: 3, mains: [] });
    expect(countRunning(overview())).toBe(0);
  });

  it('gives a sign its state, its leaves with reasons and its place', () => {
    const [main, second] = store.addMany(20).map((id, i) => (store.read(id, 100 - i), id));
    store.db.setStashNotes(main, { state: 'Runs.' });
    const leaves = store.addMany(7, 'Leaf');
    leaves.forEach((id, i) => store.tie(main, id, 0.3 + i / 100, `why ${i}`));
    const [old] = store.addMany(1, 'Old');
    store.tie(main, old, 0.9);
    store.db.archiveStash(old, true);
    store.db.setStashNotes(leaves[0], { links: [{ to: main, as: 'part_of' }] });
    store.tie(main, second, 0.4, 'from main', 'from second');
    store.tie(second, leaves[6], 0.2);
    store.refresh();

    const { mains, lines, loose, total, ended } = overview();
    expect(mains[0]).toEqual({
      id: main,
      name: 'Stash 0',
      sign: 'Stash 0',
      cell: store.places().get(main),
      size: 3,
      state: 'Runs.',
      state_by: 'agent',
      updated: '2026-05-10T08:00:00.000Z',
      leaves: [0, 6, 5, 4, 3].map((i) => ({
        id: leaves[i],
        sign: `Leaf ${i}`,
        name: `Leaf ${i}`,
        why: i === 0 ? 'part_of back' : `why ${i}`,
      })),
      more: 2,
      ended: 1,
    });
    expect(lines).toHaveLength(1);
    const [line] = lines;
    const why = line.a === main ? [line.why, line.why_back] : [line.why_back, line.why];
    expect([line.a, line.b].sort()).toEqual([main, second].sort());
    expect([line.weight, ...why]).toEqual([0.4, 'from main', 'from second']);
    expect(loose).toEqual({ items: [], more: 0 });
    expect([total, ended]).toEqual([28, 1]);
  });

  it('names at most 60 stashes on their own, the ones that changed last first', () => {
    store.addMany(20).forEach((id) => store.read(id, 9));
    const others = store.addMany(65, 'Other');
    vi.setSystemTime(new Date('2026-05-11T08:00:00.000Z'));
    const files = [{ filename: 'README.md', content: 'New' }];
    store.db.updateStash(others[40], { files });
    store.refresh();
    const { loose } = overview();
    expect(loose.items[0]).toEqual({ id: others[40], sign: 'Other 40', name: 'Other 40' });
    expect([loose.items.length, loose.more]).toEqual([60, 5]);
  });

  it('counts every running stash exactly once, whatever is tied to what', () => {
    const random = randomNumbers(11);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const ids = store.addMany(150);
    for (let i = 0; i < 400; i++) store.read(pick(ids.slice(0, 40)));
    for (let i = 0; i < 250; i++) {
      const [a, b] = [pick(ids), pick(ids)];
      if (a !== b) store.tie(a, b, Math.round(random() * 20) / 20);
    }
    for (let i = 0; i < 40; i++) {
      const [from, to] = [pick(ids), pick(ids)];
      const as = pick(['part_of', 'see', 'replaces'] as const);
      if (from !== to) store.db.setStashNotes(from, { links: [{ to, as }] });
    }
    for (let i = 0; i < 25; i++) store.db.archiveStash(pick(ids), true);
    store.refresh();
    for (let round = 0; round < 25; round++) {
      const answer = overview();
      const all = store.db.exportAllData().stashes.map((stash) => stash.id as string);
      const cards = [...store.db.knowledge.cards.read(all).values()];
      expect(answer.ready).toBe(true);
      expect(answer.total).toBe(all.length);
      expect(answer.ended).toBe(cards.filter((card) => card.ended).length);
      expect(countRunning(answer)).toBe(answer.total - answer.ended);
      expectNoneTwice(answer);
      expect(answer.ended).toBeGreaterThan(20);
      expect(answer.mains.reduce((sum, main) => sum + main.ended, 0)).toBeLessThan(answer.ended);
      // Also between a write and the builder's next round.
      const left = store.db.listStashes({ archived: false, limit: 100 }).stashes;
      if (round % 2) store.db.deleteStash(pick(left).id);
      else store.db.archiveStash(pick(left).id, true);
      if (round % 5 === 0) store.refresh();
    }
  });

  it('says for a changed stash on which sign it hangs', () => {
    const [main] = store.addMany(20).map((id) => (store.read(id, 9), id));
    const [leaf, part, whole] = store.addMany(3, 'Other');
    store.tie(main, leaf, 0.3);
    store.db.setStashNotes(part, { links: [{ to: whole, as: 'part_of' }] });
    store.refresh();
    const items = [change(leaf), change(part, whole), change(main)];
    vi.spyOn(store.db.knowledge.changes, 'since').mockReturnValue({ items, total: 3 });
    expect(overview().changed.map((stash) => stash.main)).toEqual([main, null, null]);
  });

  it('answers what changed without waiting for the map', () => {
    const [id] = store.addMany(30);
    store.db.updateStash(id, { tags: ['caddy'] });
    const since = vi.spyOn(store.db.knowledge.changes, 'since');
    since.mockReturnValue({ items: [change(id)], total: 70 });
    const early = {
      ready: false,
      total: 30,
      changed: [{ id }],
      changed_total: 70,
      mains: [],
      loose: { items: [], more: 0 },
      tags: [{ tag: 'caddy', count: 1 }],
    };
    // Ties are there, places are not.
    expect(overview()).toMatchObject(early);
    expect(since).toHaveBeenCalledWith(SINCE, 60);
    store.refresh();
    expect(overview()).toMatchObject({ ready: true, changed: [{ id }], changed_total: 70 });
    // Places are there, ties are not.
    store.db.knowledge.db.exec('DELETE FROM stash_index');
    expect(overview()).toMatchObject(early);
  });

  it('has the 20 most used tags of stashes that are not archived', () => {
    const [a, b] = store.addMany(2);
    const many = Array.from({ length: 25 }, (_, i) => `t${String(i).padStart(2, '0')}`);
    store.db.updateStash(a, { tags: many });
    store.db.updateStash(b, { tags: ['t24', 't24', 'odd "tag"'] });
    const old = store.add('Old', { tags: ['old', 't03'] });
    store.db.archiveStash(old, true);
    store.db.knowledge.db.exec("UPDATE stashes SET tags = 'broken' WHERE name = 'Old'");
    const { tags } = overview();
    expect(tags).toHaveLength(20);
    expect(tags.slice(0, 3)).toEqual([
      { tag: 't24', count: 2 },
      { tag: 'odd "tag"', count: 1 },
      { tag: 't00', count: 1 },
    ]);
  });
});

describe('with index, ties and builder as they are', () => {
  let db: ClawStashDB;
  beforeEach(() => void (db = new ClawStashDB(':memory:')));
  afterEach(() => db.close());

  const add = (name: string, content: string) =>
    db.createStash({ name, files: [{ filename: 'README.md', content }] }).id;
  const cells = () =>
    new Map(db.knowledge.overview(SINCE).mains.map(({ id, cell }) => [id, cell] as const));

  it('a map comes out, and a rebuild of the index leaves every sign where it is', () => {
    const hub = add('Reverse proxy — edge', 'Runs on the edge host.');
    const leaf = add('Certificates', 'Renewed by the job in "Reverse proxy — edge" every night.');
    const others = Array.from({ length: 21 }, (_, i) => add(`Topic${i}`, `Unique${i}`));
    for (const id of [hub, ...others.slice(0, 19)]) {
      for (let i = 0; i < 9; i++) db.logAccess(id, 'mcp', 'read');
    }
    expect(db.knowledge.overview(SINCE).ready).toBe(false);
    runBuilderToEnd(db);

    const { ready, mains, loose } = db.knowledge.overview(SINCE);
    expect([ready, mains.length, loose.items.length]).toEqual([true, 20, 2]);
    expect(mains[0]).toMatchObject({ id: hub, leaves: [{ id: leaf, why: 'names this one' }] });
    expect(db.knowledge.context(leaf).belongs).toMatchObject({ id: hub, why: 'named here' });

    const before = cells();
    db.knowledge.reset();
    expect(db.knowledge.overview(SINCE).ready).toBe(false);
    runBuilderToEnd(db);
    db.updateStash(hub, { name: 'Edge proxy' });
    runBuilderToEnd(db);
    expect(cells()).toEqual(before);
  });
});

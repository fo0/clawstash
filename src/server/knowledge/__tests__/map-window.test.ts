import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapLevels, Overview } from '../../../knowledge-types';
import { MAP_DAYS } from '../../../map-days';
import { ClawStashDB } from '../../db';
import { runBuilderToEnd } from '../builder';
import { MapWindow } from '../map-window';
import { countRunning, expectNoneTwice, fixIds, MapFixture, randomNumbers } from './map-fixture';

const DAY = 24 * 60 * 60 * 1000;
const STEPS = [365, 90, 30, 7, 1];

let store: MapFixture;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  fixIds();
  store = new MapFixture();
});
afterEach(() => {
  store.db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (days: number) => vi.setSystemTime(Date.now() + days * DAY);
const overview = (days?: number) => store.db.knowledge.overview(undefined, days);
const cellsOf = ({ mains }: Overview) => new Map(mains.map(({ id, cell }) => [id, cell]));
const idsOf = ({ mains, lines, loose }: Overview) => [
  ...mains.flatMap((main) => [main.id, ...main.leaves.map((leaf) => leaf.id)]),
  ...lines.flatMap(({ a, b }) => [a, b]),
  ...loose.items.map(({ id }) => id),
];

/** Twenty old main stashes on the map, then `count` new ones ten days later. */
function oldAndNew(count: number): { old: string[]; fresh: string[] } {
  const old = store.addMany(20, 'Old');
  old.forEach((id, i) => store.read(id, 40 - i));
  store.refresh();
  pass(10);
  return { old, fresh: store.addMany(count, 'New') };
}

describe('the map of a time window', () => {
  it('holds only what changed inside, the rest of the answer the whole store', () => {
    const { old, fresh } = oldAndNew(23);
    const [main, leaf, ended, other] = fresh;
    store.read(main, 9);
    for (const id of fresh.slice(4)) store.read(id);
    store.tie(main, leaf, 0.5);
    store.tie(main, ended, 0.5);
    // Ties to stashes outside: a leaf, an ended one, a line.
    for (const id of old.slice(0, 3)) store.tie(main, id, 0.9);
    store.tie(main, other, 0.3);
    store.read(other, 9);
    store.db.archiveStash(ended, true);
    store.db.archiveStash(old[1], true);

    const all = overview();
    const narrow = overview(7);
    expect(narrow.window).toEqual({ days: 7, from: '2026-05-13T08:00:00.000Z', inside: 22 });
    expect(all.window).toBeNull();
    expect(idsOf(narrow).filter((id) => old.includes(id))).toEqual([]);
    expect(countRunning(narrow)).toBe(22);
    expectNoneTwice(narrow);
    expect(narrow.mains[0]).toMatchObject({ id: main, leaves: [{ id: leaf }], more: 0, ended: 1 });
    expect(narrow.lines).toMatchObject([{ weight: 0.3 }]);

    const { mains: _m, lines: _l, loose: _o, window: _w, changed, ...rest } = narrow;
    expect(all).toMatchObject(rest);
    expect(changed.map(({ id }) => id)).toEqual(all.changed.map(({ id }) => id));
    expect(changed.find(({ id }) => id === leaf)).toMatchObject({ main });
  });

  it('counts a stash from the moment the window starts', () => {
    const id = store.add('On the edge');
    store.refresh();
    pass(7);
    expect(overview(7).mains.map((main) => main.id)).toEqual([id]);
    vi.setSystemTime(Date.now() + 1);
    expect(overview(7)).toMatchObject({ ready: true, window: { inside: 0 }, total: 1 });
    expect(overview(7)).toMatchObject({ mains: [], lines: [], loose: { items: [], more: 0 } });
    store.db.updateStash(id, { files: [{ filename: 'README.md', content: 'New' }] });
    expect(overview(1).window?.inside).toBe(1);
  });

  it('is empty but for its size until the store is ready', () => {
    store.addMany(3);
    expect(overview(7)).toMatchObject({
      ready: false,
      total: 3,
      window: { days: 7, inside: 3 },
      mains: [],
      loose: { items: [], more: 0 },
    });
  });

  it('is the map of the store when everything is inside', () => {
    const random = randomNumbers(3);
    const ids = store.addMany(60);
    for (const id of ids) {
      store.read(id, Math.floor(random() * 9));
      const other = ids[Math.floor(random() * ids.length)];
      if (other !== id) store.tie(id, other, 0.2 + random() * 0.8);
    }
    store.refresh();
    const { window, ...wide } = overview(3650);
    expect(window?.inside).toBe(60);
    expect(overview()).toEqual({ ...wide, window: null });
  });
});

/** A store that grew over about a year, `seed` says how; its map is laid out again and again. */
function grown(seed: number): string[] {
  const random = randomNumbers(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const ids: string[] = [];
  for (let day = 0; day < 25; day++) {
    ids.push(...store.addMany(1 + Math.floor(random() * 5), `Day ${day}`));
    for (let i = 0; i < 10; i++) {
      const [a, b] = [pick(ids), pick(ids)];
      if (a !== b) store.tie(a, b, 0.2 + random() * 0.8);
      store.read(pick(ids), 3);
    }
    store.refresh();
    pass(Math.floor(random() ** 3 * 60));
  }
  for (let i = 0; i < 9; i++) store.db.archiveStash(pick(ids), true);
  return ids;
}

/** All time first, then from wide to narrow. */
const zoom = () => [overview(), ...MAP_DAYS.map((days) => overview(days))];

describe('a sign', () => {
  it.each([3, 17, 29, 31, 101, 977])(
    'stays in its cell from time to time until it falls out of it (store %i)',
    (seed) => {
      grown(seed);
      const levels = zoom();
      const own = store.places();
      for (const [id, cell] of cellsOf(levels[0])) expect(cell).toBe(own.get(id));
      let stayed = 0;
      levels.slice(1).forEach((level, i) => {
        const [wider, cells] = [cellsOf(levels[i]), cellsOf(level)];
        expect(new Set(cells.values()).size).toBe(level.mains.length);
        expect(countRunning(level)).toBe(level.window?.inside);
        expectNoneTwice(level);
        for (const main of levels[i].mains) {
          const isInside = main.updated >= level.window!.from;
          expect(cells.get(main.id)).toBe(isInside ? wider.get(main.id) : undefined);
          if (isInside) stayed++;
        }
      });
      expect(stayed).toBeGreaterThan(60);
    },
  );

  it('is where it is whatever was asked for before', () => {
    grown(5);
    const before = STEPS.map((days) => cellsOf(overview(days)));
    const { knowledge } = store.db;
    Object.assign(knowledge, {
      window: new MapWindow(knowledge.db, knowledge.ties, knowledge.map),
    });
    expect([...STEPS].reverse().map((days) => cellsOf(overview(days)))).toEqual(before.reverse());
  });

  it('that comes takes a cell first that is no place on the map', () => {
    const { old, fresh } = oldAndNew(2);
    const { db } = store.db.knowledge;
    db.prepare('DELETE FROM map_places WHERE stash_id = ?').run(old[4]);
    const free = Array.from({ length: 20 }, (_, i) => i).find(
      (cell) => ![...store.places().values()].includes(cell),
    );
    store.read(fresh[1], 5);
    expect(cellsOf(overview(7)).get(fresh[1])).toBe(free);
    expect(overview(7).mains).toHaveLength(2);
  });
});

/** What an answer for one time says, as the one for all of them has it. */
const levelOf = ({ window, mains, lines, loose, changed }: Overview): MapLevels['levels'][0] => ({
  window,
  mains: mains.map(({ id, cell, size, more, ended, leaves }) => ({
    ...{ id, cell, size, more, ended },
    leaves: leaves.map((leaf) => ({ id: leaf.id, why: leaf.why })),
  })),
  lines,
  loose: { items: loose.items.map(({ id }) => id), more: loose.more },
  homes: Object.fromEntries(changed.flatMap(({ id, main }) => (main ? [[id, main]] : []))),
});

describe('the map of all times at once', () => {
  const levels = () => store.db.knowledge.levels();

  it('says what each of them says alone', async () => {
    grown(11);
    const all = await levels();
    const each = zoom();
    expect(all.levels).toEqual(each.map(levelOf));
    const { mains, lines: _l, loose, window: _w, tags: _t, changed, ...rest } = each[0];
    expect(all).toMatchObject(rest);
    expect(all.changed.map(({ id }) => id)).toEqual(changed.map(({ id }) => id));
    for (const { id, sign, name, state, state_by, updated } of mains) {
      expect(all.names[id]).toEqual({ sign, name });
      expect(all.signs[id]).toEqual({ state, state_by, updated });
    }
    for (const { id, sign, name } of loose.items) expect(all.names[id]).toEqual({ sign, name });
    const named = all.levels.flatMap(({ mains, loose }) => [
      ...mains.flatMap((main) => [main.id, ...main.leaves.map((leaf) => leaf.id)]),
      ...loose.items,
    ]);
    expect(Object.keys(all.names).sort()).toEqual([...new Set(named)].sort());
  });

  it('is empty until the store is ready', async () => {
    store.addMany(3);
    expect(await levels()).toMatchObject({ ready: false, total: 3, levels: [], names: {} });
  });

  it('is kept for a minute while agents only read', async () => {
    const [first] = grown(3);
    const kept = await levels();
    store.read(first, 5);
    expect(await levels()).toBe(kept);
    vi.setSystemTime(Date.now() + 60_000);
    const next = await levels();
    expect(next).not.toBe(kept);
    // A clock that was set back keeps nothing for longer.
    vi.setSystemTime(Date.now() - 3_600_000);
    expect(await levels()).not.toBe(next);
  });

  it('ends with every other write', async () => {
    const { fresh } = oldAndNew(5);
    const { knowledge } = store.db;
    const shows = async (id: string) => id in (await levels()).names;
    expect(await shows(fresh[0])).toBe(true);
    store.db.archiveStash(fresh[0], true);
    expect(await shows(fresh[0])).toBe(false);
    store.db.deleteStash(fresh[1]);
    expect(await shows(fresh[1])).toBe(false);
    store.db.setStashNotes(fresh[2], { links: [{ to: fresh[4], as: 'replaces' }] });
    expect([await shows(fresh[2]), await shows(fresh[4])]).toEqual([true, false]);
    const before = await levels();
    store.db.setStashNotes(fresh[3], { state: 'Runs again' });
    expect((await levels()).signs[fresh[3]].state).toBe('Runs again');
    expect(before.signs[fresh[3]].state).not.toBe('Runs again');
    knowledge.setSeen('2026-05-10T07:00:00.000Z');
    expect((await levels()).since).toBe('2026-05-10T07:00:00.000Z');
  });

  it('is worked out once for two at a time, and shows nothing that ended meanwhile', async () => {
    const { fresh } = oldAndNew(5);
    const both = [levels(), levels()];
    store.db.archiveStash(fresh[0], true);
    const [one, other] = await Promise.all(both);
    expect(other).toBe(one);
    expect(JSON.stringify([one.names, one.levels])).not.toContain(fresh[0]);
  });

  it('reads the ties of few stashes in one go, and not of all', async () => {
    oldAndNew(400);
    pass(1);
    const { ties } = store.db.knowledge;
    const read = vi.mocked(ties.linesFor);
    read.mockClear();
    await levels();
    const asked = read.mock.calls.map(([ids]) => ids.length);
    expect(Math.max(...asked)).toBeLessThanOrEqual(100);
    // Each once, and of the 420 only those with a chance to be a sign.
    expect(asked.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(220);
    expect(asked.length).toBeGreaterThan(1);
  });
});

it('writes nothing', async () => {
  oldAndNew(30);
  const { db } = store.db.knowledge;
  const written = () => db.prepare('SELECT total_changes()').pluck().get();
  const [before, places] = [written(), store.places()];
  for (const days of STEPS) expect(overview(days).mains.length).toBeGreaterThan(0);
  await store.db.knowledge.levels();
  expect(written()).toBe(before);
  expect(store.places()).toEqual(places);
});

it('finds the strongest among more stashes than it ranks', () => {
  const { fresh } = oldAndNew(200);
  const strong = fresh.slice(-20);
  for (const id of strong) store.read(id, 2);
  const answer = overview(7);
  expect(answer.mains.map(({ id }) => id).sort()).toEqual([...strong].sort());
  expect(countRunning(answer)).toBe(200);
});

describe('with index and ties as they are', () => {
  it('sees what this and another process write', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clawstash-window-'));
    const file = path.join(dir, 'store.db');
    const [db, other] = [new ClawStashDB(file), new ClawStashDB(file)];
    try {
      const add = (name: string) =>
        db.createStash({ name, files: [{ filename: 'README.md', content: name }] }).id;
      const ids = ['Amber', 'Birch', 'Cedar'].map((name) => add(name));
      runBuilderToEnd(db);
      const read = () => db.knowledge.overview(undefined, 7);
      const first = () => read().mains[0];
      db.logAccess(ids[0], 'mcp', 'read');
      expect(first().id).toBe(ids[0]);
      for (let i = 0; i < 3; i++) db.logAccess(ids[1], 'mcp', 'read');
      expect(first().id).toBe(ids[1]);
      for (let i = 0; i < 9; i++) other.logAccess(ids[2], 'mcp', 'read');
      expect(first().id).toBe(ids[2]);
      expect(read().lines).toEqual([]);
      other.setStashNotes(ids[0], { links: [{ to: ids[2], as: 'part_of' }] });
      expect(read().lines).toMatchObject([{ a: ids[2], b: ids[0], why: 'has as part' }]);
    } finally {
      db.close();
      other.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('counts the ties of every stash, links of agents included', () => {
    const { knowledge } = store.db;
    const [a, b, c] = store.addMany(3);
    knowledge.db
      .prepare("INSERT INTO stash_ties VALUES (?, ?, 0.5, 'text', ''), (?, ?, 0.5, 'text', '')")
      .run(a, b, b, a);
    store.db.setStashNotes(b, { links: [{ to: c, as: 'see' }] });
    expect(knowledge.ties.sums()).toEqual(
      new Map([
        [a, 0.5],
        [b, 1.5],
        [c, 1],
      ]),
    );
  });
});

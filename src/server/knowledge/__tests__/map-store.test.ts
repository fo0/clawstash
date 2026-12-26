import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClawStashDB } from '../../db';
import { hasTies } from '../map-store';
import { isBehind } from '../rules/placement';
import { MapFixture, randomNumbers } from './map-fixture';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

let store: MapFixture;
let dir: string;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clawstash-map-'));
  store = new MapFixture();
});
afterEach(() => {
  store.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const mains = () => store.db.knowledge.map.mains();
const isMain = (id: string) => mains().some((main) => main.id === id);

/** What stayed on the map stayed where it was. Returns who came and who left. */
function compare(before: Map<string, number>, after: Map<string, number>) {
  for (const [id, cell] of after) if (before.has(id)) expect(cell).toBe(before.get(id));
  return {
    came: [...after.keys()].filter((id) => !before.has(id)),
    left: [...before.keys()].filter((id) => !after.has(id)),
  };
}

describe('the first map', () => {
  it.each([
    [0, 0],
    [1, 1],
    [3, 3],
    [12, 12],
    [30, 20],
  ])('of %i stashes has %i signs', (count, signs) => {
    store.addMany(count);
    store.refresh();
    expect(mains()).toHaveLength(signs);
    expect(new Set(mains().map(({ cell }) => cell)).size).toBe(signs);
    expect(store.db.knowledge.map.isLaidOut()).toBe(signs > 0);
  });

  it('shows the strongest largest and leaves out ended ones', () => {
    const ids = store.addMany(14);
    ids.forEach((id, i) => store.read(id, 2 ** i));
    store.db.archiveStash(ids[13], true);
    store.refresh();
    expect(mains().map(({ id }) => id)).toEqual(ids.slice(0, 13).reverse());
    expect(mains().map(({ size }) => size)).toEqual([3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 1]);
  });

  it('has the stash that ties others together as a sign, and them as its leaves', () => {
    const ids = store.addMany(26);
    const [hub, ...parts] = ids.slice(0, 6);
    parts.forEach((a, i) => {
      store.tie(hub, a, 0.5);
      for (const b of parts.slice(i + 1)) store.tie(a, b, 0.4);
    });
    for (const id of ids) store.read(id, 3);
    store.refresh();
    const signs = mains();
    expect(signs).toHaveLength(20);
    expect(parts.filter(isMain)).toEqual([]);
    const leaves = store.db.knowledge.map.leaves(signs).get(hub)!;
    expect(leaves.map(({ id }) => id).sort()).toEqual([...parts].sort());
  });

  it('draws no line behind a sign where that is possible', () => {
    const ids = store.addMany(12);
    for (const id of ids.slice(1, 5)) store.tie(ids[0], id, 0.5);
    store.refresh();
    const cells = store.places();
    for (const id of ids.slice(1, 5)) {
      expect(isBehind(cells.get(ids[0])!, cells.get(id)!, [...cells.values()])).toBe(false);
    }
  });

  it('waits until most stashes have their ties', () => {
    const { db } = store.db.knowledge;
    store.addMany(30);
    const untie = (count: number) => {
      db.exec('UPDATE stash_index SET tied_n = 1');
      db.exec(
        `UPDATE stash_index SET tied_n = 0 WHERE n IN (SELECT n FROM stash_index LIMIT ${count})`,
      );
    };
    untie(6);
    expect(hasTies(db)).toBe(false);
    store.refresh();
    expect(mains()).toEqual([]);
    db.exec('DELETE FROM stash_index WHERE tied_n = 0');
    expect(hasTies(db)).toBe(false);
    untie(5);
    db.exec(
      "INSERT INTO stash_index SELECT NULL, id, 1, 1, '', '', '', 1 FROM stashes WHERE id NOT IN (SELECT stash_id FROM stash_index)",
    );
    expect(hasTies(db)).toBe(true);
    store.refresh();
    expect(mains()).toHaveLength(20);
  });

  it('is empty when all stashes ended, and starts with the next running one', () => {
    for (const id of store.addMany(3)) store.db.archiveStash(id, true);
    store.refresh();
    expect(store.places().size).toBe(0);
    const id = store.add('New');
    store.refresh();
    expect([...store.places().keys()]).toEqual([id]);
  });
});

describe('a place', () => {
  it('stays while the map fills up one by one', () => {
    let before = store.places();
    for (let i = 0; i < 25; i++) {
      store.add(`Stash ${i}`);
      store.refresh();
      const after = store.places();
      const { came, left } = compare(before, after);
      expect([came.length, left.length]).toEqual([i < 20 ? 1 : 0, 0]);
      before = after;
    }
  });

  it('stays day after day while nothing is written or read', () => {
    const random = randomNumbers(5);
    const ids = store.addMany(80);
    for (const [i, id] of ids.entries()) {
      store.read(id, Math.floor(random() * 6));
      for (let k = 0; k < 3; k++) {
        const other = ids[Math.floor(random() * ids.length)];
        if (other !== ids[i]) store.tie(id, other, 0.2 + random() * 0.8);
      }
    }
    store.refresh();
    const before = store.places();
    for (let day = 0; day < 5; day++) {
      pass(DAY);
      store.refresh();
      expect(store.places()).toEqual(before);
    }
  });

  it('that a deleted main stash leaves goes to the next stash, no other moves', () => {
    const ids = store.addMany(22);
    ids.forEach((id, i) => store.read(id, 40 - i));
    store.refresh();
    const before = store.places();
    store.db.deleteStash(ids[3]);
    store.refresh();
    const after = store.places();
    expect(compare(before, after)).toEqual({ came: [ids[20]], left: [ids[3]] });
    expect(after.get(ids[20])).toBe(before.get(ids[3]));
  });

  it('waits a minute for an ended main stash to come back', () => {
    const ids = store.addMany(21);
    ids.forEach((id, i) => store.read(id, 40 - i));
    store.refresh();
    const before = store.places();
    store.db.archiveStash(ids[0], true);
    store.refresh();
    expect(isMain(ids[0])).toBe(false);
    expect(store.places()).toEqual(before);

    pass(MINUTE - 1);
    store.refresh();
    store.db.archiveStash(ids[0], false);
    store.refresh();
    expect(isMain(ids[0])).toBe(true);
    expect(store.places()).toEqual(before);

    // The minute starts anew.
    store.db.setStashNotes(ids[20], { links: [{ to: ids[0], as: 'replaces' }] });
    pass(MINUTE);
    store.refresh();
    expect(store.places()).toEqual(before);
    pass(MINUTE);
    store.refresh();
    expect(compare(before, store.places())).toEqual({ came: [ids[20]], left: [ids[0]] });
  });

  it('changes hands at most twice a day, and only for a much higher rank', () => {
    const ids = store.addMany(24);
    ids.slice(0, 20).forEach((id) => store.read(id, 15));
    store.refresh();
    const before = store.places();
    // log2(1 + 31) is 1.25 times log2(1 + 15), one read less is not.
    store.read(ids[20], 30);
    for (const id of ids.slice(21)) store.read(id, 31);
    pass(DAY - 1);
    store.refresh();
    expect(store.places()).toEqual(before);

    pass(1);
    store.refresh();
    const second = store.places();
    expect(compare(before, second)).toEqual({
      came: expect.toSatisfy((came: string[]) => came.length === 2 && !came.includes(ids[20])),
      left: expect.toSatisfy((left: string[]) => left.length === 2),
    });
    pass(DAY - 1);
    store.refresh();
    expect(store.places()).toEqual(second);
    pass(1);
    store.refresh();
    const third = store.places();
    expect(compare(second, third).came).toHaveLength(1);
    pass(DAY);
    store.refresh();
    expect(store.places()).toEqual(third);
  });

  describe('after an import, which empties the access log,', () => {
    /** The store imported into itself; without reads the two that are no signs rank highest. */
    function importAll() {
      store.db.close();
      store = new MapFixture(path.join(dir, 'import.db'));
      const ids = store.addMany(22);
      ids.forEach((id, i) => store.read(id, 40 - i));
      store.refresh();
      const before = store.places();
      store.tie(ids[20], ids[21], 1);
      reimport();
      return { ids, before };
    }
    function reimport(
      data: Parameters<ClawStashDB['importAllData']>[0] = store.db.exportAllData(),
    ) {
      store.db.importAllData(data);
      store.db.knowledge.db.exec(
        "INSERT INTO stash_index SELECT NULL, id, 1, 1, '', '', '', 1 FROM stashes",
      );
      store.refresh();
    }

    it('stays for 14 days, then changes hands again', () => {
      const { ids, before } = importAll();
      expect(store.places()).toEqual(before);
      for (let day = 1; day <= 13; day++) {
        pass(DAY);
        store.restart();
        store.refresh();
        expect(store.places()).toEqual(before);
      }
      pass(DAY);
      store.refresh();
      expect(compare(before, store.places()).came.sort()).toEqual([ids[20], ids[21]].sort());
    });

    it('is filled when free, and that does not end the wait', () => {
      const { ids, before } = importAll();
      store.db.deleteStash(ids[0]);
      store.refresh();
      const filled = store.places();
      expect(compare(before, filled)).toMatchObject({ came: [expect.any(String)], left: [ids[0]] });
      store.read(
        ids.find((id) => !filled.has(id) && id !== ids[0])!,
        500,
      );
      pass(13 * DAY);
      store.refresh();
      expect(store.places()).toEqual(filled);
      pass(DAY);
      store.refresh();
      expect(compare(filled, store.places()).came).toHaveLength(1);
    });

    it('waits as long when the import brought no places', () => {
      const { ids } = importAll();
      const { map_places: _none, ...data } = store.db.exportAllData();
      reimport(data);
      const first = store.places();
      expect(first.size).toBe(20);
      store.read(
        ids.find((id) => !first.has(id))!,
        500,
      );
      pass(13 * DAY);
      store.refresh();
      expect(store.places()).toEqual(first);
      pass(DAY);
      store.refresh();
      expect(compare(first, store.places()).came).toHaveLength(1);
    });

    it('is not frozen by a clock that jumps back', () => {
      const { before } = importAll();
      pass(-400 * DAY);
      store.refresh();
      expect(store.places()).toEqual(before);
      pass(DAY);
      store.refresh();
      expect(compare(before, store.places()).came).toHaveLength(2);
    });
  });

  // 600 refreshes: 1.5 s on a quiet machine, more than the usual 5 s on a busy one.
  it('survives anything that is no reason to leave', { timeout: 30_000 }, () => {
    store.db.close();
    store = new MapFixture(path.join(dir, 'random.db'));
    const random = randomNumbers(7);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const alive = () => store.db.exportAllData().stashes.map((stash) => stash.id as string);
    const isEnded = (id: string) => store.db.knowledge.cards.read([id]).get(id)?.ended ?? true;
    store.addMany(60);
    store.refresh();

    const steps: Record<string, () => void> = {
      create: () => {
        const others = alive();
        const id = store.add(`New ${random()}`);
        for (let i = 0; i < 3; i++) store.tie(id, pick(others), 0.2 + random() * 0.6);
      },
      update: () => {
        const files = [{ filename: 'README.md', content: String(random()) }];
        store.db.updateStash(pick(alive()), { files });
      },
      rename: () => void store.db.updateStash(pick(alive()), { name: `Name ${random()}` }),
      read: () => store.read(pick(alive()), 1 + Math.floor(random() * 40)),
      archive: () => void store.db.archiveStash(pick(alive()), true),
      unarchive: () => void store.db.archiveStash(pick(alive()), false),
      link: () => {
        const [from, to] = [pick(alive()), pick(alive())];
        const as = pick(['part_of', 'see', 'replaces'] as const);
        if (from !== to) store.db.setStashNotes(from, { links: [{ to, as }] });
      },
      delete: () => void (alive().length > 15 && store.db.deleteStash(pick(alive()))),
      day: () => pass(DAY),
      fortnight: () => pass(14 * DAY),
      minute: () => pass(MINUTE),
      restart: () => store.restart(),
      reindex: () => {
        store.db.knowledge.db.exec('DELETE FROM stash_index');
        store.refresh();
        store.db.knowledge.db.exec(
          "INSERT INTO stash_index SELECT NULL, id, 1, 1, '', '', '', 1 FROM stashes",
        );
      },
      import: () => {
        store.db.importAllData(store.db.exportAllData());
        steps.reindex();
      },
    };

    const done = new Map<string, number>();
    let [before, swaps, deaths] = [store.places(), 0, 0];
    for (let i = 0; i < 600; i++) {
      const name = pick(Object.keys(steps));
      const wasFull = before.size === 20;
      steps[name]();
      done.set(name, (done.get(name) ?? 0) + 1);
      store.refresh();

      const after = store.places();
      const { came, left } = compare(before, after);
      const swapped = left.filter((id) => !isEnded(id));
      if (name !== 'day' && name !== 'fortnight') expect(swapped).toEqual([]);
      expect(swapped.length).toBeLessThanOrEqual(2);
      if (wasFull) expect(came.length).toBeLessThanOrEqual(left.length);
      for (const id of came) expect(isEnded(id)).toBe(false);
      swaps += swapped.length;
      deaths += left.length - swapped.length;
      before = after;
    }
    // The run was one that could have moved something.
    expect(done.size).toBe(Object.keys(steps).length);
    expect(swaps).toBeGreaterThan(5);
    expect(deaths).toBeGreaterThan(20);
  });
});

describe('two processes on one file', () => {
  let other: MapFixture;
  beforeEach(() => {
    store.db.close();
    store = new MapFixture(path.join(dir, 'shared.db'));
    other = new MapFixture(store.path);
  });
  afterEach(() => other.db.close());

  /** Runs both refreshes step by step, in turns. */
  function refreshTogether(): void {
    const both = [store, other].map(({ db }) => db.knowledge.map.refresh());
    while (both.map((run) => run.next().done).includes(false));
  }

  it('lay out one map', () => {
    store.addMany(25);
    refreshTogether();
    expect(store.places().size).toBe(20);
    expect(other.places()).toEqual(store.places());
  });

  it('fill free cells and swap once', () => {
    const ids = store.addMany(26);
    ids.slice(0, 20).forEach((id) => store.read(id, 15));
    refreshTogether();
    const before = store.places();
    for (const id of ids.slice(20)) store.read(id, 500);
    store.db.deleteStash(ids[0]);
    other.db.deleteStash(ids[1]);
    pass(DAY);
    refreshTogether();
    const { came, left } = compare(before, store.places());
    expect([came.length, left.length]).toEqual([4, 4]);
    expect(store.places().size).toBe(20);
  });

  it('wait for each other between two steps, not in one', () => {
    store.addMany(30);
    const { map } = store.db.knowledge;
    const refreshWhileTheOtherWrites = () => {
      const run = map.refresh();
      other.db.knowledge.db.exec('BEGIN IMMEDIATE');
      let step = run.next();
      while (!step.done && step.value !== 'busy') step = run.next();
      expect([step, run.next()]).toEqual(Array(2).fill({ done: false, value: 'busy' }));
      other.db.knowledge.db.exec('COMMIT');
      while (!run.next().done);
      expect(store.places().size).toBe(20);
    };
    refreshWhileTheOtherWrites();
    const [first, second] = store.places().keys();
    store.db.deleteStash(first);
    refreshWhileTheOtherWrites();
    store.db.archiveStash(second, true);
    store.refresh();
    pass(MINUTE);
    refreshWhileTheOtherWrites();
    expect(store.places().has(second)).toBe(false);
  });

  it('do not place what the other one deleted or ended meanwhile', () => {
    const ids = store.addMany(20);
    const run = store.db.knowledge.map.refresh();
    for (let i = 0; i < 3; i++) run.next();
    other.db.deleteStash(ids[0]);
    other.db.archiveStash(ids[1], true);
    while (!run.next().done);
    expect([...store.places().keys()].sort()).toEqual(ids.slice(2).sort());

    const late = store.db.knowledge.map.refresh();
    const [a, b] = [store.add('A'), store.add('B')];
    late.next();
    other.db.deleteStash(a);
    while (!late.next().done);
    expect(compare(new Map(), store.places()).came).toContain(b);
  });
});

describe('belongs', () => {
  /** Twenty main stashes and one more that is none. */
  function full() {
    const ids = store.addMany(20);
    ids.forEach((id, i) => store.read(id, 100 - i));
    const leaf = store.add('Leaf');
    store.refresh();
    return { ids, leaf, belongs: () => store.db.knowledge.map.belongs([leaf, ids[0]]) };
  }

  it('is the strongest tie to a main stash, from weight 0.2, never for a main stash', () => {
    const { ids, leaf, belongs } = full();
    const outside = store.add('Outside');
    store.tie(leaf, outside, 0.9);
    store.tie(leaf, ids[1], 0.19);
    expect(belongs()).toEqual(new Map());
    store.tie(leaf, ids[2], 0.3, 'named here');
    store.tie(leaf, ids[3], 0.2);
    store.tie(ids[0], ids[1], 0.9);
    store.db.setStashNotes(ids[0], { links: [{ to: ids[1], as: 'part_of' }] });
    expect([...belongs()]).toEqual([[leaf, { id: ids[2], sign: 'Stash 2', why: 'named here' }]]);
    expect(store.db.knowledge.map.belongs([])).toEqual(new Map());
  });

  it('is what an agent says before anything else', () => {
    const { ids, leaf, belongs } = full();
    const outside = store.add('Outside');
    store.db.setStashNotes(leaf, {
      links: [
        { to: ids[4], as: 'see' },
        { to: outside, as: 'part_of' },
      ],
    });
    expect(belongs().get(leaf)).toEqual({ id: outside, sign: 'Outside', why: 'part_of' });
    // On the map it hangs on the main stash it is tied to.
    const leaves = store.db.knowledge.map.leaves(mains());
    expect([...leaves].filter(([, ties]) => ties.length > 0)).toMatchObject([
      [ids[4], [{ id: leaf, why: 'see back' }]],
    ]);
  });

  it('agrees with the map', () => {
    const { ids } = full();
    const random = randomNumbers(3);
    const others = store.addMany(40, 'Other');
    for (const id of others) {
      for (let i = 0; i < 3; i++) {
        // Few different weights, so that some are equal.
        store.tie(id, ids[Math.floor(random() * 20)], Math.round(random() * 5) / 10);
      }
    }
    const { map } = store.db.knowledge;
    const belongs = map.belongs(others);
    const homes = new Map(
      [...map.leaves(mains())].flatMap(([main, ties]) => ties.map((tie) => [tie.id, main])),
    );
    expect(homes.size).toBeGreaterThan(20);
    expect(new Map([...belongs].map(([id, home]) => [id, home.id]))).toEqual(homes);
  });
});

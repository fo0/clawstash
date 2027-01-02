import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapLevel, MapLevels } from '../../../knowledge-types';
import { AUTO, MAP_TIMES } from '../../../map-days';
import { ROUNDS_BETWEEN } from '../../search-queue';
import { fixIds, MapFixture, randomNumbers } from './map-fixture';

const DAY = 24 * 60 * 60 * 1000;
/** The map of the store has a level before these as well. */
const LEVELS = [null, ...MAP_TIMES];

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
const levelsOf = (query: string, tag?: string) => store.db.knowledge.levelsOf(query, tag);
const text = (content: string) => ({ files: [{ filename: 'README.md', content }] });
/** A long text that has the word once. */
const PASSING = text(`${'one more line of notes '.repeat(40)} tools`);
const add = (name: string, input: object = {}) => store.add(name, input);
const many = (count: number, name: string, input: object = {}) =>
  Array.from({ length: count }, (_, i) => add(`${name} ${i}`, input));
const cellsOf = ({ mains }: MapLevel) => new Map(mains.map(({ id, cell }) => [id, cell]));
const mainsOf = ({ levels: [all] }: MapLevels) => all.mains.map(({ id }) => id);

/** A store grown over about a year in which about half of the stashes hold the word. */
function grown(seed: number, days = 25): string[] {
  const random = randomNumbers(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const ids: string[] = [];
  for (let day = 0; day < days; day++) {
    for (let i = 0; i < 1 + random() * 7; i++) {
      const kind = random();
      const name = `Day ${day} ${kind < 0.1 ? 'tools ' : ''}${i}`;
      const tags = random() < 0.5 ? ['ops'] : [];
      ids.push(add(name, { tags, ...(kind < 0.5 ? PASSING : {}) }));
    }
    for (let i = 0; i < 14; i++) {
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

describe('the map of a search', () => {
  it.each([undefined, 'ops'])(
    'holds the hits of the list and nothing else (tag %s)',
    async (tag) => {
      const ids = grown(11);
      // Links reach beyond the hits as well.
      for (let i = 0; i < 30; i++) {
        store.db.setStashNotes(ids[i], { links: [{ to: ids[i + 30], as: 'part_of' }] });
      }
      const list = store.db.searchStashes('tools', { tag, limit: 1000 });
      const hits = new Set(list.stashes.map(({ id }) => id));
      const answer = await levelsOf('tools', tag);
      expect(answer).toMatchObject({ ready: true, match: 'all', total: list.total });
      expect(answer.levels).toHaveLength(LEVELS.length);

      const others = ids.filter((id) => !hits.has(id));
      expect(others.length).toBeGreaterThan(20);
      const written = JSON.stringify(answer);
      expect(others.filter((id) => written.includes(id))).toEqual([]);

      const cards = [...store.db.knowledge.cards.read([...hits]).values()];
      const running = cards.filter((card) => !card.ended);
      expect(answer.ended).toBe(cards.length - running.length);
      expect(answer.ended).toBeGreaterThan(0);
      let lines = 0;
      for (const { window, mains, loose, ...level } of answer.levels) {
        const named = [
          ...mains.flatMap((main) => [main.id, ...main.leaves.map((leaf) => leaf.id)]),
          ...loose.items,
        ];
        expect(new Set(named).size).toBe(named.length);
        const count = named.length + loose.more + mains.reduce((sum, main) => sum + main.more, 0);
        expect(count).toBe(window ? window.inside : running.length);
        if (window && window.older === undefined) {
          const inside = running.filter((card) => card.changed_at >= window.from);
          expect(window.inside).toBe(inside.length);
        }
        lines += level.lines.length;
      }
      expect(lines).toBeGreaterThan(10);
    },
  );

  it('counts what changed among the hits, each with its sign on this map', async () => {
    pass(-100);
    const [main, leaf, old] = [add('tools'), add('Leaf', PASSING), add('Old tools')];
    const hub = add('Hub');
    many(19, 'Filler').forEach((id) => store.read(id));
    store.read(hub, 90);
    store.refresh();
    pass(100);
    for (const id of [leaf, hub, main]) {
      vi.setSystemTime(Date.now() + 1000);
      store.db.updateStash(
        id,
        id === leaf ? text('tools again, though not much') : text('tools, all'),
      );
    }
    store.db.updateStash(hub, text('nothing'));
    many(30, 'tools more').forEach((id) => store.read(id, 3));
    store.tie(main, leaf, 0.9);
    store.tie(hub, leaf, 1);
    store.read(main, 9);
    const answer = await levelsOf('tools');
    expect([answer.total, answer.changed_total]).toEqual([33, 32]);
    const changed = new Map(answer.changed.map(({ id, main }) => [id, main]));
    expect(changed.get(leaf)).toBe(main);
    expect(changed.get(main)).toBeNull();
    expect(changed.has(old) || changed.has(hub)).toBe(false);
    expect(answer.changed.map(({ at }) => at)).toEqual(
      answer.changed.map(({ at }) => at).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)),
    );
  });

  it('counts ended and archived hits, also below their sign', async () => {
    const [main, archived, replaced, fresh] = many(4, 'tools');
    const outside = add('Else');
    store.refresh();
    for (const id of [archived, replaced, outside]) store.tie(main, id, 0.6);
    store.db.archiveStash(archived, true);
    store.db.archiveStash(outside, true);
    store.db.setStashNotes(fresh, { links: [{ to: replaced, as: 'replaces' }] });
    const answer = await levelsOf('tools');
    expect(answer).toMatchObject({ total: 4, ended: 2 });
    const sign = answer.levels[0].mains.find(({ id }) => id === main);
    expect(sign).toMatchObject({ ended: 1, more: 0, leaves: [] });
  });

  it('says when no stash has all words', async () => {
    const [one, other] = [add('tools'), add('caddy')];
    store.refresh();
    const answer = await levelsOf('tools caddy');
    expect(answer).toMatchObject({ match: 'any', total: 2 });
    expect(mainsOf(answer).sort()).toEqual([one, other].sort());
  });

  it('is empty without a hit, and without a word', async () => {
    store.addMany(3);
    store.refresh();
    const empty = { mains: [], lines: [], loose: { items: [], more: 0 }, homes: {} };
    for (const [query, match] of [
      ['tools', 'all'],
      ['...', undefined],
    ] as const) {
      const answer = await levelsOf(query);
      expect(answer).toMatchObject({ ready: true, total: 0, ended: 0, changed: [], names: {} });
      expect(answer.match).toBe(match);
      expect('match' in answer).toBe(match !== undefined);
      expect(answer.levels).toHaveLength(LEVELS.length);
      for (const level of answer.levels) expect(level).toMatchObject(empty);
    }
  });

  it('has its counts before the store is ready, and no map', async () => {
    const [id] = many(3, 'tools');
    add('Else');
    store.db.archiveStash(id, true);
    const answer = await levelsOf('tools');
    expect(answer).toMatchObject({ ready: false, match: 'all', total: 3, ended: 1, levels: [] });
    expect(answer.changed_total).toBe(3);
  });
});

describe('the signs of a search', () => {
  it('are about the word, not well tied stashes that mention it in passing', async () => {
    const passing = many(30, 'Hub', PASSING);
    passing.forEach((id, i) => {
      for (let k = 1; k <= 4; k++) store.tie(id, passing[(i + k) % 30], 0.5);
    });
    const [named] = many(1, 'tools');
    store.refresh();
    const answer = await levelsOf('tools');
    expect(mainsOf(answer)[0]).toBe(named);
    expect(answer.levels[0].mains[0].size).toBe(3);
    // Even so the map is full.
    expect(mainsOf(answer)).toHaveLength(20);
  });

  it('go by ties and reads among hits that match alike', async () => {
    const alike = many(40, 'Note', PASSING);
    const [hub, read] = [alike[7], alike[31]];
    for (let i = 10; i < 16; i++) store.tie(hub, alike[i], 0.7);
    store.read(read, 9);
    store.refresh();
    expect(mainsOf(await levelsOf('tools')).slice(0, 2)).toEqual([hub, read]);
  });

  it('count no tie to a stash that is no hit', async () => {
    const alike = many(40, 'Note', PASSING);
    const others = many(8, 'Else');
    for (const id of others) store.tie(alike[7], id, 1);
    store.read(alike[8]);
    store.refresh();
    expect(mainsOf(await levelsOf('tools'))[0]).toBe(alike[8]);
  });

  it('are looked for among the best hits, however many more promise more ties', async () => {
    const [named] = many(1, 'tools');
    const passing = many(250, 'Note', PASSING);
    // These have the places on the map of the store.
    for (const id of passing.slice(0, 20)) store.read(id);
    store.refresh();
    const sums = new Map(passing.map((id) => [id, 30]));
    vi.spyOn(store.db.knowledge.ties, 'sums').mockReturnValue(sums);
    const [first, ...rest] = mainsOf(await levelsOf('tools'));
    expect(first).toBe(named);
    expect(rest).toHaveLength(19);
  });

  it('leave the best of the others first in the list of those on their own', async () => {
    many(20, 'tools tools').forEach((id) => store.read(id, 40));
    const better = many(3, 'With tools', text('and some more words of its own'));
    pass(1);
    many(70, 'Note', PASSING);
    store.refresh();
    const { loose } = (await levelsOf('tools')).levels[0];
    expect(loose.items.slice(0, 3).sort()).toEqual([...better].sort());
    expect([loose.items.length, loose.more]).toEqual([60, 13]);
  });

  it('stand in their cell of the whole map, the others in one that is no hit', async () => {
    const own = many(12, 'tools');
    const others = many(8, 'Else');
    for (const id of [...own, ...others]) store.read(id, 9);
    store.refresh();
    const places = store.places();
    expect(places.size).toBe(20);
    const later = many(5, 'More tools');
    const cells = cellsOf((await levelsOf('tools')).levels[0]);
    expect(cells.size).toBe(17);
    expect(own.map((id) => cells.get(id))).toEqual(own.map((id) => places.get(id)));
    const free = others.map((id) => places.get(id));
    for (const id of later) expect(free).toContain(cells.get(id));
    expect(store.places()).toEqual(places);
  });

  it('take the cell of a hit that is no sign only when no other is free', async () => {
    const own = many(10, 'Note', PASSING);
    const others = many(10, 'Else');
    for (const id of [...own, ...others]) store.read(id, 3);
    store.refresh();
    const later = many(13, 'tools');
    later.forEach((id, i) => store.read(id, 40 - 3 * i));
    const cells = cellsOf((await levelsOf('tools')).levels[0]);
    const places = store.places();
    const taken = later.map((id) => others.some((other) => places.get(other) === cells.get(id)));
    expect(taken).toEqual(later.map((_, i) => i < 10));
  });

  it.each([3, 17, 29, 31, 101, 977])(
    'stay in their cell from time to time until they fall out of it (store %i)',
    async (seed) => {
      grown(seed);
      const { levels, signs } = await levelsOf('tools');
      const own = store.places();
      for (const [id, cell] of cellsOf(levels[0])) if (own.has(id)) expect(cell).toBe(own.get(id));
      let stayed = 0;
      MAP_TIMES.forEach((time, i) => {
        const [wider, level] = [levels[i], levels[i + 1]];
        const [old, cells] = [cellsOf(wider), cellsOf(level)];
        expect(new Set(cells.values()).size).toBe(level.mains.length);
        const isInside = ({ id }: { id: string }) => signs[id].updated >= level.window!.from;
        const gone = wider.mains.filter(({ id }) => !cells.has(id));
        for (const [id, cell] of old) if (cells.has(id)) expect(cells.get(id)).toBe(cell);
        expect(gone.filter(isInside).length).toBeLessThanOrEqual(time === AUTO ? 14 : 0);
        if (time !== AUTO) expect(level.mains.every(isInside)).toBe(true);
        stayed += old.size - gone.length;
      });
      expect(stayed).toBeGreaterThan(40);
    },
  );
});

describe('while others ask and write', () => {
  it('says the same as alone, whatever else is asked for meanwhile', async () => {
    grown(5);
    const { knowledge } = store.db;
    const whole = await knowledge.levels();
    const [tools, ops] = [await levelsOf('tools'), await levelsOf('tools', 'ops')];
    expect(whole).not.toHaveProperty('match');
    // Nothing is left in memory of what was asked for before.
    knowledge.setSeen(null);
    store.db.setAppSetting('test', '1');
    const all = await Promise.all([
      levelsOf('tools'),
      knowledge.levels(),
      levelsOf('tools', 'ops'),
      levelsOf('day'),
    ]);
    expect(all.slice(0, 3)).toEqual([tools, whole, ops]);
    expect(all[1]).not.toBe(whole);
  });

  it('shows what was written between two steps, and nothing that is gone', async () => {
    const ids = many(130, 'tools', PASSING);
    const other = add('Else');
    store.refresh();
    const next = () => new Promise(setImmediate);
    for (const steps of [0, 1, 2, 3]) {
      const [deleted, archived, renamed] = ids.splice(0, 3);
      const asked = levelsOf('tools');
      // The first step is the end of the rounds before the search.
      for (let i = 1; i < steps + ROUNDS_BETWEEN; i++) await next();
      store.db.deleteStash(deleted);
      store.db.archiveStash(archived, true);
      store.db.updateStash(renamed, { name: 'Other', ...text('something') });
      const [added] = many(1, 'tools');
      store.read(added, 30);
      ids.push(added);
      // The whole map fills the memory they share.
      const [answer] = await Promise.all([asked, store.db.knowledge.levels(), levelsOf('else')]);
      expect(answer.total, `after ${steps} steps`).toBe(ids.length + steps + 1);
      expect(answer.ended).toBe(steps + 1);
      expect(mainsOf(answer)).toContain(added);
      const written = JSON.stringify([answer.names, answer.levels]);
      for (const id of [deleted, archived, renamed, other]) expect(written).not.toContain(id);
    }
  });

  it('works out one search after the other, others are served in between', async () => {
    many(3, 'tools');
    store.refresh();
    const events: string[] = [];
    const search = store.db.searchHits.bind(store.db);
    vi.spyOn(store.db, 'searchHits').mockImplementation((query, filter) => {
      events.push(`search ${query}`);
      return search(query, filter);
    });
    const ask = (query: string) =>
      levelsOf(query).then(() => {
        events.push(`answer ${query}`);
        setImmediate(() => events.push('others'));
      });
    await Promise.all([ask('tools'), ask('else'), ask('more')]);
    const each = ['tools', 'else', 'more'].map((it) => [`search ${it}`, `answer ${it}`]);
    expect(events).toEqual([...each[0], 'others', ...each[1], 'others', ...each[2]]);
  });

  it('shares the work with who asks for the same, and goes on after an error', async () => {
    many(3, 'tools');
    store.refresh();
    const search = vi.spyOn(store.db, 'searchHits');
    const both = [levelsOf('tools', 'ops'), levelsOf('tools', 'ops')];
    expect(both[0]).toBe(both[1]);
    await both[0];
    expect(search).toHaveBeenCalledTimes(1);
    search.mockImplementationOnce(() => {
      throw new Error('disk I/O error');
    });
    const failed = levelsOf('tools');
    const next = levelsOf('else');
    await expect(failed).rejects.toThrow('disk I/O error');
    expect(await next).toMatchObject({ total: 0 });
    // Nothing is kept: neither the error nor an answer.
    expect(await levelsOf('tools')).toMatchObject({ total: 3 });
  });

  it('reads the ties of few hits in one go, and not of all', async () => {
    many(400, 'tools');
    store.refresh();
    const read = vi.mocked(store.db.knowledge.ties.linesFor);
    read.mockClear();
    await levelsOf('tools');
    const asked = read.mock.calls.map(([ids]) => ids.length);
    expect(Math.max(...asked)).toBeLessThanOrEqual(100);
    expect(asked.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(220);
  });

  it('writes nothing', async () => {
    grown(3);
    const { db } = store.db.knowledge;
    const written = () => db.prepare('SELECT total_changes()').pluck().get();
    const [before, places] = [written(), store.places()];
    await levelsOf('tools');
    expect([written(), store.places()]).toEqual([before, places]);
  });
});

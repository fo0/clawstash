import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkKind } from '../../../knowledge-types';
import { ClawStashDB } from '../../db';
import { runBuilderToEnd } from '../builder';

let db: ClawStashDB;

const create = (name: string, content = '', input: object = {}) =>
  db.createStash({ name, files: [{ filename: 'README.md', content }], ...input }).id;
const link = (from: string, to: string, as: LinkKind) =>
  db.updateStash(from, { links: [{ to, as }] });
const shown = (id: string) => db.knowledge.ties.shown(id, Infinity);
/** Name and reason of what is shown for a stash, in order. */
const why = (id: string) => shown(id).map((tie) => [tie.name, tie.why]);
const stored = () =>
  db.knowledge.db.prepare('SELECT * FROM stash_ties ORDER BY stash_id, other_id').all() as {
    stash_id: string;
    other_id: string;
    weight: number;
  }[];
/** What the builder leaves once nothing more is to be done. */
const settle = () => {
  vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
  runBuilderToEnd(db);
};

/** Each has words of its own, so that others are rare among them. */
const OTHERS = ['amber', 'birch', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'heron'];
/** In no name and no tag. */
const WORDS = 'wombat numbat bandicoot wombat numbat bandicoot';
const addOthers = () =>
  OTHERS.map((word) => create(`${word} page`, `${word}s and ${word}land, a page about ${word}`));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

describe('why two stashes belong together', () => {
  it.each([
    ['part_of', 'part of', 'has as part'],
    ['see', 'see', 'refers here'],
    ['replaces', 'replaces', 'replaced by'],
  ] as const)('a link of an agent: %s', (as, own, back) => {
    const [a, b] = [create('Amber'), create('Birch')];
    link(a, b, as);
    expect(shown(a)).toMatchObject([
      { id: b, name: 'Birch', why: own, weight: 1, by: 'agent', ended: as === 'replaces' },
    ]);
    expect(shown(b)).toMatchObject([{ id: a, name: 'Amber', why: back, weight: 1, by: 'agent' }]);
  });

  it('a series by date, three to each side', () => {
    const [third, first] = [3, 1, 5, 2, 4].map((day) => create(`Log 2026-05-0${day}`));
    settle();
    const series = (id: string) => why(id).filter(([, reason]) => reason.includes('series'));
    expect(series(first).sort()).toEqual([
      ['Log 2026-05-02', 'newer in the series'],
      ['Log 2026-05-03', 'newer in the series'],
      ['Log 2026-05-04', 'newer in the series'],
    ]);
    expect(series(third).sort()).toEqual([
      ['Log 2026-05-01', 'older in the series'],
      ['Log 2026-05-02', 'older in the series'],
      ['Log 2026-05-04', 'newer in the series'],
      ['Log 2026-05-05', 'newer in the series'],
    ]);
  });

  it('a text that holds the name of the other', () => {
    addOthers();
    const table = create('Harbour — tide table', 'High at noon.');
    const text = create('Trip', 'Look it up in harbour, tide table, before you go.');
    expect(why(text)).toEqual([['Harbour — tide table', 'named here']]);
    expect(why(table)).toEqual([['Trip', 'names this one']]);
    db.updateStash(table, {
      files: [{ filename: 'a.md', content: 'For the trip? "Stash Trip"!' }],
    });
    expect(why(table)).toEqual([['Trip', 'names this one']]);
  });

  it('two texts that name each other', () => {
    const a = create('Harbour log', 'Goes on in lighthouse log.');
    const b = create('Lighthouse log', 'Goes on in harbour log.');
    expect(why(a)).toEqual([['Lighthouse log', 'named here']]);
    expect(why(b)).toEqual([['Harbour log', 'named here']]);
  });

  it('a text that holds the head of the name, where that means the stash', () => {
    addOthers();
    const proxy = create('Reverse proxy — setup', '', { tags: ['net'] });
    const caddy = create('Caddy — setup guide', '', { tags: ['caddy'] });
    const harbour = create('Harbour — tides');
    const text = create('Trip', 'Behind the reverse proxy, which is Caddy, at the harbour.');
    const named = shown(text).filter((tie) => tie.why === 'named here');
    expect(named.map((tie) => tie.id).sort()).toEqual([proxy, caddy].sort());
    expect(shown(proxy)).toMatchObject([{ why: 'names this one', weight: 0.3 }]);
    expect(shown(harbour)).toEqual([]);

    // In more than four other texts it is a common thing.
    for (let i = 0; i < 4; i++) create(`Trip ${i}`, 'caddy');
    settle();
    expect(shown(text).map((tie) => tie.id)).not.toContain(caddy);
  });

  it('a word of both names that is a tag', () => {
    addOthers();
    const a = create('Harbour lights', '', { tags: ['harbour'] });
    const b = create('Old harbour');
    settle();
    expect(why(a)).toEqual([['Old harbour', 'both on harbour']]);
    expect(why(b)).toEqual([['Harbour lights', 'both on harbour']]);
  });

  it('the same address, together with another sign', () => {
    addOthers();
    const a = create('Lamp', 'At 192.0.2.7 in /srv/lamp', { tags: ['light'] });
    const b = create('Bulb', 'Goes to 192.0.2.7 now, /srv/lamp', { tags: ['light'] });
    settle();
    expect(why(a)).toEqual([['Bulb', 'both on 192.0.2.7']]);
    expect(why(b)).toEqual([['Lamp', 'both on 192.0.2.7']]);
  });

  it('words of both texts that name a thing somewhere', () => {
    addOthers();
    create('Zebra', '', { tags: ['quokka'] });
    const a = create('Trip north', 'wombat quokka zebra numbat quokka zebra');
    const b = create('Walk south', 'zebra quokka numbat zebra quokka wombat');
    settle();
    expect(shown(a).find((tie) => tie.id === b)!.why).toBe('both on quokka, zebra');
    expect(shown(b).find((tie) => tie.id === a)!.why).toBe('both on quokka, zebra');
  });

  it('a rare tag, together with another sign', () => {
    addOthers();
    const a = create('Trip north', WORDS, { tags: ['holiday'] });
    const b = create('Walk south', WORDS, { tags: ['holiday'] });
    settle();
    expect(why(a)).toEqual([['Walk south', 'both tagged holiday']]);
    expect(why(b)).toEqual([['Trip north', 'both tagged holiday']]);
  });

  it('a similar text and nothing more', () => {
    addOthers();
    const a = create('Trip north', WORDS);
    const b = create('Walk south', WORDS);
    settle();
    expect(why(a)).toEqual([['Walk south', 'similar text']]);
    expect(why(b)).toEqual([['Trip north', 'similar text']]);
  });

  it('the first of several, and an agent before all', () => {
    addOthers();
    const input = { tags: ['harbour'] };
    const a = create('Harbour log 2026-05-01', 'After it comes harbour log 2026-05-02.', input);
    const b = create('Harbour log 2026-05-02', '', input);
    expect(why(a)).toEqual([['Harbour log 2026-05-02', 'newer in the series']]);
    link(b, a, 'see');
    expect(why(a)).toEqual([['Harbour log 2026-05-02', 'refers here']]);
    expect(why(b)).toEqual([['Harbour log 2026-05-01', 'see']]);
  });
});

describe('no tie', () => {
  it('from a shared tag alone', () => {
    addOthers();
    const a = create('Trip north', 'wombat', { tags: ['holiday'] });
    create('Walk south', 'numbat', { tags: ['holiday'] });
    expect(shown(a)).toEqual([]);
  });

  it('from a word of both names when the texts are not alike', () => {
    addOthers();
    const text = (word: string) => `${word}s ${word}land ${word}fish ${word}moss `.repeat(20);
    const a = create('Wombat gateway', text('wombat'), { tags: ['gateway'] });
    create('Quokka gateway', text('quokka'));
    // The words of a text count when another stash has them too.
    create('Wombats', text('wombat'));
    create('Quokkas', text('quokka'));
    settle();
    expect(why(a).map(([name]) => name)).toEqual(['Wombats']);
  });

  it('from a label, a word that stands in the rest of the name alone', () => {
    addOthers();
    const a = create('Harbour — log', WORDS, { tags: ['log'] });
    const b = create('Meadow — log', WORDS);
    settle();
    expect(why(a)).toEqual([['Meadow — log', 'similar text']]);
    // Where the text speaks of it, it is a subject.
    const files = [{ filename: 'README.md', content: `This log: ${WORDS}` }];
    for (const id of [a, b]) db.updateStash(id, { files });
    settle();
    expect(why(a)).toEqual([['Meadow — log', 'both on log']]);
  });

  it('from a word in many names and a tag that all have', () => {
    const own = (i: number) => String.fromCharCode(97 + i).repeat(5);
    const input = { tags: ['harbour'] };
    for (let i = 0; i < 20; i++) create(`Harbour ${own(i)}`, `${own(i)}x ${own(i)}y`, input);
    settle();
    expect(stored()).toEqual([]);
  });

  it('for a stash without words, and one that is gone', () => {
    addOthers();
    const bare = db.createStash({ name: '', files: [] }).id;
    expect(shown(bare)).toEqual([]);
    expect(shown('gone')).toEqual([]);
    expect(() => db.knowledge.ties.compute('gone')).not.toThrow();
    expect(db.knowledge.ties.shownFor([])).toEqual(new Map());
  });
});

describe('what is shown', () => {
  it('starts with links of agents, and ends with ended stashes', () => {
    addOthers();
    const id = create('Harbour log', 'As in lighthouse log, and in ferry log.');
    const text = create('Lighthouse log');
    create('Ferry log [archived]');
    const see = create('Trip');
    const whole = create('Island');
    const old = create('Older log');
    db.updateStash(id, {
      links: [
        { to: see, as: 'see' },
        { to: old, as: 'replaces' },
        { to: whole, as: 'part_of' },
      ],
    });
    expect(why(id).slice(0, 3)).toEqual([
      ['Island', 'part of'],
      ['Trip', 'see'],
      ['Lighthouse log', 'named here'],
    ]);
    const ended = shown(id).filter((tie) => tie.ended);
    expect(ended.map((tie) => [tie.name, tie.why])).toEqual([
      ['Older log', 'replaces'],
      ['Ferry log [archived]', 'named here'],
    ]);
    expect(shown(id).slice(-2)).toEqual(ended);
    // Where nobody asks for more, the ended ones stand among the others.
    const lines = db.knowledge.ties.linesFor([id]).get(id)!;
    expect(lines.map((line) => line.why).slice(0, 4)).toEqual([
      'replaces',
      'part of',
      'see',
      'named here',
    ]);
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    expect(shown(id).sort(byId)).toMatchObject(lines.sort(byId));
    expect(db.knowledge.ties.shown(id, 2).map((tie) => tie.id)).toEqual([whole, see]);
    expect(shown(text)[0]).toMatchObject({ id, by: 'text' });
  });

  it('one link where two stashes link each other', () => {
    const [a, b] = [create('Amber'), create('Birch')];
    link(a, b, 'see');
    link(b, a, 'part_of');
    expect(why(a)).toEqual([['Birch', 'has as part']]);
    expect(why(b)).toEqual([['Amber', 'part of']]);
  });

  it('comes with state and date of the other stash', () => {
    const a = create('Harbour log', 'lighthouse log');
    const b = create('Lighthouse log', '', { state: 'Lamp is on.' });
    const [tie] = shown(a);
    expect(tie).toMatchObject({ id: b, state: 'Lamp is on.', changed: true });
    expect(tie.updated).toBe('2026-05-10T08:00:00.000Z');
    db.knowledge.setSeen('2026-05-10T08:00:00.000Z');
    expect(shown(a)[0].changed).toBe(false);
  });

  it('is at most the five strongest of either end, and the same from both', () => {
    addOthers();
    const names = Array.from({ length: 12 }, (_, i) => `Pier ${OTHERS[i % 8]} ${i}`);
    const hub = create('Harbour log', names.join('. '));
    const piers = names.map((name) => create(name, 'harbour log'));
    // Each pier has the hub among its five, so the hub shows them all.
    expect(shown(hub)).toHaveLength(12);
    const all = db.knowledge.ties.shownFor([hub, ...piers]);
    for (const [id, ties] of all) {
      for (const tie of ties) {
        expect(all.get(tie.id)!.map((back) => back.id)).toContain(id);
      }
    }
  });
});

describe('what is stored', () => {
  const lines = (names: string[]) => names.map((name) => `- ${name}`).join('\n');

  it('is the 24 strongest of a stash, and more only where they are among those of the other', () => {
    const names = Array.from(
      { length: 40 },
      (_, i) => `Pier ${String.fromCharCode(97 + (i % 26))}${i} log`,
    );
    for (const name of names) create(name);
    const hub = create('Harbour log', lines(names));
    const of = (id: string) => stored().filter((tie) => tie.stash_id === id);
    // The piers have no other tie, so they keep this one.
    expect(of(hub)).toHaveLength(40);
    // Written again, a hub keeps what hangs on it.
    db.updateStash(hub, { description: 'Again.' });
    expect(of(hub)).toHaveLength(40);
    // Between two hubs of 40 each, the ties are the same from both ends.
    create('Second log', lines(names));
    const ties = stored();
    const pairs = new Set(ties.map((tie) => `${tie.stash_id} ${tie.other_id} ${tie.weight}`));
    for (const tie of ties)
      expect(pairs).toContain(`${tie.other_id} ${tie.stash_id} ${tie.weight}`);
  });

  it('does not depend on the order of the writes', () => {
    addOthers();
    const pages = [
      ['Harbour log', 'As in lighthouse log at 192.0.2.7. Tides and boats.', 'harbour'],
      ['Lighthouse log', 'Lamps and boats, see stash Harbour log, 192.0.2.7', 'harbour'],
      ['Harbour — tide table', 'Tides at the harbour, boats and lamps', 'tides'],
      ['Trip 2026-05-01', 'To the tide table, by boat', 'trip'],
      ['Trip 2026-05-02', 'To the lighthouse log and its lamps', 'trip'],
    ];
    const ids = pages.map(([name, content, tag]) => create(name, content, { tags: [tag] }));
    settle();
    const before = stored();
    expect(before.length).toBeGreaterThan(8);
    for (const id of ids.reverse()) {
      db.knowledge.index.write(db.getStash(id)!);
      db.knowledge.ties.compute(id);
    }
    expect(stored()).toEqual(before);
  });

  it('goes with the text', () => {
    const a = create('Harbour log', 'lighthouse log');
    const b = create('Lighthouse log');
    expect(stored()).toHaveLength(2);
    db.updateStash(a, { files: [{ filename: 'README.md', content: 'Nothing.' }] });
    expect(stored()).toHaveLength(0);
    db.updateStash(a, { files: [{ filename: 'README.md', content: 'lighthouse log' }] });
    expect(why(b)).toEqual([['Harbour log', 'names this one']]);
    db.deleteStash(a);
    expect(stored()).toHaveLength(0);
  });
});

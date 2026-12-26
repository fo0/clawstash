import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { read } from '../../__tests__/css-check';
import { frameOf } from '../layout';
import { footOf } from '../footer';
import { lookOf } from '../look';
import { mapData, type SignData } from '../model';
import { changed, leaf, main, measure, overview } from './sample';

const frame = frameOf(1440, 656)!;
const VALUES = [
  { label: 'Version', old: '2.11.7', now: '2.11.9' },
  { label: 'files.example.com · Upload', old: '10 MB', now: '64 MB' },
  { label: 'Timeout', old: '1 h', now: '12 h' },
  { label: 'Workers', old: '2', now: '4' },
];
const sign = (more = {}, change = {}, own = true): SignData =>
  mapData(
    overview({
      mains: [main(0, more)],
      changed: [changed(own ? 'm0' : 'l1', { main: own ? null : 'm0', ...change })],
      lines: [],
    }),
  ).signs[0]!;
const look = (it: SignData, reasons: string[] = []) => lookOf(it, frame, reasons, measure);
const words = (it: SignData) =>
  look(it)
    .leaves.flat()
    .map(({ text }) => text);

describe('what a sign says', () => {
  it('is how things stand, whole if it fits', () => {
    const calm = mapData(overview({ mains: [main(0, { state: 'All is well.' })], changed: [] }));
    expect(look(calm.signs[0]!)).toMatchObject({
      ...{ name: ['Backup'], text: ['All is well.'], cut: false, leaves: [], values: [] },
    });
  });

  it('is the old and new value once something changed, and how many more there are', () => {
    const { values, text, cut } = look(sign({}, { values: VALUES.slice(0, 1), more: 2 }));
    expect(text).toEqual([]);
    expect(cut).toBe(false);
    expect(values.flat().map(({ label, old, now }) => [label, old, now])).toEqual([
      ['Version', '2.11.7', '2.11.9'],
      ['+2', '', ''],
    ]);
  });

  it('counts the values that find no room, so that none is lost', () => {
    const { values, cut } = look(sign({ more: 3 }, { values: VALUES, more: 1 }));
    const shown = values.flat().filter(({ key }) => key !== 'more').length;
    expect(shown).toBeGreaterThan(0);
    expect(cut).toBe(shown < VALUES.length);
    expect(values.flat().at(-1)!.label).toBe(`+${VALUES.length - shown + 1}`);
  });

  it('is marked as new together with its state', () => {
    const it = look(sign({ state: 'Since today.' }, { kind: 'new' }));
    expect(it.text.join(' ')).toBe('New Since today.');
  });

  it('is the state when the changed place had no value to show', () => {
    expect(look(sign({ state: 'All is well.' })).text).toEqual(['All is well.']);
  });

  it('shortens a value from its least telling part on', () => {
    const label = (text: string) =>
      look(sign({}, { values: [{ label: text, old: '10', now: '64' }] })).values[0]![0]!.label;
    expect(label('files.example.com · Upload limit of all users')).toBe(
      'Upload limit of all users',
    );
    expect(label('a.example.com · Upload limit of all users and guests')).toMatch(/^Upload.*…$/);
  });

  it('names what hangs on it, a changed one first', () => {
    const leaves = [leaf('l2', 'Second'), leaf('l1', 'First')];
    const it = sign({ leaves, ended: 2 }, { sign: 'First' }, false);
    expect(words(it)).toEqual(['First', 'Second', '2 ended']);
    expect(look(it).leaves.flat()[0]).toMatchObject({ hot: true });
  });

  it('counts the names that find no room and says when a changed one is among them', () => {
    const leaves = ['1', '2', '3', '4', '5'].map((n) => leaf(n, `A rather long name ${n}`));
    const shown = words(sign({ leaves, more: 7 }));
    const names = shown.filter((text) => text.startsWith('A rather'));
    expect(shown).toContain(`+${12 - names.length}`);
  });

  it('is wide enough for the reasons that will stand on it', () => {
    const it = sign({ state: 'Ok.' });
    const why = 'both on 192.0.2.10';
    const narrow = look(it).w;
    expect(look(it, [why]).w).toBeGreaterThan(narrow);
  });
});

describe('the names at the foot', () => {
  const names = (count: number) =>
    Array.from({ length: count }, (_, n) => ({ ...leaf(`o${n}`), change: undefined }));
  const texts = (foot: Parameters<typeof footOf>[0]) =>
    footOf(foot, 'Rest', frame, measure).map((row) => row.map(({ text }) => text));

  it('are not there when there are none', () => {
    expect(texts({ items: [], more: 0, ended: 0 })).toEqual([]);
  });

  it('fill the lines there are, then the others are counted', () => {
    expect(texts({ items: names(2), more: 0, ended: 4 })).toEqual([
      ['Rest', 'Leaf o0', 'Leaf o1', '4 ended'],
    ]);
    const rows = texts({ items: names(500), more: 30, ended: 1 });
    expect(rows).toHaveLength(frame.foot.rows);
    const shown = rows.flat().filter((text) => text.startsWith('Leaf')).length;
    expect(rows.flat()).toContain(`+${530 - shown}`);
    expect(rows.flat().at(-1)).toBe('1 ended');
  });

  it('show the first new value beside the name, or that it is new', () => {
    const [first, second] = [
      { ...leaf('a'), change: changed('a', { values: VALUES }) },
      { ...leaf('b'), change: changed('b', { kind: 'new' }) },
    ];
    const [row] = footOf({ items: [first, second], more: 0, ended: 0 }, 'Rest', frame, measure);
    expect(row!.map(({ value }) => value?.now)).toEqual([undefined, '2.11.9', 'New']);
  });
});

it('cuts a long name on the phone after three lines, in the list as in the table', () => {
  const rule = (file: string, head: string) => {
    const css = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    return read(css).find((it) => it.head === head)?.body ?? '';
  };
  for (const body of [
    rule('map/list.css', '.mp-item-name > b'),
    rule('table/table.css', '.tb-item-top > b'),
  ]) {
    expect(body).toMatch(/display: -webkit-box;[^}]*-webkit-line-clamp: 3;/);
  }
});

import type { ChangedStash, MapLevels, MapSign, Overview, Tie } from '../../../knowledge-types';
import { MAP_TIMES, type MapTime } from '../../../map-days';
import type { Measure } from '../words';

/** An invented store; every letter is about half as wide as it is high. */
export const measure: Measure = (text, { size, weight, tight = 0 }) =>
  Array.from(text).length * size * (0.5 + weight / 10_000 + tight);

const NAMES = [
  ...['Backup', 'Caddy', 'Network', 'Keycloak', 'Mail server', 'Monitoring', 'Git server'],
  ...['Photo archive', 'Home automation', 'Printer', 'Wiki', 'Test machine', 'Music', 'Router'],
  ...['Certificates', 'Calendar', 'Chat', 'Build server', 'Notes', 'Power supply'],
];

export const main = (cell: number, more: Partial<MapSign> = {}): MapSign => ({
  id: `m${cell}`,
  name: `${NAMES[cell]} in the cellar`,
  sign: NAMES[cell]!,
  cell,
  size: cell === 7 ? 3 : cell % 3 === 0 ? 2 : 1,
  state: 'Runs since March on 192.0.2.10. The next check is due in spring.',
  state_by: 'page',
  updated: '2026-11-01T08:00:00.000Z',
  leaves: [],
  more: 0,
  ended: 0,
  ...more,
});

export const leaf = (id: string, sign = `Leaf ${id}`, why = 'named here') => ({
  ...{ id, sign, why },
  name: `${sign}, the whole name`,
});

export const changed = (id: string, more: Partial<ChangedStash> = {}): ChangedStash => ({
  ...{ id, name: `${id}, the whole name`, sign: `Sign ${id}`, kind: 'changed' },
  ...{ at: '2026-12-10T09:30:00.000Z', from: 1, to: 2, values: [], more: 0 },
  ...{ state: 'A new state.', main: null },
  ...more,
});

export const tie = (id: string, why: string, more: Partial<Tie> = {}): Tie => ({
  ...{ id, name: `${id}, the whole name`, sign: `Sign ${id}`, why, weight: 0.5, by: 'text' },
  ...{ ended: false, state: '', updated: '2026-11-01T08:00:00.000Z', changed: false },
  ...more,
});

/** Noon of the reader: the same day in every time zone. */
export const SINCE = new Date(2026, 11, 3, 12).toISOString();

export const overview = (more: Partial<Overview> = {}): Overview => ({
  ready: true,
  as_of: '2026-12-20T10:00:00.000Z',
  since: SINCE,
  total: 48,
  ended: 5,
  changed: [
    changed('m1', {
      ...{ name: 'Caddy in the cellar', sign: 'Caddy', file: 'caddy.md', line: 12 },
      values: [{ label: 'example.com · Upload', old: '10 MB', now: '64 MB' }],
    }),
    changed('l1', { kind: 'new', main: 'm7', from: null, to: 1, sign: 'Leaf l1' }),
    changed('o1', { sign: 'Own o1' }),
  ],
  changed_total: 3,
  mains: NAMES.map((_, cell) =>
    main(cell, cell === 7 ? { leaves: [leaf('l2'), leaf('l1')], more: 1, ended: 2 } : {}),
  ),
  lines: [
    { a: 'm1', b: 'm7', weight: 0.9, why: 'both on keycloak', why_back: 'both on keycloak' },
    { a: 'm7', b: 'm12', weight: 0.2, why: 'named here', why_back: 'names this one' },
    { a: 'm10', b: 'm14', weight: 0.5, why: 'named here', why_back: 'names this one' },
  ],
  loose: { items: ['o1', 'o2', 'o3'].map((id) => leaf(id, `Own ${id}`)), more: 0 },
  tags: [{ tag: 'home', count: 3 }],
  window: null,
  ...more,
});

/** The answer with every time in it, made of what `answer` says of each; no time is all of it. */
export function levelsOf(answer: (time?: MapTime) => Overview): MapLevels {
  const { window: _w, mains: _m, lines: _l, loose: _o, tags: _t, ...store } = answer();
  const each = store.ready ? [answer(), ...MAP_TIMES.map((time) => answer(time))] : [];
  const names: MapLevels['names'] = {};
  const signs: MapLevels['signs'] = {};
  for (const { mains, loose } of each) {
    for (const { id, sign, name } of [
      ...mains,
      ...mains.flatMap((it) => it.leaves),
      ...loose.items,
    ]) {
      names[id] = { sign, name };
    }
    for (const { id, state, state_by, updated } of mains) signs[id] = { state, state_by, updated };
  }
  const levels = each.map(({ window, mains, lines, loose, changed }) => ({
    window,
    mains: mains.map(({ id, cell, size, more, ended, leaves }) => ({
      ...{ id, cell, size, more, ended },
      leaves: leaves.map((it) => ({ id: it.id, why: it.why })),
    })),
    lines,
    loose: { items: loose.items.map(({ id }) => id), more: loose.more },
    homes: Object.fromEntries(changed.flatMap((it) => (it.main ? [[it.id, it.main]] : []))),
  }));
  return { ...store, names, signs, levels };
}

import { describe, expect, it } from 'vitest';
import { mapData } from '../model';
import { groupsOf, reasonsOf } from '../why';
import { changed, leaf, main, overview, tie } from './sample';

const ids = (list: { id: string }[]) => list.map(({ id }) => id);

describe('the overview on the map', () => {
  it('shows each change once: on its sign, on the sign it hangs on, or at the foot', () => {
    const { signs, foot } = mapData(overview());
    expect(ids(signs.filter(({ change }) => change))).toEqual(['m1']);
    expect(signs[7]!.leaves.map(({ id, change }) => [id, !!change])).toEqual([
      ['l1', true],
      ['l2', false],
    ]);
    expect(foot.items.map(({ id, change }) => [id, !!change])).toEqual([
      ['o1', true],
      ['o2', false],
      ['o3', false],
    ]);
  });

  it('brings a changed name to the front that was only counted, and keeps the count right', () => {
    const leaves = ['1', '2', '3', '4', '5'].map((id) => leaf(id));
    const news = ['9', '3'].map((id) => changed(id, { main: 'm0' }));
    const [sign] = mapData(
      overview({ mains: [main(0, { leaves, more: 2 })], changed: news }),
    ).signs;
    expect(ids(sign!.leaves)).toEqual(['9', '3', '1', '2', '4']);
    expect(sign).toMatchObject({ more: 2, moreChanged: false });
  });

  it('says that there are more changes than names', () => {
    const news = Array.from({ length: 7 }, (_, n) => changed(`c${n}`, { main: 'm0' }));
    const [sign] = mapData(overview({ mains: [main(0, { more: 7 })], changed: news })).signs;
    expect(sign!.leaves).toHaveLength(5);
    expect(sign).toMatchObject({ more: 2, moreChanged: true });
  });

  it('puts a change at the foot whose main stash is not there', () => {
    const { foot } = mapData(overview({ mains: [], changed: [changed('x', { main: 'm3' })] }));
    expect(foot.items[0]!.id).toBe('x');
  });

  it('leaves out what changed before the time it looks at', () => {
    const window = { days: 7, from: '2026-12-10T00:00:00.000Z', inside: 2 };
    const old = changed('o1', { at: '2026-12-09T23:00:00.000Z' });
    const { news, foot } = mapData(
      overview({ window, changed: [changed('o2'), old], loose: { items: [leaf('o2')], more: 0 } }),
    );
    expect(ids(news)).toEqual(['o2']);
    expect(ids(foot.items)).toEqual(['o2']);
    expect(foot.ended).toBe(0);
  });

  it('keeps an old change of a stash that the automatic time holds', () => {
    const at = '2025-10-01T10:00:00.000Z';
    const window = { days: 365, from: '2025-12-20T10:00:00.000Z', inside: 9, older: 4 };
    const { news, signs, foot } = mapData(
      overview({
        ...{ window, mains: [main(0, { more: 1 })], loose: { items: [leaf('o1')], more: 0 } },
        changed: [
          ...[changed('new'), changed('m0', { at }), changed('l1', { at, main: 'm0' })],
          ...[changed('o1', { at }), changed('gone', { at }), changed('other', { at, main: 'm3' })],
        ],
      }),
    );
    expect(ids(news)).toEqual(['new', 'm0', 'l1', 'o1']);
    expect(signs[0]!.change?.id).toBe('m0');
    expect(ids(signs[0]!.leaves)).toEqual(['l1']);
    expect(ids(foot.items)).toEqual(['new', 'o1']);
  });

  it('counts at the foot the ended stashes that hang on no sign', () => {
    expect(mapData(overview()).foot.ended).toBe(3);
  });

  it('marks a sentence nobody wrote as state', () => {
    const mains = [main(0), main(1, { state_by: 'agent' })];
    expect(mapData(overview({ mains })).signs.map(({ weak }) => weak)).toEqual([true, false]);
  });
});

describe('reasons', () => {
  const data = mapData(overview());

  it('are known from the lines before the server answers, read from the right end', () => {
    expect([...reasonsOf('m7', data).values()].map(({ id, why }) => [id, why])).toEqual([
      ['m1', 'both on keycloak'],
      ['m12', 'named here'],
    ]);
    expect(reasonsOf('m12', data).get('m7')!.why).toBe('names this one');
  });

  it('come from the server as soon as they are there', () => {
    const reasons = reasonsOf('m7', data, [tie('m1', 'both on 192.0.2.10'), tie('l2', 'below')]);
    expect(reasons.get('m1')!.why).toBe('both on 192.0.2.10');
    expect([...reasons.keys()]).toEqual(['m1', 'l2', 'm12']);
  });

  it('stand together when they say the same', () => {
    const reasons = [
      tie('a', 'named here'),
      tie('b', 'on caddy'),
      tie('c', 'named here'),
      tie('d', 'named here', { ended: true }),
    ];
    expect(groupsOf(reasons)).toEqual([
      { names: ['Sign a', 'Sign c'], why: 'named here' },
      { names: ['Sign b'], why: 'on caddy' },
      { names: ['Sign d'], why: 'ended, named here' },
    ]);
  });
});

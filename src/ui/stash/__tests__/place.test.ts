// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { to } from '../../app/route';

const getHere = vi.hoisted(() => vi.fn());
vi.mock('../../app/nav', () => ({ getHere }));
const come = (how: 'load' | 'go' | 'back', visit: number) =>
  getHere.mockReturnValue({ how, visit });

let { carryPlace, dropPlace, keepPlace, placeOf } = await import('../place');
/** A page that was loaded again knows only what the storage kept. */
async function reload() {
  vi.resetModules();
  ({ carryPlace, dropPlace, keepPlace, placeOf } = await import('../place'));
}

const page = to.stash('s1');
const place = { file: 'a.md', line: 12 };

beforeEach(async () => {
  sessionStorage.clear();
  await reload();
  come('go', 1);
});

describe('the place in a stash', () => {
  it('is there again after Back and after a reload', async () => {
    keepPlace(page, place);
    come('back', 3);
    expect(placeOf(page)).toEqual(place);
    await reload();
    come('load', 0);
    expect(placeOf(page)).toEqual(place);
  });

  it('is a new one for each way forward, and for another line in the address', () => {
    keepPlace(page, place);
    expect(placeOf(page)).toEqual(place);
    come('go', 2);
    expect(placeOf(page)).toBeNull();
    come('back', 3);
    expect(placeOf(to.stash('s1', { file: 'a.md', line: 3 }))).toBeNull();
  });

  it('goes along to another tab, and is dropped on demand', () => {
    keepPlace(page, place);
    const source = to.stash('s1', { tab: 'source', file: 'a.md' });
    carryPlace(page, source);
    expect(placeOf(source)).toEqual(place);
    dropPlace('s1');
    expect(placeOf(source)).toBeNull();
  });

  it('survives broken storage and forgets the oldest', async () => {
    sessionStorage.setItem('clawstash_places', '{"no": "list"}');
    await reload();
    expect(placeOf(page)).toBeNull();
    for (let i = 0; i < 40; i++) keepPlace(to.stash(`s${i}`), place);
    expect(placeOf(to.stash('s0'))).toBeNull();
    expect(placeOf(to.stash('s39'))).toEqual(place);
  });
});

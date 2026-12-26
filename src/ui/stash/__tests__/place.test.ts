// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHere } from '../../app/nav';
import { to } from '../../app/route';
import { carryPlace, dropPlace, forgetPlaces, keepPlace, placeOf } from '../place';

vi.mock('../../app/nav', () => ({ getHere: vi.fn() }));
const come = (how: 'load' | 'go' | 'back', visit: number) =>
  vi.mocked(getHere).mockReturnValue({ how, visit } as never);

const page = to.stash('s1');
const place = { file: 'a.md', line: 12 };

beforeEach(() => {
  sessionStorage.clear();
  forgetPlaces();
  come('go', 1);
});

describe('the place in a stash', () => {
  it('is there again after Back and after a reload', () => {
    keepPlace(page, place);
    come('back', 3);
    expect(placeOf(page)).toEqual(place);
    forgetPlaces();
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

  it('survives broken storage and forgets the oldest', () => {
    sessionStorage.setItem('clawstash_places', '{"no": "list"}');
    forgetPlaces();
    expect(placeOf(page)).toBeNull();
    for (let i = 0; i < 40; i++) keepPlace(to.stash(`s${i}`), place);
    expect(placeOf(to.stash('s0'))).toBeNull();
    expect(placeOf(to.stash('s39'))).toEqual(place);
  });
});

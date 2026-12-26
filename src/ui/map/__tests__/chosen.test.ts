import { describe, expect, it } from 'vitest';
import { chosenOf } from '../chosen';
import { frameOf, hits, within } from '../layout';
import { mapData } from '../model';
import { planOf } from '../plan';
import { leaf, main, measure, overview, tie } from './sample';

const plan = (more = {}, size: [number, number] = [1440, 656]) =>
  planOf(mapData(overview(more)), frameOf(...size)!, measure);

describe('a chosen stash', () => {
  const at = plan();
  const related = [
    tie('m1', 'both on keycloak'),
    tie('m0', 'named here'),
    tie('l2', 'names this one'),
    tie('x1', 'named here', { ended: true }),
  ];

  it('steps forward with what belongs to it, and all others step back', () => {
    const { moods } = chosenOf('m7', at, related, measure);
    const mood = (id: string) => moods.get(id)!.mood;
    expect(['m7', 'm1', 'm0', 'm12'].map(mood)).toEqual(['on', 'lit', 'lit', 'lit']);
    expect([...moods.values()].filter((it) => it.mood === 'dim')).toHaveLength(16);
    expect([...moods.get('m7')!.lit]).toEqual(['l2']);
  });

  it('has the reason on each sign, also on one that no line leads to', () => {
    const { onSign, tags } = chosenOf('m7', at, related, measure);
    const why = (id: string) =>
      onSign.get(id)?.lines.join(' ') ?? tags.find((tag) => tag.id === id)?.why;
    expect(['m1', 'm0', 'm12'].map(why)).toEqual(['both on keycloak', 'named here', 'named here']);
  });

  it('has the reasons of the others on a plate near it or in the row above', () => {
    const { plate, row } = chosenOf('m7', at, related, measure);
    const text = plate
      ? plate.lines.map(({ names, why }) => `${names} ${why}`).join(' ')
      : row.map(({ names, why }) => `${names.join(', ')} ${why}`).join(' ');
    expect(text).toContain('Sign l2');
    expect(text).toContain('names this one');
    expect(text).toContain('ended, named here');
    expect(!!plate && row.length > 0).toBe(false);
  });

  it('may be a name on a sign, and that sign keeps its names', () => {
    const { moods, onSign } = chosenOf('l1', at, [tie('m7', 'named here')], measure);
    expect(moods.get('m7')).toMatchObject({ mood: 'lit', chosen: 'l1' });
    expect(onSign.get('m7')?.overNames).not.toBe(true);
    const alone = chosenOf('l1', at, [], measure);
    expect(alone.moods.get('m7')).toMatchObject({ mood: 'mp-half', chosen: 'l1' });
  });

  it.each([
    [1000, 460],
    [1200, 700],
    [1440, 656],
    [1920, 828],
  ])('puts nothing on a sign or a lit line at %i x %i', (w, h) => {
    const mains = Array.from({ length: 20 }, (_, cell) =>
      main(cell, { size: 3, leaves: [leaf(`${cell}a`), leaf(`${cell}b`)], more: 3 }),
    );
    const full = plan({ mains }, [w, h]);
    const ties = [...full.keys].map((id, n) => tie(id, `both on host-${n % 7}.example.com`));
    for (const id of full.keys.filter((key) => key !== 'more' && key !== 'ended')) {
      const { plate, tags } = chosenOf(id, full, ties.slice(0, 24), measure);
      const extra = [...tags, ...(plate ? [plate] : [])];
      const lit = full.paths.filter(({ a, b }) => a === id || b === id);
      extra.forEach((box, n) => {
        for (const { box: sign } of full.signs) expect(hits(box, sign)).toBe(false);
        for (const other of extra.slice(n + 1)) expect(hits(box, other)).toBe(false);
      });
      if (plate) for (const { from, to } of lit) expect(within(from, to, plate)).toBe(0);
    }
  });
});

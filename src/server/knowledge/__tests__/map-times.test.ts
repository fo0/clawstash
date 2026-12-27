import { describe, expect, it } from 'vitest';
import { AUTO } from '../../../map-days';
import { lookAt, stepsTo, type TiesOf } from '../map-times';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
/** One stash for each age in days, named by it. */
const store = (...ages: number[]) => ages.map((age) => ({ id: `${age}`, changed_at: ago(age) }));
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

/** Ties as `[one, other, weight]`, seen from both ends; `asked` notes for whom. */
function ties(...list: [number, number, number][]) {
  const asked: string[][] = [];
  const tiesOf: TiesOf = (ids) => {
    asked.push([...ids]);
    return new Map(
      ids.map((id) => [
        id,
        list.flatMap(([a, b, weight]) =>
          `${a}` === id ? [{ id: `${b}`, weight }] : `${b}` === id ? [{ id: `${a}`, weight }] : [],
        ),
      ]),
    );
  };
  return { tiesOf, asked };
}
const none = ties().tiesOf;

it('leads to every shorter time through the automatic one, but not to a year', () => {
  expect(stepsTo(AUTO)).toEqual([730, AUTO]);
  expect(stepsTo(270)).toEqual([730, AUTO, 270]);
  expect(stepsTo(300)).toEqual([730, AUTO, 300]);
  expect(stepsTo(365)).toEqual([730, 365]);
  expect(stepsTo(730)).toEqual([730]);
  expect(stepsTo(3650)).toEqual([3650]);
});

it('asks for the date alone with a number of days', () => {
  const { tiesOf, asked } = ties([1, 40, 1]);
  const look = lookAt(store(1, 30, 40), NOW, 30, tiesOf);
  expect(look).toEqual({
    window: { days: 30, from: ago(30), inside: 2 },
    ...{ inside: ['1', '30'], first: [] },
  });
  expect(asked).toEqual([]);
});

describe('the automatic time', () => {
  const look = (ages: number[], ...list: [number, number, number][]) =>
    lookAt(store(...ages), NOW, AUTO, ties(...list).tiesOf);

  it('begins with the eight that changed last, then up to six with the strongest lines', () => {
    const { first, window } = look(
      range(1, 100),
      ...range(20, 7).map((it): [number, number, number] => [1, it, 0.3 + it / 100]),
      // To each other, too weak, and once more by a weaker line.
      ...([
        [1, 2, 1],
        [3, 50, 0.24],
        [2, 21, 0.3],
      ] as [number, number, number][]),
    );
    expect(first).toEqual([...range(1, 8), 26, 25, 24, 23, 22, 21].map(String));
    expect(window).toEqual({ days: 365, from: ago(365), inside: 100, older: 0 });
  });

  it('takes the newer of two with equal lines', () => {
    const { first } = look(range(1, 60), [1, 40, 0.5], [2, 30, 0.5]);
    expect(first.slice(8)).toEqual(['30', '40']);
  });

  it('holds the year, and what is tied to the recent ones from the year before', () => {
    const ages = [...range(1, 45), 365, 366, 700, 731];
    const { inside, window } = look(ages, [1, 700, 0.5], [1, 731, 0.9], [20, 366, 0.9]);
    expect(inside).toEqual([...range(1, 45), 365, 700].map(String));
    expect(window).toMatchObject({ inside: 47, older: 1 });
  });

  it('fills up to forty from the year before, tied ones first, then the newest', () => {
    const ages = [...range(1, 30), ...range(400, 50), 800];
    const { inside, first, window } = look(ages, [25, 449, 0.1], [25, 800, 1]);
    expect(inside).toEqual([...range(1, 30), ...range(400, 9), 449].map(String));
    expect(first).toHaveLength(8);
    expect(window).toMatchObject({ inside: 40, older: 10 });
  });

  it('goes on to twenty whatever their age, and no further', () => {
    expect(look([1, 500, ...range(800, 40)]).inside).toEqual(
      [1, 500, ...range(800, 18)].map(String),
    );
    expect(look([...range(1, 20), 800]).inside).toHaveLength(20);
    expect(look([800, 900]).inside).toEqual(['800', '900']);
    expect(look([])).toMatchObject({ inside: [], first: [], window: { inside: 0, older: 0 } });
  });

  it('holds the recent ones also when more tied ones wait than there is room for', () => {
    const others = range(500, 60);
    const { inside } = look(
      [1, 2, ...range(400, 6), ...others],
      ...others.map((it): [number, number, number] => [1, it, 0.2]),
    );
    expect(inside.slice(0, 8)).toEqual([1, 2, ...range(400, 6)].map(String));
    expect(inside).toHaveLength(40);
  });

  it('names nothing that is not running', () => {
    expect(look([1, 2], [1, 77, 1]).inside).toEqual(['1', '2']);
    expect(lookAt(store(1), NOW, AUTO, none).first).toEqual(['1']);
  });
});

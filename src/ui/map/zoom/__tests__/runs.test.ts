import { describe, expect, it } from 'vitest';
import { measure } from '../../__tests__/sample';
import { runsOf } from '../runs';

const lettering = (size: number) => ({ size, weight: 800, tight: 0, line: size * 1.1 });
const nameOf = (size: number, ...name: string[]) => ({ name, lettering: lettering(size) });
const wordsOf = (names: ReturnType<typeof nameOf>[]) =>
  runsOf(names, measure).map((runs) => runs.map(({ text, line }) => `${line} ${text}`));

describe('the pieces of a name', () => {
  it('are whole lines as long as every size breaks it there', () => {
    expect(wordsOf([nameOf(17, 'Home server'), nameOf(25, 'Home server')])).toEqual([
      ...[['0 Home server'], ['0 Home server']],
    ]);
  });

  it('are what stays together, with the same key at every size', () => {
    const names = [
      nameOf(17, 'Agent toolbox review prompt'),
      nameOf(25, 'Agent toolbox', 'review prompt'),
    ];
    expect(wordsOf(names)).toEqual([
      ['0 Agent toolbox', '0 review prompt'],
      ['0 Agent toolbox', '1 review prompt'],
    ]);
    const [one, two] = runsOf(names, measure);
    expect(one!.map(({ key }) => key)).toEqual(two!.map(({ key }) => key));
    expect(one![1]!.x).toBeCloseTo(measure('Agent toolbox ', lettering(17)));
    expect(two![1]!.x).toBe(0);
  });

  it('are others where a size has no room for the whole name', () => {
    const [short, whole] = runsOf([nameOf(25, 'Power…'), nameOf(17, 'Power supply')], measure);
    expect(short![0]!.key).not.toBe(whole![0]!.key);
  });

  it('are lines where the browser sets the order of the words', () => {
    const names = [nameOf(17, 'خادم الصور القديم'), nameOf(25, 'خادم الصور', 'القديم')];
    expect(runsOf(names, measure).map((runs) => runs.length)).toEqual([1, 2]);
  });
});

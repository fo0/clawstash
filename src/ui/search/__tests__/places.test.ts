import { describe, expect, it } from 'vitest';
import { plain, reach } from '../passage';
import { around, findPlaces, passageOf } from '../places';

const file = (filename: string, content: string, more = {}) => ({ filename, content, ...more });

describe('the places in a stash', () => {
  const files = [
    file('a.md', '# Caddy\n\ntext\n| caddy | 2.1 | caddy |\r\n'),
    file('b.png', 'caddy', { encoding: 'base64' as const }),
    file('c.txt', 'caddy'),
  ];

  it('names each line once, in the order of the files, without attachments', () => {
    const places = findPlaces(files, 'caddy');
    expect(places.map(({ file: name, line }) => `${name}:${line}`)).toEqual([
      'a.md:1',
      'a.md:4',
      'c.txt:1',
    ]);
    expect(passageOf(files, places[1]!, 'caddy')).toBe('caddy · 2.1 · caddy');
  });

  it('keeps a place the search named, once and in its order', () => {
    const known = [3, 3, 4].map((line) => ({ file: 'a.md', line }));
    const places = findPlaces(files, 'caddy', known);
    expect(places.map(({ line }) => line)).toEqual([1, 3, 4, 1]);
    expect(passageOf(files, places[1]!, 'caddy')).toBe('text');
    expect(findPlaces(files, 'caddy', [{ file: 'a.md', line: 0 }])).toHaveLength(3);
  });

  it('reads a very long line only around the word', () => {
    const long = [file('min.js', `${'x '.repeat(500_000)}caddy ${'y '.repeat(500_000)}`)];
    const [place] = findPlaces(long, 'caddy');
    const text = passageOf(long, place!, 'caddy');
    expect(text).toMatch(/^… x .*caddy y/);
    expect(text.length).toBeLessThan(500);
  });

  it('shows some around the current one', () => {
    const list = [0, 1, 2, 3, 4, 5, 6, 7];
    expect(around(list, 0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(around(list, 4, 5)).toEqual([2, 3, 4, 5, 6]);
    expect(around(list, 7, 5)).toEqual([3, 4, 5, 6, 7]);
  });
});

describe('a line as text to read', () => {
  it('drops the signs of Markdown', () => {
    expect(plain('- [ ] see **the** [page](https://example.com/x) `now`', 'a.md')).toBe(
      'see the page now',
    );
    expect(plain('## Title', 'a.md')).toBe('Title');
    expect(plain('# comment', 'a.sh')).toBe('# comment');
  });

  it('drops tags of HTML, also cut ones', () => {
    expect(plain('class="x">Hello <b>you</b> &amp; me <a href="', 'a.html')).toBe('Hello you & me');
  });

  it('begins shortly before the word', () => {
    expect(reach('caddy first', 'caddy')).toBe('caddy first');
    expect(reach(`${'word '.repeat(20)}caddy`, 'caddy')).toMatch(/^… (word ){2,3}caddy$/);
  });
});

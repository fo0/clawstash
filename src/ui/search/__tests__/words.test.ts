import { describe, expect, it } from 'vitest';
import { patternsOf, segmentsOf, tidy, wordsOf } from '../words';

const found = (text: string, query: string) =>
  segmentsOf(text, query)
    .filter(({ hit }) => hit)
    .map(({ text: part }) => part);

describe('the words of a search', () => {
  it('takes signs and quotes for nothing', () => {
    expect(wordsOf(' "caddy,  (v2)" - ')).toEqual(['caddy', 'v2']);
    expect(wordsOf('"" .*')).toEqual([]);
    expect(patternsOf('"')).toEqual([]);
    expect(tidy('  a   b ')).toBe('a b');
  });

  it('finds the start of a word, not its middle', () => {
    expect(found('Caddyfile, xcaddy, /srv/caddy', 'caddy')).toEqual(['Caddy', 'caddy']);
  });

  it('finds the words side by side before single ones', () => {
    expect(found('caddy reload; reload caddy', 'caddy reload')).toEqual(['caddy reload']);
    expect(found('reload, then caddy', 'caddy reload')).toEqual(['reload', 'caddy']);
  });

  it('finds an address whatever stands between its parts', () => {
    expect(found('at ai-example-com', 'ai.example.com')).toEqual(['ai-example-com']);
    expect(found('192.0.2.10:3000', '192.0.2.10')).toEqual(['192.0.2.10']);
  });

  it('finds one letter only as a whole word', () => {
    expect(found('a pear, an apple, ä', 'a')).toEqual(['a', 'ä']);
  });

  it('finds letters with and without their marks', () => {
    expect(found('Prüfung, Pruefung, pruf', 'prüf')).toEqual(['Prüf', 'pruf']);
    expect(found('CAFÉ', 'cafe')).toEqual(['CAFÉ']);
  });

  it('treats what was typed as text, never as a pattern', () => {
    for (const query of ['a|b', '(caddy', '[x', 'c++', '\\d+', 'a{2', '^$', '$&']) {
      expect(() => patternsOf(query)).not.toThrow();
    }
    expect(found('123 d', '\\d')).toEqual(['d']);
  });

  it('loses nothing of the text', () => {
    const text = '<b>caddy</b> & caddy';
    const parts = segmentsOf(text, 'caddy');
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(segmentsOf('', 'caddy')).toEqual([]);
  });
});

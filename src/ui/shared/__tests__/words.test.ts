import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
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
    expect(found('proxying, xproxy, /srv/proxy', 'prox')).toEqual(['prox', 'prox']);
    expect(found('zürich, zu\u0308rich', 'rich')).toEqual([]);
  });

  it('finds the other forms of a word', () => {
    expect(found('We update it; it updates, is updated. An upload.', 'updated')).toEqual([
      'update',
      'updates',
      'updated',
    ]);
    expect(found('running a runner, it runs', 'run')).toEqual(['run', 'run', 'run']);
    expect(found('happy, happily, happiness', 'happy')).toEqual(['happy', 'happily', 'happiness']);
    expect(found('docker composes; composed docker', 'docker compose')).toEqual(['docker compose']);
    // Of the parts of a word only the last is a beginning.
    expect(found('a.exampled.com, a.example.community', 'example.com')).toEqual([
      'exampled.com',
      'example.com',
    ]);
  });

  it('finds a letter that is written as two signs', () => {
    expect(found('Zu\u0308rich, Zürich, Zurich', 'zürich')).toEqual([
      'Zu\u0308rich',
      'Zürich',
      'Zurich',
    ]);
    expect(found('Zürich', 'zu\u0308')).toEqual(['Zü']);
    expect(found('мой Йод, 한국어, がく', 'がく йод 한국')).toEqual(['Йод', '한국', 'がく']);
    expect(patternsOf('\u0308')).toEqual([]);
  });

  it('finds what the index of the server finds', () => {
    const lines = readFileSync('docs/mcp.md', 'utf8')
      .split('\n')
      .map((line) => line.replace(/[^\x20-\x7e]/g, ' '))
      .filter((line) => line.trim());
    const db = new Database(':memory:');
    db.exec("CREATE VIRTUAL TABLE t USING fts5(text, tokenize='porter unicode61')");
    const insert = db.prepare('INSERT INTO t (text) VALUES (?)');
    lines.forEach((line) => insert.run(line));
    const matching = db.prepare('SELECT text FROM t WHERE t MATCH ? ORDER BY rowid').pluck();
    const all = [...new Set(lines.join(' ').match(/[A-Za-z\d]{2,}(?:[-.][A-Za-z\d]{2,})?/g))];
    const words = [
      ...all,
      ...all.map((word) => word.slice(0, -1)).filter((it) => /\w\w$/.test(it)),
    ];
    expect(words.length).toBeGreaterThan(1000);
    // Every fourth: each one is looked for in every line.
    for (const word of words.filter((_, i) => i % 4 === 0)) {
      const ours = lines.filter((line) => found(line, word).length > 0);
      expect([word, ours]).toEqual([word, matching.all(`"${word}"*`)]);
    }
    db.close();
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

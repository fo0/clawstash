import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ClawStashDB } from '../db';
import type { SearchPlace } from '../db-types';

/** Where in its files a hit holds the words of the query. */
describe('ClawStashDB searchStashes places', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    db = new ClawStashDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  type Files = Parameters<ClawStashDB['createStash']>[0]['files'];

  /** Places of the only stash, made of `files`. */
  function placesIn(files: Files, query: string): SearchPlace[] | undefined {
    db.createStash({ name: 'target', files });
    return db.searchStashes(query).stashes[0].places;
  }
  const inMarkdown = (lines: string[], query: string) =>
    placesIn([{ filename: 'notes.md', content: lines.join('\n') }], query);

  it('names file, line, heading and the trimmed line', () => {
    const lines = ['# Proxy', '', 'Intro.', '', '## Limits', '', '  - upload **64 MB**  ', ''];
    expect(inMarkdown(lines, 'upload')).toEqual([
      { file: 'notes.md', line: 7, heading: 'Limits', text: '- upload **64 MB**' },
    ]);
  });

  it('is absent when only name, description, tags or file names match', () => {
    db.createStash({
      name: 'caddy',
      description: 'caddy',
      tags: ['caddy'],
      files: [{ filename: 'caddy.txt', content: 'nothing here' }],
    });
    expect(db.searchStashes('caddy').stashes[0].places).toBeUndefined();
  });

  it('leaves the heading out where there is none', () => {
    const files = [
      { filename: 'notes.md', content: 'upload first\n# Later\n' },
      { filename: 'config.yaml', content: '# Limits\nupload: 64\n' },
    ];
    const places = placesIn(files, 'upload');
    expect(places?.map((p) => [p.file, p.line])).toEqual([
      ['notes.md', 1],
      ['config.yaml', 2],
    ]);
    for (const place of places ?? []) expect(place).not.toHaveProperty('heading');
  });

  it('gives at most three, the line with the most different words first', () => {
    const lines = [
      'upload upload upload',
      'limit',
      'upload once more',
      'the limit of an upload',
      'upload',
      'limit',
    ];
    const places = inMarkdown(lines, 'upload limit');
    expect(places).toHaveLength(3);
    expect(places?.[0].line).toBe(4);
  });

  it('prefers the rarer word among lines with one word each', () => {
    const lines = ['the server', 'a server', 'one server', 'kestrel'];
    const places = inMarkdown(lines, 'server kestrel missing');
    expect(places?.map((p) => p.line)).toEqual([4, 1, 2]);
  });

  it('shows the first text line below a heading that matches, never the heading', () => {
    const lines = ['# Upload', '', '---', '```sh', 'curl example.com', '```', 'More text.'];
    expect(inMarkdown(lines, 'upload')).toEqual([
      { file: 'notes.md', line: 5, heading: 'Upload', text: 'curl example.com' },
    ]);
  });

  it('counts the words of the heading for the line below it', () => {
    const lines = ['upload', '', '## Upload ##', 'The limit is 64 MB.'];
    expect(inMarkdown(lines, 'upload limit')?.[0]).toEqual({
      file: 'notes.md',
      line: 4,
      heading: 'Upload',
      text: 'The limit is 64 MB.',
    });
  });

  it('keeps the words of an empty section out of the next one', () => {
    expect(inMarkdown(['# Upload', '', '# Backup', 'nightly at two'], 'upload')).toBeUndefined();
  });

  it('counts the words of every heading a line stands under, and no others', () => {
    const lines = ['# Upload', '### Quota', '## Limits', '64 MB per file'];
    db.createStash({ name: 'target', files: [{ filename: 'a.md', content: lines.join('\n') }] });
    const line = { file: 'a.md', line: 4, heading: 'Limits', text: '64 MB per file' };
    const places = (query: string) => db.searchStashes(query).stashes[0].places;
    expect(places('upload')).toEqual([line]);
    expect(places('limits')).toEqual([line]);
    expect(places('quota')).toBeUndefined();
  });

  it('takes no comment in the front matter for a heading', () => {
    const lines = ['---', '# internal', 'title: upload', '---', 'upload', '# Limits', 'upload'];
    for (const eol of ['\n', '\r\n']) {
      db.createStash({ name: 'x', files: [{ filename: 'a.md', content: lines.join(eol) }] });
    }
    for (const { places } of db.searchStashes('upload').stashes) {
      expect(places?.map((p) => [p.line, p.heading])).toEqual([
        [3, undefined],
        [5, undefined],
        [7, 'Limits'],
      ]);
    }
  });

  it('takes a rule in the first line for a rule when no second one follows', () => {
    expect(inMarkdown(['---', '# Limits', 'upload'], 'upload')?.[0].heading).toBe('Limits');
  });

  it('has no place for a heading without text', () => {
    expect(inMarkdown(['text', '# Upload', ''], 'upload')).toBeUndefined();
  });

  it('takes no comment in a code fence for a heading', () => {
    const lines = [
      '# Setup',
      '1. Run',
      '   ```bash',
      '# install caddy',
      '~~~',
      'caddy run',
      '   ```',
      'Then ```caddy``` listens.',
      '# Next',
      'caddy stop',
    ];
    const places = inMarkdown(lines, 'caddy');
    expect(places?.map((p) => [p.line, p.heading])).toEqual([
      [4, 'Setup'],
      [6, 'Setup'],
      [8, 'Setup'],
    ]);
    expect(places?.[0].text).toBe('# install caddy');
  });

  it('skips fence markers and separator rows', () => {
    const lines = ['# Hosts', '|---|---|', '```caddy', 'a line', '```', '| caddy | web |'];
    expect(inMarkdown(lines, 'caddy')?.map((p) => p.line)).toEqual([6]);
  });

  it('counts lines with CRLF line ends', () => {
    const content = '# Proxy\r\n\r\nfirst\r\nthe upload limit\r\n';
    expect(placesIn([{ filename: 'notes.md', content }], 'upload')).toEqual([
      { file: 'notes.md', line: 4, heading: 'Proxy', text: 'the upload limit' },
    ]);
  });

  it('strips the tags of HTML files and keeps the line number', () => {
    const content = [
      '<!doctype html>',
      '<style>',
      '.upload { color: red }',
      '</style>',
      '<!-- upload',
      'upload -->',
      '<div',
      '  class="upload">',
      '  <p>The <b>upload</b>\t limit &lt; 64</p>',
      '</div><script>upload()</script>',
    ].join('\n');
    expect(placesIn([{ filename: 'page.html', content }], 'upload')).toEqual([
      { file: 'page.html', line: 9, text: 'The upload limit &lt; 64' },
    ]);
  });

  it('hides no text behind custom elements that start like script or style', () => {
    const content = [
      '<script-loader src="a.js">upload one</script-loader>',
      '<style-guide>upload two</style-guide>',
      '<script>var a = "</script-x> upload";</script >upload three',
    ].join('\n');
    expect(placesIn([{ filename: 'page.html', content }], 'upload')?.map((p) => p.text)).toEqual([
      'upload one',
      'upload two',
      'upload three',
    ]);
  });

  it('has no places in base64 files', () => {
    const files: Files = [
      // Base64 whose own characters hold the word.
      { filename: 'image.bin', content: 'upload++', encoding: 'base64' },
      { filename: 'notes.txt', content: 'the upload' },
    ];
    expect(placesIn(files, 'upload')?.map((p) => p.file)).toEqual(['notes.txt']);
  });

  it('shortens a long line around the first match', () => {
    const line = `${'before '.repeat(100)}needle ${'after '.repeat(100)}`;
    const [place] = placesIn([{ filename: 'a.txt', content: line }], 'needle') ?? [];
    expect(place.text).toMatch(/^…before .*before needle after .*after…$/);
    expect(place.text.length).toBeGreaterThan(120);
    expect(place.text.length).toBeLessThanOrEqual(162);
  });

  it('shows start and end of a long line without an ellipsis there', () => {
    const files = [
      { filename: 'start.txt', content: `needle ${'after '.repeat(100)}` },
      { filename: 'end.txt', content: `${'before '.repeat(100)}needle` },
    ];
    const [start, end] = placesIn(files, 'needle') ?? [];
    expect(start.text).toMatch(/^needle after .*after…$/);
    expect(end.text).toMatch(/^…before .*before needle$/);
  });

  it('never cuts a character in half', () => {
    for (const pad of ['', 'x']) {
      const content = `${pad}${'🤖'.repeat(300)} needle ${pad}${'🚀'.repeat(300)}`;
      db.createStash({ name: 'emoji', files: [{ filename: 'a.txt', content }] });
    }
    for (const stash of db.searchStashes('needle').stashes) {
      expect(stash.places?.[0].text).toContain('needle');
      expect(stash.places?.[0].text).toMatch(/^[^\p{Cs}]*$/u);
    }
  });

  it.each([
    ['case and accents', 'ubergroße', 'Die ÜBERGROẞE zählt'],
    ['a decomposed accent', 'mañana', 'hasta man\u0303ana'],
    ['the start of a word', 'conf', 'the configuration'],
    ['another form of the word', 'running policies', 'runs a policy'],
    ['a host name', 'ai.example.com', 'proxy for ai.example.com'],
    ['the start of its last part', 'ai.exam', 'proxy for ai.example.com'],
  ])('matches like the index: %s', (_case, query, text) => {
    const places = placesIn([{ filename: 'a.txt', content: `first\n${text}` }], query);
    expect(places?.[0]).toEqual({ file: 'a.txt', line: 2, text });
  });

  it('does not take the parts of a phrase for the phrase', () => {
    const files = [{ filename: 'a.txt', content: 'com ai example\nai.example.com' }];
    expect(placesIn(files, 'ai.example.com')?.map((p) => p.line)).toEqual([2]);
  });

  it('never shows the internal marks', () => {
    const content = 'needle \uE000 \uE001 needle'.repeat(3);
    const places = placesIn([{ filename: 'a.txt', content }], 'needle');
    expect(places).toHaveLength(1);
    expect(JSON.stringify(places)).not.toMatch(/[\uE000\uE001]/);
  });

  describe('bounded work', () => {
    // As in `db-search.test.ts`: far above what these take, far below what they
    // would take if the work grew with the square of the text.
    const LIMIT_MS = 1500;
    const LENGTH = 400_000;
    const fill = (unit: string) => unit.repeat(Math.ceil(LENGTH / unit.length));

    it.each([
      ['a match in every line', 'f.txt', fill('a\n')],
      ['one line of matches', 'f.txt', fill('a ')],
      ['nothing but headings', 'f.md', fill('# a\n')],
      ['fences that never close', 'f.md', `a\n${fill('```a\n')}`],
      ['a line of backticks', 'f.md', `a\n${fill('`')}a\``],
      ['tags that never close', 'f.html', `a ${fill('<b')}`],
      ['styles that never close', 'f.html', `a ${fill('<style ')}`],
      ['many comments', 'f.html', `a ${fill('<!--b-->')}`],
      ['many different words', 'f.txt', Array.from({ length: 60_000 }, (_, i) => `aa${i}`).join()],
    ])('answers quickly for %s', (_case, filename, content) => {
      db.createStash({ name: 'dense', files: [{ filename, content: `aa ${content}` }] });
      const start = performance.now();
      const r = db.searchStashes('a aa');
      expect(performance.now() - start).toBeLessThan(LIMIT_MS);
      expect(r.total).toBe(1);
    });

    it('stops at the budget and still returns every hit', () => {
      const filler = 'lorem ipsum dolor\n'.repeat(5_000);
      for (let i = 0; i < 40; i++) {
        const content = `needle ${i}\n${filler}`;
        db.createStash({ name: `stash ${i}`, files: [{ filename: 'a.txt', content }] });
      }
      const r = db.searchStashes('needle', { limit: 1000 });
      expect(r.stashes).toHaveLength(40);
      const withPlaces = r.stashes.map((s) => s.places !== undefined);
      expect(withPlaces[0]).toBe(true);
      expect(withPlaces.at(-1)).toBe(false);
      // The hits shown first are the ones that get places.
      expect(withPlaces.lastIndexOf(true)).toBeLessThan(withPlaces.indexOf(false));
      expect(r.stashes.at(-1)?.snippets?.file_content).toContain('**needle**');
    });

    it('does not let one huge file take the places of the next hits', () => {
      // Few matches, so that only the length can stop it.
      const huge = `needle\n${'lorem ipsum dolor sit amet\n'.repeat(100_000)}`;
      db.createStash({ name: 'needle', files: [{ filename: 'huge.txt', content: huge }] });
      const small = `${'x\n'.repeat(500)}needle`;
      db.createStash({ name: 'small', files: [{ filename: 'a.txt', content: small }] });
      const places = db.searchStashes('needle').stashes.map((s) => s.places?.[0].line);
      expect(places).toEqual([1, 501]);
    });

    it('compares a limited number of lines per stash', () => {
      const lines = (count: number) => `${'aa\n'.repeat(count)}aa bb`;
      const first = (count: number) =>
        placesIn([{ filename: 'a.txt', content: lines(count) }], 'aa bb')?.[0].line;
      expect(first(19_000)).toBe(19_001);
      db.deleteStash(db.searchStashes('aa bb').stashes[0].id);
      expect(first(21_000)).toBe(1);
    });

    it('compares a limited number of lines per search', () => {
      const content = 'aa\n'.repeat(21_000);
      for (let i = 0; i < 6; i++) {
        db.createStash({ name: `stash ${i}`, files: [{ filename: 'a.txt', content }] });
      }
      const { stashes } = db.searchStashes('aa');
      expect(stashes.map((s) => s.places !== undefined)).toEqual([
        ...Array<boolean>(4).fill(true),
        ...Array<boolean>(2).fill(false),
      ]);
    });

    it('looks up a limited number of different words per search', () => {
      const lines = (count: number) =>
        `${Array.from({ length: count }, (_, i) => `aa${i}`).join('\n')}\naax bbx`;
      const first = (count: number) =>
        placesIn([{ filename: 'a.txt', content: lines(count) }], 'aa bb')?.[0].line;
      expect(first(4_000)).toBe(4_001);
      db.deleteStash(db.searchStashes('aa bb').stashes[0].id);
      expect(first(6_000)).toBe(1);
    });
  });
});

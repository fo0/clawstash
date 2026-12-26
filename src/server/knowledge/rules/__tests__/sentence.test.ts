import { describe, expect, it } from 'vitest';
import { firstSentence } from '../sentence';

const ofPage = (content: string) => firstSentence([{ filename: 'a.md', content }], '');

describe('where a sentence ends', () => {
  it.each([
    ['Caddy serves all public hosts. It runs in Docker.', 'Caddy serves all public hosts.'],
    ['Does the proxy hold the load? Yes.', 'Does the proxy hold the load?'],
    [
      'Done. The proxy now runs on the new host. More below.',
      'Done. The proxy now runs on the new host.',
    ],
    [
      'Der Proxy läuft im Container, z. B. Caddy. Mehr unten.',
      'Der Proxy läuft im Container, z. B. Caddy.',
    ],
    [
      'Use one of the proxies, e.g. Caddy, here. More below.',
      'Use one of the proxies, e.g. Caddy, here.',
    ],
    [
      'The proxy costs approx. 5 EUR a month. More below.',
      'The proxy costs approx. 5 EUR a month.',
    ],
    [
      'Der neue Proxy läuft seit dem 23. Dezember. Mehr unten.',
      'Der neue Proxy läuft seit dem 23. Dezember.',
    ],
    [
      'Der Umzug beginnt am 23.12. Danach läuft alles.',
      'Der Umzug beginnt am 23.12. Danach läuft alles.',
    ],
    ['The proxy now runs Caddy 2.11.9. It was 2.11.7.', 'The proxy now runs Caddy 2.11.9.'],
    [
      'All rules are in Caddyfile.json and proxy.md. Read both.',
      'All rules are in Caddyfile.json and proxy.md.',
    ],
    ['The proxy runs on host node-02. It has 8 GB.', 'The proxy runs on host node-02.'],
    ['The proxy listens on port 8080. Nothing else does.', 'The proxy listens on port 8080.'],
    ['Er sagte: „Der Proxy läuft wieder.“ Dann ging er.', 'Er sagte: „Der Proxy läuft wieder.“'],
    ['The proxy runs again. 🎉 All good.', 'The proxy runs again.'],
    [
      'すべての公開ホストはこのプロキシを通ります。設定は下にあります。',
      'すべての公開ホストはこのプロキシを通ります。',
    ],
    ['No full stop at the end of this line', 'No full stop at the end of this line'],
  ])('%j', (line, sentence) => {
    expect(ofPage(line)).toBe(sentence);
  });

  it('cuts after 300 characters, never inside an emoji', () => {
    expect(ofPage('word '.repeat(100))).toHaveLength(300);
    expect(ofPage(`x${'😀'.repeat(200)}`)).toBe(`x${'😀'.repeat(149)}`);
  });
});

describe('which line is prose', () => {
  it.each([
    ['a heading', '# Title\n\nProse.'],
    ['an underlined heading', 'Title\n=====\n\nProse.'],
    [
      'a list and what belongs to it',
      '- one\n  more of one\n\n  still one\n* two\nlazy\n1. three\n\nProse.',
    ],
    ['a quote', '> quoted\ngoes on\n\nProse.'],
    ['a table', '| a | b |\n|---|---|\n| c | d |\n\nProse.'],
    ['a table without outer borders', 'a | b\n--- | ---\n\nProse.'],
    ['code', '```sh\ncaddy run\n```\nProse.'],
    ['a comment', '<!-- written\nby a tool\n-->\nProse.'],
    ['HTML', '<p align="center">\n</p>\n\nProse.'],
    ['rules', '***\n\n* * *\n\n___\nProse.'],
    ['badges', '[![build](a.svg)](https://example.com) ![x](b.svg)\n\nProse.'],
    ['front matter', '---\ntitle: Page\n---\n\nProse.'],
  ])('skips %s', (_what, content) => {
    expect(ofPage(content)).toBe('Prose.');
  });

  it.each([
    [
      'joins wrapped lines',
      'The proxy serves\nall public\r\nhosts. More.',
      'The proxy serves all public hosts.',
    ],
    [
      'joins a link over two lines',
      'The proxy serves [all\nhosts](https://example.com).',
      'The proxy serves all hosts.',
    ],
    [
      'joins a number that is no list',
      'The proxy moves on\n23. December 2026. More.',
      'The proxy moves on 23. December 2026.',
    ],
    ['ends at two spaces', 'State: ready  \nHost: node-02', 'State: ready'],
    [
      'ends at two spaces with a Windows line end',
      'State: ready  \r\nHost: node-02',
      'State: ready',
    ],
    ['ends at a backslash', 'State: ready\\\nHost: node-02', 'State: ready'],
    ['joins over one space at the end', 'The proxy \nserves', 'The proxy serves'],
    ['ends at an empty line', 'The proxy\n \nserves', 'The proxy'],
    ['ends at a heading', 'The proxy\n# Title', 'The proxy'],
    ['ends at an underlined heading', 'The proxy\nTitle\n---', 'The proxy'],
    ['ends at a list', 'The proxy\n- one', 'The proxy'],
    ['ends at a numbered list', 'The proxy\n1. one', 'The proxy'],
    ['ends at a quote', 'The proxy\n> one', 'The proxy'],
    ['ends at a table', 'The proxy\n| a | b |\n|---|---|', 'The proxy'],
    ['ends at a fence', 'The proxy\n```\nrun\n```', 'The proxy'],
    ['ends at HTML', 'The proxy\n<br>\nserves', 'The proxy'],
    ['ends at a rule', 'The proxy\n***\nserves', 'The proxy'],
  ])('%s', (_what, content, paragraph) => {
    expect(ofPage(content)).toBe(paragraph);
  });

  it('keeps a wrapped paragraph to 300 characters', () => {
    expect(ofPage('word word\n'.repeat(5000))).toHaveLength(300);
  });

  it('takes markup out of it', () => {
    expect(ofPage('**Caddy** serves [all hosts](https://example.com) with `caddy run`.')).toBe(
      'Caddy serves all hosts with caddy run.',
    );
  });

  it('goes from file to file, then to the description', () => {
    const files = [
      { filename: 'a.txt', content: 'Not Markdown.' },
      { filename: 'b.md', content: 'An attachment.', attachment: true },
      { filename: 'c.md', content: '# Only a title' },
    ];
    expect(firstSentence([...files, { filename: 'd.md', content: 'Prose.' }], 'x')).toBe('Prose.');
    expect(firstSentence(files, '\n## Setup\n\nHow the *proxy* is set up.')).toBe(
      'How the proxy is set up.',
    );
    expect(firstSentence(files, '- just a list')).toBe('- just a list');
    expect(firstSentence(files, '')).toBe('');
  });

  it('passes over the code at the top of an MDX file', () => {
    const content =
      "import { Chart } from './chart';\nexport const meta = { title: 'x' };\n\nThe proxy in numbers.";
    expect(firstSentence([{ filename: 'a.mdx', content }], 'x')).toBe('The proxy in numbers.');
    expect(ofPage('Import and export of the data run at night.')).toMatch(/^Import and/);
  });
});

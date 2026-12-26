import { describe, expect, it } from 'vitest';
import { CAPS, digest, plainText } from '../text';

const stash = (over: Partial<Parameters<typeof digest>[0]> = {}) => ({
  name: 'Caddy — Reverse proxy',
  description: '',
  tags: [],
  files: [],
  ...over,
});
const page = (content: string, filename = 'a.md') => [{ filename, content }];

describe('digest', () => {
  it('reads name, tags, words and series', () => {
    const result = digest(
      stash({
        name: 'Proxy “Report” 2026-12-23',
        description: 'About the proxy',
        tags: ['Docker', 'docker', 'TLS'],
        files: page('The proxy uses *TLS*, the `proxy_port` is 8080.'),
      }),
    );
    expect(result).toMatchObject({
      head: 'proxy report 2026-12-23',
      series: { key: 'proxy “report” #', date: 20261223 },
      nameWords: ['proxy', 'report'],
      tags: ['docker', 'tls'],
      text: 'about the proxy the proxy uses tls, the proxyport is 8080.',
    });
    // Three for the name, one for each time in the text.
    expect(result.terms.slice(0, 2)).toEqual([
      ['proxy', 6],
      ['report', 3],
    ]);
  });

  it('takes a label in the rest of the name for no word of the stash', () => {
    const result = digest(
      stash({ name: 'Harbour: tide backlog [archived]', files: page('Every tide counts.') }),
    );
    expect(result.nameWords).toEqual(['harbour', 'tide']);
    expect(result.terms).toEqual([
      ['tide', 4],
      ['harbour', 3],
      ['every', 1],
      ['counts', 1],
    ]);
  });

  it.each([
    ['decomposed accents', 'Cafe\u0301 cafe\u0301', 'café'],
    ['vowel signs', 'हिन्दी हिन्दी', 'हिन्दी'],
    ['Cyrillic', 'Прокси прокси', 'прокси'],
  ])('keeps words with %s whole', (_what, content, word) => {
    expect(digest(stash({ files: page(content) })).terms).toContainEqual([word, 2]);
  });

  it.each([
    ['open 192.0.2.10:8080 or 192.0.2.11.', ['192.0.2.10:8080', '192.0.2.11']],
    ['https://login.example.com/x, example.org.', ['login.example.com', 'example.org']],
    ['data in /srv/caddy/data/. and /tmp/x', ['/srv/caddy/data']],
    ['a.example.com 192.0.2.10 a.example.com', ['192.0.2.10', 'a.example.com']],
    ['Math.max, end.Next, a_b.com, 2.11.9, 1.2.3.4.5', []],
    ['wait...', []],
  ])('finds the addresses in %j', (content, addresses) => {
    expect(digest(stash({ files: page(content) })).addresses).toEqual(addresses);
  });

  it('keeps to the limits and leaves out attachments', () => {
    const many = Array.from({ length: 1000 }, (_, i) => `10.0.${i % 250}.${i % 200}`).join(' ');
    const words = Array.from({ length: 1000 }, (_, i) => `word${i}`).join(' ');
    const result = digest(
      stash({
        files: [
          { filename: 'x.md', content: 'hidden', attachment: true },
          { filename: 'y.md', content: 'hidden', encoding: 'base64' },
          { filename: 'a.md', content: `${many} ${words} ${'x '.repeat(300_000)}` },
          { filename: 'b.md', content: 'y '.repeat(300_000) },
          { filename: 'c.md', content: 'too late' },
        ],
      }),
    );
    expect(result.addresses).toHaveLength(CAPS.addresses);
    expect(result.terms).toHaveLength(CAPS.terms);
    expect(result.text.length).toBeLessThanOrEqual(CAPS.wordsPerStash + 1);
    expect(result.text).not.toMatch(/hidden|late/);
  });
});

describe('plainText', () => {
  it('takes script, style, tags and entities out of HTML', () => {
    const content =
      '<style>p { color: red }</style><p class="x">One<br>two&nbsp;three</p><script>run()</script>';
    expect(plainText({ filename: 'a.html', content }).trim()).toBe('One two three');
  });

  it('finds the text behind long styles', () => {
    const content = `<style>${'a{}'.repeat(100_000)}</style><p>One</p>`;
    expect(plainText({ filename: 'a.html', content }).trim()).toBe('One');
  });

  it('leaves other files as they are', () => {
    expect(plainText({ filename: 'a.txt', content: '<p>  x' })).toBe('<p>  x');
  });
});

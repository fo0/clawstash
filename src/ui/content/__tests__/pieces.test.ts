import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../../../utils/html';
import { HIGHLIGHT_LIMIT, kindOf, languageOf } from '../kind';
import { patternsOf } from '../../shared/words';
import { markLine } from '../marks';
import { cutPieces, highlightLines, LINE_LIMIT, pieceHtml } from '../pieces';

describe('cutPieces', () => {
  it('covers every line once, in order', () => {
    const text = Array.from({ length: 1234 }, (_, i) => `line ${i + 1}`).join('\n');
    const { pieces, lines } = cutPieces(text);
    expect(lines).toBe(1234);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((p) => text.slice(p.from, p.to)).join('\n')).toBe(text);
    let next = 1;
    for (const p of pieces) {
      expect(p.first).toBe(next);
      next += p.count;
    }
    expect(next).toBe(1235);
  });

  it('opens no line after a line break at the end', () => {
    expect(cutPieces('a\nb\n').lines).toBe(2);
    expect(cutPieces('a\n\n').lines).toBe(2);
    expect(cutPieces('a').lines).toBe(1);
  });

  it('keeps the number of pieces small for millions of short lines', () => {
    expect(cutPieces('\n'.repeat(3_000_000)).pieces.length).toBeLessThan(2_000);
  });
});

describe('pieceHtml', () => {
  it('cuts a line that is too long and says how much is missing', () => {
    const text = 'x'.repeat(LINE_LIMIT + 1500);
    const { pieces, longest } = cutPieces(text);
    expect(highlightLines(text, 'json', longest)).toBeNull();
    const html = pieceHtml(text, pieces[0], null, { numbers: true, ranges: [] });
    expect(html).toContain('1,500 more characters');
    expect(html.length).toBeLessThan(LINE_LIMIT + 500);
  });

  it('leaves out highlighting for a long file', () => {
    expect(highlightLines('a\n'.repeat(HIGHLIGHT_LIMIT), 'json', 1)).toBeNull();
  });
});

describe('markLine', () => {
  const mark = (html: string, text: string, words: string) =>
    markLine(html, text, patternsOf(words)[0]);

  it('closes and opens a hit at every tag', () => {
    expect(mark('<span class="token">ab</span>cd', 'abcd', 'abc')).toBe(
      '<span class="token"><span class="in-hit">ab</span></span><span class="in-hit">c</span>d',
    );
  });

  it('counts an entity as one character', () => {
    const text = 'a < b && c';
    expect(mark(escapeHtml(text), text, 'a b')).toBe(
      '<span class="in-hit">a &lt; b</span> &amp;&amp; c',
    );
  });
});

describe('kind of a file', () => {
  const kind = (filename: string, language = '', content = 'x') => {
    const file = { filename, language, content };
    return kindOf(file, languageOf(file));
  };

  it.each([
    ['notes.md', '', 'markdown'],
    ['page.html', '', 'html'],
    ['logo.svg', '', 'html'],
    ['feed.xml', '', 'code'],
    ['net.mmd', '', 'mermaid'],
    ['a.ts', '', 'code'],
    ['Caddyfile', 'caddy', 'code'],
  ])('%s (%s) is %s', (name, language, want) => {
    expect(kind(name, language)).toBe(want);
  });

  it('does not guess Markdown from the comments of a file with a language of its own', () => {
    const text = '# one\n\n# two\n\n- a\n- b\n\n**bold** [a](https://example.com)\n';
    expect(kind('Caddyfile', 'caddy', text)).toBe('code');
    expect(kind('notes', '', text)).toBe('markdown');
  });
});

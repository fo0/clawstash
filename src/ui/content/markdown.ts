import { Marked, Renderer, type Token, type Tokens } from 'marked';
import { highlightCode, resolvePrismLanguage } from '../../languages';
import { CODE_BLOCK_CLASS, wrapCodeBlockWithCopy } from '../../utils/code-copy';
import { escapeHtml } from '../../utils/html';
import { isUnsafeUrl, sanitizeHtml } from '../../utils/markdown';
import { encodeMermaidSource } from '../../utils/mermaid-hydrate';
import { decorate, OWN } from './decorate';
import type { Marks } from './marks';
import { slugify, type OutlineItem } from './outline';

/** Lines a block covers in the source, counted from 1. */
type Span = [from: number, to: number];

const breaks = (raw: string): number => raw.split('\n').length - 1;

/**
 * Note where each block starts and ends in the source. Marked keeps no line
 * numbers, but the `raw` of neighbouring tokens adds up to the source, and
 * nesting only cuts characters from the start of a line, never a line.
 */
function noteSpans(tokens: readonly Token[], line: number, spans: WeakMap<object, Span>): void {
  for (const token of tokens) {
    spans.set(token, [line, line + breaks(token.raw.trimEnd())]);
    if (token.type === 'list') {
      let at = line;
      for (const item of (token as Tokens.List).items) {
        spans.set(item, [at, at + breaks(item.raw.trimEnd())]);
        noteSpans(item.tokens, at, spans);
        at += breaks(item.raw);
      }
    } else if (token.type === 'blockquote') {
      noteSpans((token as Tokens.Blockquote).tokens, line, spans);
    }
    line += breaks(token.raw);
  }
}

/**
 * The parser of the file page. A fresh one per call: heading numbers and line
 * spans belong to one document, and React may run two renders side by side.
 * Every class it emits must stand in `utils/markdown-classes.ts`, or the
 * sanitiser drops it; the look of tables and tasks is added after it.
 */
function createParser(idPrefix: string) {
  const slugs = new Map<string, number>();
  const spans = new WeakMap<object, Span>();
  const plain = Renderer.prototype;
  const attrs = (span: Span | undefined) =>
    span
      ? ` data-line="${OWN}${span[0]}"${span[1] > span[0] ? ` data-end="${OWN}${span[1]}"` : ''}`
      : '';
  /** Marked's own markup of a block with its lines on the outer tag. */
  const withLines = (html: string, tag: string, token: object) =>
    html.replace(`<${tag}>`, `<${tag}${attrs(spans.get(token))}>`);
  let row = 0;

  const marked = new Marked({
    breaks: true,
    gfm: true,
    renderer: {
      heading(token) {
        let slug = slugify(token.text);
        const count = slugs.get(slug) ?? 0;
        slugs.set(slug, count + 1);
        if (count > 0) slug = `${slug}-${count}`;
        const id = escapeHtml(idPrefix + slug);
        const label = this.parser.parseInline(token.tokens);
        // No tab stop: the anchor is hidden from assistive tech and shows on hover only.
        return `<h${token.depth} id="${id}"${attrs(spans.get(token))}><a class="heading-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${label}</h${token.depth}>\n`;
      },
      paragraph(token) {
        return withLines(plain.paragraph.call(this, token) as string, 'p', token);
      },
      hr(token) {
        return withLines(plain.hr.call(this, token) as string, 'hr', token);
      },
      listitem(item) {
        return withLines(plain.listitem.call(this, item) as string, 'li', item);
      },
      table(token) {
        row = spans.get(token)?.[0] ?? 0;
        return plain.table.call(this, token) as string;
      },
      tablerow({ text }) {
        const line = row;
        // The head is followed by the line of dashes.
        row += text.startsWith('<th') ? 2 : 1;
        return `<tr data-line="${OWN}${line}">\n${text}</tr>\n`;
      },
      link({ href, title, tokens }) {
        const label = this.parser.parseInline(tokens);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        const clean = isUnsafeUrl(href) ? '#' : href;
        if (clean.startsWith('#')) {
          const target = clean === '#' ? clean : `#${idPrefix}${clean.slice(1)}`;
          return `<a href="${escapeHtml(target)}"${titleAttr}>${label}</a>`;
        }
        return `<a href="${escapeHtml(clean)}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
      },
      code(token) {
        const span = spans.get(token);
        const language = (token.lang ?? '').trim().split(/\s+/)[0] ?? '';
        const lower = language.toLowerCase();
        if (lower === 'mermaid' || lower === 'mmd') {
          return `<div class="mermaid-placeholder" data-mermaid-source="${encodeMermaidSource(token.text)}"${attrs(span)}></div>\n`;
        }
        const source = token.text.replace(/\n$/, '');
        const known = resolvePrismLanguage(language);
        const body = language
          ? highlightCode(source, known === 'text' ? lower : known)
          : escapeHtml(source);
        const name = language ? ` class="language-${escapeHtml(language)}"` : '';
        const block = wrapCodeBlockWithCopy(`<pre><code${name}>${body}\n</code></pre>`, source);
        // The lines of the code itself, without the fence around it.
        const first = span && span[0] + (/^ {0,3}(?:`{3}|~{3})/.test(token.raw) ? 1 : 0);
        return (
          block.replace(
            `<div class="${CODE_BLOCK_CLASS}">`,
            `<div class="${CODE_BLOCK_CLASS}"${first ? attrs([first, first + breaks(source)]) : ''}>`,
          ) + '\n'
        );
      },
    },
  });
  return (text: string): string => {
    const tokens = marked.lexer(text);
    noteSpans(tokens, 1, spans);
    return marked.parser(tokens);
  };
}

export interface Page {
  html: string;
  outline: OutlineItem[];
}

export interface PageOptions {
  idPrefix?: string;
  marks?: Marks;
}

/** Markdown to the safe HTML of its page, with lines, marks and headings. */
export function renderPage(text: string, options: PageOptions = {}): Page {
  const parse = createParser(options.idPrefix ?? '');
  return decorate(sanitizeHtml(parse(text)), text, options.marks);
}

/** Null for a text the parser cannot take: thousands of quotes inside each other are more than its stack. */
export function tryPage(text: string, options?: PageOptions): Page | null {
  try {
    return renderPage(text, options);
  } catch (error) {
    console.warn('[ui] no page of this text', error);
    return null;
  }
}

// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { PRISM_TOKEN_CLASSES } from '../markdown-classes';
import { readHtml, sanitizeHtml } from '../markdown';
import { wrapCodeBlockWithCopy } from '../code-copy';
import { highlightCode } from '../../languages';

// The class allowlist closes the "stored Markdown borrows the app's own CSS"
// finding of security sweep #819. Both directions need pinning: a class that
// slips through re-opens the UI-redress path, and a renderer class that gets
// dropped silently breaks highlighting, the copy button or Mermaid hydration.

/** Every class name left anywhere in the sanitised output, sorted. */
function classesIn(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const names = new Set<string>();
  doc.body.querySelectorAll('[class]').forEach((el) => {
    el.classList.forEach((name) => names.add(name));
  });
  return [...names].sort();
}

describe('sanitizeHtml — class allowlist drops what the renderers do not emit', () => {
  it('removes app classes from raw HTML', () => {
    const out = sanitizeHtml(
      '<div class="modal-overlay"><div class="login-card settings-panel">Sign in</div></div>' +
        '<p class="sidebar">x</p><span class="btn btn-primary">y</span>',
    );
    expect(out).not.toContain('class=');
    // Content stays — only the styling hook is gone.
    expect(out).toContain('Sign in');
  });

  it('keeps the allowed names of a mixed class list and drops the rest', () => {
    const out = sanitizeHtml('<pre><code class="language-ts modal-overlay">x</code></pre>');
    expect(out).toContain('<code class="language-ts">');
  });

  it('ignores case and whitespace tricks in the attribute', () => {
    const out = sanitizeHtml('<div CLASS="\n\tModal-Overlay  modal-overlay\t">x</div>');
    expect(out).toBe('<div>x</div>');
  });

  it('drops a renderer class on the wrong element', () => {
    const out = sanitizeHtml(
      '<span class="code-block">a</span>' +
        '<p class="mermaid-placeholder">b</p>' +
        '<div class="language-ts">c</div>' +
        '<div class="heading-anchor">d</div>' +
        '<div class="token keyword">e</div>',
    );
    expect(out).not.toContain('class=');
  });

  it('drops the absolutely positioned copy button outside a code block', () => {
    // `.code-copy-btn` is `position: absolute`: outside its `.code-block`
    // wrapper it would anchor to a positioned ancestor of the app shell.
    const out = sanitizeHtml(
      '<button class="code-copy-btn">x</button>' +
        '<div><button class="code-copy-btn"><span class="code-copy-icon"></span></button></div>' +
        '<span class="code-copy-icon"></span>',
    );
    expect(out).not.toContain('class=');
  });

  it('drops a heading anchor class outside a heading', () => {
    expect(sanitizeHtml('<p><a class="heading-anchor" href="#x">#</a></p>')).not.toContain(
      'class=',
    );
  });

  it('drops token classes outside code and Prism names without `token`', () => {
    const out = sanitizeHtml(
      '<span class="token keyword">a</span>' +
        '<pre><code><span class="keyword">b</span></code></pre>',
    );
    expect(out).not.toContain('class=');
  });

  it('drops non-Prism names riding on a token span', () => {
    const out = sanitizeHtml(
      '<pre><code><span class="token modal-overlay title list info">x</span></code></pre>',
    );
    expect(out).toContain('<span class="token">x</span>');
  });
});

describe('sanitizeHtml — class allowlist keeps renderer output intact', () => {
  it('leaves the code-copy scaffold byte-identical', () => {
    const html = wrapCodeBlockWithCopy(
      '<pre><code class="language-sh">npm test\n</code></pre>',
      'npm test',
    );
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('keeps the heading anchor inside a heading', () => {
    const html = '<h2 id="a"><a class="heading-anchor" href="#a" aria-hidden="true">#</a>A</h2>';
    expect(sanitizeHtml(html)).toContain('class="heading-anchor"');
  });

  it('keeps every styled token class of Prism-highlighted code', () => {
    const source = 'const a: string = "x"; // note\nfunction f() { return 1 + 2; }';
    const html = wrapCodeBlockWithCopy(
      `<pre><code class="language-ts">${highlightCode(source, 'typescript')}\n</code></pre>`,
      source,
    );
    const kept = classesIn(sanitizeHtml(html));
    expect(kept).toEqual(
      expect.arrayContaining(['token', 'keyword', 'string', 'comment', 'function', 'number']),
    );
    // Whatever survives is styled or structural — nothing else.
    const structural = ['code-block', 'code-copy-btn', 'code-copy-icon', 'language-ts', 'token'];
    expect(kept.filter((n) => !structural.includes(n) && !PRISM_TOKEN_CLASSES.has(n))).toEqual([]);
  });

  it('tells what went from what came in a stored diff', () => {
    const html = `<pre><code class="language-diff">${highlightCode('-one\n+two', 'diff')}</code></pre>`;
    const body = readHtml(sanitizeHtml(html));
    const texts = (name: string) =>
      [...body.querySelectorAll(`.token.${name}`)].map((it) => it.textContent!.trim());
    expect([texts('deleted'), texts('inserted')]).toEqual([
      ['-one', '-'],
      ['+two', '+'],
    ]);
    const css = readFileSync('src/ui/content/kept.css', 'utf8');
    const colourOf = (name: string) =>
      new RegExp(`\\.token\\.${name} \\{\\s*color: (.+?);`).exec(css)?.[1];
    expect(colourOf('deleted')).toBeTruthy();
    expect(colourOf('inserted')).toBeTruthy();
    expect(colourOf('deleted')).not.toBe(colourOf('inserted'));
  });

  it('drops only unstyled Prism classes from highlighted code', () => {
    // Markup embeds CSS/JS grammars and aliases — the widest class spread.
    const source = '<a href="x" style="color:red" onclick="f()">&amp;</a>';
    const raw = `<pre><code class="language-html">${highlightCode(source, 'markup')}</code></pre>`;
    const before = classesIn(raw);
    const after = classesIn(sanitizeHtml(raw));
    const dropped = before.filter((n) => !after.includes(n));
    expect(after).toEqual(expect.arrayContaining(['token', 'tag', 'attr-name', 'attr-value']));
    expect(dropped.filter((n) => PRISM_TOKEN_CLASSES.has(n))).toEqual([]);
    // The text itself is untouched.
    const text = (html: string) =>
      new DOMParser().parseFromString(html, 'text/html').body.textContent;
    expect(text(sanitizeHtml(raw))).toBe(source);
  });
});

describe('PRISM_TOKEN_CLASSES', () => {
  const css = readFileSync('src/ui/content/kept.css', 'utf8');

  it('holds every token class the page styles, but for the words that are too common', () => {
    // A token style without the allowlist would never show in rendered
    // Markdown. `title`, `bold` and `italic` are drawn in the source view only.
    const rules = [...css.matchAll(/\.token(?::is\(([^)]*)\)|(\.[a-z-]+))/g)];
    const styled = rules.flatMap(
      ([, list, one]) => (list ?? one ?? '').match(/[a-z][a-z-]*/g) ?? [],
    );
    expect(styled).toContain('keyword');
    const missing = new Set(styled.filter((name) => !PRISM_TOKEN_CLASSES.has(name)));
    expect([...missing].sort()).toEqual(['bold', 'italic', 'title']);
  });

  it('shares no name with another class of a style sheet', () => {
    const others = css.replace(/\.token(?::is\([^)]*\)|\.[a-z-]+)/g, '');
    const bare = new Set([...others.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]!));
    expect([...PRISM_TOKEN_CLASSES].filter((name) => bare.has(name))).toEqual([]);
  });
});

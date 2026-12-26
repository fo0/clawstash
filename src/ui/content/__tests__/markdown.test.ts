// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderPage } from '../markdown';
import type { Marks } from '../marks';

function page(text: string, marks?: Marks, idPrefix?: string) {
  const { html, outline } = renderPage(text, { marks, idPrefix });
  const root = document.createElement('div');
  root.innerHTML = html;
  return { root, html, outline };
}
const hits = (root: Element) => [...root.querySelectorAll('.in-hit')].map((el) => el.textContent);

describe('outline', () => {
  it('lists headings with id, text, level and line, repeats numbered', () => {
    const { root, outline } = page(
      '# Caddy `setup`\n\ntext\n\n## Usage\n\n## Usage\n\nLast\n====\n',
    );
    expect(outline).toEqual([
      { id: 'caddy-setup', text: 'Caddy setup', level: 1, line: 1 },
      { id: 'usage', text: 'Usage', level: 2, line: 5 },
      { id: 'usage-1', text: 'Usage', level: 2, line: 7 },
      { id: 'last', text: 'Last', level: 1, line: 9 },
    ]);
    for (const item of outline) expect(root.querySelector(`[id="${item.id}"]`)).not.toBeNull();
  });

  it('puts the prefix before ids and before links into the page', () => {
    const { root, outline } = page('## Usage\n\n[go](#usage)', undefined, 'f2-');
    expect(outline[0].id).toBe('f2-usage');
    expect(root.querySelector('p a')?.getAttribute('href')).toBe('#f2-usage');
  });
});

describe('safety', () => {
  it('drops scripts, handlers, unsafe links and borrowed classes', () => {
    const { root } = page(
      [
        '<script>alert(1)</script>',
        '',
        '<img src="x" onerror="alert(1)">',
        '',
        '<div class="in-hit mermaid-fullscreen-backdrop" style="position:fixed">x</div>',
        '',
        '[a](javascript:alert(1))',
        '',
        '| <img src=x onerror=alert(1)> | b |',
        '|---|---|',
        '| c | d |',
      ].join('\n'),
      { words: 'alert', lines: [{ from: 1, to: 11 }] },
    );
    expect(
      root.querySelector('script, [onerror], [style], .mermaid-fullscreen-backdrop'),
    ).toBeNull();
    expect(root.querySelector('div.in-hit')).toBeNull();
    expect([...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#']);
  });

  it('strips app classes written as raw HTML, and keeps what the renderer emits', () => {
    const { root } = page(
      [
        '# Guide',
        '',
        '```ts',
        'const answer: number = 42; // why',
        '```',
        '',
        '```mermaid',
        'graph TD; A-->B;',
        '```',
        '',
        '<div class="t-dialog"><div class="ap-login">Session expired</div></div>',
        '',
        '<button class="code-copy-btn t-btn">Delete</button>',
      ].join('\n'),
    );
    expect(root.querySelector('h1 > a.heading-anchor')).not.toBeNull();
    expect(root.querySelector('div.mermaid-placeholder[data-mermaid-source]')).not.toBeNull();
    const block = root.querySelector('div.code-block')!;
    expect(block.querySelector(':scope > button.code-copy-btn > .code-copy-icon')).not.toBeNull();
    const code = block.querySelector('pre > code.language-ts')!;
    expect(code.textContent).toBe('const answer: number = 42; // why\n');
    expect(code.querySelector('span.token.keyword')?.textContent).toBe('const');

    expect(root.querySelector('.t-dialog, .ap-login, .t-btn')).toBeNull();
    expect(root.textContent).toContain('Session expired');
    // The spoofed copy button sits outside a code block: no class left at all.
    const spoof = [...root.querySelectorAll('button')].find((it) => it.textContent === 'Delete');
    expect(spoof?.hasAttribute('class')).toBe(false);
  });

  it('opens links to elsewhere without a way back to this window', () => {
    const { root } = page('[x](https://example.com "a\\"onmouseover=\\"b")');
    const link = root.querySelector('a')!;
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.hasAttribute('onmouseover')).toBe(false);
  });

  it('shows markup in a code block as text, and takes any name of a language', () => {
    const { root } = page('```c++\n<img src=x onerror=alert(1)>\n```\n\n```{.py}\nx\n```');
    expect(root.querySelector('img')).toBeNull();
    const codes = [...root.querySelectorAll('code')];
    expect(codes[0]!.textContent).toBe('<img src=x onerror=alert(1)>\n');
    expect(codes.map((it) => it.className)).toEqual(['language-c++', 'language-{.py}']);
  });

  it('takes no line numbers and no places from the document', () => {
    const { html } = renderPage(
      '<p data-line="-2000000000" data-end="3" data-file="a">Text</p>\n\nMore',
      { marks: { lines: [{ from: 1, to: 3 }] } },
    );
    expect(html).toContain('<p>Text</p>');
    expect(html).toMatch(/<p data-line="3" class="[^"]+">More<\/p>/);
  });

  it('keeps escaped text escaped when words in it are marked', () => {
    const { root } = page('see `<img src=x onerror=alert(1)>` here', { words: 'onerror=alert' });
    expect(root.querySelector('img')).toBeNull();
    expect(hits(root)).toEqual(['onerror=alert']);
    expect(root.querySelector('code')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('marked words', () => {
  it('marks a phrase across inline tags and a line break', () => {
    const { root } = page('The reverse **proxy** and\nmore [docs](https://example.com)', {
      words: 'REVERSE proxy and more docs',
    });
    expect(hits(root).join('')).toBe('reverse proxy andmore docs');
    expect(root.querySelector('strong > .in-hit')?.textContent).toBe('proxy');
    expect(root.querySelector('a > .in-hit')?.textContent).toBe('docs');
    expect(root.querySelector('br')).not.toBeNull();
  });

  it('does not join the text of two blocks', () => {
    expect(hits(page('reverse\n\nproxy', { words: 'reverse proxy' }).root)).toEqual([
      'reverse',
      'proxy',
    ]);
  });

  it('marks single words at their start only when the phrase stands nowhere', () => {
    const text = 'caddy runs, a proxy too, not xcaddy';
    expect(hits(page(text, { words: 'proxy caddy' }).root)).toEqual(['caddy', 'proxy']);
    expect(hits(page(text, { words: 'caddy runs' }).root)).toEqual(['caddy runs']);
  });

  it('finds what the search finds: the start of a word, with or without its marks', () => {
    const { root } = page('A proxy, `xproxy`, reverse-proxy. Prüfung', { words: 'proxy' });
    expect(hits(root)).toEqual(['proxy', 'proxy']);
    expect(hits(page('Prüfung, geprüft', { words: 'pruf' }).root)).toEqual(['Prüf']);
    // Side by side also over the end of a line, so the first "two" stays plain.
    expect(hits(page('two, one\ntwo', { words: 'one two' }).root)).toEqual(['one', 'two']);
  });

  it('takes the search literally', () => {
    expect(hits(page('a.b and axb', { words: 'a.b' }).root)).toEqual(['a.b']);
    // Signs alone find nothing in the search either.
    expect(hits(page('a (b', { words: '(' }).root)).toEqual([]);
    expect(hits(page('abc', { words: '  ' }).root)).toEqual([]);
  });

  it('leaves the heading anchor and the outline alone', () => {
    const { root, outline } = page('# Caddy', { words: 'caddy' });
    expect(outline[0]).toMatchObject({ id: 'caddy', text: 'Caddy' });
    expect(root.querySelector('.heading-anchor .in-hit')).toBeNull();
    expect(hits(root)).toEqual(['Caddy']);
  });
});

describe('marked lines', () => {
  const text = [
    '# Title', // 1
    '',
    'first', // 3
    '',
    '- one', // 5
    '  - nested',
    '- two', // 7
    '',
    '| a | b |', // 9
    '|---|---|',
    '| c | d |', // 11
    '| e | f |',
    '',
    '```bash', // 14
    'echo "a',
    'b"',
    'ls', // 17
    '```',
    '',
    '> quoted', // 20
  ].join('\n');
  const marked = (from: number, to = from, tone?: 'new') =>
    [
      ...page(text, { lines: [{ from, to, tone }] }).root.querySelectorAll('.in-focus, .in-new'),
    ].map(
      (el) =>
        `${el.tagName} ${el.className.split(' ').at(-1)} ${el.textContent?.trim().replace(/\s+/g, ' ')}`,
    );

  it.each([
    [1, ['H1 in-focus #Title']],
    [2, []],
    [3, ['P in-focus first']],
    [5, ['DIV in-focus one']],
    [6, ['LI in-focus nested']],
    [7, ['LI in-focus two']],
    [11, ['TR in-focus c d']],
    [12, ['TR in-focus e f']],
    [16, ['SPAN in-focus b"']],
    [17, ['SPAN in-focus ls']],
    [20, ['P in-focus quoted']],
  ])('line %i', (line, want) => {
    expect(marked(line)).toEqual(want);
  });

  it('marks a range in the tone of a change', () => {
    expect(marked(3, 5, 'new')).toEqual(['P in-new first', 'DIV in-new one']);
  });

  it('keeps the text of a code block and only spans in it', () => {
    const plain = page(text).root.querySelector('code')!;
    const code = page(text, { words: 'echo', lines: [{ from: 15, to: 16 }] }).root.querySelector(
      '.code-block > pre > code',
    )!;
    expect(code.textContent).toBe(plain.textContent);
    for (const el of code.querySelectorAll('*')) {
      expect(el.tagName).toBe('SPAN');
      expect(el.getAttributeNames()).toEqual(['class']);
    }
  });

  it('counts lines the same with Windows line ends', () => {
    const { root } = page(text.replaceAll('\n', '\r\n'), { lines: [{ from: 12, to: 12 }] });
    expect(root.querySelector('.in-focus')?.textContent?.trim()).toMatch(/^e\s*f$/);
  });
});

describe('tables and tasks', () => {
  it('names the cells of a table that can stack', () => {
    const { root } = page('| Host | Port |\n|---|---|\n| caddy | 443 |');
    const table = root.querySelector('.in-scroll > table')!;
    expect(table.getAttribute('role')).toBe('table');
    const cells = [...table.querySelectorAll('td')];
    expect(cells.map((td) => td.dataset.h)).toEqual(['Host', 'Port']);
  });

  it('labels the boxes of a task list', () => {
    const { root } = page('- [x] done\n- [ ] open');
    const boxes = [...root.querySelectorAll('.in-tasks > .in-task input')];
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Done', 'Open']);
    expect(boxes.every((b) => b.hasAttribute('disabled'))).toBe(true);
  });
});

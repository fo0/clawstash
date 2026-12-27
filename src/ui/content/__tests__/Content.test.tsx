// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { renderMermaid } = vi.hoisted(() => ({ renderMermaid: vi.fn() }));
vi.mock('../../../utils/mermaid', () => ({ renderMermaid }));

import { Content, lineElement, type ContentFile, type ContentProps } from '../Content';
import { PAGE_LIMIT } from '../kind';

const file = (filename: string, content: string, more: Partial<ContentFile> = {}): ContentFile => ({
  filename,
  content,
  language: '',
  ...more,
});
const show = (f: ContentFile, more: Partial<ContentProps> = {}) => (
  <Content file={f} mode="page" wrap={false} numbers {...more} />
);

beforeEach(() => {
  renderMermaid.mockReset();
  renderMermaid.mockResolvedValue({ svg: '<svg><text>chart</text></svg>' });
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
});

describe('Markdown', () => {
  const f = file('a.md', '# Title\n\nreverse **proxy**\n');

  it('is a page, or its stored text', () => {
    const { container, rerender } = render(show(f));
    expect(container.querySelector('.in-md h1')?.id).toBe('title');
    rerender(show(f, { mode: 'source' }));
    expect(container.querySelector('.in-md')).toBeNull();
    expect(container.querySelector('.in-lines')?.textContent).toContain('# Title');
  });

  it('reports the outline once per change, and none for the source', () => {
    const onOutline = vi.fn();
    const { rerender } = render(show(f, { onOutline }));
    expect(onOutline).toHaveBeenLastCalledWith([{ id: 'title', text: 'Title', level: 1, line: 1 }]);
    rerender(show(f, { onOutline, marks: { words: 'proxy' } }));
    expect(onOutline).toHaveBeenCalledTimes(1);
    rerender(show(f, { onOutline, mode: 'source' }));
    expect(onOutline).toHaveBeenLastCalledWith([]);
  });

  it('marks words across tags, and finds the element of a line', () => {
    const { container } = render(show(f, { marks: { words: 'reverse proxy' } }));
    expect([...container.querySelectorAll('.in-hit')].map((e) => e.textContent)).toEqual([
      'reverse ',
      'proxy',
    ]);
    expect(lineElement(container, 3)?.tagName).toBe('P');
  });

  it('copies a code block without the marks in it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const code = file('b.md', '```bash\ncaddy reload\ncaddy stop\n```\n');
    const marks = { words: 'caddy', lines: [{ from: 3, to: 3 }] };
    const { container } = render(show(code, { marks }));
    expect(container.querySelectorAll('.in-hit')).toHaveLength(2);
    fireEvent.click(container.querySelector('.code-copy-btn')!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('caddy reload\ncaddy stop'));
  });

  it('shows a file over the limit as source, and draws only a part of it', () => {
    const line = 'Some text of a long file.\n';
    const text = line.repeat(Math.ceil(10_000_000 / line.length));
    expect(text.length).toBeGreaterThan(PAGE_LIMIT);
    const { container } = render(
      show(file('big.md', text), { marks: { lines: [{ from: 200_000, to: 200_000 }] } }),
    );
    expect(screen.getByText('Too long for a page, shown as source')).toBeTruthy();
    expect(container.querySelectorAll('.in-l').length).toBeLessThan(2_000);
    expect(lineElement(container, 200_000)?.className).toContain('in-focus');
  });
});

describe('a text nobody can lay out', () => {
  /** More quotes inside each other than the stack of the parser holds. */
  const deep = `${'>'.repeat(20_000)} end`;
  const warn = vi.spyOn(console, 'warn');
  beforeEach(() => void warn.mockReset().mockImplementation(() => {}));

  it('is shown as its source, with a word about why', () => {
    const onOutline = vi.fn();
    const { container, rerender } = render(show(file('a.md', deep), { onOutline }));
    expect(screen.getByText(/Nested too deep for a page/)).toBeTruthy();
    expect(container.querySelector('.in-lines')?.textContent).toContain('>>>>');
    expect(container.querySelector('.in-md')).toBeNull();
    expect(onOutline).toHaveBeenLastCalledWith([]);
    // The next file is a page again.
    rerender(show(file('a.md', '# Title'), { onOutline }));
    expect(container.querySelector('.in-md h1')).toBeTruthy();
    expect(screen.queryByText(/Nested too deep/)).toBeNull();
  });
});

describe('Mermaid', () => {
  const f = file('a.md', '```mermaid\nflowchart LR\n  A --> B\n```\n');
  const drawn = (c: HTMLElement) => c.querySelector('.mermaid-placeholder svg');

  it('keeps a drawn diagram when the page renders again (#286)', async () => {
    const { container, rerender } = render(show(f, { onOutline: () => {} }));
    await waitFor(() => expect(drawn(container)).not.toBeNull());
    const svg = drawn(container);
    for (let i = 0; i < 6; i++) rerender(show(f, { onOutline: () => {}, marks: {} }));
    expect(drawn(container)).toBe(svg);
    expect(renderMermaid).toHaveBeenCalledTimes(1);
  });

  it('draws again in the colours of the other theme, unless the diagram has its own', async () => {
    const own = file('b.md', '```mermaid\n%%{init: {"theme":"forest"}}%%\npie\n```\n');
    document.documentElement.style.cssText =
      'color-scheme: dark; font-family: Example; --in-fg: #fff; --in-code: #222';
    render(
      <>
        {show(f)}
        {show(own)}
      </>,
    );
    await waitFor(() => expect(renderMermaid).toHaveBeenCalledTimes(2));
    const calls = renderMermaid.mock.calls;
    expect(calls[0][1].themeVariables).toMatchObject({ darkMode: true, primaryTextColor: '#fff' });
    expect(calls[1][1]).toEqual({ theme: 'dark', fontFamily: 'Example' });
    act(() => {
      document.documentElement.style.cssText =
        'color-scheme: light; font-family: Example; --in-fg: #111; --in-code: #eee';
    });
    await waitFor(() => expect(renderMermaid).toHaveBeenCalledTimes(3));
    // The theme never becomes part of the source a reader sees or copies.
    expect(calls[2][0]).toBe('flowchart LR\n  A --> B');
    expect(calls[2][1].themeVariables).toMatchObject({ darkMode: false, primaryTextColor: '#111' });
  });

  it('shows the stored source of a broken diagram, without the theme', async () => {
    renderMermaid.mockResolvedValue({ error: 'Parse error' });
    document.documentElement.style.cssText = '--in-fg: #fff; --in-code: #222';
    const source = 'flowchart LR\n  A[broken --> B';
    const { container } = render(
      <>
        {show(file('a.md', '```mermaid\n' + source + '\n```\n'))}
        {show(file('a.mmd', source))}
      </>,
    );
    const shown = () => [...container.querySelectorAll('.mermaid-error-source')];
    await waitFor(() => expect(shown()).toHaveLength(2));
    expect(shown().map((el) => el.textContent)).toEqual([source, source]);
  });

  it('draws a Mermaid file', async () => {
    const { container } = render(show(file('net.mmd', 'flowchart LR\n A --> B')));
    await waitFor(() => expect(container.querySelector('.in-draw svg text')).not.toBeNull());
  });
});

describe('code', () => {
  const f = file('a.ts', 'const a = 1;\n\nconst b = `x\ny`;\n', { language: 'typescript' });

  it('has a row per line, highlighted, with numbers on demand', () => {
    const { container, rerender } = render(show(f));
    expect([...container.querySelectorAll('.in-n')].map((n) => n.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(container.querySelector('.token.keyword')?.textContent).toBe('const');
    rerender(show(f, { numbers: false, wrap: true }));
    expect(container.querySelector('.in-n')).toBeNull();
    expect(container.querySelector('.in')?.classList.contains('in-wrap')).toBe(true);
    expect(container.querySelector('.in-lines')?.textContent).toBe(f.content);
  });

  it('marks lines and words', () => {
    const marks: ContentProps['marks'] = {
      words: 'const b',
      lines: [{ from: 3, to: 4, tone: 'new' }],
    };
    const { container } = render(show(f, { marks }));
    const rows = [...container.querySelectorAll<HTMLElement>('.in-l.in-new')];
    expect(rows.map((r) => r.dataset.line)).toEqual(['3', '4']);
    expect([...container.querySelectorAll('.in-hit')].map((e) => e.textContent).join('')).toBe(
      'const b',
    );
  });

  it('never turns stored text into markup', () => {
    const { container } = render(
      show(file('a.html', '<img src=x onerror=alert(1)>'), { mode: 'source' }),
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.in-t')?.textContent).toContain('<img src=x');
  });
});

describe('HTML and SVG', () => {
  it.each([
    ['page.html', '<h1>Report</h1><script>x</script>'],
    ['logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'],
  ])('%s is drawn in the sandboxed frame only', (name, content) => {
    const { container } = render(show(file(name, content)));
    const frame = container.querySelector('iframe')!;
    expect(frame.title).toBe(`Preview of ${name}`);
    expect(frame.getAttribute('sandbox')).not.toMatch(/allow-scripts/);
    expect(frame.srcdoc).toContain(content.slice(0, 4));
    expect(container.querySelector('h1, rect')).toBeNull();
  });

  const doc = (head: string, body = 'text') =>
    `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;
  /** What lies under a file: paper of the theme, light paper, or nothing of ours. */
  const paperOf = (name: string, content: string) => {
    const { container, unmount } = render(show(file(name, content)));
    const { srcdoc } = container.querySelector('iframe')!;
    const lightFrame = container.querySelector('.in-page-light iframe') !== null;
    unmount();
    if (!srcdoc.includes('padding:26px 30px')) return lightFrame ? 'light frame only' : 'none';
    const themed = srcdoc.includes(':root{color-scheme:light dark}');
    expect(srcdoc.includes('body{background:#21201e;color:#f4f3f0}')).toBe(themed);
    expect(srcdoc.includes(':root{color-scheme:light}body')).toBe(!themed);
    expect(lightFrame).toBe(!themed);
    return themed ? 'themed' : 'light';
  };

  it.each([
    ['a fragment', '<h1>Report</h1><p>text</p>'],
    ['a document without a style', doc('')],
    [
      'a fragment with a dark look',
      '<style>p{color:#111}@media (prefers-color-scheme: dark){p{color:#eee}}</style><p>text</p>',
    ],
    ['a fragment with light-dark()', '<p style="color:light-dark(#111,#eee)">text</p>'],
    [
      'a fragment with both schemes',
      '<meta name="color-scheme" content="light dark"><p style="margin:0">text</p>',
    ],
    [
      'a fragment with both schemes, the other way round',
      '<meta content="light dark" name="color-scheme"><p style="margin:0">text</p>',
    ],
  ])('gives paper in the theme of the app to %s', (_, content) => {
    expect(paperOf('a.html', content)).toBe('themed');
  });

  it.each([
    ['a style element', '<style>p{color:#111}</style><p>text</p>'],
    ['a stylesheet', '<link rel="stylesheet" href="a.css"><p>text</p>'],
    ['a style attribute', '<p style="color:#111">text</p>'],
    ['bgcolor', '<table bgcolor="#eeeeee"><tr><td>text</td></tr></table>'],
    ['a font element', '<font color="#111111">text</font>'],
    [
      'words about dark',
      '<style>p{color:#111}</style><p>How prefers-color-scheme works in dark</p>',
    ],
    ['a drawing', '<p>text</p><svg><path stroke="#000"/></svg>'],
    ['the light scheme only', '<style>:root{color-scheme:light}p{color:#111}</style><p>text</p>'],
    ['bgcolor in a document', doc('', '<table bgcolor="#eeeeee"></table>')],
  ])('keeps the paper light under %s', (_, content) => {
    expect(paperOf('a.html', content)).toBe('light');
  });

  it.each([
    ['logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path stroke="#000"/></svg>'],
    ['logo.svg', '<svg><style>@media (prefers-color-scheme: dark){path{fill:#fff}}</style></svg>'],
    ['logo.html', '<svg><path/></svg>'],
    ['logo.html', '<?xml version="1.0"?>\n<!-- a > b -->\n<svg><path/></svg>'],
    ['logo.html', '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg/>'],
  ])('keeps the paper light under the SVG %s: %s', (name, content) => {
    expect(paperOf(name, content)).toBe('light');
  });

  it('does not hang on tags and rules that never end', () => {
    const start = performance.now();
    for (const part of [
      '<link ',
      'color-scheme ',
      'color-scheme:',
      'content=dark ',
      'name=color-scheme ',
    ]) {
      paperOf('a.html', part.repeat(40_000));
    }
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('leaves a document with a style of its own alone, dark look or not', () => {
    for (const css of ['p{color:red}', '@media (prefers-color-scheme: dark){body{color:#eee}}']) {
      expect(paperOf('a.html', doc(`<style>${css}</style>`))).toBe('none');
    }
  });
});

/** The frame with the file in it, whose names lie over the members of its document. */
function framed(html: string) {
  const { container, rerender } = render(show(file('a.html', html)));
  const frame = container.querySelector('iframe')!;
  const doc = frame.contentDocument!;
  doc.body.innerHTML = html;
  const set = vi.fn();
  const win = frame.contentWindow as unknown as Record<string, unknown>;
  win.CSS = { highlights: { set, delete: () => {} } };
  win.Highlight = class {
    ranges: Range[];
    constructor(...ranges: Range[]) {
      this.ranges = ranges;
    }
  };
  const look = (words: string) => {
    rerender(show(file('a.html', html), { marks: { words } }));
    return (set.mock.lastCall?.[1] as { ranges: Range[] } | undefined)?.ranges.map(String);
  };
  return { look };
}

describe('marks in an HTML file', () => {
  it.each(['createTreeWalker', 'body', 'head', 'defaultView', 'createRange', 'createElement', 'x'])(
    'stand where the words are, whatever is named %s',
    (name) => {
      const { look } = framed(`<p>one two</p><img name="${name}" alt=""><p>and two</p>`);
      expect(look('two')).toEqual(['two', 'two']);
    },
  );
});

describe('attachment and empty file', () => {
  it('offers a file for download and never shows its content', () => {
    const f = file('dump.gz', 'QUJD', { encoding: 'base64', attachment: true });
    const { container } = render(show(f, { mode: 'source' }));
    expect(screen.getByRole('button', { name: 'Download dump.gz' })).toBeTruthy();
    expect(container.textContent).toContain('3 B');
    expect(container.textContent).not.toContain('QUJD');
  });

  it.each(['page', 'source'] as const)('says that a file is empty (%s)', (mode) => {
    render(show(file('a.md', ''), { mode }));
    expect(screen.getByText('Empty file')).toBeTruthy();
  });
});

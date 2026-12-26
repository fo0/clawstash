// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { changeOf } from '../comparison';
import { inPage, MOST_CHANGED, MOST_TEXT } from '../inPage';

const side = (content: string) => ({ filename: 'a.md', content, language: '', sort_order: 0 });

/** The page of the change, or null where the file shows its lines. */
function pageOf(old: string, now: string) {
  const work = inPage(changeOf({ old: side(old), now: side(now) })!);
  let step = work.next();
  while (!step.done) step = work.next();
  if (!step.value) return null;
  const el = document.createElement('div');
  el.innerHTML = step.value.html;
  return { el, stops: step.value.stops };
}
const texts = (el: Element, selector: string) =>
  [...el.querySelectorAll(selector)].map((it) => it.textContent!.trim());
/** Everything that went and everything that came, words and blocks. */
function marksOf(old: string, now: string) {
  const { el, stops } = pageOf(old, now)!;
  return {
    gone: texts(el, '.sv-gone'),
    came: texts(el, '.in-new'),
    del: texts(el, 'del.sv-del'),
    ins: texts(el, 'ins.sv-ins'),
    gaps: texts(el, '.sv-gap'),
    stops,
  };
}
const NONE = { gone: [], came: [], del: [], ins: [], gaps: [], stops: 1 };

describe('words', () => {
  it('marks whole versions, not single digits', () => {
    expect(marksOf('Runs 2.11.7 today.', 'Runs 2.11.9 today.')).toMatchObject({
      del: ['2.11.7'],
      ins: ['2.11.9'],
      came: ['Runs 2.11.72.11.9 today.'],
    });
  });

  it('keeps code in code and plain words out of it', () => {
    const { el } = pageOf('Take `img:1.0.1-a` or none now', 'Take `img:1.0.2-a` or `one` now')!;
    expect(el.querySelector('p')!.innerHTML).toBe(
      'Take <code>img:<del class="sv-del">1.0.1</del><ins class="sv-ins">1.0.2</ins>-a</code> or ' +
        '<del class="sv-del">none</del><code><ins class="sv-ins">one</ins></code> now',
    );
  });

  it('finds them in a paragraph over several lines and in a heading', () => {
    expect(marksOf('one two\nthree four\nfive', 'one two\nthree 4\nfive')).toMatchObject({
      del: ['four'],
      ins: ['4'],
      gone: [],
    });
    expect(marksOf('## Set up it\n\ntext', '## Set it up\n\ntext').stops).toBe(1);
  });

  it('shows a rewritten paragraph as old and new, not as crumbs', () => {
    expect(marksOf('Alpha beta gamma delta.', 'Quite another sentence here.')).toMatchObject({
      gone: ['Alpha beta gamma delta.'],
      came: ['Quite another sentence here.'],
      ins: [],
    });
  });

  it('marks the box of a task, not its text', () => {
    const { el } = pageOf('- [ ] sweep\n- [ ] mop', '- [x] sweep\n- [ ] mop')!;
    expect(el.querySelectorAll('input.sv-ins')).toHaveLength(1);
    expect(texts(el, 'del, ins')).toEqual([]);
  });
});

describe('blocks', () => {
  it('shows what went in its place, struck', () => {
    const { el, stops } = pageOf('first\n\nsecond\n\nthird', 'first\n\nthird\n\nfourth')!;
    expect([...el.children].map((it) => [it.textContent, it.className])).toEqual([
      ['first', ''],
      ['second', 'sv-gone'],
      ['third', ''],
      ['fourth', 'in-new'],
    ]);
    expect(stops).toBe(2);
    expect(el.querySelectorAll('[data-change]')).toHaveLength(2);
  });

  it('counts the items of a list as the new version does', () => {
    const { el } = pageOf('1. a\n2. b\n3. c', '1. a\n2. new\n3. b\n4. c')!;
    expect([...el.querySelectorAll('li')].map((it) => it.getAttribute('value'))).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(texts(el, '.sv-num')).toEqual(['b', 'c']);
    expect(texts(el, '.in-new')).toEqual(['new']);
  });

  it('knows an item again whose number and inner list changed', () => {
    const { el } = pageOf(
      '1. a\n2. b\n   - open one\n   - close two',
      '1. a\n2. new\n3. b\n   - open one\n   - close three',
    )!;
    expect(texts(el, 'del')).toEqual(['two']);
    expect(el.querySelector('.sv-num')!.textContent).toContain('b');
  });

  it('marks only the inner item of a nested list', () => {
    expect(marksOf('- a\n  - box one\n- c', '- a\n  - box two\n- c')).toMatchObject({
      came: ['box onetwo'],
      gone: [],
    });
  });

  it('compares code line by line, a diagram too', () => {
    for (const language of ['yaml', 'mermaid']) {
      const code = (word: string) => `\`\`\`${language}\nkeep: 1\n  port: ${word}\n\`\`\``;
      const { el } = pageOf(code('80'), code('81'))!;
      expect(texts(el, '.in-row')).toEqual(['keep: 1', 'port: 80', 'port: 81']);
      expect(texts(el, '.in-row.sv-gone')).toEqual(['port: 80']);
      expect(el.querySelector('[class*="mermaid"]')).toBeNull();
    }
  });

  it('opens a fold with a change in it', () => {
    const text = (word: string) =>
      `<details>\n<summary>More</summary>\n\nIt is ${word}.\n\n</details>`;
    const { el } = pageOf(text('red'), text('blue'))!;
    expect(el.querySelector('details')!.open).toBe(true);
    expect(texts(el, 'summary, ins')).toEqual(['More', 'blue']);
  });

  it('shows both pictures', () => {
    const { el } = pageOf('![p](https://example.com/a.png)', '![p](https://example.com/b.png)')!;
    expect([...el.querySelectorAll('img')].map((it) => it.getAttribute('src'))).toEqual([
      'https://example.com/a.png',
      'https://example.com/b.png',
    ]);
  });
});

describe('tables', () => {
  const table = (...rows: string[]) =>
    ['| Name | Port |', '|---|---|', ...rows.map((it) => `| ${it} |`)].join('\n');
  const rows = Array.from({ length: 30 }, (_, i) => `n${i} | ${i}`);

  it('marks the row and the word, and folds what is far', () => {
    const now = rows.map((it, i) => (i === 10 ? 'n10 | 99' : it));
    expect(marksOf(table(...rows), table(...now))).toEqual({
      ...NONE,
      came: ['n101099'],
      del: ['10'],
      ins: ['99'],
      gaps: ['7 unchanged', '16 unchanged'],
    });
  });

  it('takes the first row out and puts others in', () => {
    const { el } = pageOf(table('a | 1', 'b | 2', 'c | 3'), table('b | 2', 'x | 9', 'c | 3'))!;
    expect(
      [...el.querySelectorAll('tbody tr')].map((it) => [it.textContent, it.className]),
    ).toEqual([
      ['a1', 'sv-gone'],
      ['b2', ''],
      ['x9', 'in-new'],
      ['c3', ''],
    ]);
  });

  it('marks a word of the head', () => {
    const old = table('a | 1');
    expect(marksOf(old, old.replace('Port', 'Gate'))).toMatchObject({
      del: ['Port'],
      ins: ['Gate'],
    });
  });

  it('shows old and new when a column came', () => {
    const { el } = pageOf(table('a | 1'), '| Name | New | Port |\n|---|---|---|\n| a | x | 1 |')!;
    expect(texts(el, '.sv-gone th')).toEqual(['Name', 'Port']);
    expect(texts(el, '.in-new th')).toEqual(['Name', 'New', 'Port']);
  });
});

describe('what is folded', () => {
  it('keeps the heading and the paragraph beside a change', () => {
    const part = (n: number) =>
      `## Part ${n}\n\nText a${n}.\n\nMore.\n\nText b${n}.\n\nText c${n}.`;
    const old = [1, 2, 3].map(part).join('\n\n');
    const { el } = pageOf(old, old.replace('c2', 'd2'))!;
    expect([...el.children].map((it) => it.textContent)).toEqual([
      '5 unchanged',
      'Part 2',
      '2 unchanged',
      'Text b2.',
      'Text c2d2.',
      '5 unchanged',
    ]);
  });

  it('leaves no link to a heading that is not shown, and none to the old one', () => {
    const text = (word: string) =>
      `## Far\n\na\n\nb\n\nc\n\n## Near\n\nIt is ${word}, see [far](#far) and [near](#near).`;
    const { el } = pageOf(text('one'), text('two'))!;
    const links = [...el.querySelectorAll('a')].map((it) => it.getAttribute('href'));
    const ids = [...el.querySelectorAll('[id]')].map((it) => `#${it.id}`);
    expect(links).toEqual([null, ids[0]]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('a file shows its lines', () => {
  it.each([
    ['only signs differ', 'a **b** c', 'a __b__ c'],
    ['only the look differs', 'a **b** c', 'a b c'],
    ['only the title of a link differs', '[a](/1 "one") b', '[a](/1 "two") b'],
    ['only the head for programs differs', '---\nid: 1\n---\n\ntext', '---\nid: 2\n---\n\ntext'],
    ['a comment differs', 'a\n\n<!-- one -->\n\nb', 'a\n\n<!-- two -->\n\nb'],
    ['one of two changes is not to be seen', 'a one\n\n**b** c', 'a two\n\n__b__ c'],
    ['it is too long', `one ${'x'.repeat(MOST_TEXT)}`, `two ${'x'.repeat(MOST_TEXT)}`],
    ['too much is new', 'a', 'b\n\n'.repeat(MOST_CHANGED)],
  ])('when %s', (_, old, now) => {
    expect(pageOf(old, now)).toBeNull();
  });
});

it('lets nothing in that a page would not show', () => {
  const bad = (word: string) =>
    `${word} <img src="x" onerror="alert(1)"> <script>alert(1)</script>\n\n` +
    `- ${word} <a href="javascript:alert(1)">go</a>\n\n\`\`\`\n${word} <img src=x onerror=alert(1)>\n\`\`\``;
  const { el } = pageOf(bad('one'), bad('two'))!;
  expect(el.querySelector('script, [onerror], [href^="javascript"]')).toBeNull();
  expect(texts(el, '.in-row')).toEqual([
    'one <img src=x onerror=alert(1)>',
    'two <img src=x onerror=alert(1)>',
  ]);
});

it('shows a change in a text from right to left', () => {
  const text = (port: string) =>
    `- افتح المنفذ ${port}\n- English\n\n| الاسم | b |\n| - | - |\n| caddy | ${port} |`;
  const { el } = pageOf(text('443'), text('8443'))!;
  expect(texts(el, 'ins.sv-ins')).toEqual(['8443', '8443']);
  expect(el.querySelector('.in-new')!.closest('[dir]')!.getAttribute('dir')).toBe('rtl');
});

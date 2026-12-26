// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { changeOf } from '../comparison';
import { inPage } from '../inPage';

const side = (content: string) => ({ filename: 'a.md', content, language: '', sort_order: 0 });
/** The page of the change, or null where the file shows its lines. */
function pageOf(old: string, now: string): HTMLElement | null {
  const work = inPage(changeOf({ old: side(old), now: side(now) })!);
  let step = work.next();
  while (!step.done) step = work.next();
  if (!step.value) return null;
  const el = document.createElement('div');
  el.innerHTML = step.value.html;
  return el;
}
const texts = (el: Element | null, selector: string) =>
  [...el!.querySelectorAll(selector)].map((it) => it.textContent!.trim());

describe('the language of a code block', () => {
  const code = (fence: string, line: string, end = '```') => `a\n\n${fence}\n${line}\n${end}\n\nb`;

  it('shows the lines when it changed along with the code', () => {
    expect(pageOf(code('```yaml', 'one: 1'), code('```json', 'one: 2'))).toBeNull();
    expect(pageOf(code('```yaml', 'one: 1'), code('```', 'one: 2'))).toBeNull();
  });

  it('is no matter where only the code changed, whatever stands before the fence', () => {
    const el = pageOf(code('```yaml', 'one: 1'), code('```yaml', 'one: 2'));
    expect(texts(el, '.in-row')).toEqual(['one: 1', 'one: 2']);
    const list = (n: number, line: string) => `${n}. \`\`\`yaml\n   one: ${line}\n   \`\`\``;
    expect(pageOf(list(1, '1'), list(2, '2'))).not.toBeNull();
  });

  it('is no matter when a block only got its end', () => {
    const el = pageOf('```yaml\none: 1\n\nend', '```yaml\none: 1\n```\n\nend');
    expect(texts(el, '.sv-gone del')).toEqual(['end']);
    expect(texts(el, '.in-new')).toEqual(['end']);
  });
});

describe('where a link leads', () => {
  const link = (words: string, to: string) => `[${words}](https://example.${to})`;
  const targets = (el: Element | null) =>
    [...el!.querySelectorAll('.sv-to')].map((it) => [
      it.previousElementSibling!.textContent,
      ...texts(it, 'del, ins'),
    ]);

  it('is said when only that changed', () => {
    const el = pageOf(`${link('a', 'com/1')} b`, `${link('a', 'com/2')} b`);
    expect(targets(el)).toEqual([['a', 'https://example.com/1', 'https://example.com/2']]);
    expect(el!.querySelectorAll('[data-change]')).toHaveLength(1);
    // Read out and copied, the address is a word of its own.
    expect(el!.textContent).toContain('a https://example.com/1');
  });

  it('is said of each link by itself, also when both addresses stood there before', () => {
    const el = pageOf(
      `See ${link('guide one', 'com/a')} and ${link('other', 'com/a')} please`,
      `See ${link('guide two', 'com/a')} and ${link('other', 'org/')} please`,
    );
    expect(targets(el)).toEqual([['other', 'https://example.com/a', 'https://example.org/']]);
    const swapped = pageOf(
      `See ${link('one', 'com/a')} and ${link('two', 'org/')} now`,
      `See ${link('one', 'org/')} and ${link('two', 'com/a')} then`,
    );
    expect(targets(swapped)).toEqual([
      ['one', 'https://example.com/a', 'https://example.org/'],
      ['two', 'https://example.org/', 'https://example.com/a'],
    ]);
  });

  it('is not said of a link that stayed or came with its words', () => {
    const el = pageOf(
      `See ${link('one', 'com/a')} and more`,
      `See ${link('one', 'com/a')} and ${link('two', 'org/')} more`,
    );
    expect(targets(el)).toEqual([]);
    expect(texts(el, 'a > ins')).toEqual(['two']);
  });

  it('shows the lines when a link is gone and its words stayed', () => {
    const [with_, without] = [`See ${link('one', 'com/a')} and more`, 'See one and most'];
    expect(pageOf(with_, without)).toBeNull();
  });

  it('is said in a cell and never as markup', () => {
    const table = (to: string, last: string) =>
      `| a | b |\n|---|---|\n| ${link('x', to)} | y |\n| ${last} | 1 |`;
    const want = [['x', 'https://example.com/1', 'https://example.com/?q=<b>']];
    expect(targets(pageOf(table('com/1', 'z'), table('com/?q=<b>', 'z')))).toEqual(want);
    // Also where little of a small table stayed.
    const other = pageOf(table('com/1', 'z z z'), table('com/?q=<b>', 'one two three'));
    expect(targets(other)).toEqual(want);
    expect(texts(other, 'tr.sv-gone td')).toEqual(['z z z', '1']);
  });
});

describe('what a screen reader says', () => {
  /** Of whole blocks, rows and lines, without the words within one. */
  const told = (el: HTMLElement | null) => ({
    gone: texts(el, 'del:not(.sv-del), [role="deletion"]'),
    came: texts(el, 'ins:not(.sv-ins), [role="insertion"]'),
  });

  it('is that a whole block went or came', () => {
    const el = pageOf('first\n\n## second\n\n- a\n  - b\n\nthird', 'first\n\nthird\n\n> fourth');
    expect(told(el)).toEqual({ gone: ['second', 'a', 'b'], came: ['fourth'] });
    // It keeps what it is: a heading, a list, a quote.
    expect(texts(el, 'h2 > del, ul ul del, blockquote > p > ins')).toEqual([
      'second',
      'b',
      'fourth',
    ]);
  });

  it('is it of a block of code, whose copy button stays in use', () => {
    const [with_, without] = ['a\n\n```\none\n```\n\nb', 'a\n\nb'];
    const [went, came] = [pageOf(with_, without), pageOf(without, with_)];
    expect([told(went), told(came)]).toEqual([
      { gone: ['one'], came: [] },
      { gone: [], came: ['one'] },
    ]);
    for (const el of [went, came]) {
      expect(el!.querySelectorAll('button')).toHaveLength(1);
      expect(el!.querySelector('ins button, del button')).toBeNull();
    }
  });

  it('is it of rows of a table and lines of code', () => {
    const table = (...rows: string[]) => ['| a | b |', '|---|---|', ...rows].join('\n');
    const rows = pageOf(table('| 1 | 2 |', '| 3 | 4 |'), table('| 1 | 2 |', '| 5 | 6 |'));
    expect(told(rows)).toEqual({ gone: ['3', '4'], came: ['5', '6'] });
    const code = pageOf('```\none\ntwo\n```', '```\none\nthree\n```');
    expect(told(code)).toEqual({ gone: ['two'], came: ['three'] });
  });

  it('is it once: nothing within a word that changed', () => {
    const el = pageOf('It is one.\n\nold', 'It is two.\n\nnew **words** here');
    expect(el!.querySelector('ins ins, ins del, del ins, del del')).toBeNull();
  });
});

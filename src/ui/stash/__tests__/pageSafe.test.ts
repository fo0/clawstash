// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { changeOf } from '../comparison';
import { inPage } from '../inPage';

// The page of a change is made of moved nodes. Two walls keep a text from
// becoming markup on the way: the sanitiser lets no element through that could
// do it, and the finished page is read once more. Here the first one is taken
// down, so what these tests see is the second.
const { wall } = vi.hoisted(() => ({ wall: { up: true } }));
vi.mock('../../../utils/markdown', async (original) => {
  const real = await original<typeof import('../../../utils/markdown')>();
  return {
    ...real,
    sanitizeHtml: (html: string) => (wall.up ? real.sanitizeHtml(html) : html),
  };
});

const HANDLER = '<img src=x onerror="run()">';
const TEXT = '&lt;img src=x onerror="run()"&gt;';

function pageOf(old: string, now: string): string | null {
  const side = (content: string) => ({ filename: 'a.md', content, language: '', sort_order: 0 });
  const work = inPage(changeOf({ old: side(old), now: side(now) })!);
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value && step.value.html;
}
const runs = (html: string | null) => {
  const el = document.implementation.createHTMLDocument('').createElement('div');
  el.innerHTML = html ?? '';
  return !!el.querySelector('[onerror]');
};

describe.each(['xmp', 'noembed', 'noframes'])('text that is moved into <%s>', (tag) => {
  const old = `one two <button><${tag}>x</${tag}></button> three four ${TEXT} five`;
  const now = `z <${tag}>one two three four ${HANDLER} five</${tag}>`;

  it('stays text on the page', () => {
    wall.up = true;
    expect(runs(pageOf(old, now))).toBe(false);
    expect(runs(pageOf(now, old))).toBe(false);
  });

  it('shows the lines when the sanitiser lets the element through', () => {
    wall.up = false;
    expect(pageOf(old, now)).toBeNull();
    expect(runs(pageOf(now, old))).toBe(false);
  });
});

it('shows the page of a harmless change with either wall', () => {
  for (const up of [true, false]) {
    wall.up = up;
    expect(pageOf(`one ${TEXT} two`, `one ${TEXT} three`)).toContain('&lt;img');
  }
});

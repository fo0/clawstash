// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { decorate, OWN } from '../decorate';

/** One block of three lines, as the renderer hands it over: line 1 is marked. */
function marked(code: string): HTMLElement {
  const html = `<div data-line="${OWN}1" data-end="${OWN}3"><pre><code>${code}</code></pre></div>`;
  const root = document.createElement('div');
  const lines = [{ from: 1, to: 1 }];
  root.innerHTML = decorate(html, 'one\ntwo\nthree', { lines }).html;
  return root;
}

describe('a marked line in a block of code', () => {
  const bad = '<img src=x onerror=window.__x=1>';
  it.each([
    ['a comment', `<!--x/><a-- y>\n  ${bad}-->`],
    ['a comment in a span', `<span class="token"><!--x/><a-- y>\n ${bad}--></span>`],
    ['an attribute with < and >', `<span title="<a-- y>\n ${bad}">x</span>`],
    ['a class with < and >', `<span class="<a-- y>\n ${bad}">x</span>`],
    ['a title on a link', `<a title="/><a-- y>\n ${bad}">x</a>`],
    ['nested code', `<pre><code><!--x/><a-- y>\n ${bad}--></code></pre>`],
    ['svg', `<svg><title><!--x/><a-- y>\n ${bad}--></title></svg>`],
  ])('takes no markup out of %s', (_what, code) => {
    const root = marked(code);
    expect(root.querySelector('img')).toBeNull();
    // Marked as a whole instead.
    expect(root.querySelector('.in-focus')?.hasAttribute('data-line')).toBe(true);
  });

  it('is marked alone in what the highlighter writes', () => {
    const root = marked('<span class="token string">"a\nb"</span>\n&lt;img&gt;');
    const [line, ...others] = root.querySelectorAll('.in-focus');
    expect(others).toHaveLength(0);
    expect(line!.textContent!.trim()).toBe('"a');
    expect(root.textContent!.trimEnd()).toBe('"a\nb"\n<img>');
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { decorate, OWN } from '../decorate';
import { renderPage } from '../markdown';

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

describe('the direction of a text', () => {
  const page = (text: string) => {
    const root = document.createElement('div');
    root.innerHTML = renderPage(text).html;
    return root;
  };
  /** The one the browser sets it in. */
  const dirOf = (el: Element | null | undefined) =>
    el!.closest('[dir]')?.getAttribute('dir') ?? 'ltr';

  it('is that of the first letter of each block', () => {
    const root = page(
      '# دليل Caddy 2.9\n\n`caddy` يعمل على Ubuntu\n\nOne word: مرحبا\n\n> ملاحظة\n\n- أولا\n- `npm install`\n- English',
    );
    expect(dirOf(root.querySelector('h1'))).toBe('rtl');
    expect([...root.querySelectorAll('p')].map(dirOf)).toEqual(['rtl', 'ltr', 'rtl']);
    expect(dirOf(root.querySelector('blockquote'))).toBe('rtl');
    expect(dirOf(root.querySelector('ul'))).toBe('rtl');
    // A list of commands only goes along with the list; the command itself does not turn.
    expect([...root.querySelectorAll('li')].map(dirOf)).toEqual(['rtl', 'rtl', 'ltr']);
    expect([...root.querySelectorAll('code')].map(dirOf)).toEqual(['ltr', 'ltr']);
  });

  it('turns the columns of a table, and keeps a number in its column', () => {
    const root = page('| الاسم | المنفذ |\n| - | - |\n| الخادم | 443 |\n| proxy | 80 |');
    expect(dirOf(root.querySelector('table'))).toBe('rtl');
    expect(root.querySelector('.in-scroll')!.getAttribute('dir')).toBe('rtl');
    expect([...root.querySelectorAll('td')].map(dirOf)).toEqual(['rtl', 'rtl', 'ltr', 'rtl']);
  });

  it('leaves code alone and writes nothing into a page without such a text', () => {
    const code = page('مرحبا\n\n```bash\ncaddy run # تعليق\n```');
    expect(dirOf(code.querySelector('pre'))).toBe('ltr');
    const latin = page('# Größe\n\n- 80\n\n| a | b |\n| - | - |\n| 你好 | 1 |\n\n`x`');
    expect(latin.querySelector('[dir]')).toBeNull();
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readHtml, sanitizeHtml } from '../markdown';

// Text in an element that is read as raw text is written back without
// escaping. A page that holds one gives whoever moves its nodes a way to turn
// text into markup, so none may be left, and no comment either.

const RAW = ['xmp', 'plaintext', 'noembed', 'noframes', 'noscript', 'textarea', 'title', 'style'];
const HANDLER = '<img src="x" onerror="run()">';

describe('sanitizeHtml — all text in the result is escaped', () => {
  it.each(RAW)('leaves no <%s>', (tag) => {
    const body = readHtml(sanitizeHtml(`<p>a</p><div><${tag}>x ${HANDLER}</${tag}></div>`));
    expect(body.querySelector(tag)).toBeNull();
    expect(body.querySelector('[onerror]')).toBeNull();
  });

  it.each([...RAW, 'button', 'b'])('reads the same after text was put into a <%s>', (tag) => {
    const body = readHtml(sanitizeHtml(`<div><${tag}>x</${tag}></div>`));
    for (const el of body.querySelectorAll('*')) el.append(`</${tag}>${HANDLER}`);
    body.normalize();
    const again = readHtml(body.innerHTML);
    expect(again.isEqualNode(body)).toBe(true);
    expect(again.querySelector('img')).toBeNull();
  });

  it('drops comments, wherever they stand', () => {
    const out = sanitizeHtml(`a<!-- x --><b>b<!--${HANDLER}--></b><table><!--y--></table>`);
    expect(out).toBe('a<b>b</b><table></table>');
  });

  it('is not led astray by an end tag in an attribute', () => {
    const out = sanitizeHtml(`<noembed><p title="</noembed>${HANDLER.replaceAll('"', '')}">`);
    expect(readHtml(out).querySelector('[onerror], noembed')).toBeNull();
  });
});

describe('sanitizeHtml — no visible text gets lost', () => {
  it('shows as text what the browser showed as text', () => {
    expect(sanitizeHtml('<xmp>a <b>b</b></xmp>')).toBe('<pre>a &lt;b&gt;b&lt;/b&gt;</pre>');
    expect(sanitizeHtml('<textarea>a <b>b</b></textarea>')).toBe(
      '<code>a &lt;b&gt;b&lt;/b&gt;</code>',
    );
    expect(sanitizeHtml('one <plaintext>two <i>three')).toBe('one <pre>two &lt;i&gt;three</pre>');
  });

  it('takes away a tag nobody knows, not what is in it', () => {
    expect(sanitizeHtml('Use <name> and <constructor>it <b>well</b></constructor>.')).toBe(
      'Use  and it <b>well</b>.',
    );
    // Its content is checked like any other.
    const out = sanitizeHtml(`<x-a><x-b onclick="run()">${HANDLER}</x-b><xmp>t</xmp></x-a>`);
    expect(out).toBe('<img src="x"><pre>t</pre>');
  });
});

describe('sanitizeHtml — a name does not take the place of a member', () => {
  it.each(['body', 'createTreeWalker', 'querySelectorAll', 'implementation'])(
    'reads a page with an image named %s',
    (name) => {
      expect(sanitizeHtml(`<p>a</p><img name="${name}" src="x"><script>run()</script>`)).toBe(
        '<p>a</p><img src="x">',
      );
    },
  );

  it('removes a form whose field is named like the way to remove it', () => {
    expect(sanitizeHtml('a<form><input name="remove"><input name="parentNode"></form>b')).toBe(
      'ab',
    );
  });
});

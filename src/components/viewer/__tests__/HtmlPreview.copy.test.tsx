// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import HtmlPreview from '../HtmlPreview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderReport(html: string, url = 'about:srcdoc') {
  const view = render(<HtmlPreview srcDoc={html} title="Example" />);
  const iframe = view.container.querySelector('iframe')!;
  // jsdom does not load srcdoc. Populate its separate document and fire load.
  const doc = iframe.contentDocument!;
  vi.spyOn(Document.prototype, 'URL', 'get').mockReturnValue(url);
  doc.body.innerHTML = html;
  fireEvent.load(iframe);
  return { ...view, iframe, doc };
}

it('enables the opted-in button for an exact Unicode PRE ID inside closed details', () => {
  const { doc, iframe } = renderReport(`
    <button type="button" data-clawstash-copy="pré:note.1" disabled>Copy</button>
    <details><summary>Read</summary><pre id="pré:note.1">Example text</pre></details>
  `);
  expect(doc.querySelector('button')?.disabled).toBe(false);
  expect(doc.querySelector('details')?.open).toBe(false);
  expect(iframe.getAttribute('sandbox')).toBe('allow-same-origin');
});

it('keeps unmarked, invalid, ambiguous and intentionally unavailable controls disabled', () => {
  const { doc } = renderReport(`
    <button id="valid" type="BUTTON" data-clawstash-copy="unique" disabled>Copy</button>
    <button type="button" disabled>Unmarked</button>
    <button data-clawstash-copy="unique" disabled>No explicit type</button>
    <button type="submit" data-clawstash-copy="unique" disabled>Submit</button>
    <button type="button" data-clawstash-copy="" disabled>No ID</button>
    <button type="button" data-clawstash-copy=" unique" disabled>Whitespace</button>
    <button type="button" data-clawstash-copy="#unique" disabled>Not a literal match</button>
    <button type="button" data-clawstash-copy="duplicate" disabled>Ambiguous</button>
    <button type="button" data-clawstash-copy="empty" disabled>Blank text</button>
    <button type="button" data-clawstash-copy="non-pre" disabled>Wrong element</button>
    <button type="button" data-clawstash-copy="unique" aria-disabled="true" disabled>Unavailable</button>
    <fieldset disabled><button type="button" data-clawstash-copy="unique" disabled>Unavailable</button></fieldset>
    <pre id="unique">Text</pre><pre id="duplicate">One</pre><p id="duplicate">Two</p>
    <pre id="empty"> &#9; &#160; </pre><p id="non-pre">Text</p>
  `);
  expect([...doc.querySelectorAll('button:enabled')].map((button) => button.id)).toEqual(['valid']);
  expect(doc.querySelector<HTMLButtonElement>('fieldset button')?.disabled).toBe(true);
  expect(doc.querySelector('[aria-disabled]')?.hasAttribute('disabled')).toBe(true);
});

it('hides the readiness hint only for enabled copy targets', () => {
  const { doc } = renderReport(`
    <button type="button" data-clawstash-copy="ready" disabled>Copy</button><pre id="ready">Text</pre>
    <button type="button" data-clawstash-copy="empty" disabled>Empty</button><pre id="empty"></pre>
    <p data-clawstash-copy-fallback="ready">Ready hint</p>
    <p data-clawstash-copy-fallback="empty">Empty hint</p>
    <p data-clawstash-copy-fallback>Global hint</p>
  `);
  const hints = [...doc.querySelectorAll<HTMLElement>('p')];
  expect(hints.map((node) => node.hidden)).toEqual([true, false, true]);
});

it('shows the manual hints whenever the only copy button is in collapsed details', async () => {
  const { doc } = renderReport(`
    <details><summary>Read text</summary>
      <button type="button" data-clawstash-copy="text" disabled>Copy</button>
      <pre id="text">Example text</pre>
    </details>
    <p data-clawstash-copy-fallback="text">Manual hint</p>
    <p data-clawstash-copy-fallback>Report hint</p>
  `);
  const details = doc.querySelector('details')!;
  const hints = [...doc.querySelectorAll('p')];
  const hidden = () => hints.map((hint) => hint.hidden);

  expect(doc.querySelector('button')?.disabled).toBe(false);
  expect(details.open).toBe(false);
  expect(hidden()).toEqual([false, false]);

  details.open = true;
  await waitFor(() => expect(hidden()).toEqual([true, true]));
  details.open = false;
  await waitFor(() => expect(hidden()).toEqual([false, false]));
});

it('can hide a hint for a button in the visible summary but not for later summaries', () => {
  const { doc } = renderReport(`
    <details>
      <summary><span><button type="button" data-clawstash-copy="first" disabled>Copy</button></span></summary>
      <summary><button type="button" data-clawstash-copy="second" disabled>Copy</button></summary>
      <pre id="first">First example</pre><pre id="second">Second example</pre>
    </details>
    <p data-clawstash-copy-fallback="first">First hint</p>
    <p data-clawstash-copy-fallback="second">Second hint</p>
  `);
  expect([...doc.querySelectorAll('p')].map((hint) => hint.hidden)).toEqual([true, false]);
});

it('keeps hints available for buttons in hidden or inert containers', () => {
  const { doc } = renderReport(`
    <div hidden><button type="button" data-clawstash-copy="concealed" disabled>Copy</button></div>
    <div inert><button type="button" data-clawstash-copy="inactive" disabled>Copy</button></div>
    <pre id="concealed">First example</pre><pre id="inactive">Second example</pre>
    <p data-clawstash-copy-fallback="concealed">First hint</p>
    <p data-clawstash-copy-fallback="inactive">Second hint</p>
    <p data-clawstash-copy-fallback>Report hint</p>
  `);
  expect([...doc.querySelectorAll('p')].map((hint) => hint.hidden)).toEqual([false, false, false]);
});

it('does not bind a same-origin document that is not the report srcdoc', () => {
  const { doc } = renderReport(
    '<button type="button" data-clawstash-copy="text" disabled>Copy</button><pre id="text">Text</pre>',
    'https://example.test/other-page',
  );
  expect(doc.querySelector('button')?.disabled).toBe(true);
});

it('ignores synthetic clicks on an otherwise enabled button', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { doc } = renderReport(`
    <button type="button" data-clawstash-copy="text" disabled><span>Copy</span></button>
    <pre id="text">Text</pre>
  `);
  expect(doc.querySelector('button')?.disabled).toBe(false);
  doc.querySelector('span')?.click();
  doc.querySelector('button')?.click();
  expect(writeText).not.toHaveBeenCalled();
});

it('replaces the document listener on load and removes it when the preview unmounts', () => {
  const { doc, iframe, unmount } = renderReport(`
    <button type="button" data-clawstash-copy="text" disabled>Copy</button><pre id="text">Text</pre>
  `);
  const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
  const remove = vi.spyOn(EventTarget.prototype, 'removeEventListener');
  fireEvent.load(iframe);
  fireEvent.load(iframe);
  unmount();
  const clicks = ({ mock }: typeof add | typeof remove) =>
    mock.calls.filter(([event], i) => event === 'click' && mock.contexts[i] === doc);
  expect(clicks(add)).toHaveLength(2);
  expect(clicks(remove).slice(1)).toEqual(clicks(add));
});

it('works in a report whose names take the place of what a document answers', () => {
  const names = 'body defaultView documentElement querySelectorAll addEventListener URL'.split(' ');
  const { doc, unmount } = renderReport(`
    ${names.map((name) => `<img name="${name}">`).join('')}
    <form><input name="parentElement"><button type="button" data-clawstash-copy="note" disabled>Copy</button></form>
    <p data-clawstash-copy-fallback="note">Copy by hand</p>
    <pre id="note">Example text</pre>
  `);
  const find = (selector: string) =>
    Document.prototype.querySelector.call(doc, selector) as HTMLButtonElement;
  expect(find('button').disabled).toBe(false);
  expect(find('p').hidden).toBe(true);
  expect(unmount).not.toThrow();
});

// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import HtmlPreview, { HTML_PREVIEW_MIN_HEIGHT } from '../HtmlPreview';

afterEach(cleanup);

function frame() {
  const { container } = render(<HtmlPreview srcDoc="<h1>Hello</h1>" title="Example" />);
  return container.querySelector('iframe')!;
}
/** jsdom does no layout: pretend the framed document is `height` px tall. */
function documentHeight(iframe: HTMLIFrameElement, height: number) {
  const root = iframe.contentDocument!.documentElement;
  Object.defineProperty(root, 'scrollHeight', { configurable: true, value: height });
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: 150 });
  root.getBoundingClientRect = () => ({ height }) as DOMRect;
}

it('sandboxes the frame with allow-same-origin only: scripts stay disabled', () => {
  expect(frame().getAttribute('sandbox')).toBe('allow-same-origin');
});

it('sizes the frame to its document once it has loaded', () => {
  const iframe = frame();
  expect(iframe.style.height).toBe('');
  documentHeight(iframe, 1234);
  fireEvent.load(iframe);
  expect(iframe.style.height).toBe('1234px');
});

it('keeps a floor for a tiny document', () => {
  const iframe = frame();
  documentHeight(iframe, 40);
  fireEvent.load(iframe);
  expect(iframe.style.height).toBe(`${HTML_PREVIEW_MIN_HEIGHT}px`);
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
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

describe('a document as high as the frame', () => {
  let text = 900;
  let resized: () => void;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** `min-height: 100vh`, and as much more as `stick` makes of that. */
  function follows(stick: (high: number) => number) {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(tell: () => void) {
          resized = tell;
        }
        observe() {}
        disconnect() {}
      },
    );
    const iframe = frame();
    const root = iframe.contentDocument!.documentElement;
    const high = () => Number.parseInt(iframe.style.height || '200');
    const get = (value: () => number) => ({ configurable: true, get: value });
    Object.defineProperty(root, 'clientHeight', get(high));
    Object.defineProperty(
      root,
      'scrollHeight',
      get(() => Math.max(text, stick(high()))),
    );
    root.getBoundingClientRect = () => ({ height: Math.max(text, stick(high())) }) as DOMRect;
    return { iframe, root };
  }
  const width = (iframe: HTMLIFrameElement, value: number) =>
    Object.defineProperty(iframe, 'clientWidth', { configurable: true, value });

  it('gets the height of its text, not one that grows with the frame', () => {
    text = 900;
    const { iframe, root } = follows((high) => high + 24);
    fireEvent.load(iframe);
    for (let i = 0; i < 20; i++) act(() => resized());
    expect(iframe.style.height).toBe('900px');
    // Only an empty strip sticks out: the wheel must not stop there.
    expect(root.style.overflowY).toBe('hidden');
    expect(iframe.style.minHeight).toBe('');
    expect(iframe.parentElement!.style.minHeight).toBe('');
  });

  it('gets another height with another width, higher and lower, time and again', () => {
    text = 900;
    const { iframe } = follows((high) => high);
    fireEvent.load(iframe);
    for (let i = 0; i < 12; i++) {
      text = i % 2 ? 900 : 1400;
      width(iframe, i % 2 ? 1800 : 1100);
      act(() => resized());
      expect(iframe.style.height).toBe(`${text}px`);
    }
  });

  it('may scroll in itself where its text is higher than the frame can be', () => {
    text = 0;
    const { iframe, root } = follows((high) => high * 3);
    fireEvent.load(iframe);
    for (let i = 0; i < 20; i++) act(() => resized());
    expect(iframe.style.height).toBe('600px');
    expect(root.style.overflowY).toBe('');
  });

  it('ends a loop that only starts later, until the width changes', () => {
    text = 900;
    let more = 0;
    const { iframe } = follows(() => text + more);
    fireEvent.load(iframe);
    for (let i = 0; i < 20; i++) {
      more += 24;
      act(() => resized());
    }
    const stopped = Number.parseInt(iframe.style.height);
    expect(stopped).toBe(900 + 8 * 24);
    const later = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    act(() => resized());
    expect(iframe.style.height).toBe(`${stopped}px`);
    width(iframe, 700);
    act(() => resized());
    expect(iframe.style.height).toBe(`${900 + more}px`);
  });
});

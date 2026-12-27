// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  /** Where the last line of text ends. */
  let end = 0;
  let resized: () => void;
  let watched: Element[];
  /** jsdom has no scrolling: one that jumps only when it is told to. */
  const scroller = {
    scrollTop: 0,
    scrollTo({ top, behavior }: ScrollToOptions) {
      if (behavior === 'instant') scroller.scrollTop = top!;
    },
  };
  beforeEach(() => {
    end = 0;
    watched = [];
    scroller.scrollTop = 0;
    Object.defineProperty(Document.prototype, 'scrollingElement', {
      configurable: true,
      value: scroller,
    });
    // jsdom has none.
    Range.prototype.getBoundingClientRect = () => ({ bottom: end }) as DOMRect;
  });
  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
    Reflect.deleteProperty(Document.prototype, 'scrollingElement');
    Reflect.deleteProperty(Element.prototype, 'checkVisibility');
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
        observe(it: Element) {
          watched.push(it);
        }
        disconnect() {}
      },
    );
    const iframe = frame();
    const root = iframe.contentDocument!.documentElement;
    iframe.contentDocument!.body.innerHTML = '<p>Text</p>';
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

  it('is as high as the window where text stands below what grows with the frame', () => {
    text = 0;
    end = 5000;
    const { iframe, root } = follows((high) => high + 3000);
    fireEvent.load(iframe);
    for (let i = 0; i < 20; i++) act(() => resized());
    expect(iframe.style.height).toBe('var(--in-room, 70vh)');
    // The text is only reached by scrolling the document itself.
    expect(root.style.overflowY).toBe('');
  });

  it('counts a picture below as well, and the reader stays where they are', () => {
    text = 0;
    const { iframe } = follows((high) => high + 3000);
    const doc = iframe.contentDocument!;
    const picture = doc.body.appendChild(doc.createElement('img'));
    picture.getBoundingClientRect = () => ({ bottom: 5000 }) as DOMRect;
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('var(--in-room, 70vh)');
    scroller.scrollTop = 1234;
    act(() => resized());
    expect(scroller.scrollTop).toBe(1234);
  });

  it('is measured from its top, wherever the reader is', () => {
    text = 0;
    const { iframe } = follows((high) => high + 3000);
    Range.prototype.getBoundingClientRect = () =>
      ({ bottom: 3300 - scroller.scrollTop }) as DOMRect;
    scroller.scrollTop = 2000;
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('var(--in-room, 70vh)');
  });

  it('keeps the place of the reader when the same file comes with another text', () => {
    text = 0;
    end = 5000;
    const { iframe } = follows((high) => high + 3000);
    fireEvent.load(iframe);
    scroller.scrollTop = 700;
    fireEvent.scroll(iframe.contentDocument!);
    scroller.scrollTop = 0;
    fireEvent.load(iframe);
    expect(scroller.scrollTop).toBe(700);
  });

  it('does not count what is closed as text below', () => {
    text = 900;
    end = 5000;
    Element.prototype.checkVisibility = () => false;
    const { iframe } = follows((high) => high + 24);
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('900px');
  });

  it('hears of a text that grows in a body that does not', () => {
    const { iframe } = follows((high) => high);
    iframe.contentDocument!.body.innerHTML = '<main><p>Text</p></main>';
    fireEvent.load(iframe);
    expect(watched.map((it) => it.localName)).toEqual(['body', 'main', 'p']);
  });

  it('gets lower again with the window when it is just as high', () => {
    text = 0;
    let least = 1000;
    const { iframe } = follows((high) => Math.max(high, least));
    least = 0;
    fireEvent.load(iframe);
    // The page around it makes the frame higher than its own height, and lower again.
    iframe.style.height = '738px';
    act(() => resized());
    expect(iframe.style.height).toBe(`${HTML_PREVIEW_MIN_HEIGHT}px`);
  });

  it('grows with a picture that only takes a part of the frame, until that has its size', () => {
    text = 900;
    end = 1300;
    const { iframe, root } = follows((high) => (high < 900 ? 900 : 1340));
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('1340px');
    expect(root.style.overflowY).toBe('');
  });

  it('does not take the rounding for more text', () => {
    text = 900;
    const { iframe, root } = follows((high) => (high < 900 ? 900 : 901));
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('901px');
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

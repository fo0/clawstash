// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCue } from '../useCue';

function Text({ file, wish = 0 }: { file: string; wish?: number }) {
  const sheet = useRef<HTMLDivElement>(null);
  useCue(sheet, file, wish);
  return (
    <div ref={sheet}>
      {['a', 'b', 'c'].map((name) => (
        <div key={name} className="sp-file" data-file={name} />
      ))}
    </div>
  );
}

const lit = () =>
  [...document.querySelectorAll<HTMLElement>('[data-lit]')].map((it) => it.dataset.file).join();

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('lights a file up once it stays in front, for a moment', () => {
  const { rerender } = render(<Text file="" />);
  // The first one is no change.
  rerender(<Text file="a" />);
  vi.advanceTimersByTime(300);
  expect(lit()).toBe('');
  rerender(<Text file="b" />);
  expect(lit()).toBe('');
  vi.advanceTimersByTime(210);
  expect(lit()).toBe('b');
  vi.advanceTimersByTime(300);
  expect(lit()).toBe('');
  vi.advanceTimersByTime(5000);
  expect(lit()).toBe('');
});

it('does not light up what the reader races past', () => {
  const { rerender } = render(<Text file="a" />);
  rerender(<Text file="b" />);
  vi.advanceTimersByTime(150);
  rerender(<Text file="c" />);
  vi.advanceTimersByTime(150);
  expect(lit()).toBe('');
  vi.advanceTimersByTime(60);
  expect(lit()).toBe('c');
  // The next change puts it out.
  rerender(<Text file="b" />);
  expect(lit()).toBe('');
});

it('answers a click on the file in front too', () => {
  const { rerender } = render(<Text file="a" />);
  rerender(<Text file="a" wish={1} />);
  vi.advanceTimersByTime(210);
  expect(lit()).toBe('a');
});

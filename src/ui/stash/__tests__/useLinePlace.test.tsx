// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { to } from '../../app/route';
import { useLinePlace } from '../useLinePlace';

beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Text({ wish }: { wish: number }) {
  const { box } = useLinePlace(to.stash('s1', { tab: 'source' }), 'a.md', wish);
  return <div ref={box} data-testid="text" />;
}

it('starts anew at a click on the name of the file that is shown', () => {
  const { rerender } = render(<Text wish={0} />);
  const text = screen.getByTestId('text');
  text.scrollTop = 300;
  rerender(<Text wish={0} />);
  expect(text.scrollTop).toBe(300);
  rerender(<Text wish={1} />);
  expect(text.scrollTop).toBe(0);
});

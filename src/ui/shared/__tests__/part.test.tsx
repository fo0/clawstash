// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ErrorBoundary from '../../../components/ErrorBoundary';
import { lazily } from '../part';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;

it('draws nothing until the code is there, then at once', async () => {
  const load = vi.fn(async () => Hello);
  const Late = lazily(load);
  const { container } = render(<Late name="one" />);
  expect(container.textContent).toBe('');
  expect(await screen.findByText('Hello one')).toBeTruthy();
  render(<Late name="two" />);
  expect(screen.getByText('Hello two')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it('says so when the code does not come, and offers a new load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const Late = lazily<{ name: string }>(() => Promise.reject(new Error('no chunk')));
  // Asked for early it stays quiet: nobody looks at it yet.
  Late.soon();
  render(
    <ErrorBoundary>
      <Late name="one" />
    </ErrorBoundary>,
  );
  expect(await screen.findByRole('button', { name: 'Reload page' })).toBeTruthy();
});

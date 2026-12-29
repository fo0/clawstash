// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, NO_ANSWER } from '../../../api';
import ErrorBoundary from '../../../components/ErrorBoundary';
import { lazily, loadParts, part } from '../part';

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

describe('code that does not come', () => {
  const failing = () => {
    const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValue(new Error('no chunk'));
    const Late = lazily(load);
    // Asked for early it stays quiet: nobody looks at it yet.
    Late.soon();
    render(
      <ErrorBoundary>
        <p>The rest</p>
        <Late name="one" />
      </ErrorBoundary>,
    );
    return load;
  };

  it('is told in its place, and really asked for again', async () => {
    const session = vi.spyOn(api, 'adminCheckSession').mockRejectedValue(new Error(NO_ANSWER));
    const load = failing();
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert').textContent).toContain(NO_ANSWER);
    expect(screen.getByText('The rest')).toBeTruthy();
    fireEvent.click(again);
    await waitFor(() => expect(session).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(again);

    load.mockResolvedValue(Hello);
    fireEvent.click(again);
    expect(await screen.findByText('Hello one')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('needs a reload when the server has become another version', async () => {
    const session = vi.spyOn(api, 'adminCheckSession').mockRejectedValue(new Error(NO_ANSWER));
    failing();
    const again = await screen.findByRole('button', { name: 'Try again' });
    session.mockResolvedValue({ authenticated: true, authRequired: false });
    fireEvent.click(again);
    expect(await screen.findByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('ClawStash was updated');
  });
});

it('loads ahead whatever is a part, also those that come to light with one', async () => {
  const inner = vi.fn(async () => Hello);
  const broken = vi.fn(() => Promise.reject(new Error('no chunk')));
  part(broken);
  part(async () => part(inner));
  await loadParts();
  expect(broken).toHaveBeenCalled();
  expect(inner).toHaveBeenCalledOnce();
});

it('loads no further part once the app is gone', async () => {
  const end = new AbortController();
  const last = vi.fn(async () => Hello);
  part(async () => end.abort());
  part(last);
  await loadParts(end.signal);
  expect(last).not.toHaveBeenCalled();
});

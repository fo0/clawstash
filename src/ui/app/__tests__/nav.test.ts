// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

/** The router of Next.js listens before the GUI does; it must hear nothing of Back. */
it('takes Back and Forward before the router of Next.js', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/?ui=new');
  const { bootScript } = await import('../boot');
  window.eval(bootScript);
  const next = vi.fn();
  window.addEventListener('popstate', next);

  const { back, getHere, go, start, subscribe } = await import('../nav');
  const { to } = await import('../route');
  const stop = start();
  go(to.stash('1a'));
  expect(getHere().route.screen).toBe('stash');
  const heard = vi.fn();
  subscribe(heard);
  back();
  await vi.waitFor(() => expect(getHere()).toMatchObject({ how: 'back', route: to.start() }));
  expect(heard).toHaveBeenCalledTimes(1);
  expect(next).not.toHaveBeenCalled();
  stop();
  window.removeEventListener('popstate', next);
});

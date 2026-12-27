// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

/** The router of Next.js listens before the GUI does; it must hear nothing of Back. */
it('takes Back and Forward before the router of Next.js', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/');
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

it('keeps view, tag and time of a search while one types, and begins a new one without', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/');
  const { getHere, go, searchFor, start } = await import('../nav');
  const { to } = await import('../route');
  const stop = start();
  searchFor('to');
  expect(getHere().route).toEqual(to.search('to'));
  const map = { view: 'map', tag: 'home', days: '30' } as const;
  go(to.search('to', map));
  const { visit } = getHere();
  searchFor('tools');
  expect(getHere()).toMatchObject({ route: to.search('tools', map), visit });
  await vi.waitFor(() => expect(location.search).toBe('?q=tools&view=map&tag=home&days=30'));
  go(to.start());
  searchFor('mail');
  expect(getHere().route).toEqual(to.search('mail'));
  stop();
});

it('leaves a search for good, also when its zoom ends while the step back is on its way', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/');
  const { back, getHere, go, start } = await import('../nav');
  const { to } = await import('../route');
  const { change, searchTime } = await import('../../search/address');
  const stop = start();
  go(to.start());
  go(to.search('tools', { view: 'map' }));
  searchTime.set('90');
  expect(getHere().route).toEqual(to.search('tools', { view: 'map', days: '90' }));
  back();
  searchTime.set('30');
  change({ view: '' });
  await vi.waitFor(() => expect(getHere()).toMatchObject({ how: 'back', route: to.start() }));
  // What waited has run by then.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(getHere().route).toEqual(to.start());
  expect(location.pathname + location.search).toBe('/');
  stop();
});

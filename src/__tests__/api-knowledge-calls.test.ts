import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockImplementation(async () => Response.json({}));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

async function urlOf(call: () => Promise<unknown>): Promise<string> {
  await call();
  return fetchMock.mock.lastCall![0] as string;
}

it('asks for the extra fields with every list and every search', async () => {
  expect(await urlOf(() => api.findStashes())).toBe('/api/stashes?sort=changed');
  expect(await urlOf(() => api.findStashes({ ids: [], ended: false, sort: undefined }))).toBe(
    '/api/stashes?ids=&ended=false&sort=changed',
  );
  expect(await urlOf(() => api.findStashes({ ids: ['a', 'b'], sort: 'sign', limit: 100 }))).toBe(
    '/api/stashes?ids=a%2Cb&sort=sign&limit=100',
  );
  expect(await urlOf(() => api.findStashes({ after: 'x', changed: true }))).toBe(
    '/api/stashes?after=x&changed=true',
  );
  expect(await urlOf(() => api.searchStashes('caddy & co', { limit: 12 }))).toBe(
    '/api/stashes?limit=12&search=caddy+%26+co&since=seen',
  );
});

it('reaches the other new routes', async () => {
  expect(await urlOf(() => api.getOverview())).toBe('/api/overview');
  expect(await urlOf(() => api.getOverview({ since: '2026-03-01' }))).toBe(
    '/api/overview?since=2026-03-01',
  );
  expect(await urlOf(() => api.getOverview({ days: 7 }))).toBe('/api/overview?days=7');
  expect(await urlOf(() => api.getOverview({ days: 'auto' }))).toBe('/api/overview?days=auto');
  expect(await urlOf(() => api.getMapLevels())).toBe('/api/overview/levels');
  expect(await urlOf(() => api.getActivity(7))).toBe('/api/stashes/activity?days=7');
  expect(await urlOf(() => api.getRelated('a/b'))).toBe('/api/stashes/a%2Fb/related');
  expect(await urlOf(() => api.setSeen(null))).toBe('/api/seen');
  expect(fetchMock.mock.lastCall![1]).toMatchObject({ method: 'PUT', body: '{"until":null}' });
});

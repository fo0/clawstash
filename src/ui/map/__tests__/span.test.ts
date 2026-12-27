// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { api } from '../../../api';

vi.mock('../../../api', () => ({ api: { getOverview: vi.fn() } }));
const asked = () => vi.mocked(api).getOverview.mock.calls.map(([params]) => params?.days ?? 'all');

// In a file of its own: it loads modules anew, and a map made of old and new ones is none.
it('the time of the map is the automatic one until another is chosen, also after the older setting', async () => {
  vi.resetModules();
  localStorage.setItem('clawstash_map_days', 'all');
  const { askOf, spanSetting: fresh } = await import('../span');
  expect(fresh.get()).toBe('auto');
  await askOf(fresh.get())();
  expect(asked()).toEqual(['auto']);
  fresh.set('all');
  expect(fresh.get()).toBe('all');
  expect(localStorage.getItem('clawstash_map_span')).toBe('all');
});

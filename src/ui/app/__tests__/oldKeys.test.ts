// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { loadFavoriteIds } from '../../../utils/favorites';
import { loadRecentSearches } from '../../../utils/recent-searches';
import { loadRecentViews } from '../../../utils/recent-views';
import { find } from '../../edit/draft';
import { lineNumbers, wrapText } from '../../edit/settings';
import { wrapLines } from '../../stash/useStash';
import { orderOf } from '../../table/order';
import { dropOldKeys } from '../oldKeys';

const ID = '0f7c2f3e-0000-4000-8000-000000000001';
const DRAFT = {
  savedAt: Date.now() - 60_000,
  baseVersion: 3,
  name: 'Caddy',
  description: '',
  tags: ['proxy'],
  metadata: [{ key: 'owner', value: 'ops' }],
  files: [{ filename: 'notes.md', content: 'typed before the update', language: 'markdown' }],
};
/** What an install before #860 has in the browser and the GUI goes on with. */
const KEPT = {
  clawstash_admin_token: 'cs_admin',
  clawstash_favorite_stashes: JSON.stringify([ID]),
  clawstash_recent_searches: '["caddy"]',
  clawstash_recent_views: JSON.stringify([{ id: ID, title: 'Caddy' }]),
  [`clawstash_editor_draft:${ID}`]: JSON.stringify(DRAFT),
  'clawstash-line-numbers': 'false',
  'clawstash-wrap-lines': 'false',
  'clawstash-editor-wrap-lines': 'false',
  clawstash_sort: 'name',
};
const ENDS = {
  clawstash_layout: 'grid',
  clawstash_archived: 'true',
  clawstash_recent_tags: '["proxy"]',
  'clawstash-api-tab': 'mcp',
  'clawstash-auto-collapse-lines': '100',
  'clawstash-render-preview': 'true',
  'clawstash-sidebar-width': '320',
  'clawstash-toc-expanded': 'true',
  'clawstash-viewer-tab': 'content',
};

it('takes away what nothing reads any more and nothing else', () => {
  Object.entries({ ...KEPT, ...ENDS }).forEach(([key, value]) => localStorage.setItem(key, value));
  dropOldKeys();
  expect(Object.fromEntries(Object.entries(localStorage))).toEqual(KEPT);

  expect([...loadFavoriteIds()]).toEqual([ID]);
  expect(loadRecentSearches()).toEqual(['caddy']);
  expect(loadRecentViews()).toEqual([{ id: ID, title: 'Caddy' }]);
  expect(find(ID)?.draft).toEqual(DRAFT);
  expect([lineNumbers, wrapLines, wrapText].map((it) => it.get())).toEqual(Array(3).fill('false'));
  expect(orderOf({ sort: '', dir: '' })).toEqual({ sort: 'name', dir: 'asc' });
});

it('does no harm where the storage is off', () => {
  const off = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new Error('off');
  });
  expect(dropOldKeys).not.toThrow();
  off.mockRestore();
});

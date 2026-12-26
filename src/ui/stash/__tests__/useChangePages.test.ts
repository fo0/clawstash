// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { changeOf } from '../comparison';
import { useChangePages } from '../useChangePages';

vi.mock('../PageChange', () => {
  throw new Error('no chunk');
});

it('falls back to lines when the code for pages does not come', async () => {
  const side = (content: string) => ({ filename: 'a.md', content, language: '', sort_order: 0 });
  const what = { fields: [], files: [changeOf({ old: side('one'), now: side('two') })!] };
  const { result } = renderHook(() => useChangePages(what));
  expect(result.current).toBeUndefined();
  await waitFor(() => expect(result.current?.size).toBe(0));
});

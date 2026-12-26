import type { AnswerRow } from '../../../knowledge-types';
import type { SearchHit, SearchResponse, Stash } from '../../../types';

/** A made-up hit; its stash has the word on the lines 1, 3 and so on. */
export const hit = (id: string, more: Partial<SearchHit> = {}): SearchHit =>
  ({
    ...{ id, name: `Stash ${id}`, sign: `Stash ${id}`, description: '', tags: ['proxy'] },
    ...{ archived: false, ended: false, state: '', state_by: null, reads: 0, belongs: null },
    ...{ created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
    ...{ changed_at: '2026-12-01T00:00:00Z', total_size: 10, relevance: 1 },
    files: [],
    places: [{ file: 'a.md', line: 3, text: 'the caddy line' }],
    ...(more as object),
  }) as unknown as SearchHit;

export const hits = (from: number, to: number): SearchHit[] =>
  Array.from({ length: to - from + 1 }, (_, i) => hit(`a${from + i}`));

export const answer = (
  stashes: SearchHit[],
  more: Partial<SearchResponse> = {},
): SearchResponse => ({
  ...{ stashes, total: stashes.length, query: '', match: 'all', rows: [], since: '' },
  ...more,
});

export const answerRow = (id: string): AnswerRow => ({
  ...{ id, name: 'Updates', sign: 'Updates', file: 'a.md', line: 5, section: '' },
  ...{ head: ['Service', 'Before', 'Now'], cells: ['caddy', '2.10.0', '2.11.1'] },
  ...{ updated: '2026-12-01T00:00:00Z', ended: false },
});

export const stash = (id: string): Stash =>
  ({
    ...hit(id),
    version: 2,
    metadata: {},
    files: [
      { filename: 'a.md', content: '# caddy\n\nthe caddy line\n\ncaddy again\n', language: '' },
      { filename: 'b.txt', content: 'x\ncaddy <b>bold</b>\n', language: '' },
    ],
  }) as unknown as Stash;

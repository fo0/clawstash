import type { AnswerRow } from '../knowledge-types';
import type { ClawStashDB } from './db';

/**
 * Table rows that answer a search, for its first page. The filters of the
 * search hold for them as well.
 */
export function answerRows(
  db: ClawStashDB,
  query: string,
  filter: { tag?: string; archived?: boolean },
): AnswerRow[] {
  const rows = db.knowledge.answer(query);
  if (rows.length === 0 || (!filter.tag && filter.archived === undefined)) return rows;
  const { stashes } = db.findStashes({ ...filter, ids: rows.map(({ id }) => id) });
  const inside = new Set(stashes.map(({ id }) => id));
  return rows.filter(({ id }) => inside.has(id));
}

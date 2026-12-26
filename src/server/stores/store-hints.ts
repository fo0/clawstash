import type Database from 'better-sqlite3';
import { hasEndedName } from '../knowledge/ended';
import { safeParseTags } from './_parsers';

/** What could be tidied in the store; for the Storage page. */
export interface StoreHints {
  /** Stashes whose state an agent wrote. */
  with_state: number;
  /** Stashes named as ended that are not archived. */
  named_ended: { id: string; name: string }[];
  /** Tags that differ only in case, separators or a plural s; the most used first. */
  similar_tags: { tag: string; count: number }[][];
}

export function readStoreHints(db: Database.Database): StoreHints {
  const with_state = db
    .prepare(
      `SELECT COUNT(*) FROM stashes
       WHERE CASE WHEN json_valid(metadata) THEN json_type(metadata, '$.state') = 'text'
         AND trim(json_extract(metadata, '$.state'), ' ' || char(9, 10, 13)) <> '' ELSE 0 END`,
    )
    .pluck()
    .get() as number;
  const named_ended = (
    db.prepare('SELECT id, name FROM stashes WHERE archived = 0 ORDER BY name, id').all() as {
      id: string;
      name: string;
    }[]
  ).filter(({ name }) => hasEndedName(name));
  return { with_state, named_ended, similar_tags: similarTags(db) };
}

/** Of all stashes: joining tags has to reach the archived ones as well. */
function similarTags(db: Database.Database): StoreHints['similar_tags'] {
  const counts = new Map<string, number>();
  for (const tags of db.prepare('SELECT tags FROM stashes').pluck().iterate()) {
    for (const tag of new Set(safeParseTags(tags))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const groups = new Map<string, StoreHints['similar_tags'][number]>();
  for (const [tag, count] of counts) {
    const key = tagKey(tag);
    groups.set(key, [...(groups.get(key) ?? []), { tag, count }]);
  }
  const uses = (group: { count: number }[]) => group.reduce((sum, { count }) => sum + count, 0);
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1)))
    .sort((a, b) => uses(b) - uses(a) || (a[0].tag < b[0].tag ? -1 : 1));
}

/** `home-lab`, `Home Labs` and `homelab` are one; `access` and `acces` are not. */
function tagKey(tag: string): string {
  const key = tag.toLowerCase().replace(/[-_\s]/g, '');
  return key.length > 3 && /[^s]s$/.test(key) ? key.slice(0, -1) : key;
}

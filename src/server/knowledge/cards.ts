import type Database from 'better-sqlite3';
import type { StateSource } from '../../knowledge-types';
import { safeParseMetadata } from '../stores/_parsers';
import { MAX_STATE_LENGTH } from '../validation';
import { endedSql } from './ended';
import { cut } from './rules/caps';
import type { ShortNames } from './short-names';
import { agentState } from './state';

/** What every view of a stash shows, whatever it is listed for. */
export interface StashCard {
  id: string;
  name: string;
  sign: string;
  state: string;
  state_by: StateSource;
  ended: boolean;
  version: number;
  created_at: string;
  /** Newest change of one of its files, the creation for a stash without files. */
  changed_at: string;
}

export class StashCards {
  constructor(
    private readonly db: Database.Database,
    private readonly names: ShortNames,
  ) {}

  /** One query for all of them; unknown IDs are missing in the map. */
  read(ids: readonly string[]): Map<string, StashCard> {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.name, s.metadata, s.version, s.created_at, i.sentence,
           ${endedSql('s')} AS ended,
           (SELECT MAX(f.updated_at) FROM stash_files f WHERE f.stash_id = s.id) AS changed_at
         FROM stashes s LEFT JOIN stash_index i ON i.stash_id = s.id
         WHERE s.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as {
      id: string;
      name: string;
      metadata: string;
      version: number;
      created_at: string;
      sentence: string | null;
      ended: number;
      changed_at: string | null;
    }[];
    return new Map(
      rows.map((row) => {
        // `metadata` itself has no limit, and a list shows many of these.
        const own = cut(agentState(safeParseMetadata(row.metadata)), MAX_STATE_LENGTH);
        const state = own || row.sentence || '';
        const card: StashCard = {
          id: row.id,
          name: row.name,
          sign: this.names.get(row.id),
          state,
          state_by: own ? 'agent' : state ? 'page' : '',
          ended: row.ended === 1,
          version: row.version,
          created_at: row.created_at,
          changed_at: row.changed_at || row.created_at,
        };
        return [row.id, card];
      }),
    );
  }
}

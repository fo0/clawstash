import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../../db-migrations';

/** A store as migration 14 left it, with a row in every table. */

export const PROXY = '11111111-1111-4111-8111-111111111111';
export const LOGIN = '22222222-2222-4222-8222-222222222222';
export const NOTES = '33333333-3333-4333-8333-333333333333';
export const LONG = '44444444-4444-4444-8444-444444444444';
export const OLD = '55555555-5555-4555-8555-555555555555';

type Row = Record<string, string | number | null>;

const day = (month: number, date: number, ms = 0) =>
  new Date(Date.UTC(2026, month - 1, date, 8, 0, 0, ms)).toISOString();

const stash = (id: string, name: string, tags: string[], version: number, row: Row): Row => ({
  id,
  name,
  description: `About ${name}`,
  tags: JSON.stringify(tags),
  metadata: '{}',
  version,
  ...row,
});

const version = (
  stash_id: string,
  number: number,
  created_at: string,
  created_by: string,
  row: Row = {},
): Row => ({
  id: `${stash_id.slice(0, 1)}-v${number}`,
  stash_id,
  name: `v${number}`,
  version: number,
  created_at,
  created_by,
  change_summary: number === 1 ? '{}' : '{"files":true}',
  ...row,
});

const log = (stash_id: string, action: string, timestamp: string, source = 'mcp'): Row => ({
  id: `log-${stash_id.slice(0, 1)}-${timestamp}-${action}`,
  stash_id,
  source,
  action,
  timestamp,
  ip: '192.0.2.10',
  user_agent: 'agent/1.0',
});

const ROWS: Record<string, Row[]> = {
  stashes: [
    stash(PROXY, 'Caddy — reverse proxy', ['caddy', 'proxy'], 4, {
      created_at: day(1, 1),
      updated_at: day(1, 9),
      // Not every `state` in the wild was written by an agent that knows the field.
      metadata: '{"state": "running",  "owner":"ops"}',
    }),
    stash(LOGIN, 'Keycloak', ['proxy', 'login'], 3, {
      created_at: day(2, 1),
      updated_at: day(2, 4),
    }),
    stash(NOTES, 'Notes', ['login'], 3, { created_at: day(2, 1, 5), updated_at: day(2, 7) }),
    stash(LONG, 'Changelog', [], 9, {
      created_at: day(1, 2),
      updated_at: day(3, 2),
      backup_enabled: 0,
    }),
    stash(OLD, 'Old setup [archived]', ['caddy'], 1, {
      created_at: day(1, 3),
      updated_at: day(1, 3),
      archived: 1,
      metadata: 'not json',
    }),
  ],
  stash_files: [
    ...[PROXY, LOGIN, NOTES, LONG].map((id, i) => ({
      id: `file-${i}`,
      stash_id: id,
      filename: 'README.md',
      content: '# Title\n\nHello from 192.0.2.10 \u00e9\u{1F600}\r\n',
      language: 'markdown',
      sort_order: 0,
      updated_at: day(1, 4 + i),
    })),
    {
      id: 'file-attachment',
      stash_id: OLD,
      filename: 'logo.png',
      content: 'iVBORw0KGgo=',
      sort_order: 1,
      attachment: 1,
      encoding: 'base64',
      updated_at: day(1, 3),
    },
  ],
  stash_versions: [
    version(PROXY, 1, day(1, 1), 'system'),
    version(PROXY, 2, day(1, 5), 'mcp'),
    version(PROXY, 3, day(1, 9), 'ui'),
    version(LOGIN, 1, day(2, 1), 'system'),
    version(LOGIN, 2, day(2, 4), 'api'),
    version(NOTES, 1, day(2, 1, 5), 'system'),
    version(NOTES, 2, day(2, 7), 'api'),
    version(LONG, 7, day(3, 1), 'mcp'),
    version(LONG, 8, day(3, 2), 'mcp', { metadata: '{"a":1}' }),
    version(OLD, 1, day(1, 3), 'system'),
  ],
  stash_version_files: [
    { id: 'vf-1', version_id: '1-v1', filename: 'README.md', content: 'one' },
    {
      id: 'vf-2',
      version_id: '1-v2',
      filename: 'logo.png',
      content: 'AAEC',
      sort_order: 1,
      attachment: 1,
      encoding: 'base64',
    },
  ],
  access_log: [
    log(PROXY, 'create', day(1, 1, 3)),
    log(PROXY, 'read', day(1, 2)),
    log(PROXY, 'update', day(1, 3, 2), 'api'),
    log(PROXY, 'update', day(1, 5, 1)),
    log(PROXY, 'update', day(1, 9, 1), 'ui'),
    log(LOGIN, 'restore_version:1', day(2, 2), 'ui'),
    log(LOGIN, 'update', day(2, 4, 1), 'api'),
    // The line of its first update is gone; what is left does not tell the start of v2.
    log(NOTES, 'read_versions', day(2, 3)),
    log(NOTES, 'update', day(2, 7, 1), 'api'),
    log(LONG, 'update', day(1, 6)),
  ],
  stash_relations: [
    {
      id: 'rel-1',
      source_stash_id: PROXY,
      target_stash_id: LOGIN,
      relation_type: 'shared_tags',
      metadata: '{"shared_tags":["proxy"]}',
      created_at: '2026-02-01 08:00:00',
    },
    {
      id: 'rel-2',
      source_stash_id: LOGIN,
      target_stash_id: NOTES,
      relation_type: 'shared_tags',
      metadata: '{"shared_tags":["login"]}',
      created_at: '2026-02-01 08:00:00',
    },
    {
      id: 'rel-3',
      source_stash_id: PROXY,
      target_stash_id: NOTES,
      relation_type: 'manual',
      weight: 0.5,
      created_at: '2026-02-01 08:00:00',
    },
  ],
  api_tokens: [
    {
      id: 't1',
      label: 'Laptop',
      token_hash: 'hash-1',
      token_prefix: 'cs_1',
      created_at: day(1, 1),
    },
    {
      id: 't2',
      label: 'Agent',
      token_hash: 'hash-2',
      token_prefix: 'cs_2',
      scopes: '["read","write","mcp"]',
      created_at: day(1, 1),
      expires_at: day(12, 1),
    },
  ],
  admin_sessions: [
    { id: 's1', token_hash: 'hash-3', created_at: day(1, 1), password_binding: 'binding' },
  ],
  app_settings: [
    { key: 'github_backup_settings', value: '{"enabled":false}', updated_at: day(1, 1) },
  ],
  backup_state: [
    { stash_id: PROXY, stash_name: 'Caddy', content_hash: 'c1', updated_at: day(1, 1) },
  ],
  backup_log: [
    {
      id: 'b1',
      run_id: 'r1',
      trigger_type: 'manual',
      status: 'success',
      started_at: day(1, 1),
      finished_at: day(1, 1),
    },
  ],
  deletion_audit: [{ id: 'd1', stash_id: 'gone', source: 'mcp', timestamp: day(1, 1) }],
  graph_cache: [{ cache_key: 'k', data: '{}', created_at: day(1, 1), expires_at: day(1, 2) }],
};

export function createStore14(path: string): void {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(readFileSync(new URL('./schema-14.sql', import.meta.url), 'utf8'));
  const insert = (table: string, row: Row) => {
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    ).run(...Object.values(row));
  };
  for (const { version: number, name } of MIGRATIONS.filter((m) => m.version <= 14)) {
    insert('schema_migrations', { version: number, name, applied_at: day(1, 1) });
  }
  for (const [table, rows] of Object.entries(ROWS)) for (const row of rows) insert(table, row);
  for (const row of ROWS.stashes) {
    insert('stashes_fts', { stash_id: row.id, name: row.name, file_content: 'Hello' });
  }
  db.close();
}

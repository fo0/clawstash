-- The structure of a store as migration 14 left it (commit ca451e2), without rows.
-- Written by that version itself; db-migration-knowledge.test.ts migrates it. Never edit.

CREATE TABLE stashes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  , version INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, backup_enabled INTEGER NOT NULL DEFAULT 1);

CREATE TABLE stash_files (
    id TEXT PRIMARY KEY,
    stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  , attachment INTEGER NOT NULL DEFAULT 0, encoding TEXT NOT NULL DEFAULT 'utf8' CHECK(encoding IN ('utf8', 'base64')), updated_at TEXT NOT NULL DEFAULT '');

CREATE TABLE access_log (
    id TEXT PRIMARY KEY,
    stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK(source IN ('api', 'mcp', 'ui')),
    action TEXT NOT NULL DEFAULT 'read',
    timestamp TEXT NOT NULL DEFAULT (datetime('now')),
    ip TEXT,
    user_agent TEXT
  );

CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    token_prefix TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '["read"]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  , expires_at TEXT);

CREATE TABLE admin_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT
  , password_binding TEXT NOT NULL DEFAULT '');

CREATE TABLE stash_versions (
    id TEXT PRIMARY KEY,
    stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    metadata TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  , change_summary TEXT NOT NULL DEFAULT '{}');

CREATE TABLE stash_version_files (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES stash_versions(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  , attachment INTEGER NOT NULL DEFAULT 0, encoding TEXT NOT NULL DEFAULT 'utf8' CHECK(encoding IN ('utf8', 'base64')));

CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

CREATE TABLE stash_relations (
          id TEXT PRIMARY KEY,
          source_stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
          target_stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
          relation_type TEXT NOT NULL CHECK(relation_type IN ('shared_tags', 'temporal', 'manual')),
          weight REAL NOT NULL DEFAULT 1.0,
          metadata TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(source_stash_id, target_stash_id, relation_type)
        );

CREATE TABLE graph_cache (
          cache_key TEXT PRIMARY KEY,
          data TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          expires_at TEXT NOT NULL
        );

CREATE VIRTUAL TABLE stashes_fts USING fts5(
          stash_id UNINDEXED,
          name,
          description,
          tags,
          filenames,
          file_content,
          tokenize='porter unicode61'
        );

CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE backup_state (
          stash_id TEXT PRIMARY KEY,
          stash_name TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL DEFAULT '',
          state TEXT NOT NULL DEFAULT 'idle' CHECK(state IN ('idle', 'pending', 'syncing', 'error')),
          pending_delete INTEGER NOT NULL DEFAULT 0,
          last_synced_at TEXT,
          last_commit_sha TEXT,
          error TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE backup_log (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          stash_id TEXT,
          stash_name TEXT,
          trigger_type TEXT NOT NULL CHECK(trigger_type IN ('scheduled', 'mutation', 'manual')),
          status TEXT NOT NULL CHECK(status IN ('success', 'error', 'skipped')),
          action TEXT,
          message TEXT NOT NULL DEFAULT '',
          commit_sha TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT NOT NULL
        );

CREATE TABLE deletion_audit (
          id TEXT PRIMARY KEY,
          stash_id TEXT NOT NULL,
          stash_name TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL CHECK(source IN ('api', 'mcp', 'ui')),
          timestamp TEXT NOT NULL DEFAULT (datetime('now')),
          ip TEXT,
          user_agent TEXT
        );

CREATE INDEX idx_stashes_created_at ON stashes(created_at);

CREATE INDEX idx_stashes_updated_at ON stashes(updated_at);

CREATE INDEX idx_stash_files_stash_id ON stash_files(stash_id);

CREATE INDEX idx_access_log_stash_id ON access_log(stash_id);

CREATE INDEX idx_access_log_timestamp ON access_log(timestamp);

CREATE INDEX idx_api_tokens_hash ON api_tokens(token_hash);

CREATE INDEX idx_admin_sessions_hash ON admin_sessions(token_hash);

CREATE INDEX idx_stash_versions_stash_id ON stash_versions(stash_id);

CREATE INDEX idx_stash_versions_version ON stash_versions(stash_id, version);

CREATE INDEX idx_stash_version_files_version_id ON stash_version_files(version_id);

CREATE INDEX idx_stashes_tags ON stashes(tags);

CREATE INDEX idx_stash_versions_created_at ON stash_versions(created_at);

CREATE INDEX idx_stash_relations_source ON stash_relations(source_stash_id);

CREATE INDEX idx_stash_relations_target ON stash_relations(target_stash_id);

CREATE INDEX idx_stash_relations_type ON stash_relations(relation_type);

CREATE INDEX idx_graph_cache_expires ON graph_cache(expires_at);

CREATE INDEX idx_stashes_archived ON stashes(archived);

CREATE INDEX idx_backup_log_stash_id ON backup_log(stash_id);

CREATE INDEX idx_backup_log_started_at ON backup_log(started_at);

CREATE INDEX idx_deletion_audit_timestamp ON deletion_audit(timestamp);

CREATE INDEX idx_deletion_audit_stash_id ON deletion_audit(stash_id);

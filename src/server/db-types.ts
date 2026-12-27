// Type and interface declarations for the ClawStashDB layer. Extracted from
// db.ts (Round 1/3 — refs #129) so the data model is independently
// reviewable and so tests / stores can import types without pulling the
// whole 1800-LoC database class.
//
// These declarations are pure type artifacts — no runtime behaviour.

import type { LinkInput, StashLink } from '../knowledge-types';
import type { FileEncoding } from './file-encoding';

export type { FileEncoding } from './file-encoding';

export interface StashFile {
  id: string;
  stash_id: string;
  filename: string;
  content: string;
  language: string;
  sort_order: number;
  /** Shown as a plain file, never rendered. Always true when `encoding` is base64 (#802). */
  attachment: boolean;
  encoding: FileEncoding;
  /** Last change to this file (filename, content, language, attachment or encoding); server-managed. */
  updated_at: string;
}

/** A file as sent on create / update. */
export interface StashFileInput {
  filename: string;
  content: string;
  language?: string;
  attachment?: boolean;
  encoding?: FileEncoding;
}

export interface Stash {
  id: string;
  name: string;
  description: string;
  tags: string[];
  metadata: Record<string, unknown>;
  version: number;
  archived: boolean;
  backup_enabled: boolean;
  created_at: string;
  updated_at: string;
  /** What is true now, as an agent wrote it (`metadata.state`); absent without one. */
  state?: string;
  /** Links set by an agent; absent without any. Not versioned. */
  links?: StashLink[];
  files: StashFile[];
}

export interface StashVersionFile {
  filename: string;
  content: string;
  language: string;
  sort_order: number;
  attachment: boolean;
  encoding: FileEncoding;
}

export interface StashVersion {
  id: string;
  stash_id: string;
  name: string;
  description: string;
  tags: string[];
  metadata: Record<string, unknown>;
  version: number;
  created_by: string;
  created_at: string;
  files: StashVersionFile[];
}

export interface StashVersionListItem {
  id: string;
  stash_id: string;
  name: string;
  description: string;
  version: number;
  /** Who wrote the *next* version; see `written_by`. */
  created_by: string;
  /** When this version was replaced; for version 1 and the live one, when it began. */
  created_at: string;
  /** When this version began; `null` when unknown (older rows). */
  started_at: string | null;
  /** Who wrote this version (`api`, `mcp`, `ui`, …); `null` when unknown. */
  written_by: string | null;
  file_count: number;
  total_size: number;
}

/** File summary in list / meta responses. `size` is the decoded byte size for base64 files. */
export interface StashFileInfo {
  filename: string;
  language: string;
  size: number;
  attachment: boolean;
  encoding: FileEncoding;
  updated_at: string;
}

export interface StashListItem {
  id: string;
  name: string;
  description: string;
  tags: string[];
  version: number;
  archived: boolean;
  backup_enabled: boolean;
  created_at: string;
  updated_at: string;
  total_size: number;
  files: StashFileInfo[];
}

export interface StashMeta {
  id: string;
  name: string;
  description: string;
  tags: string[];
  metadata: Record<string, unknown>;
  version: number;
  archived: boolean;
  backup_enabled: boolean;
  created_at: string;
  updated_at: string;
  total_size: number;
  /** As in `Stash`. */
  state?: string;
  links?: StashLink[];
  files: StashFileInfo[];
}

export interface AccessLogEntry {
  id: string;
  stash_id: string;
  source: 'api' | 'mcp' | 'ui';
  action: string;
  timestamp: string;
  ip?: string | null;
  user_agent?: string | null;
  /** Label of the API token that called; `null` for a session, open mode and older rows. */
  client?: string | null;
}

// Durable record of a stash deletion. Unlike access_log (which CASCADEs with
// the stash), deletion_audit has no FK to stashes, so the trail survives the
// deleted row. See BACKLOG #42.
export interface DeletionAuditEntry {
  id: string;
  stash_id: string;
  stash_name: string;
  source: 'api' | 'mcp' | 'ui';
  timestamp: string;
  ip?: string;
  user_agent?: string;
}

export type TokenScope = 'read' | 'write' | 'admin' | 'mcp';

export interface ApiToken {
  id: string;
  label: string;
  token_hash: string;
  token_prefix: string;
  scopes: TokenScope[];
  created_at: string;
  /** ISO timestamp after which the token is rejected; NULL = never expires. */
  expires_at: string | null;
}

export interface ApiTokenListItem {
  id: string;
  label: string;
  tokenPrefix: string;
  scopes: TokenScope[];
  createdAt: string;
  /** ISO timestamp after which the token is rejected; `null` = never expires. */
  expiresAt: string | null;
}

/** Result of creating a token — the only place the raw `token` is returned. */
export interface CreatedApiToken {
  id: string;
  token: string;
  label: string;
  scopes: TokenScope[];
  /** ISO timestamp after which the token is rejected; `null` = never expires. */
  expiresAt: string | null;
}

export interface CreateStashInput {
  name?: string;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  /** Wins over `metadata.state`; `''` removes it. */
  state?: string;
  links?: LinkInput[];
  files: StashFileInput[];
}

/**
 * What may change without a new version: neither `version` nor `updated_at`
 * nor a file date moves.
 */
export interface StashNotesInput {
  /** `''` removes it. */
  state?: string;
  /** Replaces the whole set, like tags. */
  links?: LinkInput[];
  archived?: boolean;
  backup_enabled?: boolean;
}

export interface UpdateStashInput {
  name?: string;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  // With content fields both go into the same transaction and version; without
  // any, `updateStash` stores them without a new one (`setStashNotes`).
  /** Wins over `metadata.state`; `''` removes it. */
  state?: string;
  /** Replaces the whole set, like tags. */
  links?: LinkInput[];
  files?: StashFileInput[];
  // When set alongside content fields, the archive flag flip is applied
  // inside the SAME transaction as the content update, so a thrown content
  // update cannot leave the archive flag flipped (or vice-versa). When set
  // alone, callers should use `archiveStash()` instead — that path skips
  // the version snapshot per the documented archive semantics.
  archived?: boolean;
  // Same transactional semantics as `archived`. When set alone, callers
  // should use `setStashNotes()` instead — that path skips the
  // version snapshot (the flag is sync bookkeeping, not content).
  backup_enabled?: boolean;
}

export interface ListStashesOptions {
  search?: string;
  tag?: string;
  archived?: boolean;
  page?: number;
  limit?: number;
}

/** A line of a file that answers a search, with the heading it stands under. */
export interface SearchPlace {
  file: string;
  /** 1-based line in the stored file. */
  line: number;
  heading?: string;
  /** The line itself, shortened around the match, without markers. */
  text: string;
}

export interface SearchStashItem extends StashListItem {
  relevance: number;
  snippets?: Record<string, string>;
  /** Where the words stand, best first; absent when only name, description or tags match. */
  places?: SearchPlace[];
}

export interface SearchStashesResult {
  stashes: SearchStashItem[];
  total: number;
  query: string;
  /** `any`: no stash holds every word, these hold at least one. Absent without a search. */
  match?: 'all' | 'any';
}

/** Every hit of a search, archived ones included. */
export interface SearchHits {
  /** The best first, each with how well it matches, in (0, 1]. */
  hits: Map<string, number>;
  match?: SearchStashesResult['match'];
}

export interface TagGraphOptions {
  tag?: string;
  depth?: number;
  min_weight?: number;
  min_count?: number;
  limit?: number;
}

export interface TagGraphResult {
  nodes: { tag: string; count: number }[];
  edges: { source: string; target: string; weight: number }[];
  stash_count: number;
  filter?: { tag: string; depth: number };
}

export interface StashGraphOptions {
  mode?: 'relations' | 'timeline' | 'versions';
  since?: string;
  until?: string;
  tag?: string;
  limit?: number;
  include_versions?: boolean;
  min_shared_tags?: number;
  /**
   * Include archived stashes. Defaults to false so the graph matches the
   * default stash list / tag list (both exclude archived). BACKLOG #140.
   */
  include_archived?: boolean;
}

export interface StashGraphNode {
  id: string;
  type: 'stash' | 'tag' | 'version';
  label: string;
  created_at?: string;
  updated_at?: string;
  version?: number;
  file_count?: number;
  total_size?: number;
  tags?: string[];
  count?: number;
  version_number?: number;
  created_by?: string;
  change_summary?: Record<string, unknown>;
}

export interface StashGraphEdge {
  source: string;
  target: string;
  type: 'has_tag' | 'shared_tags' | 'version_of' | 'temporal_proximity';
  weight: number;
  metadata?: {
    shared_tags?: string[];
    time_delta_hours?: number;
  };
}

export interface StashGraphResult {
  nodes: StashGraphNode[];
  edges: StashGraphEdge[];
  time_range: { min: string; max: string };
  total_stashes: number;
}

// === GitHub Backup ===

export type BackupTrigger = 'scheduled' | 'mutation' | 'manual';

export type BackupSyncState = 'idle' | 'pending' | 'syncing' | 'error';

export interface BackupStashState {
  stash_id: string;
  stash_name: string;
  content_hash: string;
  state: BackupSyncState;
  pending_delete: boolean;
  last_synced_at: string | null;
  last_commit_sha: string | null;
  error: string | null;
  updated_at: string;
}

export interface BackupLogEntry {
  id: string;
  run_id: string;
  stash_id: string | null;
  stash_name: string | null;
  trigger: BackupTrigger;
  status: 'success' | 'error' | 'skipped';
  action: string | null;
  message: string;
  commit_sha: string | null;
  started_at: string;
  finished_at: string;
}

/** Minimal stash projection used by the backup sync to pick candidates. */
export interface BackupCandidate {
  id: string;
  name: string;
  backup_enabled: boolean;
}

export type StashMutationAction = 'create' | 'update' | 'delete' | 'import';

export interface StashMutationEvent {
  action: StashMutationAction;
  /** Unset for whole-database events (`import`). */
  stashId?: string;
  /** Last known stash name (needed for delete events — the row is gone). */
  name?: string;
  /** Of a delete: stashes that had a link to this one, which went with it. */
  unlinked?: { id: string; name: string }[];
}

/**
 * Fired by ClawStashDB after a successful mutation transaction. Listener
 * errors are swallowed — a broken listener must never fail the mutation.
 */
export type StashMutationListener = (event: StashMutationEvent) => void;

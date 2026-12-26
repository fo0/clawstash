import type {
  AnswerRow,
  CheckRow,
  LinkInput,
  StashExtras,
  StashLink,
  Tie,
} from './knowledge-types';

export type * from './knowledge-types';

/**
 * How a file's `content` is stored. `utf8` is plain text; `base64` is the
 * standard base64 encoding of arbitrary bytes (images, PDFs, archives, …).
 */
export type FileEncoding = 'utf8' | 'base64';

export interface StashFile {
  id: string;
  stash_id: string;
  filename: string;
  content: string;
  language: string;
  sort_order: number;
  /**
   * Shown as a plain file (name, size, download) instead of being rendered or
   * syntax-highlighted. Always `true` when `encoding` is `base64`.
   */
  attachment: boolean;
  encoding: FileEncoding;
  /** ISO timestamp of the last change to this file's content (server-managed). */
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

/** File summary in list / meta responses. `size` is the decoded byte size for base64 files. */
export interface StashFileInfo {
  filename: string;
  language: string;
  size: number;
  attachment: boolean;
  encoding: FileEncoding;
  updated_at: string;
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
  /** What is true now, as an agent wrote it; absent without one. */
  state?: string;
  /** Links set by an agent; absent without any. */
  links?: StashLink[];
  files: StashFile[];
}

/** The answer to a create or update; both lists are missing when no version was written. */
export interface WrittenStash extends Stash {
  /** What it belongs to, the closest five. */
  related?: Tie[];
  /** Other stashes that name an older version of something in it: a hint, not a finding. */
  check?: CheckRow[];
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

export interface StashListResponse {
  stashes: StashListItem[];
  total: number;
}

// === The list with everything the table shows ===

/**
 * `sign` is the short name, as the table shows it. `changed` is `changed_at`;
 * `updated` also moves with a new name or new tags.
 */
export type StashSort = 'updated' | 'changed' | 'created' | 'name' | 'sign' | 'size' | 'reads';

export interface StashQuery {
  tag?: string;
  /** Omitted: archived ones and the others. */
  archived?: boolean;
  /** Archived, replaced by another stash, or named so. */
  ended?: boolean;
  /** At most 100; one that no longer exists is left out, an empty list finds nothing. */
  ids?: string[];
  /** ISO date or `seen`: rows changed since then carry `change`. */
  since?: string;
  /** Only stashes changed since then (`false`: only the others). */
  changed?: boolean;
  /** Default `changed`. */
  sort?: StashSort;
  /** Default `asc` for `name` and `sign`, else `desc`. */
  dir?: 'asc' | 'desc';
  /** Default 50, at most 200. */
  limit?: number;
  /**
   * `next` of the page before. While others write, paging this way misses or
   * repeats only a row whose own place in the order moves.
   */
  after?: string;
}

export type StashRow = StashListItem & StashExtras;

export interface StashQueryResponse {
  stashes: StashRow[];
  total: number;
  /** `null` on the last page. */
  next: string | null;
  /** The date behind `since` or `changed`, also for `seen`. */
  since?: string;
}

// === Search ===

/** A line of a file that answers a search, with the heading it stands under. */
export interface SearchPlace {
  file: string;
  /** 1-based line in the stored file. */
  line: number;
  heading?: string;
  text: string;
}

export type SearchHit = StashRow & {
  relevance: number;
  /** By field, matched words in `**…**`. */
  snippets?: Record<string, string>;
  /** Where the words stand, best first; absent when only name, description or tags match. */
  places?: SearchPlace[];
};

export interface SearchQuery {
  tag?: string;
  archived?: boolean;
  /** ISO date or `seen` (default): hits changed since then carry `change`. */
  since?: string;
  page?: number;
  /** Default 20. */
  limit?: number;
}

export interface SearchResponse {
  stashes: SearchHit[];
  total: number;
  query: string;
  /** `any`: no stash holds every word, these hold at least one. */
  match?: 'all' | 'any';
  /** Table rows that answer the search; first page only, absent without any. */
  rows?: AnswerRow[];
  since: string;
}

// === "Seen until", one value for the whole store ===

export interface SeenState {
  /** What was set; `null` while nothing is. */
  until: string | null;
  /** The date "changed" counts from: `until`, else the last 7 days. */
  since: string;
}

export interface CreateStashInput {
  name?: string;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  /** At most 500 characters; wins over `metadata.state`. */
  state?: string;
  links?: LinkInput[];
  files: StashFileInput[];
}

/** State, links and flags alone write no new version. */
export interface UpdateStashInput {
  name?: string;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  /** `''` removes it. */
  state?: string;
  /** Replaces the whole set, like tags. */
  links?: LinkInput[];
  archived?: boolean;
  backup_enabled?: boolean;
  files?: StashFileInput[];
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

export interface TagInfo {
  tag: string;
  count: number;
}

export interface Stats {
  totalStashes: number;
  totalFiles: number;
  /** Total content size across all stash files, in bytes (`LENGTH(content)`). */
  totalBytes: number;
  topLanguages: { language: string; count: number }[];
  // Optional below only because the screens of before #860 build such an object without them.
  /** Stashes whose state an agent wrote. */
  with_state?: number;
  /** Named as ended, but not archived. */
  named_ended?: { id: string; name: string }[];
  /** Tags that differ only in case, separators or a plural s; the most used first. */
  similar_tags?: TagInfo[][];
}

export interface FileInput {
  filename: string;
  content: string;
  language: string;
}

/**
 * Response of `GET /api/version`.
 *
 * `current` and `latest` are null when the caller may not read build details:
 * with auth enabled the endpoint withholds the build fingerprint (and skips
 * the GitHub update check) unless the request carries the `read` scope.
 * Clients must handle the null case — see `Footer`.
 */
export interface VersionResponse {
  current: {
    version: string;
    commit_sha: string;
    build_date: string;
    branch: string;
  } | null;
  latest: {
    commit_sha: string | null;
    commit_date: string | null;
    commit_message: string | null;
  } | null;
  update_available: boolean;
  /** Upgrade steps + compare link; null when the build fingerprint is withheld. */
  upgrade: {
    image: string;
    instructions: string;
    compare_url: string | null;
    changelog_url: string;
  } | null;
  github_url: string;
  checked_at: string;
}

export type ViewMode = 'home' | 'view' | 'edit' | 'new' | 'settings' | 'graph';
export type LayoutMode = 'grid' | 'list';
export type SortMode = 'updated' | 'created' | 'name' | 'size';
export type SettingsSection = 'welcome' | 'general' | 'api' | 'backup' | 'storage' | 'about';
export type ApiTab = 'tokens' | 'rest' | 'mcp';
export type TokenScope = 'read' | 'write' | 'admin' | 'mcp';

export interface TokenListItem {
  id: string;
  label: string;
  tokenPrefix: string;
  scopes: TokenScope[];
  createdAt: string;
  /** ISO timestamp after which the server rejects the token; `null` = never expires. */
  expiresAt: string | null;
}

export interface NewlyCreatedToken {
  id: string;
  token: string;
  label: string;
  scopes: TokenScope[];
  expiresAt: string | null;
}

export interface AdminSessionInfo {
  authenticated: boolean;
  authRequired: boolean;
  source?: string;
  scopes?: string[];
  expiresAt?: string | null;
}

export interface AdminLoginResponse {
  token: string;
  expiresAt: string | null;
}

export interface TagGraphNode {
  tag: string;
  count: number;
}

export interface TagGraphEdge {
  source: string;
  target: string;
  weight: number;
}

export interface TagGraphResult {
  nodes: TagGraphNode[];
  edges: TagGraphEdge[];
  stash_count: number;
  filter?: { tag: string; depth: number };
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

export interface StashVersionListItem {
  id: string;
  stash_id: string;
  name: string;
  description: string;
  version: number;
  /** Who wrote the *next* version; `written_by` is the author of this one. */
  created_by: string;
  created_at: string;
  /** When this version began; `null` when unknown. */
  started_at?: string | null;
  /** `ui`, `api`, `mcp`, …; `null` when unknown. */
  written_by?: string | null;
  file_count: number;
  total_size: number;
}

export interface StashVersionFile {
  filename: string;
  content: string;
  language: string;
  sort_order: number;
  /** Absent on servers older than the attachment feature (#802). */
  attachment?: boolean;
  encoding?: FileEncoding;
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

// === GitHub Backup (refs #108) ===

export interface BackupSettings {
  enabled: boolean;
  repoOwner: string;
  repoName: string;
  branch: string;
  pathPrefix: string;
  intervalMinutes: number;
  deleteMode: 'remove' | 'keep';
  commitAuthorName: string;
  commitAuthorEmail: string;
  oauthClientId: string;
}

export interface BackupConnection {
  method: 'oauth' | 'pat';
  login: string;
  connectedAt: string;
}

export interface BackupHealth {
  consecutiveFailures: number;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'error' | 'skipped' | null;
  lastError: string | null;
}

export interface BackupSettingsResponse {
  settings: BackupSettings;
  connection: BackupConnection | null;
  tokenSet: boolean;
  health: BackupHealth;
  unhealthy: boolean;
  schedulerActive: boolean;
}

export interface BackupRepoInfo {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  canPush: boolean;
}

export interface BackupBranchesResponse {
  branches: string[];
  defaultBranch: string;
  canPush: boolean;
}

export interface BackupDeviceStartResponse {
  sessionId: string;
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

export interface BackupDevicePollResponse {
  status: 'pending' | 'connected' | 'error';
  login?: string;
  error?: string;
}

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

export interface BackupStatusResponse {
  configured: boolean;
  enabled: boolean;
  repoFullName: string | null;
  branch: string;
  intervalMinutes: number;
  health: BackupHealth;
  unhealthy: boolean;
  states: BackupStashState[];
}

export interface BackupLogEntry {
  id: string;
  run_id: string;
  stash_id: string | null;
  stash_name: string | null;
  trigger: 'scheduled' | 'mutation' | 'manual';
  status: 'success' | 'error' | 'skipped';
  action: string | null;
  message: string;
  commit_sha: string | null;
  started_at: string;
  finished_at: string;
}

export interface BackupRunResult {
  status: 'success' | 'error' | 'skipped' | 'not_configured';
  message: string;
  synced: number;
  removed: number;
  commitSha: string | null;
}

// === Import ===

export interface ImportResult {
  message: string;
  imported: {
    stashes: number;
    files: number;
    versions: number;
    versionFiles: number;
    // Optional for the same reason as in `Stats`.
    links?: number;
    places?: number;
    /** Rows of the two that could not be kept, such as a link to a stash not in the file. */
    skipped?: { links: number; places: number };
  };
}

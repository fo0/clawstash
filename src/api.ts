import type {
  Stash,
  StashListResponse,
  CreateStashInput,
  UpdateStashInput,
  TagInfo,
  Stats,
  AccessLogEntry,
  TokenListItem,
  NewlyCreatedToken,
  TokenScope,
  AdminSessionInfo,
  AdminLoginResponse,
  StashVersionListItem,
  StashVersion,
  BackupSettings,
  BackupSettingsResponse,
  BackupRepoInfo,
  BackupBranchesResponse,
  BackupDeviceStartResponse,
  BackupDevicePollResponse,
  BackupStatusResponse,
  BackupLogEntry,
  BackupRunResult,
  VersionResponse,
  Activity,
  ImportResult,
  MapLevels,
  Overview,
  SearchQuery,
  SearchResponse,
  SeenState,
  StashContext,
  StashQuery,
  StashQueryResponse,
  WrittenStash,
} from './types';
import type { MapTime } from './map-days';

const BASE = '/api/stashes';

/**
 * Encode a value for use as a single URL path segment.
 *
 * Stash and token ids are server-generated UUIDs and versions are numbers, so
 * this is a no-op for every call the app makes today. It is here because
 * interpolating an unescaped value into a path is a latent bug the moment an
 * id can carry `/`, `?` or `#` — and because `getBackupStatus` already encodes
 * its query parameter, so the path segments were the one inconsistent surface.
 */
const seg = (value: string | number): string => encodeURIComponent(String(value));

/**
 * Default per-request timeout for every call in this module (refs #535).
 *
 * Without one, a proxy that accepts a connection and then goes silent leaves
 * the UI spinning forever — `fetch` has no built-in timeout. Ten seconds is
 * comfortably above a healthy local round-trip while still failing fast enough
 * that a user sees an error instead of a hang.
 */
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

/**
 * Multiplier applied to the base timeout for calls that are legitimately slow:
 * full data export/import (a ZIP of the whole database) and everything that
 * makes ClawStash talk to the GitHub API on the caller's behalf. These share
 * the single env var rather than adding a second knob.
 */
const SLOW_CALL_FACTOR = 6;

/**
 * Resolve `NEXT_PUBLIC_CLAWSTASH_FETCH_TIMEOUT_MS` into an effective timeout.
 *
 * - unset / empty -> `DEFAULT_FETCH_TIMEOUT_MS`
 * - `0` -> no timeout (today's behaviour: wait forever)
 * - any other non-negative integer -> that many milliseconds
 * - anything else (negative, fractional, NaN, `"abc"`) -> the default
 */
export function resolveFetchTimeoutMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_FETCH_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_FETCH_TIMEOUT_MS;
  return parsed;
}

// Read once at module scope. This is a client module, so Next.js inlines the
// `NEXT_PUBLIC_*` member access at build time — the value is fixed for the
// lifetime of the bundle (see docs/deployment.md → Environment Variables).
export const FETCH_TIMEOUT_MS = resolveFetchTimeoutMs(
  process.env.NEXT_PUBLIC_CLAWSTASH_FETCH_TIMEOUT_MS,
);

/** Timeout for the slow calls described on `SLOW_CALL_FACTOR`. 0 stays 0. */
const SLOW_FETCH_TIMEOUT_MS = FETCH_TIMEOUT_MS === 0 ? 0 : FETCH_TIMEOUT_MS * SLOW_CALL_FACTOR;

/**
 * Thrown when a request exceeded its timeout, so callers can tell "the server
 * never answered" apart from "the server answered with an error". A typed
 * error, never an unhandled rejection from an aborted `fetch`.
 */
export class ApiTimeoutError extends Error {
  readonly url: string;
  readonly timeoutMs: number;

  constructor(url: string, timeoutMs: number) {
    super(`Request timed out after ${timeoutMs} ms: ${url}`);
    this.name = 'ApiTimeoutError';
    this.url = url;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Thrown when the server answered with a non-2xx status, so callers can act on
 * the status instead of parsing the message — a 404 means the item is gone and
 * retrying cannot help. The message is unchanged (the server's `error` body, or
 * {@link httpErrorMessage}), so existing toasts and banners read the same.
 */
export class ApiHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

/** True when `err` is the server saying the requested item does not exist (HTTP 404). */
export function isNotFoundError(err: unknown): boolean {
  return err instanceof ApiHttpError && err.status === 404;
}

/** What is said wherever the server cannot be reached. */
export const NO_ANSWER = 'The server does not answer';

/**
 * `fetch` with a deadline. `AbortSignal.timeout` rejects the request with a
 * `TimeoutError` DOMException, which is translated into `ApiTimeoutError`. No
 * connection is a `TypeError` whose words every browser chooses itself
 * ("Failed to fetch", "Load failed"), so it gets ours. A caller-supplied abort
 * passes through untouched. `timeoutMs === 0` disables the deadline.
 *
 * Exported so tests can drive the timeout path directly.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
  // Preserve a caller-supplied signal instead of dropping it: whichever fires
  // first wins. `AbortSignal.any` is baseline in every runtime this app
  // supports (Node >= 20.9, and the browsers Next.js 16 targets).
  const signal =
    init.signal && timeoutSignal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : (init.signal ?? timeoutSignal);

  try {
    return await fetch(url, { ...init, signal });
  } catch (err) {
    // Only the deadline produces a TimeoutError here; a caller abort is an
    // AbortError and stays the caller's business.
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new ApiTimeoutError(url, timeoutMs);
    }
    if (err instanceof TypeError) throw new Error(NO_ANSWER, { cause: err });
    throw err;
  }
}

let _authToken = '';

export function setAuthToken(token: string) {
  _authToken = token;
}

function getHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Access-Source': 'ui',
  };
  if (_authToken) {
    h['Authorization'] = `Bearer ${_authToken}`;
  }
  return h;
}

/**
 * Fallback message for a response that carried no `error` body.
 *
 * The bare `HTTP 500` these paths used to throw is what the UI renders in its
 * error banners and toasts, and it tells the user neither what went wrong nor
 * what to do about it. Say both, and keep the status code in the text so it is
 * still greppable in a bug report.
 */
export function httpErrorMessage(status: number): string {
  const reason =
    status === 401 || status === 403
      ? 'You are not signed in, or your token lacks the required scope.'
      : status === 404
        ? 'The requested item no longer exists — reload and try again.'
        : status === 413
          ? 'The request was too large for the server to accept.'
          : status === 429
            ? 'Too many requests — please wait a moment and try again.'
            : status >= 500
              ? 'The server could not complete the request. Please try again.'
              : 'The server rejected the request.';
  return `${reason} (HTTP ${status})`;
}

type Asked = Pick<RequestInit, 'method' | 'body'> & { url: string };
/** What was asked for when an error came, for as long as somebody holds the error. */
const failures = new WeakMap<WeakKey, Asked>();
let onAnswer: ((asked: Asked) => void) | null = null;
/** For the notices: told of every request that worked. */
export function onAnswered(listener: (asked: Asked) => void): void {
  onAnswer = listener;
}
const fieldsOf = ({ body }: Asked): Record<string, unknown> =>
  typeof body === 'string' ? JSON.parse(body) : {};

/** Whether the request that worked now did what failed with this error. */
export function redone(error: unknown, now: Asked): boolean {
  const then = error instanceof Error && failures.get(error);
  if (!then || then.url !== now.url || then.method !== now.method) return false;
  if (now.method !== 'PATCH') return true;
  // One address for all changes of a stash: a saved text does not make up for a
  // tag that was not. The text itself may have grown since, a tag has to be there.
  const done = fieldsOf(now);
  return Object.entries(fieldsOf(then)).every(([field, value]) => {
    if (field === 'archived') return done.archived === value;
    if (field !== 'tags') return field in done;
    const tags = done.tags as string[] | undefined;
    return (value as string[]).every((tag) => tags?.includes(tag));
  });
}

/** An answer that is none of an error; anything else is thrown and remembered. */
async function answerOf(
  url: string,
  init: RequestInit = {},
  timeoutMs?: number,
): Promise<Response> {
  const asked = { url, method: init.method, body: init.body };
  try {
    const res = await fetchWithTimeout(url, init, timeoutMs);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiHttpError(body.error || httpErrorMessage(res.status), res.status);
    }
    onAnswer?.(asked);
    return res;
  } catch (error) {
    if (error instanceof Error) failures.set(error, asked);
    throw error;
  }
}

async function request<T>(url: string, init?: RequestInit, timeoutMs?: number): Promise<T>;
async function request(url: string, init?: RequestInit, timeoutMs?: number): Promise<unknown> {
  const res = await answerOf(url, init, timeoutMs);
  if (res.status === 204) return undefined;
  return res.json();
}

/** `?a=1&b=2` of what is set, `''` without anything. */
function queryString(params: object): string {
  const qs = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) qs.set(name, String(value));
  }
  return qs.size > 0 ? `?${qs}` : '';
}

export const api = {
  listStashes(params?: {
    search?: string;
    tag?: string;
    archived?: boolean;
    page?: number;
    limit?: number;
  }): Promise<StashListResponse> {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.tag) qs.set('tag', params.tag);
    if (params?.archived !== undefined) qs.set('archived', String(params.archived));
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    return request(`${BASE}${qs.toString() ? `?${qs}` : ''}`, { headers: getHeaders() });
  },

  /** The list with filters, orders and what is known about each stash; pages follow `next`. */
  findStashes(query: StashQuery = {}, signal?: AbortSignal): Promise<StashQueryResponse> {
    // One of the new parameters has to be there for the rows to carry `StashExtras`;
    // a cursor brings its own order.
    const params = query.after ? query : { ...query, sort: query.sort ?? 'changed' };
    return request(`${BASE}${queryString(params)}`, { headers: getHeaders(), signal });
  },

  /** Hits with their places and, on the first page, the table rows that answer the search. */
  searchStashes(
    search: string,
    query: SearchQuery = {},
    signal?: AbortSignal,
  ): Promise<SearchResponse> {
    return request(`${BASE}${queryString({ ...query, search, since: query.since ?? 'seen' })}`, {
      headers: getHeaders(),
      signal,
    });
  },

  getStash(id: string): Promise<Stash> {
    return request(`${BASE}/${seg(id)}`, { headers: getHeaders() });
  },

  createStash(input: CreateStashInput): Promise<WrittenStash> {
    return request(BASE, { method: 'POST', headers: getHeaders(), body: JSON.stringify(input) });
  },

  updateStash(id: string, input: UpdateStashInput): Promise<WrittenStash> {
    return request(`${BASE}/${seg(id)}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(input),
    });
  },

  deleteStash(id: string): Promise<void> {
    return request(`${BASE}/${seg(id)}`, { method: 'DELETE', headers: getHeaders() });
  },

  archiveStash(id: string, archived: boolean): Promise<Stash> {
    return request(`${BASE}/${seg(id)}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({ archived }),
    });
  },

  /** What belongs to a stash and why, and what changed in it since "seen until". */
  getRelated(id: string): Promise<StashContext> {
    return request(`${BASE}/${seg(id)}/related`, { headers: getHeaders() });
  },

  /** The map and what changed, with `days` (or `auto`) the map of that time; ask again while `ready` is false. */
  getOverview(params: { days?: MapTime; since?: string } = {}): Promise<Overview> {
    return request(`/api/overview${queryString(params)}`, { headers: getHeaders() });
  },

  /**
   * The map at every time it can look at, each as `getOverview` answers for its days;
   * with `search` the map of the hits that `searchStashes` lists for the same words.
   */
  getMapLevels(query: { search?: string; tag?: string } = {}): Promise<MapLevels> {
    return request(`/api/overview/levels${queryString(query)}`, { headers: getHeaders() });
  },

  getSeen(): Promise<SeenState> {
    return request('/api/seen', { headers: getHeaders() });
  },

  /** `until` is `as_of` of the overview that was looked at; `previous` undoes it. */
  setSeen(until: string | null): Promise<SeenState & { previous: string | null }> {
    return request('/api/seen', {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({ until }),
    });
  },

  /** Reads and writes by day, caller and stash; at most 90 days. */
  getActivity(days?: number): Promise<Activity> {
    return request(`${BASE}/activity${queryString({ days })}`, { headers: getHeaders() });
  },

  getTags(): Promise<TagInfo[]> {
    return request(`${BASE}/tags`, { headers: getHeaders() });
  },

  getStats(): Promise<Stats> {
    return request(`${BASE}/stats`, { headers: getHeaders() });
  },

  getMetadataKeys(): Promise<string[]> {
    return request(`${BASE}/metadata-keys`, { headers: getHeaders() });
  },

  getAccessLog(id: string, limit?: number): Promise<AccessLogEntry[]> {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`${BASE}/${seg(id)}/access-log${qs}`, { headers: getHeaders() });
  },

  /**
   * Version history, newest first. `limit` is optional and additive — the
   * route already supports it (BACKLOG #8); omitting it keeps the previous
   * "whole history in one response" behaviour for every other caller.
   */
  getVersions(id: string, limit?: number): Promise<StashVersionListItem[]> {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`${BASE}/${seg(id)}/versions${qs}`, { headers: getHeaders() });
  },

  getVersion(id: string, version: number): Promise<StashVersion> {
    return request(`${BASE}/${seg(id)}/versions/${seg(version)}`, { headers: getHeaders() });
  },

  restoreVersion(id: string, version: number): Promise<Stash> {
    return request(`${BASE}/${seg(id)}/versions/${seg(version)}/restore`, {
      method: 'POST',
      headers: getHeaders(),
    });
  },

  // Token management
  listTokens(): Promise<{ tokens: TokenListItem[] }> {
    return request('/api/tokens', { headers: getHeaders() });
  },

  /** `expiresInDays` omitted or `null` = a token that never expires. */
  createToken(
    label: string,
    scopes: TokenScope[],
    expiresInDays?: number | null,
  ): Promise<NewlyCreatedToken> {
    return request('/api/tokens', {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ label, scopes, ...(expiresInDays ? { expiresInDays } : {}) }),
    });
  },

  deleteToken(id: string): Promise<void> {
    return request(`/api/tokens/${seg(id)}`, { method: 'DELETE', headers: getHeaders() });
  },

  // Admin auth
  adminLogin(password: string): Promise<AdminLoginResponse> {
    return request('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
  },

  adminLogout(): Promise<void> {
    return request('/api/admin/logout', { method: 'POST', headers: getHeaders() });
  },

  adminCheckSession(): Promise<AdminSessionInfo> {
    return request('/api/admin/session', { headers: getHeaders() });
  },

  // OpenAPI
  getOpenApiSchema(): Promise<unknown> {
    return request('/api/openapi');
  },

  // MCP spec (text/markdown format with data types and tool schemas)
  async getMcpSpec(): Promise<string> {
    const res = await fetchWithTimeout('/api/mcp-spec');
    if (!res.ok) throw new Error(httpErrorMessage(res.status));
    return res.text();
  },

  // MCP tool summaries (structured, derived from server tool-defs.ts)
  getMcpTools(): Promise<Array<{ name: string; description: string }>> {
    return request('/api/mcp-tools');
  },

  // Data export (returns blob)
  async exportData(): Promise<Blob> {
    const headers: Record<string, string> = {};
    if (_authToken) {
      headers['Authorization'] = `Bearer ${_authToken}`;
    }
    // Whole-database ZIP — legitimately slow, so it gets the slow-call budget.
    const res = await answerOf('/api/admin/export', { headers }, SLOW_FETCH_TIMEOUT_MS);
    return res.blob();
  },

  // Data import (upload ZIP file)
  async importData(file: File): Promise<ImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    const headers: Record<string, string> = {};
    if (_authToken) {
      headers['Authorization'] = `Bearer ${_authToken}`;
    }
    return request(
      '/api/admin/import',
      { method: 'POST', headers, body: formData },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  // GitHub backup (refs #108)
  getBackupSettings(): Promise<BackupSettingsResponse> {
    return request('/api/backup/settings', { headers: getHeaders() });
  },

  saveBackupSettings(settings: BackupSettings): Promise<BackupSettingsResponse> {
    return request('/api/backup/settings', {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify(settings),
    });
  },

  // Everything below that reaches GitHub on the server's behalf gets the
  // slow-call budget — a round-trip to api.github.com is not a local request.
  connectBackupPat(token: string): Promise<BackupSettingsResponse> {
    return request(
      '/api/backup/token',
      { method: 'POST', headers: getHeaders(), body: JSON.stringify({ token }) },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  disconnectBackup(): Promise<BackupSettingsResponse> {
    return request('/api/backup/token', { method: 'DELETE', headers: getHeaders() });
  },

  startBackupDeviceFlow(clientId?: string): Promise<BackupDeviceStartResponse> {
    return request(
      '/api/backup/device/start',
      {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(clientId ? { clientId } : {}),
      },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  pollBackupDeviceFlow(sessionId: string): Promise<BackupDevicePollResponse> {
    return request(
      '/api/backup/device/poll',
      { method: 'POST', headers: getHeaders(), body: JSON.stringify({ sessionId }) },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  listBackupRepos(): Promise<{ repos: BackupRepoInfo[] }> {
    return request('/api/backup/github/repos', { headers: getHeaders() }, SLOW_FETCH_TIMEOUT_MS);
  },

  listBackupBranches(owner: string, repo: string): Promise<BackupBranchesResponse> {
    const qs = new URLSearchParams({ owner, repo });
    return request(
      `/api/backup/github/branches?${qs}`,
      { headers: getHeaders() },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  triggerBackupSync(opts?: { stashId?: string; force?: boolean }): Promise<BackupRunResult> {
    return request(
      '/api/backup/sync',
      { method: 'POST', headers: getHeaders(), body: JSON.stringify(opts ?? {}) },
      SLOW_FETCH_TIMEOUT_MS,
    );
  },

  getBackupStatus(stashId?: string): Promise<BackupStatusResponse> {
    const qs = stashId ? `?stashId=${seg(stashId)}` : '';
    return request(`/api/backup/status${qs}`, { headers: getHeaders() });
  },

  getBackupLog(params?: { stashId?: string; limit?: number }): Promise<{
    entries: BackupLogEntry[];
  }> {
    const qs = new URLSearchParams();
    if (params?.stashId) qs.set('stashId', params.stashId);
    if (params?.limit) qs.set('limit', String(params.limit));
    return request(`/api/backup/log${qs.toString() ? `?${qs}` : ''}`, { headers: getHeaders() });
  },

  // Named `getBuildVersion` to stay distinct from `getVersion(id, version)`,
  // which fetches a stash's version history entry.
  getBuildVersion(): Promise<VersionResponse> {
    return request('/api/version', { headers: getHeaders() });
  },

  setStashBackupEnabled(id: string, enabled: boolean): Promise<Stash> {
    return request(`${BASE}/${seg(id)}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({ backup_enabled: enabled }),
    });
  },
};

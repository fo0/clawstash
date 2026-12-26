import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { callerLabel, requireScopeAuth, requireAdminAuth, extractToken } from '@/server/auth';
import { isTrustedProxy, extractClientIp } from '@/server/auth-rate-limit';
import { isAmbiguousStashIdError } from '@/server/db';
import type { TokenScope } from '@/server/db';
import { isLinkError } from '@/server/knowledge/link-store';
import { BODY_RETRY_AFTER, discardBody, isBodyRefusal, readBody } from '@/server/request-body';
import type { BodyRefusal } from '@/server/request-body';
import { MomentSchema } from '@/server/validation';

// Canonical auth error responses. Centralised so checkScope / checkAdmin
// cannot drift in capitalisation/punctuation (Backlog #90). Use these
// helpers instead of inlining the strings.
const UNAUTHENTICATED_MESSAGE = 'Authentication required. Provide a Bearer token.';
const FORBIDDEN_SCOPE_MESSAGE = 'Insufficient permissions.';
const FORBIDDEN_ADMIN_MESSAGE = 'Admin access required.';

/**
 * Build the `WWW-Authenticate` challenge for a 401.
 *
 * RFC 9110 §15.5.2 makes the header mandatory on every 401 ("the server
 * generating a 401 response MUST send a WWW-Authenticate header field
 * containing at least one challenge"), and RFC 6750 §3 defines the Bearer form
 * ClawStash uses. Without it a 401 does not tell a client *how* to
 * authenticate, and generic HTTP clients cannot distinguish "wrong scheme"
 * from "no credentials".
 *
 * Safe for the browser SPA: user agents only open the native credential dialog
 * for the `Basic` / `Digest` schemes, never for `Bearer`, so nothing about the
 * UI's fetch-based login flow changes.
 */
export function bearerChallenge(error?: 'invalid_token' | 'insufficient_scope'): string {
  return error ? `Bearer realm="ClawStash", error="${error}"` : 'Bearer realm="ClawStash"';
}

function unauthenticatedResponse() {
  return NextResponse.json(
    { error: UNAUTHENTICATED_MESSAGE },
    { status: 401, headers: { 'WWW-Authenticate': bearerChallenge() } },
  );
}

function forbiddenResponse(message: string) {
  return NextResponse.json({ error: message }, { status: 403 });
}

/**
 * Every 401 and 403 for the caller goes through this: it takes the body in
 * first, within bounds, so that the answer reaches a client that is still
 * sending (see `discardBody`).
 */
export async function refuseCaller(req: Request, response: NextResponse): Promise<NextResponse> {
  if (!(await discardBody(req, true))) response.headers.set('Connection', 'close');
  return response;
}

/**
 * 401 without a Bearer token, 403 with one that may not do this. Another
 * Authorization scheme (e.g. Basic) counts as no token.
 */
async function denied(req: NextRequest, forbidden: string) {
  const response = extractToken(req) ? forbiddenResponse(forbidden) : unauthenticatedResponse();
  return { ok: false as const, response: await refuseCaller(req, response) };
}

/** `client` is the caller's name for `logAccess`; see `callerLabel` before sending it anywhere. */
export async function checkScope(req: NextRequest, scope: TokenScope) {
  const db = getDb();
  const auth = requireScopeAuth(db, req, scope);
  if (auth) return { ok: true as const, auth, client: callerLabel(db, auth) };
  return denied(req, FORBIDDEN_SCOPE_MESSAGE);
}

export async function checkAdmin(req: NextRequest) {
  if (requireAdminAuth(getDb(), req)) return { ok: true as const };
  return denied(req, FORBIDDEN_ADMIN_MESSAGE);
}

export function getAccessSource(req: NextRequest): 'ui' | 'api' {
  return req.headers.get('x-access-source') === 'ui' ? 'ui' : 'api';
}

export function getBaseUrl(req: NextRequest): string {
  // `x-forwarded-{proto,host}` are attacker-controlled without a trusted
  // proxy boundary. Spoofed values flow into OpenAPI / MCP spec output (the
  // schema's `servers[].url` and example URLs) and are echoed back to clients
  // — useful for an attacker who wants to seed onboarding/spec text with a
  // phishing host. Share the `TRUST_PROXY` opt-in with `getClientIp` so the
  // two surfaces cannot drift.
  //
  // Multi-hop proxy chains APPEND to `x-forwarded-*` (e.g. `https, http` or
  // `client.example, proxy.example`), so the raw header is a comma list, not a
  // single value. Take only the first (client-most) entry — mirroring
  // `extractClientIp()` (auth-rate-limit) and middleware's `isHttpsRequest()` —
  // otherwise the OpenAPI/MCP `servers[].url` would get a malformed proto/host
  // under `TRUST_PROXY`. Closes BACKLOG #120.
  const trustProxy = isTrustedProxy();
  const firstForwarded = (header: string): string | undefined =>
    (trustProxy && req.headers.get(header)?.split(',')[0]?.trim()) || undefined;
  const proto = firstForwarded('x-forwarded-proto') || 'http';
  const host = firstForwarded('x-forwarded-host') || req.headers.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

/**
 * A query/path value that is a plain decimal integer: digits only, no sign,
 * no fraction, no exponent, no surrounding text. `Number.parseInt` alone stops
 * at the first non-digit, so `'1.5'`, `'2abc'` and `'1e3'` came back as `1`,
 * `2` and `1` — a non-integer value was silently truncated instead of being
 * rejected as the parsers below document.
 */
const DECIMAL_INT_PATTERN = /^\d+$/;

/**
 * Parse a positive integer from a query parameter string.
 * Returns undefined for null, empty, NaN, negative, zero, or non-integer values.
 */
export function parsePositiveInt(value: string | null): number | undefined {
  if (!value || !DECIMAL_INT_PATTERN.test(value)) return undefined;
  const num = Number.parseInt(value, 10);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

/**
 * Parse a non-negative integer from a query parameter string.
 *
 * Differs from `parsePositiveInt` in accepting `0` — used for graph filter
 * parameters (`min_weight`, `min_count`) where the DB layer treats `0` as
 * "no filter". Without this, `?min_weight=0` would silently flip back to
 * `undefined` and the REST and MCP layers would interpret the same value
 * differently. Closes BACKLOG #85.
 *
 * Returns undefined for null, empty, NaN, negative, or non-integer values.
 */
export function parseNonNegativeInt(value: string | null): number | undefined {
  if (value === null || !DECIMAL_INT_PATTERN.test(value)) return undefined;
  const num = Number.parseInt(value, 10);
  return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
}

/** Headers of an answer that says why a body was not read. */
export function refusalHeaders({ status, close }: BodyRefusal): Record<string, string> {
  return {
    ...(status === 503 && { 'Retry-After': BODY_RETRY_AFTER }),
    ...(close && { Connection: 'close' }),
  };
}

export function refusedBody(refusal: BodyRefusal): NextResponse {
  const { status, message } = refusal;
  return NextResponse.json({ error: message }, { status, headers: refusalHeaders(refusal) });
}

/**
 * Parse and return the JSON body from a request, or an error response. Call it
 * after the token is checked; a route without that check passes a small `limit`
 * in bytes. `ifEmpty` stands for a request without a body, otherwise a 400.
 */
export async function parseJsonBody(
  req: NextRequest,
  { limit, ifEmpty }: { limit?: number; ifEmpty?: unknown } = {},
): Promise<{ data: unknown } | { error: NextResponse }> {
  try {
    const body = await readBody(req, limit);
    if (isBodyRefusal(body)) return { error: refusedBody(body) };
    if (ifEmpty !== undefined && !body.text.trim()) return { data: ifEmpty };
    return { data: JSON.parse(body.text) };
  } catch {
    return { error: NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) };
  }
}

/**
 * The full ID behind a stash ID from a request: the ID itself or its first
 * characters (at least 8). `null` when no stash has it, a 400 when several do.
 */
export function resolveStashId(id: string): { id: string | null } | { error: NextResponse } {
  try {
    return { id: getDb().resolveStashId(id) };
  } catch (err) {
    if (!isAmbiguousStashIdError(err)) throw err;
    return { error: NextResponse.json({ error: err.message }, { status: 400 }) };
  }
}

/**
 * `resolveStashId` for the `/api/stashes/:id` routes: an unknown ID is a 404.
 * Call it once per request, after `checkScope`, and use only the returned ID —
 * the access log, the deletion audit and the backup must see the full one.
 */
export function requireStashId(
  id: string,
  notFoundMessage = 'Stash not found',
): { id: string } | { error: NextResponse } {
  const resolved = resolveStashId(id);
  if ('error' in resolved) return resolved;
  if (resolved.id === null) {
    return { error: NextResponse.json({ error: notFoundMessage }, { status: 404 }) };
  }
  return { id: resolved.id };
}

/**
 * The full IDs behind a list of full or short ones. An ID nobody has (any more)
 * is left out, an ambiguous one is a 400.
 */
export function resolveStashIds(ids: string[]): { ids: string[] } | { error: NextResponse } {
  const found = new Set<string>();
  for (const id of ids) {
    const resolved = resolveStashId(id);
    if ('error' in resolved) return resolved;
    if (resolved.id !== null) found.add(resolved.id);
  }
  return { ids: [...found] };
}

/** Runs a write that may store links; one that does not fit is a 400 that names it. */
export function writeWithLinks<T>(write: () => T): { written: T } | { error: NextResponse } {
  try {
    return { written: write() };
  } catch (err) {
    if (!isLinkError(err)) throw err;
    return { error: NextResponse.json({ error: err.message }, { status: 400 }) };
  }
}

/**
 * The date of a `since` parameter in stored form: a date, or `seen` for what
 * the store was last marked as seen until. Undefined when there is none.
 */
export function parseSince(
  value: string | null,
): { since: string | undefined } | { error: NextResponse } {
  if (value === null) return { since: undefined };
  if (value === 'seen') return { since: getDb().knowledge.since() };
  const parsed = MomentSchema.safeParse(value);
  if (parsed.success) return { since: parsed.data };
  return {
    error: NextResponse.json(
      { error: "Invalid 'since' value. Use an ISO 8601 date or 'seen'." },
      { status: 400 },
    ),
  };
}

/**
 * Longest `User-Agent` kept per access-log / audit entry. Browser and agent
 * user agents stay well below this (a current Chrome sends about 120
 * characters); a longer value is cut, not rejected, so the request itself is
 * unaffected.
 */
export const MAX_LOGGED_USER_AGENT_LENGTH = 512;

/**
 * Longest client address kept per access-log / audit entry. An IPv6 address
 * is at most 45 characters in text form; the headroom covers a zone id or a
 * `:port` suffix that some proxies append.
 */
export const MAX_LOGGED_IP_LENGTH = 64;

/**
 * Extract IP and user agent from request headers for access logging.
 *
 * Honours the `TRUST_PROXY` opt-in to stay consistent with `getClientIp`
 * (rate-limit keying) and `getBaseUrl` (OpenAPI/MCP spec). Without a
 * trusted proxy boundary, `x-forwarded-for` is attacker-controlled and a
 * spoofed value would poison the access log (every entry attributable to
 * an attacker-chosen IP). When `TRUST_PROXY` is set, the first XFF entry
 * (original client) is used, then `x-real-ip`; otherwise neither header is
 * read — `x-real-ip` is as client-controlled as `x-forwarded-for` — and the
 * IP is undefined rather than a spoofed value.
 *
 * Both values are cut to a fixed length (`MAX_LOGGED_*`) before they leave
 * this function, because every caller persists them: one `access_log` row per
 * read, one `deletion_audit` row per delete, one `[audit]` line per admin
 * import / export. `access_log` is capped by ROW COUNT (`MAX_ACCESS_LOG_ROWS`
 * in `server/db.ts`), which bounds its size only while a row is small — and
 * the caller picks the size of these two columns: a `User-Agent` may fill
 * Node's whole header budget (16 KB by default), and under `TRUST_PROXY` the
 * first `X-Forwarded-For` entry passes through as written. Uncapped, a token
 * that holds nothing but `read` (anyone, in open mode) could grow a log sized
 * for about 3 MB to several hundred MB of database file, and have
 * `/api/stashes/:id/access-log` return megabytes per call.
 */
export function getRequestInfo(req: NextRequest): {
  ip: string | undefined;
  userAgent: string | undefined;
} {
  return {
    ip: extractClientIp(req)?.slice(0, MAX_LOGGED_IP_LENGTH),
    userAgent: req.headers.get('user-agent')?.slice(0, MAX_LOGGED_USER_AGENT_LENGTH) || undefined,
  };
}

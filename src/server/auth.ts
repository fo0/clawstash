import type { NextRequest } from 'next/server';
import type { ClawStashDB, TokenScope } from './db';

/**
 * Full scope set granted to admin sessions and open-mode callers.
 *
 * Hoisted as a single source of truth so admin / open-mode auth paths
 * cannot drift on which scopes are implicitly granted. A new scope
 * (e.g. a future `metrics` scope) is added here once and propagates to
 * both `validateAuth` (admin-session branch) and `requireScopeAuth`
 * (open-mode branch). Returned as a fresh array each call so callers
 * can mutate without poisoning the shared constant.
 */
const ALL_SCOPES: readonly TokenScope[] = ['read', 'write', 'admin', 'mcp'];
export const allScopes = (): TokenScope[] => [...ALL_SCOPES];

export interface AuthResult {
  authenticated: boolean;
  source: 'admin_session' | 'api_token' | 'open';
  scopes: TokenScope[];
  tokenId?: string;
  expiresAt?: string | null;
}

const ADMIN_PASSWORD = () => process.env.ADMIN_PASSWORD || '';
const ADMIN_SESSION_HOURS = () => {
  const val = process.env.ADMIN_SESSION_HOURS;
  if (val === undefined || val === '') return 24;
  const num = Number.parseFloat(val);
  // 0 means "unlimited" (documented). Treat NaN, negatives, and infinities as
  // misconfiguration and fall back to the safe 24h default rather than
  // silently granting a never-expiring session. Without this guard,
  // ADMIN_SESSION_HOURS=-5 produces createAdminSession(hours <= 0 → no
  // expires_at), i.e. the same behaviour as the explicit "0 = unlimited"
  // opt-in, which is almost certainly not what the operator intended.
  if (!Number.isFinite(num) || num < 0) return 24;
  return num;
};

export { ADMIN_PASSWORD, ADMIN_SESSION_HOURS };

/**
 * Extract Bearer token from request (header or query parameter).
 *
 * Tokens are trimmed defensively before being returned. `cs_` / `csa_`
 * tokens never contain whitespace, but a stray space (e.g. from a copy-paste
 * or a misbehaving HTTP client) should not flip a valid token into a 401.
 * Empty strings after trimming are treated as "no token".
 *
 * NOTE: The `?token=` query-string form is supported for legacy / no-header
 * clients (e.g. plain `<img>` loads of `/raw` resources). It is NOT
 * recommended for production traffic — query strings appear in server
 * access logs, browser history, and reverse-proxy logs. Prefer
 * `Authorization: Bearer …` for any non-trivial integration. A one-time
 * dev-only `console.warn` is emitted per process to surface accidental
 * usage during development without spamming production logs.
 */
let warnedAboutQueryTokenAuth = false;
export function extractToken(req: NextRequest): string | null {
  const auth = req.headers.get('authorization');
  // The auth-scheme name is case-insensitive (RFC 9110 §11.1), so
  // `bearer …` and `BEARER …` are the same credentials as `Bearer …`.
  if (auth && /^bearer /i.test(auth)) {
    const token = auth.substring(7).trim();
    return token.length > 0 ? token : null;
  }
  const queryToken = req.nextUrl.searchParams.get('token');
  if (queryToken) {
    const token = queryToken.trim();
    if (token.length > 0) {
      if (process.env.NODE_ENV !== 'production' && !warnedAboutQueryTokenAuth) {
        warnedAboutQueryTokenAuth = true;
        console.warn(
          '[auth] Token received via ?token= query parameter. Prefer ' +
            '`Authorization: Bearer …` header — query strings leak into ' +
            'access logs, browser history, and proxies.',
        );
      }
      return token;
    }
    return null;
  }
  return null;
}

/**
 * Validate a token against all auth sources.
 * Returns authentication result with source and scopes.
 */
export function validateAuth(db: ClawStashDB, token: string): AuthResult {
  // Check admin session token (csa_* prefix)
  if (token.startsWith('csa_')) {
    // Checked against the password in force now: a session issued under a
    // previous ADMIN_PASSWORD ends with the rotation (session-store.ts).
    const session = db.validateAdminSession(token, ADMIN_PASSWORD());
    if (session.valid) {
      return {
        authenticated: true,
        source: 'admin_session',
        scopes: allScopes(),
        expiresAt: session.expiresAt ?? null,
      };
    }
    return { authenticated: false, source: 'admin_session', scopes: [] };
  }

  // Check API token (cs_* prefix)
  if (token.startsWith('cs_')) {
    const validation = db.validateApiToken(token);
    if (validation.valid) {
      return {
        authenticated: true,
        source: 'api_token',
        scopes: validation.scopes,
        tokenId: validation.tokenId,
      };
    }
    return { authenticated: false, source: 'api_token', scopes: [] };
  }

  return { authenticated: false, source: 'api_token', scopes: [] };
}

/**
 * Check if auth is required (ADMIN_PASSWORD is set).
 */
export function isAuthEnabled(): boolean {
  return !!ADMIN_PASSWORD();
}

/**
 * The scope ladder, applied to an already-resolved scope set.
 *
 * `admin` implies every other scope and `write` implies `read`; `mcp` sits
 * outside the ladder — it is a transport gate ("this token may speak MCP"),
 * never a capability grant, so it never satisfies `read` or `write`.
 *
 * Exported so callers that authenticate once and authorise many times — the
 * MCP server authenticates the request, then gates each `tools/call` — use
 * the SAME ladder as the REST routes instead of growing a second
 * authorization model. `requireScopeAuth` is the request-shaped wrapper
 * around it.
 */
export function hasScope(scopes: readonly TokenScope[], required: TokenScope): boolean {
  // Admin scope implies all other scopes
  if (scopes.includes('admin')) return true;

  // Write scope implies read
  if (required === 'read' && scopes.includes('write')) return true;

  return scopes.includes(required);
}

/**
 * Check if a token has a specific scope.
 * Returns true if no ADMIN_PASSWORD is set (open mode) or if token has the required scope.
 */
export function requireScopeAuth(
  db: ClawStashDB,
  req: NextRequest,
  scope: TokenScope,
): AuthResult | null {
  if (!isAuthEnabled()) {
    return { authenticated: true, source: 'open', scopes: allScopes() };
  }

  const token = extractToken(req);
  if (!token) return null;

  const auth = validateAuth(db, token);
  if (!auth.authenticated) return null;

  return hasScope(auth.scopes, scope) ? auth : null;
}

/**
 * Check if a token has admin access.
 *
 * Trace-equivalent to `requireScopeAuth(db, req, 'admin')`: both short-circuit
 * the same way for open-mode, missing token, non-admin scope, and admin scope.
 * Kept as a named helper so admin-only call sites read clearly.
 */
export function requireAdminAuth(db: ClawStashDB, req: NextRequest): AuthResult | null {
  return requireScopeAuth(db, req, 'admin');
}

/**
 * Who calls, for the access log: the label of the API token; undefined for a
 * session, open mode or a token without one.
 *
 * The label is the owner's own text. Apart from the token list it may only
 * appear where the access log does. That is why `AuthResult` does not carry it:
 * parts of that object go out to whoever holds a token.
 */
export function callerLabel(db: ClawStashDB, auth: AuthResult): string | undefined {
  return (auth.tokenId && db.apiTokenLabel(auth.tokenId)) || undefined;
}

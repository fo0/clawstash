/**
 * In-memory sliding-window rate limit for sensitive auth endpoints
 * (admin login + API token validation).
 *
 * Notes:
 * - This module is loaded by route handlers running in the Node runtime.
 *   It is NOT used from `src/middleware.ts` (Edge runtime, separate
 *   `globalThis`) because the two runtimes cannot share a JS Map. Both
 *   the rate-limit check and the success-reset must therefore live in the
 *   same runtime.
 * - Persists across Next.js HMR via `globalThis` (same pattern as
 *   `src/server/singleton.ts`).
 * - Client identity comes from request headers ONLY behind a declared proxy
 *   (`TRUST_PROXY=1`). Without it every client-IP header is attacker-
 *   controlled: `x-real-ip` and `x-forwarded-for` are plain request headers,
 *   and a route handler cannot see the socket. The per-client `login` bucket
 *   is then keyed by a best-effort peer address (see `getClientIp`) that a
 *   hostile client can still vary, so it is not what stops a brute-force run.
 * - What stops it is the `login` ceiling: one counter shared by every client,
 *   which no header can move a request out of (see `DEFAULT_LOGIN_GLOBAL_MAX`;
 *   the operator sets it with `LOGIN_GLOBAL_MAX`, `0` turns it off).
 */
import crypto from 'crypto';
import { isIP } from 'net';
import type { NextRequest } from 'next/server';

// Window math relies on `Date.now()` (wall clock), which is non-monotonic:
// an NTP step can stretch an in-flight window or expire entries early. On a
// production server with disciplined (slewed) NTP this is negligible, and the
// worst case is a slightly longer/shorter throttle window — never a bypass of
// the per-attempt count. A monotonic clock (`performance.now()`) is not used
// because it has no fixed epoch to share across the `globalThis` state.
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const RATE_LIMIT_WINDOW_SEC = Math.floor(RATE_LIMIT_WINDOW_MS / 1000);
export const RATE_LIMIT_MAX = 10; // max attempts per window per (scope, ip)
/**
 * Default ceiling on `login` attempts per window across ALL clients together.
 *
 * The admin password is the one low-entropy secret behind this limiter (API
 * and session tokens are 192 random bits), and the per-client bucket above is
 * only as good as the client address it is keyed by: without `TRUST_PROXY`
 * that address is whatever the client claims, and behind a proxy that appends
 * to `X-Forwarded-For` (nginx `$proxy_add_x_forwarded_for`, Cloudflare) the
 * first entry is client-chosen too. A client that rotates the header gets a
 * fresh bucket per request. This counter is the bound that holds regardless:
 * it has no client-supplied part in its key.
 *
 * The cost is the usual one of an account-level throttle: once the ceiling is
 * reached nobody can log in until the window ends (HTTP 429, the correct
 * password included — it is not even compared), and someone who keeps it
 * exhausted keeps login shut. Existing admin sessions and API tokens keep
 * working. A successful login clears the counter, so in normal use it only
 * ever holds the failures since the last login. It sits well above the
 * per-client limit so that one client, which is stopped at `RATE_LIMIT_MAX`,
 * cannot exhaust it alone.
 *
 * That cost is a lockout anyone can cause without credentials, so the ceiling
 * is the operator's to set: `LOGIN_GLOBAL_MAX` (see `resolveLoginGlobalMax`).
 * It stays ON by default, because the default deployment is the one with no
 * trustworthy client address at all, and an unbounded online guess at the
 * admin password costs more than a login form that is shut for a while.
 */
export const DEFAULT_LOGIN_GLOBAL_MAX = 50;

/**
 * Resolve `LOGIN_GLOBAL_MAX` into the effective login ceiling.
 *
 * - unset / empty -> `DEFAULT_LOGIN_GLOBAL_MAX`
 * - `0` -> no ceiling: only the per-client bucket limits `login`
 * - any other non-negative integer -> that many attempts per window
 * - anything else (negative, fractional, NaN, `"off"`) -> the default
 *
 * Same contract as `STASH_VERSION_LIMIT` (`resolveStashVersionLimit`). The
 * fallback is deliberate: a typo must land on the protected default, never on
 * an accidentally unbounded login.
 *
 * `0` is for a deployment whose per-client address cannot be forged — a
 * reverse proxy that OVERWRITES `X-Forwarded-For` with the peer it saw, with
 * `TRUST_PROXY` on — or one that limits `/api/admin/auth` at the proxy. There
 * the ceiling adds nothing but the lockout. A value below `RATE_LIMIT_MAX`
 * lets a single client exhaust it.
 */
export function resolveLoginGlobalMax(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_LOGIN_GLOBAL_MAX;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_LOGIN_GLOBAL_MAX;
  return parsed;
}

/**
 * Bucket key of the `login` ceiling. Per-client keys are `<scope>:<ip>` and
 * `ceiling` is not a scope, so no client-supplied address can produce it.
 */
const LOGIN_GLOBAL_KEY = 'ceiling:login';
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes — sweep stale buckets

export type Scope = 'login' | 'token-validate' | 'logout';

interface RateLimitState {
  attempts: Map<string, { count: number; resetAt: number; warned?: boolean }>;
  cleanupTimer?: ReturnType<typeof setInterval>;
}

const globalState = globalThis as unknown as {
  __clawstashAuthRateLimit?: RateLimitState;
};

const state: RateLimitState = (globalState.__clawstashAuthRateLimit ??= {
  attempts: new Map(),
});

if (!state.cleanupTimer) {
  state.cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of state.attempts) {
      if (now > entry.resetAt) state.attempts.delete(key);
    }
  }, RATE_LIMIT_CLEANUP_INTERVAL_MS);
  // Don't keep the event loop alive for this cleanup interval.
  state.cleanupTimer.unref?.();
}

function key(scope: Scope, ip: string): string {
  return `${scope}:${ip}`;
}

/**
 * Check the rate limit AND record the attempt as consumed.
 * Returns `{ allowed: false, retryAfter }` (in seconds) when the
 * threshold has been hit for this (scope, ip) — or, for `login`, when the
 * ceiling shared by all clients has been hit (`LOGIN_GLOBAL_MAX`, unless it
 * is set to `0`).
 *
 * IMPORTANT: only call this once you actually have a real auth attempt
 * to evaluate (e.g. after parsing the body / extracting the token).
 * Calling it before validation lets malformed requests burn the bucket
 * and lock out legitimate users (DoS).
 *
 * Concurrency note: the read-check-increment sequence is NOT atomic. Under
 * a concurrent burst, two requests can both observe `count = MAX - 1`,
 * both pass the check, and then bump to MAX + 1 — so a window may admit a
 * couple of attempts beyond RATE_LIMIT_MAX. This is acceptable at
 * brute-force scale (10 attempts / 15-min window): a handful of extra tries
 * does not meaningfully weaken the throttle. Node's single-threaded event
 * loop also means the gap only opens across `await` points in the caller,
 * not inside this synchronous function.
 */
export function checkAndRecordAuthAttempt(
  scope: Scope,
  ip: string,
): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  // Read per call, not at module load: the limiter state outlives HMR reloads
  // and tests set the variable per case. `0` leaves only the per-client bucket.
  const ceiling = scope === 'login' ? resolveLoginGlobalMax(process.env.LOGIN_GLOBAL_MAX) : 0;
  const limits: Array<[bucketKey: string, max: number]> = [[key(scope, ip), RATE_LIMIT_MAX]];
  if (ceiling > 0) limits.push([LOGIN_GLOBAL_KEY, ceiling]);

  // Check every bucket before recording in any of them: an attempt refused by
  // its per-client bucket must not count against the shared ceiling, or one
  // blocked client could go on to exhaust the ceiling for everyone.
  for (const [k, max] of limits) {
    const entry = state.attempts.get(k);
    if (entry && now <= entry.resetAt && entry.count >= max) {
      if (k === LOGIN_GLOBAL_KEY && !entry.warned) {
        entry.warned = true;
        console.warn(
          `[security] Login ceiling reached: ${max} login attempts from all clients within ${RATE_LIMIT_WINDOW_SEC / 60} minutes. Every login is refused with 429 for the next ${Math.ceil((entry.resetAt - now) / 1000)} seconds. The ceiling is LOGIN_GLOBAL_MAX (currently ${max}, 0 = off) — see docs/deployment.md before changing it.`,
        );
      }
      return { allowed: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
    }
  }

  for (const [k] of limits) {
    const entry = state.attempts.get(k);
    if (!entry || now > entry.resetAt) {
      state.attempts.set(k, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      entry.count++;
    }
  }
  return { allowed: true };
}

/**
 * Clear the per-IP failed-attempt counter for this scope.
 * Called on a successful login so a legitimate user who eventually
 * supplied the right password is not locked out for the rest of the
 * 15-minute window. Only the matching scope is cleared — a successful
 * login does NOT reset a parallel `token-validate` brute-force counter
 * (and vice-versa).
 *
 * For `login` this also clears the shared ceiling: only someone who knows
 * the password can get here, so it hands an attacker nothing, and it keeps
 * the ceiling a count of attempts since the last successful login.
 */
export function resetAuthAttempts(scope: Scope, ip: string): void {
  state.attempts.delete(key(scope, ip));
  if (scope === 'login') state.attempts.delete(LOGIN_GLOBAL_KEY);
}

/**
 * `TRUST_PROXY=1` / `=true` opt-in for forwarded headers. Centralised so
 * both `getClientIp` and `getBaseUrl` (api/_helpers) share one source of
 * truth — drift between the two surfaces would mean rate-limit IP
 * extraction and OpenAPI `servers[].url` could disagree about whether
 * `x-forwarded-*` is trusted.
 *
 * NOTE: `isHttpsRequest()` in `src/middleware.ts` INLINES this same
 * two-value check (the Edge runtime cannot import this Node-only module).
 * If the accepted values ever change, update both places together.
 */
export function isTrustedProxy(): boolean {
  return process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
}

/**
 * The client IP as a trusted reverse proxy reports it, or `undefined`.
 *
 * Reads `x-forwarded-for` (first entry) and then `x-real-ip`, and only under
 * `TRUST_PROXY`. Without that opt-in nothing vouches for either header — a
 * client talking to the app directly sets them to whatever it likes — so
 * both are ignored and the result is `undefined`. `x-real-ip` used to be read
 * unconditionally, on the assumption that Next.js fills it from the socket;
 * it does not, so the header picked the caller's rate-limit bucket and its
 * access-log IP.
 *
 * Shared by `getClientIp` (rate-limit keying) and `getRequestInfo`
 * (access-log keying) so the two surfaces cannot drift on which headers
 * count as trustworthy under `TRUST_PROXY`.
 */
export function extractClientIp(req: NextRequest): string | undefined {
  if (!isTrustedProxy()) return undefined;
  const xff = req.headers.get('x-forwarded-for')?.split(',')[0].trim();
  if (xff) return xff;
  const xRealIp = req.headers.get('x-real-ip')?.trim();
  if (xRealIp) return xRealIp;
  return undefined;
}

/**
 * Best-effort peer address for a request that no trusted proxy vouches for.
 *
 * A route handler has no access to the socket. The closest thing is
 * `x-forwarded-for`: Next.js fills it from `socket.remoteAddress` when the
 * request carries none (`base-server.js`), and a proxy that was not declared
 * through `TRUST_PROXY` appends the address it saw as the LAST entry. So the
 * last entry is the real peer for every client that does not send the header
 * itself — and an arbitrary value for one that does. That makes it good
 * enough to keep honest clients in separate buckets and never good enough to
 * be the only limit (hence the `login` ceiling), and it is why this value stays
 * out of the access log.
 *
 * Only a syntactically valid IP is accepted, which also bounds the length of
 * the bucket key a client can make the limiter store.
 */
function untrustedPeerAddress(req: NextRequest): string | undefined {
  const entries = req.headers.get('x-forwarded-for')?.split(',');
  const last = entries?.[entries.length - 1]?.trim();
  return last && isIP(last) !== 0 ? last : undefined;
}

/**
 * Bucket key for the per-client rate limit of `scope`.
 *
 * - Under `TRUST_PROXY`: the client IP the proxy reports (`extractClientIp`).
 * - Otherwise, for `login`: the best-effort peer address
 *   (`untrustedPeerAddress`), which a hostile client can vary — the shared
 *   ceiling is what bounds that.
 * - Otherwise, for `token-validate` and `logout`, and whenever no address is
 *   available: a per-request random key, i.e. no limit for this request.
 *
 * The last case is deliberate. A peer address that no proxy vouches for may
 * be one address for everybody (a NAT in front of the container, a proxy that
 * forwards no `x-forwarded-for`), and `/api/admin/session` runs under
 * `token-validate` on every page load of the web UI: one shared bucket there
 * lets ten requests with a junk token show every user a logged-out UI. Those
 * two scopes guard 192-bit random tokens, so their limit is a cost control and
 * not what keeps a guess from succeeding — unlike `login`, where a shared
 * bucket at worst closes the login form, which the ceiling can do anyway.
 */
export function getClientIp(req: NextRequest, scope: Scope): string {
  const ip = extractClientIp(req) ?? (scope === 'login' ? untrustedPeerAddress(req) : undefined);
  if (ip) return ip;
  return `anon-${crypto.randomBytes(8).toString('hex')}`;
}

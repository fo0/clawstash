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
 *   (`TRUST_PROXY`, see `trusted-proxy.ts`). Without it every client-IP header is attacker-
 *   controlled: `x-real-ip` and `x-forwarded-for` are plain request headers,
 *   and a route handler cannot see the socket. The per-client `login` bucket
 *   is then keyed by a best-effort peer address (see `getClientIp`) that a
 *   hostile client can still vary, so it is not what stops a brute-force run.
 * - What stops it is the `login` ceiling: one counter shared by every client,
 *   which no header can move a request out of (see `DEFAULT_LOGIN_GLOBAL_MAX`;
 *   the operator sets it with `LOGIN_GLOBAL_MAX`, `0` turns it off).
 * - A browser that has logged in before has a bucket of its own
 *   (`login-device`, see `stores/login-device-store.ts`), so neither the
 *   ceiling nor a bucket it shares with others can shut it out.
 */
import { isIP } from 'net';
import type { NextRequest } from 'next/server';
import { forwardedValue, trustedProxyHops } from './trusted-proxy';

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
 * that address is whatever the client claims, and even an address no client
 * can forge is not scarce to someone with many. This counter is the bound that
 * holds regardless: it has no client-supplied part in its key.
 *
 * The cost is the usual one of an account-level throttle: once the ceiling is
 * reached, a browser that has not logged in before cannot log in until the
 * window ends (HTTP 429, the correct password included — it is not even
 * compared). Browsers that have, existing admin sessions and API tokens keep
 * working. A successful login that went through the ceiling clears it, so in
 * normal use it only holds the failures since then. It sits well above the
 * per-client limit so that one client, which is stopped at `RATE_LIMIT_MAX`,
 * cannot exhaust it alone.
 *
 * What is left of that cost is the operator's to weigh: `LOGIN_GLOBAL_MAX`
 * (see `resolveLoginGlobalMax`). It stays ON by default, with and without
 * `TRUST_PROXY`, because an unbounded online guess at the admin password costs
 * more than a login form that is shut for new browsers for a while.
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
 * `0` is for a deployment that limits `/api/admin/auth` at the proxy, or one
 * whose per-client address cannot be forged (`TRUST_PROXY` set to the number of
 * proxies, every one of them writing `X-Forwarded-For` itself, the app reachable
 * through them only) and where 10 guesses per address are few enough. A value
 * below `RATE_LIMIT_MAX` lets a single client exhaust it.
 */
export function resolveLoginGlobalMax(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_LOGIN_GLOBAL_MAX;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_LOGIN_GLOBAL_MAX;
  return parsed;
}

const RATE_LIMIT_CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes — sweep stale buckets

/**
 * Most buckets kept per scope. At the limit the oldest makes room, so the
 * memory stays bounded however many addresses ask within a window. Per scope,
 * so that requests to one endpoint never push out the counters of another; the
 * ceiling is not a bucket and is never pushed out.
 */
export const MAX_BUCKETS_PER_SCOPE = 10_000;
/** Longer than any address; a forwarded entry is only as short as its proxy makes it. */
const MAX_BUCKET_KEY_LENGTH = 64;

/** `login-device`: a login by a browser that has logged in before, keyed by its device ID. */
export type Scope = 'login' | 'login-device' | 'token-validate' | 'logout';

interface Bucket {
  count: number;
  resetAt: number;
}

interface RateLimitState {
  /** Per scope, oldest window first. */
  buckets: Map<Scope, Map<string, Bucket>>;
  ceiling?: Bucket & { warned?: boolean };
  warnedAboutHops?: boolean;
  cleanupTimer?: ReturnType<typeof setInterval>;
}

const globalState = globalThis as unknown as {
  __clawstashAuthRateLimit?: RateLimitState;
};

const state: RateLimitState = (globalState.__clawstashAuthRateLimit ??= {
  buckets: new Map(),
});

if (!state.cleanupTimer) {
  state.cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const buckets of state.buckets.values()) {
      for (const [key, bucket] of buckets) {
        if (now > bucket.resetAt) buckets.delete(key);
      }
    }
  }, RATE_LIMIT_CLEANUP_INTERVAL_MS);
  // Don't keep the event loop alive for this cleanup interval.
  state.cleanupTimer.unref?.();
}

function bucketsOf(scope: Scope): Map<string, Bucket> {
  let buckets = state.buckets.get(scope);
  if (!buckets) state.buckets.set(scope, (buckets = new Map()));
  return buckets;
}

function running<T extends Bucket>(bucket: T | undefined, now: number): T | undefined {
  return bucket && now <= bucket.resetAt ? bucket : undefined;
}

function refused(bucket: Bucket, now: number): { allowed: false; retryAfter: number } {
  return { allowed: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
}

/**
 * Check the rate limit AND record the attempt as consumed.
 * Returns `{ allowed: false, retryAfter }` (in seconds) when the
 * threshold has been hit for this (scope, client) — or, for `login`, when the
 * ceiling shared by all clients has been hit (`LOGIN_GLOBAL_MAX`, unless it
 * is set to `0`). A request whose `client` is unknown has no bucket and leaves
 * none behind; for `login` it still counts against the ceiling.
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
  client: string | undefined,
): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  // Read per call, not at module load: the limiter state outlives HMR reloads
  // and tests set the variable per case. `0` leaves only the per-client bucket.
  const max = scope === 'login' ? resolveLoginGlobalMax(process.env.LOGIN_GLOBAL_MAX) : 0;
  const buckets = bucketsOf(scope);
  const key = client?.slice(0, MAX_BUCKET_KEY_LENGTH);

  // Check both before recording in either: an attempt refused by its
  // per-client bucket must not count against the shared ceiling, or one
  // blocked client could go on to exhaust the ceiling for everyone.
  const own = key === undefined ? undefined : running(buckets.get(key), now);
  if (own && own.count >= RATE_LIMIT_MAX) return refused(own, now);
  const ceiling = max > 0 ? running(state.ceiling, now) : undefined;
  if (ceiling && ceiling.count >= max) {
    if (!ceiling.warned) {
      ceiling.warned = true;
      console.warn(
        `[security] Login ceiling reached: ${max} login attempts from all clients within ${RATE_LIMIT_WINDOW_SEC / 60} minutes. Every login from a browser that has not logged in before is refused with 429 for the next ${refused(ceiling, now).retryAfter} seconds. The ceiling is LOGIN_GLOBAL_MAX (currently ${max}, 0 = off) — see docs/deployment.md before changing it.`,
      );
    }
    return refused(ceiling, now);
  }

  const resetAt = now + RATE_LIMIT_WINDOW_MS;
  if (own) {
    own.count++;
  } else if (key !== undefined) {
    // Deleted first, so that a new window also moves to the end of the map.
    buckets.delete(key);
    if (buckets.size >= MAX_BUCKETS_PER_SCOPE) {
      for (const oldest of buckets.keys()) {
        buckets.delete(oldest);
        break;
      }
    }
    buckets.set(key, { count: 1, resetAt });
  }
  if (ceiling) ceiling.count++;
  else if (max > 0) state.ceiling = { count: 1, resetAt };
  return { allowed: true };
}

/**
 * Clear the per-client failed-attempt counter for this scope.
 * Called on a successful login so a legitimate user who eventually
 * supplied the right password is not locked out for the rest of the
 * 15-minute window. Only the matching scope is cleared — a successful
 * login does NOT reset a parallel `token-validate` brute-force counter
 * (and vice-versa).
 *
 * For `login` this also clears the shared ceiling: only someone who knows
 * the password can get here, and only while the ceiling is not reached. A
 * `login-device` login gets through a reached ceiling, so it must not clear
 * it: every such login would grant the next 50 guesses.
 */
export function resetAuthAttempts(scope: Scope, client: string | undefined): void {
  if (client !== undefined) bucketsOf(scope).delete(client.slice(0, MAX_BUCKET_KEY_LENGTH));
  if (scope === 'login') state.ceiling = undefined;
}

/**
 * The client IP as a trusted reverse proxy reports it, or `undefined`.
 *
 * Reads `x-forwarded-for` (the entry of the outermost declared proxy, see
 * `forwardedValue`) and then `x-real-ip`, and only under `TRUST_PROXY`. Without that opt-in nothing vouches for either header — a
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
  const hops = trustedProxyHops();
  if (hops === 0) return undefined;
  warnAboutUncountedHops(req, hops);
  return (
    forwardedValue(req, 'x-forwarded-for') ?? (req.headers.get('x-real-ip')?.trim() || undefined)
  );
}

/**
 * Says once per process that a request came with more forwarded entries than
 * proxies are declared. That is normal for a client that sends the header
 * itself, and the one sign of a `TRUST_PROXY` set too low, where the outer
 * proxy's address stands for all of its clients.
 */
function warnAboutUncountedHops(req: NextRequest, hops: number): void {
  if (state.warnedAboutHops) return;
  if ((req.headers.get('x-forwarded-for')?.split(',').length ?? 0) <= hops) return;
  state.warnedAboutHops = true;
  console.warn(
    `[security] A request carries more X-Forwarded-For entries than TRUST_PROXY counts proxies (${hops}). If there are more proxies in front of ClawStash, set TRUST_PROXY to their number — see docs/deployment.md. Otherwise ignore this.`,
  );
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
 *   available: `undefined`, i.e. no per-client limit for this request.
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
export function getClientIp(req: NextRequest, scope: Scope): string | undefined {
  return extractClientIp(req) ?? (scope === 'login' ? untrustedPeerAddress(req) : undefined);
}

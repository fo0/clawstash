import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import {
  DEFAULT_LOGIN_GLOBAL_MAX,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  checkAndRecordAuthAttempt,
  extractClientIp,
  getClientIp,
  resetAuthAttempts,
  resolveLoginGlobalMax,
} from '../auth-rate-limit';

// The ceiling the tests below run against unless one sets LOGIN_GLOBAL_MAX.
const LOGIN_GLOBAL_MAX = DEFAULT_LOGIN_GLOBAL_MAX;

/**
 * The login throttle must not be something a client can step out of by
 * choosing its own request headers (security sweep #819): `x-real-ip` and
 * `x-forwarded-for` count as client identity only under `TRUST_PROXY`, and the
 * `login` scope carries a ceiling shared by all clients that no header moves.
 */

// Minimal request stub — the limiter only reads `req.headers.get(name)`.
function fakeRequest(headers: Record<string, string | undefined>): NextRequest {
  const lower: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return {
    headers: {
      get: (name: string): string | null => lower[name.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

// The limiter state is module-global, so every test gets its own slice of the
// clock: the previous test's buckets are expired by the time the next one runs
// (a test may move up to one window ahead and open a fresh bucket there).
let clock = Date.UTC(2026, 0, 1);

/** One wrong-password attempt as the login route makes it. */
function attempt(headers: Record<string, string | undefined>) {
  return checkAndRecordAuthAttempt('login', getClientIp(fakeRequest(headers), 'login'));
}

describe('auth rate limit', () => {
  const original = process.env.TRUST_PROXY;
  const originalCeiling = process.env.LOGIN_GLOBAL_MAX;

  beforeEach(() => {
    delete process.env.TRUST_PROXY;
    delete process.env.LOGIN_GLOBAL_MAX;
    clock += 4 * RATE_LIMIT_WINDOW_MS;
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (original === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = original;
    if (originalCeiling === undefined) delete process.env.LOGIN_GLOBAL_MAX;
    else process.env.LOGIN_GLOBAL_MAX = originalCeiling;
  });

  describe('extractClientIp', () => {
    it('ignores x-real-ip and x-forwarded-for without TRUST_PROXY', () => {
      const req = fakeRequest({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.8' });
      expect(extractClientIp(req)).toBeUndefined();
    });

    it('reads the first x-forwarded-for entry under TRUST_PROXY', () => {
      process.env.TRUST_PROXY = '1';
      const req = fakeRequest({
        'x-forwarded-for': '203.0.113.8, 10.0.0.1',
        'x-real-ip': '203.0.113.7',
      });
      expect(extractClientIp(req)).toBe('203.0.113.8');
    });

    it('falls back to x-real-ip under TRUST_PROXY', () => {
      process.env.TRUST_PROXY = 'true';
      expect(extractClientIp(fakeRequest({ 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    });
  });

  describe('getClientIp without TRUST_PROXY', () => {
    it('does not let x-real-ip choose the bucket', () => {
      // What Next.js hands a route handler for a direct client: the socket
      // address in x-forwarded-for, plus whatever the client sent.
      const a = getClientIp(
        fakeRequest({ 'x-forwarded-for': '198.51.100.4', 'x-real-ip': '203.0.113.1' }),
        'login',
      );
      const b = getClientIp(
        fakeRequest({ 'x-forwarded-for': '198.51.100.4', 'x-real-ip': '203.0.113.2' }),
        'login',
      );
      expect(a).toBe('198.51.100.4');
      expect(b).toBe('198.51.100.4');
    });

    it('keys by the last x-forwarded-for entry, the one the nearest hop appended', () => {
      const req = fakeRequest({ 'x-forwarded-for': '203.0.113.9, 198.51.100.4' });
      expect(getClientIp(req, 'login')).toBe('198.51.100.4');
    });

    it('accepts IPv6 and IPv4-mapped peer addresses', () => {
      expect(getClientIp(fakeRequest({ 'x-forwarded-for': '2001:db8::1' }), 'login')).toBe(
        '2001:db8::1',
      );
      expect(getClientIp(fakeRequest({ 'x-forwarded-for': '::ffff:172.17.0.1' }), 'login')).toBe(
        '::ffff:172.17.0.1',
      );
    });

    it('gives a per-request key when no valid peer address is present', () => {
      const none = getClientIp(fakeRequest({}), 'login');
      const junk = getClientIp(fakeRequest({ 'x-forwarded-for': 'x'.repeat(4000) }), 'login');
      expect(none).toMatch(/^anon-[0-9a-f]{16}$/);
      expect(junk).toMatch(/^anon-[0-9a-f]{16}$/);
      expect(none).not.toBe(junk);
    });
  });

  describe('getClientIp for token-validate and logout', () => {
    // A peer address nobody vouches for can be one address for all users (NAT,
    // a proxy that forwards nothing). /api/admin/session runs under
    // token-validate on every page load, so a shared bucket there would let ten
    // junk-token requests lock every user's UI.
    it.each(['token-validate', 'logout'] as const)(
      'never shares a %s bucket on an unvouched peer address',
      (scope) => {
        const req = fakeRequest({ 'x-forwarded-for': '198.51.100.4', 'x-real-ip': '198.51.100.4' });
        const a = getClientIp(req, scope);
        const b = getClientIp(req, scope);
        expect(a).toMatch(/^anon-[0-9a-f]{16}$/);
        expect(b).not.toBe(a);
      },
    );

    it.each(['token-validate', 'logout'] as const)(
      'keys %s by the client the trusted proxy reports',
      (scope) => {
        process.env.TRUST_PROXY = '1';
        const req = fakeRequest({ 'x-forwarded-for': '203.0.113.8, 10.0.0.1' });
        expect(getClientIp(req, scope)).toBe('203.0.113.8');
      },
    );
  });

  describe('per-client limit', () => {
    it('refuses the attempt after RATE_LIMIT_MAX from one peer, whatever x-real-ip says', () => {
      for (let i = 0; i < RATE_LIMIT_MAX; i++) {
        const res = attempt({ 'x-forwarded-for': '198.51.100.4', 'x-real-ip': `203.0.113.${i}` });
        expect(res.allowed).toBe(true);
      }
      const blocked = attempt({ 'x-forwarded-for': '198.51.100.4', 'x-real-ip': '203.0.113.99' });
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfter).toBe(RATE_LIMIT_WINDOW_MS / 1000);
    });

    it('keeps separate buckets per client behind a trusted proxy', () => {
      process.env.TRUST_PROXY = '1';
      for (let i = 0; i < RATE_LIMIT_MAX; i++) attempt({ 'x-forwarded-for': '203.0.113.1' });
      expect(attempt({ 'x-forwarded-for': '203.0.113.1' }).allowed).toBe(false);
      expect(attempt({ 'x-forwarded-for': '203.0.113.2' }).allowed).toBe(true);
    });

    it('keeps the scopes apart', () => {
      for (let i = 0; i < RATE_LIMIT_MAX; i++) checkAndRecordAuthAttempt('login', '198.51.100.4');
      expect(checkAndRecordAuthAttempt('login', '198.51.100.4').allowed).toBe(false);
      expect(checkAndRecordAuthAttempt('token-validate', '198.51.100.4').allowed).toBe(true);
    });

    it('opens again once the window has passed', () => {
      for (let i = 0; i < RATE_LIMIT_MAX; i++) checkAndRecordAuthAttempt('login', '198.51.100.4');
      expect(checkAndRecordAuthAttempt('login', '198.51.100.4').allowed).toBe(false);
      vi.setSystemTime(clock + RATE_LIMIT_WINDOW_MS + 1);
      expect(checkAndRecordAuthAttempt('login', '198.51.100.4').allowed).toBe(true);
    });
  });

  describe('login ceiling', () => {
    it('stops a client that rotates x-forwarded-for on every request', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) {
        expect(attempt({ 'x-forwarded-for': `203.0.113.${i}` }).allowed).toBe(true);
      }
      const blocked = attempt({ 'x-forwarded-for': '203.0.113.250' });
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfter).toBe(RATE_LIMIT_WINDOW_MS / 1000);
    });

    it('stops a client that rotates the first entry behind an appending trusted proxy', () => {
      process.env.TRUST_PROXY = '1';
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) {
        attempt({ 'x-forwarded-for': `203.0.113.${i}, 198.51.100.4` });
      }
      expect(attempt({ 'x-forwarded-for': '203.0.113.250, 198.51.100.4' }).allowed).toBe(false);
    });

    it('stops requests that carry no usable address at all', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) expect(attempt({}).allowed).toBe(true);
      expect(attempt({}).allowed).toBe(false);
    });

    it('cannot be reached through a client address that spells the ceiling key', () => {
      process.env.TRUST_PROXY = '1';
      for (let i = 0; i < RATE_LIMIT_MAX; i++) attempt({ 'x-forwarded-for': '*' });
      attempt({ 'x-forwarded-for': 'ceiling:login' });
      // 11 attempts so far, each counted once against the ceiling.
      for (let i = 0; i < LOGIN_GLOBAL_MAX - RATE_LIMIT_MAX - 1; i++) {
        expect(attempt({ 'x-forwarded-for': `203.0.113.${i}` }).allowed).toBe(true);
      }
      expect(attempt({ 'x-forwarded-for': '203.0.113.250' }).allowed).toBe(false);
    });

    it('is not consumed by attempts the per-client limit already refused', () => {
      for (let i = 0; i < RATE_LIMIT_MAX * 20; i++) attempt({ 'x-forwarded-for': '198.51.100.4' });
      // One noisy client used RATE_LIMIT_MAX of the ceiling, not all of it.
      for (let i = 0; i < LOGIN_GLOBAL_MAX - RATE_LIMIT_MAX; i++) {
        expect(attempt({ 'x-forwarded-for': `203.0.113.${i}` }).allowed).toBe(true);
      }
      expect(attempt({ 'x-forwarded-for': '203.0.113.250' }).allowed).toBe(false);
    });

    it('does not apply to token-validate or logout', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX + 5; i++) {
        expect(checkAndRecordAuthAttempt('token-validate', `203.0.113.${i}`).allowed).toBe(true);
        expect(checkAndRecordAuthAttempt('logout', `203.0.113.${i}`).allowed).toBe(true);
      }
    });

    it('is cleared by a successful login, together with that client bucket', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) attempt({ 'x-forwarded-for': `203.0.113.${i}` });
      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(false);

      resetAuthAttempts('login', '198.51.100.4');

      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(true);
    });

    it('is not cleared by a successful token validation', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) attempt({ 'x-forwarded-for': `203.0.113.${i}` });
      resetAuthAttempts('token-validate', '198.51.100.4');
      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(false);
    });

    it('opens again once the window has passed', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) attempt({ 'x-forwarded-for': `203.0.113.${i}` });
      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(false);
      vi.setSystemTime(clock + RATE_LIMIT_WINDOW_MS + 1);
      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(true);
    });

    it('logs one warning per window when it trips', () => {
      for (let i = 0; i < LOGIN_GLOBAL_MAX + 5; i++)
        attempt({ 'x-forwarded-for': `203.0.113.${i}` });
      expect(console.warn).toHaveBeenCalledTimes(1);
      const line = vi.mocked(console.warn).mock.calls[0][0];
      expect(line).toContain('[security] Login ceiling');
      // The operator reading the log has to learn which switch this is.
      expect(line).toContain(`LOGIN_GLOBAL_MAX (currently ${LOGIN_GLOBAL_MAX}, 0 = off)`);
    });
  });

  describe('LOGIN_GLOBAL_MAX', () => {
    it('resolves unset, empty and unusable values to the default', () => {
      for (const raw of [undefined, '', '  ', 'off', 'false', '-1', '2.5', 'NaN', '50 attempts']) {
        expect(resolveLoginGlobalMax(raw)).toBe(DEFAULT_LOGIN_GLOBAL_MAX);
      }
    });

    it('resolves a non-negative integer to itself, 0 included', () => {
      expect(resolveLoginGlobalMax('0')).toBe(0);
      expect(resolveLoginGlobalMax(' 0 ')).toBe(0);
      expect(resolveLoginGlobalMax('200')).toBe(200);
    });

    it('moves the ceiling to the configured value', () => {
      process.env.LOGIN_GLOBAL_MAX = '12';
      for (let i = 0; i < 12; i++) {
        expect(attempt({ 'x-forwarded-for': `203.0.113.${i}` }).allowed).toBe(true);
      }
      expect(attempt({ 'x-forwarded-for': '203.0.113.250' }).allowed).toBe(false);
      expect(vi.mocked(console.warn).mock.calls[0][0]).toContain('currently 12');
    });

    it('0 turns the ceiling off and leaves the per-client bucket in place', () => {
      process.env.LOGIN_GLOBAL_MAX = '0';
      for (let i = 0; i < DEFAULT_LOGIN_GLOBAL_MAX * 3; i++) {
        expect(
          attempt({ 'x-forwarded-for': `203.0.${Math.floor(i / 250)}.${i % 250}` }).allowed,
        ).toBe(true);
      }
      expect(console.warn).not.toHaveBeenCalled();

      for (let i = 0; i < RATE_LIMIT_MAX; i++) attempt({ 'x-forwarded-for': '198.51.100.4' });
      expect(attempt({ 'x-forwarded-for': '198.51.100.4' }).allowed).toBe(false);
    });

    it('an unusable value keeps the default ceiling instead of opening login', () => {
      process.env.LOGIN_GLOBAL_MAX = 'off';
      for (let i = 0; i < DEFAULT_LOGIN_GLOBAL_MAX; i++) {
        attempt({ 'x-forwarded-for': `203.0.113.${i}` });
      }
      expect(attempt({ 'x-forwarded-for': '203.0.113.250' }).allowed).toBe(false);
    });

    it('does not let a turned-off ceiling touch token-validate or logout', () => {
      process.env.LOGIN_GLOBAL_MAX = '0';
      for (let i = 0; i < RATE_LIMIT_MAX; i++) {
        checkAndRecordAuthAttempt('token-validate', '198.51.100.4');
      }
      expect(checkAndRecordAuthAttempt('token-validate', '198.51.100.4').allowed).toBe(false);
    });
  });
});

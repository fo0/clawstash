import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/admin/auth/route';
import {
  DEFAULT_LOGIN_GLOBAL_MAX as LOGIN_GLOBAL_MAX,
  RATE_LIMIT_MAX,
} from '@/server/auth-rate-limit';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

vi.stubEnv('ADMIN_PASSWORD', 'correct horse battery staple');
// No declared proxy: the default deployment the bypass was found on.
vi.stubEnv('TRUST_PROXY', '');
// The default ceiling, whatever the environment the suite runs in sets.
vi.stubEnv('LOGIN_GLOBAL_MAX', '');

/**
 * End-to-end pin for the login throttle (security sweep #819): a client must
 * not get more guesses by sending its own client-IP headers. `socketIp` is
 * what Next.js puts into `x-forwarded-for` when the client sends none.
 */
function login(password: string, headers: Record<string, string>): Promise<Response> {
  return POST(
    new NextRequest('http://localhost:3000/api/admin/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ password }),
    }),
  );
}

describe('POST /api/admin/auth rate limit', () => {
  it('throttles a client that rotates x-real-ip, then one that rotates x-forwarded-for', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const socketIp = '198.51.100.4';

    // Rotating x-real-ip no longer opens a new bucket per request.
    for (let i = 0; i < RATE_LIMIT_MAX; i++) {
      const res = await login('wrong', { 'x-forwarded-for': socketIp, 'x-real-ip': `10.0.0.${i}` });
      expect(res.status).toBe(401);
    }
    const perClient = await login('wrong', {
      'x-forwarded-for': socketIp,
      'x-real-ip': '10.9.9.9',
    });
    expect(perClient.status).toBe(429);
    expect(Number(perClient.headers.get('Retry-After'))).toBeGreaterThan(0);

    // Rotating x-forwarded-for itself does, until the shared ceiling is hit.
    for (let i = 0; i < LOGIN_GLOBAL_MAX - RATE_LIMIT_MAX; i++) {
      const res = await login('wrong', { 'x-forwarded-for': `203.0.113.${i}` });
      expect(res.status).toBe(401);
    }
    const ceiling = await login('wrong', { 'x-forwarded-for': '203.0.113.250' });
    expect(ceiling.status).toBe(429);

    // While the ceiling is exhausted even the right password is refused: the
    // documented cost of an account-level throttle.
    const locked = await login('correct horse battery staple', {
      'x-forwarded-for': '192.0.2.10',
    });
    expect(locked.status).toBe(429);
  });

  it('LOGIN_GLOBAL_MAX=0 takes the ceiling away and leaves the per-client bucket', async () => {
    // Runs in the window the test above exhausted: with the ceiling off its
    // counter is not consulted, so this is also what an operator gets who
    // sets the variable to end a lockout.
    vi.stubEnv('LOGIN_GLOBAL_MAX', '0');
    try {
      for (let i = 0; i < LOGIN_GLOBAL_MAX + RATE_LIMIT_MAX; i++) {
        const res = await login('wrong', { 'x-forwarded-for': `192.0.2.${i}` });
        expect(res.status).toBe(401);
      }
      const ok = await login('correct horse battery staple', { 'x-forwarded-for': '192.0.2.200' });
      expect(ok.status).toBe(200);

      for (let i = 0; i < RATE_LIMIT_MAX; i++) {
        await login('wrong', { 'x-forwarded-for': '192.0.2.201' });
      }
      const perClient = await login('correct horse battery staple', {
        'x-forwarded-for': '192.0.2.201',
      });
      expect(perClient.status).toBe(429);
    } finally {
      vi.stubEnv('LOGIN_GLOBAL_MAX', '');
    }
  });
});

describe('POST /api/admin/auth password', () => {
  it('takes the password and nothing that only begins or ends like it', async () => {
    vi.stubEnv('LOGIN_GLOBAL_MAX', '0');
    try {
      const right = 'correct horse battery staple';
      const headers = { 'x-forwarded-for': '192.0.2.77' };
      const guesses = [right.slice(0, -1), `${right}\0`, `${right} `, right.toUpperCase(), 'c'];
      for (const guess of guesses) expect((await login(guess, headers)).status).toBe(401);
      expect((await login(right, headers)).status).toBe(200);
    } finally {
      vi.stubEnv('LOGIN_GLOBAL_MAX', '');
    }
  });
});

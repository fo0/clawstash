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

describe('POST /api/admin/auth from a browser that has logged in before', () => {
  const right = 'correct horse battery staple';
  const lockedOut = { 'x-forwarded-for': '198.51.100.9' };

  /** A login from a new address, and the cookie the browser keeps from it. */
  async function knownBrowser(
    ip: string,
    headers: Record<string, string> = {},
  ): Promise<{ cookie: string; attributes: string }> {
    vi.stubEnv('LOGIN_GLOBAL_MAX', '0');
    const res = await login(right, { 'x-forwarded-for': ip, ...headers });
    vi.stubEnv('LOGIN_GLOBAL_MAX', '');
    expect(res.status).toBe(200);
    const [cookie, ...attributes] = (res.headers.get('set-cookie') ?? '').split('; ');
    return { cookie, attributes: attributes.join('; ') };
  }

  async function reachCeiling(): Promise<void> {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < LOGIN_GLOBAL_MAX; i++) {
      await login('wrong', { 'x-forwarded-for': `203.0.113.${i}` });
    }
    expect((await login(right, lockedOut)).status).toBe(429);
  }

  it('still logs in while the ceiling is reached, and opens it for nobody else', async () => {
    const { cookie } = await knownBrowser('192.0.2.10');
    await reachCeiling();
    expect((await login(right, { ...lockedOut, cookie })).status).toBe(200);
    expect((await login(right, lockedOut)).status).toBe(429);
  });

  it('is limited on its own, over every address and cookie it got', async () => {
    const { cookie } = await knownBrowser('192.0.2.11');
    const renewed = (await login(right, { ...lockedOut, cookie })).headers.get('set-cookie');
    const cookies = [cookie, renewed?.split('; ')[0] ?? ''];
    for (let i = 0; i < RATE_LIMIT_MAX; i++) {
      const headers = { 'x-forwarded-for': `192.0.2.${100 + i}`, cookie: cookies[i % 2] };
      expect((await login('wrong', headers)).status).toBe(401);
    }
    for (const each of cookies) {
      expect((await login(right, { ...lockedOut, cookie: each })).status).toBe(429);
    }
  });

  it('counts as unknown with a changed cookie or after the password has changed', async () => {
    const { cookie } = await knownBrowser('192.0.2.12');
    await reachCeiling();
    const [name, value] = cookie.split('=');
    const [id, expires, signature] = value.split('.');
    const flip = (hex: string) => (hex[0] === '0' ? '1' : '0') + hex.slice(1);
    const changed = [
      [flip(id), expires, signature],
      [id, String(Number(expires) + 1), signature],
      [id, expires, flip(signature)],
      [id, expires],
    ];
    for (const parts of changed) {
      const res = await login(right, { ...lockedOut, cookie: `${name}=${parts.join('.')}` });
      expect(res.status).toBe(429);
    }

    vi.stubEnv('ADMIN_PASSWORD', 'the next one');
    try {
      expect((await login('the next one', { ...lockedOut, cookie })).status).toBe(429);
    } finally {
      vi.stubEnv('ADMIN_PASSWORD', right);
    }
  });

  it('keeps the cookie to this route, and hands none out for a wrong password', async () => {
    const { attributes } = await knownBrowser('192.0.2.13');
    expect(attributes).toMatch(/Path=\/api\/admin\/auth/);
    expect(attributes).toMatch(/HttpOnly/i);
    expect(attributes).toMatch(/SameSite=strict/i);
    expect(attributes).not.toMatch(/Secure/i);
    vi.stubEnv('LOGIN_GLOBAL_MAX', '0');
    const wrong = await login('wrong', { 'x-forwarded-for': '192.0.2.14' });
    vi.stubEnv('LOGIN_GLOBAL_MAX', '');
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('sends the cookie over HTTPS only when the login came over HTTPS, for 90 days', async () => {
    vi.stubEnv('TRUST_PROXY', '1');
    try {
      const { attributes } = await knownBrowser('192.0.2.15', { 'x-forwarded-proto': 'https' });
      expect(attributes.split('; ')).toEqual(expect.arrayContaining(['Secure', 'Max-Age=7776000']));
    } finally {
      vi.stubEnv('TRUST_PROXY', '');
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

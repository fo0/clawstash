import { describe, it, expect } from 'vitest';
import {
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import nextConfig from '../../next.config';
import { config, middleware } from '../middleware';

const matches = (url: string, headers?: Record<string, string>) =>
  unstable_doesMiddlewareMatch({ config, nextConfig: {}, url, headers });

/**
 * The security headers only exist where the middleware runs, and the catch-all
 * page (`src/app/[...slug]/page.tsx`) serves the app under every path that is
 * not a route or an existing asset. So the matcher must cover every path — a
 * prefix left out of it is a prefix under which the app has no clickjacking
 * protection.
 */
describe('middleware matcher', () => {
  const paths = [
    '/',
    '/stash/0b8f6c1e-0000-4000-8000-000000000000',
    '/llms.txt',
    '/api',
    '/api/stashes',
    '/mcp',
    '/mcp/x',
    '/mcpx',
    '/favicon.ico',
    '/_next/static/not-an-asset',
    '/_next/image',
  ];

  for (const path of paths) {
    it(`covers ${path}`, () => {
      expect(matches(path)).toBe(true);
    });
  }
});

/**
 * For a request that goes through the middleware Next.js reads the body into
 * memory before the token is checked, and cuts it at 10 MB.
 */
describe('a request with a body', () => {
  const bodies: Record<string, string>[] = [
    { 'content-length': '5' },
    { 'transfer-encoding': 'chunked' },
  ];

  it.each(['/api/stashes', '/api/stashes/x', '/api/admin/import', '/mcp'])(
    'goes to %s without the middleware, and its answer has the same headers',
    async (path) => {
      for (const headers of bodies) expect(matches(path, headers)).toBe(false);

      const url = `http://localhost:3000${path}`;
      const fromConfig = await unstable_getResponseFromNextConfig({ url, nextConfig });
      const ours = middleware(new NextRequest(url)).headers;
      ours.delete('x-middleware-next');
      fromConfig.headers.delete('content-type');
      expect(Object.fromEntries(fromConfig.headers)).toEqual(Object.fromEntries(ours));
      expect(ours.get('Cache-Control')).toBe('no-store');
    },
  );

  it.each(['/', '/stash/x', '/api', '/mcp/x', '/API/stashes'])(
    'to %s, where the app may answer, still goes through it',
    (path) => {
      for (const headers of bodies) expect(matches(path, headers)).toBe(true);
    },
  );

  it('leaves pages out of the headers for the API', async () => {
    for (const path of ['/', '/api', '/llms.txt']) {
      const url = `http://localhost:3000${path}`;
      const { headers } = await unstable_getResponseFromNextConfig({ url, nextConfig });
      expect(headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
  });
});
